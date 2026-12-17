"""Serialize device state and apply guarded editor operations on the USB worker."""

from utilities import tempo_values, utility_request

from dataclasses import replace
import hashlib
import json
import math
from queue import Empty, SimpleQueue
from threading import Event, Lock, Timer
from time import monotonic as clock_seconds
import xml.etree.ElementTree as ET


def block_move_steps(blocks, source, target, side=None):
    """Plan insertion moves whose destinations are all empty when executed."""
    if source == target:
        return []
    occupied = {(block["row"], block["col"]) for block in blocks}
    if source not in occupied:
        raise ValueError("Empty source slot")
    row, col = target
    if target not in occupied:
        return [(source, target)]
    holes = [slot for slot in range(8)
             if (row, slot) not in occupied
             and (side != "before" or slot > col)
             and (side != "after" or slot < col)
             and not (source[0] == row and min(col, slot) <= source[1] <= max(col, slot))]
    if not holes:
        raise ValueError("No free slot to insert the block in this row")
    hole = min(holes, key=lambda slot: (
        side == "before" and slot < col or side == "after" and slot > col,
        abs(slot - col),
    ))
    step = 1 if hole < col else -1
    moves = [((row, dest + step), (row, dest)) for dest in range(hole, col, step)]
    return moves + [(source, target)]


def capture_model(version):
    return 14001 if str(version) == "2" else 14000


def place_capture(q, row, col, entry, model, identity):
    from pyquadcortex.client import pa

    q.set_capture(row, col, entry, model=model)
    preset = q.read_current_preset()
    if str(preset.hash) != identity:
        raise ValueError("Preset changed during capture placement")
    block = preset.chains[row].models[col]
    index = q.CAPTURE_FILE_NAME_PARAM
    reference = entry.key + entry.name
    if block.hash != model or index >= len(block.params):
        raise ValueError("Capture block changed during placement")
    values = block.params[index].param_values
    if not values or values[0].string_value != reference:
        raise ValueError("Device did not confirm the selected capture")

    # Reapply the initialized model and its reference together, as observed
    # on the hardware. A standalone file_name edit can leave a warning block.
    msg = pa.GridMessage(action=pa.MessageAction.UPDATE)
    target = msg.preset.chains.add(row=row).models.add()
    target.CopyFrom(block)
    target.column = col
    for position, parameter in enumerate(target.params):
        parameter.index = position
    def accepted(reply):
        return any(chain.row == row and any(b.column == col and b.hash == model
                   for b in chain.models) for chain in reply.preset.chains)
    q._t.await_broadcast(pa.GridMessage, lambda: q._t.send(msg), timeout=3, match=accepted)


def revision(state):
    raw = json.dumps(state, sort_keys=True, allow_nan=False).encode()
    return hashlib.sha256(raw).hexdigest()[:24]


def integer(data, key, low, high):
    value = data.get(key)
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"Invalid {key}")
    return value


def scene_change(action, data):
    source = integer(data, "source", 0, 7)
    if action == "scene-style":
        label, color = data.get("label"), data.get("color")
        if label is not None and (not isinstance(label, str) or any(ord(c) < 32 for c in label)):
            raise ValueError("Invalid scene label")
        if color is not None and (not isinstance(color, str) or len(color) != 7 or color[0] != "#" or
                                  any(c not in "0123456789abcdef" for c in color[1:])):
            raise ValueError("Invalid scene color")
        return source, label, color
    target = integer(data, "target", 0, 7)
    swap = data.get("swap")
    if source == target or type(swap) is not bool:
        raise ValueError("Invalid scene destination")
    return source, target, swap


def scene_values(grid):
    for block in grid["blocks"]:
        if block["bypassAssigned"]:
            yield block["bypass"]
        for param in block["params"]:
            if param["assigned"]:
                yield param["values"]
    for lane in grid["lanes"]:
        for key in ("mute", "gate"):
            if len(lane.get(key, [])) == 8:
                yield lane[key]
        for params in lane["controls"].values():
            for param in params:
                if param["assigned"]:
                    yield param["values"]
    yield from (values for values in grid["tempo"] if len(values) == 8)


def lane_flags(models, model_id, index, invert=False):
    model = next((m for m in models if m.hash == model_id), None)
    if not model or index >= len(model.params):
        return []
    param = model.params[index]
    flags = [(v.float_value >= .5) != invert for v in param.param_values]
    return flags if param.scene_mode else flags[:1]


def expand_model_clones(root):
    from copy import deepcopy
    models = {m.get("id"): m for m in root.findall("Category/Model")}
    for model in models.values():
        base = models.get(model.get("clones"))
        if base is None:
            continue
        controls = [deepcopy(p) for p in base.findall("Parameter")]
        for control in controls:
            if control.get("name") == "ir selector":
                control.set("cabBase", base.get("id"))
        for override in model.findall("Parameter"):
            index = override.get("replaces")
            if index is None:
                controls.append(override)
            else:
                target = controls[int(index)]
                if target.get("cabBase") is None and override.get("type"):
                    target.attrib.clear()
                target.attrib.update(override.attrib)
            model.remove(override)
        model.extend(controls)


def model_versions(root):
    models={m.get("id"):m for m in root.findall("Category/Model")}
    groups={}
    for key,model in models.items():
        older=[i.strip() for i in model.get("replaces","").split(",") if i.strip() in models]
        if not older:continue
        choices=[dict(id=int(i),name=models[i].get("name"),legacy=i!=key) for i in [key,*older]]
        for choice in choices:groups[choice["id"]]=choices
    return groups


def model_params(block, model, metadata):
    params = []
    for spec in model.parameters if model else ():
        if spec.name == "ir selector" and spec.index < len(block.params):
            mic = block.params[spec.index]
            raw = [v.string_value for v in mic.param_values]
            if raw and raw[0]:
                spec_ui = metadata.get((model.id, spec.index), {})
                prefix = (spec_ui.get("defaultValue") or raw[0]).rpartition("_")[0]
                choices = list(mic.dynamic_steps)
                if not choices and prefix and spec_ui.get("cabBase") in ("12000", "32000"):
                    choices = [prefix + "_" + name for name in (
                        "Ribbon 160", "Ribbon 10", "Dynamic 57", "Dynamic 421", "Condenser 414", "Condenser 184"
                    )]
                if not choices:
                    for index in (1, 9):
                        default = metadata.get((model.id, index), {}).get("defaultValue")
                        if default:
                            choices.append(default)
                        if index < len(block.params):
                            choices.extend(v.string_value for v in block.params[index].param_values if v.string_value)
                choices = list(dict.fromkeys(choices + [v for v in raw if v]))
                params.append(dict(index=spec.index, pos=spec.index, name="MIC "+str(1 if spec.index==1 else 2),
                    type="comboBox", options=[v.rsplit("_",1)[-1] for v in choices], textOptions=choices,
                    values=[choices.index(v)/max(1,len(choices)-1) if v in choices else None for v in raw],
                    assigned=mic.scene_mode, steps=len(choices)))
            continue
        # CorOS 4.2 Drawbar Organ uses the same normalized wire values.
        if model.id == 30002 and spec.type in ("verticalSlider", "horizSwitch"):
            spec = replace(spec, type="fader" if spec.type == "verticalSlider" else "switch")
        if spec.type not in (
            "float", "floatWithLed", "fader", "grMeter",
            "switch",
            "rotarySwitch",
            "comboBox",
            "toggleButton",
        ) or spec.index >= len(block.params):
            continue
        ui = metadata.get((model.id, spec.index), {})
        # CorOS 4.2 custom panels refer to display controls, not wire indices.
        if model.id == 30002:
            if spec.index < 10:
                ui = dict(ui, toggleOn=str(25 if spec.index < 2 else 26 if spec.index < 6 else 27))
            elif 11 <= spec.index <= 18:
                ui = dict(ui, toggleOn="10")
        if model.id == 8043:
            ui = dict(ui)
            for key in ("toggleOn", "toggleOff", "toggleStep"):
                ui.pop(key, None)
            if spec.index in (10, 11, 12, 13, 15, 16, 17, 18):
                ui["toggleOn"] = "9" if spec.index < 14 else "14"
        if model.id == 30001:
            # The synth catalog references S/C SOURCE, OSC2 WAVE, SLOPE and FREE RATE
            # where the editor actually follows ARPEGGIATOR, OSC2 ACTIVE, FILTER and SYNC.
            ui = dict(ui)
            for condition in ("toggleOn", "toggleOff"):
                if condition in ui:
                    ui[condition] = {"37":"38", "15":"14", "24":"23", "48":"49"}.get(ui[condition], ui[condition])
            if 41 <= spec.index <= 47:
                ui.pop("toggleOn", None)
        synth_control = model.id == 30001 and spec.index in (9, 10, 14, 15, *range(41, 48))
        if ui.get("hidden", "false").lower() == "true" and not (synth_control or (model.category_id == 29 and spec.index in (0, 1, 8, 9))):
            continue
        param = block.params[spec.index]
        values = [
            v
            if isinstance(v, float) and math.isfinite(v) and 0 <= v <= 1
            else None
            for v in (x.float_value if x.HasField("float_value") else None for x in param.param_values)
        ]
        if (not values or values[0] is None) and spec.type != "grMeter":
            continue
        options = list(block.params[spec.index].dynamic_steps)
        if not options and ui.get("stepNames"):
            options = [x.strip() for x in ui["stepNames"].split(",")]
        skew = ui.get("skew", "LIN_SKEW")
        try:
            exponent = 1 / float(skew) if skew != "LIN_SKEW" else 1
        except (ValueError, ZeroDivisionError):
            exponent = None
        params.append(
            dict(
                index=spec.index,
                name=(("MIC 1 · " if spec.index < 8 else "MIC 2 · ") + spec.name.upper()
                      if model.category_id in (12, 21, 32, 33) and spec.index < 16 else spec.name),
                type=spec.type,
                values=values,
                assigned=param.scene_mode,
                expression=param.expression, expressionMin=param.expression_min, expressionMax=param.expression_max,
                min=spec.minimum,
                max=spec.maximum,
                unit=spec.units,
                normalized=spec.range_is_placeholder or exponent is None,
                exponent=exponent,
                integer=ui.get("showAsInteger") == "true",
                pos=int(ui.get("displayPos", ui.get("isplayPos", spec.index))),
                expressionAllowed=ui.get("expAssignable") != "false",
                defaultNormalized=((spec.default-spec.minimum)/(spec.maximum-spec.minimum))**(1/exponent)
                    if "defaultValue" in ui and exponent and exponent>0 and not ui.get("xValues")
                    and spec.maximum>spec.minimum and spec.minimum<=spec.default<=spec.maximum else None,
                tooltip=ui.get("tooltip"), endpoints=[ui.get(k) for k in ("min_string","mid_string","max_string")],
                curve=skew if skew in ("LOG_SKEW","INV_LOG_SKEW") else None,
                points=[[float(v) for v in ui[k].split(",")] for k in ("xValues","yValues")] if ui.get("xValues") and ui.get("yValues") else None,
                toggleOn=ui.get("toggleOn"),
                toggleOff=ui.get("toggleOff"),
                **({"toggleStep":ui["toggleStep"]} if ui.get("toggleStep") else {}),
                options=options,
                steps=len(options) or spec.option_count,
                increments=spec.steps if spec.type in ("float","floatWithLed","fader") else None,
            )
        )
    visible = {p["index"] for p in params}
    for p in params:
        # These two catalog entries omit the index of their room switch.
        if p["name"] in ("ROOM L LEVEL", "ROOM R LEVEL") and p.get("toggleOff") == "" and p.get("toggleStep") == "0":
            name = "ROOM LEFT" if p["name"] == "ROOM L LEVEL" else "ROOM RIGHT"
            control = next((c for c in params if c["name"] == name), None)
            if control:
                p["toggleOff"] = str(control["index"])
        for rule in ("toggleOn", "toggleOff"):
            for token in (p.get(rule) or "").split(","):
                if not token.strip().isdigit():
                    continue
                index = int(token)
                if index in visible or index >= len(block.params) or index >= len(model.parameters):
                    continue
                hidden = block.params[index]
                p.setdefault("hiddenControls", []).append(dict(index=index, assigned=hidden.scene_mode,
                    steps=model.parameters[index].steps, values=[
                        v.float_value if v.HasField("float_value") else None for v in hidden.param_values]))
    if model and model.category_id in (12, 21, 32, 33):
        return sorted(params, key=lambda p: p["index"])
    ordered=sorted(params, key=lambda p: p["pos"])
    if model and ordered:
        spacers={int(metadata.get((model.id,s.index),{}).get("displayPos",s.index))
                 for s in model.parameters if s.type=="empty" and s.name.startswith("DUMMY")}
        for prev,param in zip([-1]+[p["pos"] for p in ordered],ordered):
            gap=sum(prev<n<param["pos"] for n in spacers)
            if gap:param["leadingSpaces"]=gap
    return ordered


ROUTE_MODELS = {
    "input": ("input_control", 28000, "set_input_gate"),
    "output": ("output_control", 23000, "set_lane_output"),
    "start": ("combined_splitter", 10004, "set_splitter_param"),
    "end": ("mixer", 11000, "set_mixer_param"),
}


def route_params(chain, qc, metadata):
    result = {}
    for part, (field, mid, _) in ROUTE_MODELS.items():
        block = next((m for m in getattr(chain, field) if m.hash == mid), None)
        if block is None:
            continue
        params = model_params(block, qc.catalog[mid], metadata)
        for param in params:
            param["pan"] = param["name"].startswith("PAN")
            if part == "start" and param["name"] == "FREQUENCY":
                param.update(min=20, max=20000, normalized=False, integer=True)
            if param["name"].startswith("LEVEL") or param["name"] in ("MIXER LEVEL", "VOLUME"):
                param.update(min=-40, max=12, exponent=1, unit="dB", normalized=False, level=True)
        result[part] = [p for p in params if p["name"] != "SPLIT MODE"]
    return result


def secondary_assignment(assignment):
    # CorOS 4.1 adds StompModeAssignment.type (field 4, SECONDARY = 1).
    if "type" in assignment.DESCRIPTOR.fields_by_name:
        return assignment.type == 1
    from google.protobuf.unknown_fields import UnknownFieldSet
    return any(f.field_number==4 and f.wire_type==0 and f.data==1 for f in UnknownFieldSet(assignment))


def read_grid(api, qc, metadata, preset=None):
    if preset is None:
        preset = qc.read_current_preset()
    blocks = []
    stomps = {(a.row,a.column):a.stomp_index for a in preset.stomp_mode_assignments if not secondary_assignment(a)}
    secondary = {(a.row,a.column):a.stomp_index for a in preset.stomp_mode_assignments if secondary_assignment(a)}
    lanes = []
    for row, chain in enumerate(preset.chains):
        lanes.append(dict(
            input=chain.in_portid, output=chain.out_portid,
            controls=route_params(chain, qc, metadata),
            gate=lane_flags(chain.input_control, qc.INPUT_GATE_CONTROL, 1, invert=True),
            mute=lane_flags(chain.output_control, qc.LANE_OUTPUT_CONTROL, 2),
        ))
        for col, block in enumerate(chain.models):
            if not block.hash:
                continue
            model = qc.catalog.get(block.hash)
            params = model_params(block, model, metadata)
            bypass = api.bypass_state(preset, row, col)
            capture_name = ""
            capture_key = ""
            if model and model.category_id == 14:
                for spec in model.parameters:
                    if spec.name == "file_name" and spec.index < len(block.params):
                        values = api.param_state(preset, row, col, spec.index).values
                        if values and isinstance(values[0], str):
                            capture_key, capture_name = values[0][:64], values[0][64:]
            be = next(iter(block.bypass_expression), None)
            info = next(iter(block.expression_bypass_info), None)
            expression_bypass = dict(pedal=be.expression if be else 0, mode=info.type if info else 0,
                                     invert=bool(info and info.invert), delay=info.delay_ms if info else 0,
                                     latch=bool(info and info.latch_emulation))
            blocks.append(
                dict(
                    row=row,
                    col=col,
                    model=block.hash,
                    name=capture_name or (model.name if model else str(block.hash)),
                    legacy=bool(model and model.superseded),
                    capture=capture_key,
                    category=model.category if model else "Other",
                    expressionBypass=expression_bypass,
                    stomp=stomps.get((row,col)),
                    secondaryStomp=secondary.get((row,col)),
                    momentary=(row,col) in stomps and bool(preset.stomp_is_momentary.get(stomps[row,col], False)),
                    **({"irSlots": [
                        {field: next((v.string_value for v in block.params[index].param_values
                                     if v.HasField("string_value")), "") if index < len(block.params) else ""
                         for field, index in (("key", 2 + 8*i), ("name", 22+i))}
                        for i in range(2 if model.name.startswith("Dual") else 1)
                    ]} if model and model.category_id == 29 else {}),
                    params=params,
                    muteIndex=(len(model.parameters) if model and len(block.params)==len(model.parameters)+1
                               and block.params[-1].param_values and block.params[-1].param_values[0].HasField("float_value") else None),
                    muteBypass=bool(model and len(block.params)==len(model.parameters)+1 and block.params[-1].param_values
                                    and block.params[-1].param_values[0].float_value >= .5),
                    bypassAssigned=bypass.scene_mode,
                    bypassSceneIndex=len(block.params),
                    bypass=list(bypass.scenes),
                )
            )
    return dict(
        tempo=tempo_values(preset),
        name=preset.name,
        identity=str(preset.hash),
        sceneInfo=[
            dict(
                label=preset.scene_labels[i].strip()
                if i < len(preset.scene_labels)
                else "",
                color=f"#{preset.scene_colors[i] & 0xFFFFFF:06x}"
                if i < len(preset.scene_colors) and preset.scene_colors[i]
                else None,
            )
            for i in range(8)
        ],
        stompLabels=dict(preset.stomp_labels), singleStompLabels=dict(preset.single_stomp_labels),
        defaultScene=int(preset.default_scene),
        blocks=blocks,
        lanes=lanes,
        splits=[
            dict(row=row, start=point.split, end=point.mix)
            for row, chain in enumerate(preset.chains) if row in (0, 2)
            for point in chain.split_control_points if point.split >= 0 or point.mix >= 0
        ],
    )


def capture_layout(folders, pinned=None, recent=None, favorites=None):
    """Build the capture tree using folder keys and capture hashes from File READ."""
    root = "local_nc_root"
    by_key = {folder.key: folder for folder in folders}
    if root not in by_key:
        raise ValueError("본체의 캡처 폴더 목록을 읽지 못했습니다.")
    known = {item.key for item in by_key[root].files}
    tree = []
    parents = [root]
    seen = {root}
    while parents:
        parent = parents.pop()
        for f in folders:
            if f.parent_key != parent or f.key in seen:
                continue
            seen.add(f.key)
            parents.append(f.key)
            tree.append(
                dict(
                    key=f.key,
                    parent=parent,
                    name=f.name,
                    members=[item.key for item in f.files if item.key in known],
                )
            )
    downloads = {
        item.key
        for f in folders
        if f.is_downloads
        for item in f.files
        if item.key in known
    }
    for key, name, members in [
        ("downloads", "Downloads", sorted(downloads)),
        ("recent", "Recent", recent),
        ("favorites", "Favorites", favorites),
    ]:
        tree.append(dict(key=key, parent=root, name=name, members=members))
    return dict(folders=tree, pinned=pinned)


class PresetSlotIndex:
    """Track full local setlist broadcasts; partial updates invalidate the folder."""
    def __init__(self):
        self.folders = {}
        self.versions = {}

    def append(self, message):
        for folder in (message.folder, message.to_folder):
            key = folder.key.rstrip("/")
            if not key.startswith("/media/p4/Presets/"):
                continue
            self.versions[key] = self.versions.get(key, 0) + 1
            entries = folder.files
            if len(entries) == 256 and {e.index for e in entries if e.HasField("index")} == set(range(256)):
                self.folders[key] = entries
            else:
                self.folders.pop(key, None)


class StartupData:
    """Keep the handshake payloads for the first editor on this connection."""
    def __init__(self, qc, setlists):
        from pyquadcortex.client import pa

        self.qc = qc
        self.started_at = clock_seconds()
        self.model = None
        self.preset = None
        self.preset_at = 0
        self.preset_ready = Event()
        self.folders = {}
        self.capture_received = Event()
        self.keys = (str(setlists.USER), qc.CAPTURES_LIBRARY)
        self.entries = [
            (pa.ModelRepoMessage, lambda m: bool(m.model_repo_payload), self),
            (pa.RecallPresetMessage, lambda m: bool(m.preset.chains), self),
            (pa.FileMessage, lambda m: m.folder.key in self.keys, self),
        ]
        with qc._t._lock:
            qc._t._collectors.extend(self.entries)

    def append(self, msg):
        from pyquadcortex.client import pa
        if isinstance(msg, pa.ModelRepoMessage):
            self.model = msg.model_repo_payload
        elif isinstance(msg, pa.RecallPresetMessage):
            self.preset = msg.preset
            self.preset_at = clock_seconds()
            self.preset_ready.set()
        else:
            self.folders[msg.folder.key] = msg
            if msg.folder.key == self.keys[1]:
                self.capture_received.set()

    def detach(self):
        with self.qc._t._lock:
            for entry in self.entries:
                self.qc._t._collectors.remove(entry)

    def read_folder(self, kind, key):
        from pyquadcortex.client import pa
        msg = pa.FileMessage(action=pa.MessageAction.READ, type=kind)
        msg.folder.key = key
        self.qc._t.send(msg)


class GigState:
    def __init__(self):
        self.lock = Lock()
        self.mode = None
        self.cycle = []
        self.shown = None
        self.location = None
        self.pressed = {}

    def footswitch(self, transport, index, owner, phase):
        from pyquadcortex.client import pa
        def send(down):
            transport.send(pa.GigViewButtonMessage(action=pa.MessageAction.UPDATE,button_index=index,pressed=down))
        def expire():
            with self.lock:
                if self.pressed.get(index) == (owner,timer):
                    del self.pressed[index]
                    try:
                        send(False)
                    except OSError:
                        pass
        with self.lock:
            previous = self.pressed.get(index)
            if previous and previous[0] != owner:
                raise ValueError("Footswitch is already held")
            if previous:
                previous[1].cancel()
            if phase == "up":
                if previous:
                    del self.pressed[index]
                    send(False)
                return
            if not previous:
                if phase != "down":
                    raise ValueError("Footswitch hold expired")
                send(True)
            timer = Timer(3,expire)
            timer.daemon = True
            self.pressed[index] = (owner,timer)
            timer.start()

    def release_all(self, transport):
        with self.lock:
            active = list(self.pressed.items())
        for index,(owner,_) in active:
            self.footswitch(transport,index,owner,"up")

    def append(self, message):
        from pyquadcortex.client import pa
        with self.lock:
            if isinstance(message,pa.SetlistPositionMessage):
                folder = message.folder_key.rstrip("/") or (self.location or {}).get("folder")
                if folder and message.HasField("position"):
                    self.location = {"folder":folder, "slot":int(message.position)}
            elif isinstance(message,pa.ShowGigViewMessage):
                self.shown = bool(message.show)
            else:
                if message.HasField("mode") or not message.available_modes.modes or self.mode is None:
                    self.mode = int(message.mode)
                if message.available_modes.modes:
                    self.cycle = list(message.available_modes.modes)

    def state(self):
        with self.lock:
            return dict(mode=self.mode,cycle=self.cycle.copy(),shown=self.shown,location=self.location)


def connect_editor(api):
    from pyquadcortex.client import QuadCortex, pa
    from pyquadcortex.session import open_device
    from pyquadcortex.transport import Transport
    class EditorTransport(Transport):
        # Scope the two targeted subscriptions to the handshake. Explicit later
        # directory reads must still enumerate newly created or renamed folders.
        starting = True

        def send(self, msg):
            if self.starting and isinstance(msg, pa.FileMessage) and msg.action == pa.MessageAction.READ:
                for kind, key in ((0, str(api.Setlist.USER)), (2, QuadCortex.CAPTURES_LIBRARY)):
                    request = pa.FileMessage(action=pa.MessageAction.READ, type=kind)
                    request.folder.key = key
                    super().send(request)
                return
            return super().send(msg)

    device = open_device()
    transport = EditorTransport(device)
    qc = QuadCortex(transport, _owned_resources=[device.close, transport.stop])
    qc.gig = GigState()
    transport._collectors.extend((cls,None,qc.gig) for cls in (pa.ModeMessage,pa.ShowGigViewMessage,pa.SetlistPositionMessage))
    try:
        transport.start()
        deadline = clock_seconds() + 30
        while True:
            startup = StartupData(qc, api.Setlist)
            try:
                qc._hello()
                break
            except TimeoutError:
                startup.detach()
                if clock_seconds() >= deadline:
                    raise
        qc._owned.append(qc.disconnect)
        transport.starting = False
        # A new response can interrupt a multi-report capture list on this link.
        # Let the handshake transfer finish before subscribing to live meters.
        startup.capture_received.wait(1)
        qc.startup_directory = startup
        return qc
    except BaseException:
        qc.close()
        raise


class Editor:
    def __init__(self, api, qc, startup_directory=None):
        from pyquadcortex.catalog import _extract_xml, parse_model_repo

        self.api, self.qc = api, qc
        # The public catalog omits the display curve, option labels and visibility.
        # Read the unit's repository once for both the UI and the library.
        payload = (startup_directory.model if startup_directory else None) or qc._fetch_model_repo()
        root = ET.fromstring(_extract_xml(payload))
        expand_model_clones(root)
        qc._catalog = parse_model_repo(ET.tostring(root, encoding="utf-8"))
        self.versions=model_versions(root)
        self.secondary_params={int(m.get("id")):int(m.get("secondary_stomp_parameter"))
                           for m in root.findall("Category/Model") if m.get("secondary_stomp_parameter") is not None}
        self.metadata = {
            (int(m.get("id")), i): p.attrib
            for m in root.findall("Category/Model")
            if m.get("id")
            for i, p in enumerate(m.findall("Parameter"))
        }
        self.edit_history = {"undo": [], "redo": []}
        self.history_frames = None
        self.grid = None
        self.slots = {}
        self.slots_valid_until = 0
        from pyquadcortex.client import pa
        self.startup_directory = startup_directory
        self.slot_index = PresetSlotIndex()
        with qc._t._lock:
            qc._t._collectors.append((pa.FileMessage, lambda m: m.type == 0, self.slot_index))
        self.folder_index = None
        self.directory_folders = {}
        self.groups_ready = Event()
        self.capture_lock = Lock()
        self.capture_rows = None
        self.capture_entries = {}
        self.ir_entries = {}
        self.capture_folders = None
        self.capture_root = None
        self.capture_ready = Event()
        self.capture_details = None
        self.identity_retry_at = 0
        self.device_name = None
        self.device_key = None

    def read_history_frames(self):
        from pyquadcortex.client import pa
        msg = self.qc._t.request(pa.UndoRedoMessage(action=pa.MessageAction.READ), timeout=.7)
        return tuple(msg.undo_frames), tuple(msg.redo_frames)

    def clear_edit_history(self):
        self.edit_history = {"undo": [], "redo": []}
        self.history_frames = None

    def history_available(self, action, rev, frames):
        records = self.edit_history[action]
        return bool(records and self.history_frames == frames and
                    records[-1][1 if action == "undo" else 0] == rev and
                    frames[0 if action == "undo" else 1])

    def snapshot(self, preset=None):
        grid = read_grid(self.api, self.qc, self.metadata, preset)
        for b in grid["blocks"]:
            if b["model"] in self.secondary_params:
                index=self.secondary_params[b["model"]]
                b["secondaryFunction"]=next((p["name"] for p in b["params"] if p["index"]==index),None)
                b["secondaryIndex"]=index
            if b["model"] in self.versions:b["versions"]=self.versions[b["model"]]
        if self.grid and self.grid["identity"] != grid["identity"]:
            self.clear_edit_history()
        for b in grid['blocks']:
            if b['model'] in self.versions:b['versions']=self.versions[b['model']]
        self.grid = grid
        return self.view()

    def view(self):
        return dict(
            deviceName=self.device_name,
            **self.grid,
            rev=revision(self.grid),
            scene=int(self.qc.active_scene()),
            dirty=self.qc.preset_dirty(),
        )

    def cached_presets(self):
        if clock_seconds() < self.slots_valid_until:
            return [dict(slot=i, name=n) for i, n in self.slots.items()]
        return None

    def captures(self):
        with self.capture_lock:
            folder = self.capture_root
            if folder is not None and self.capture_rows and self.capture_rows[0] is folder:
                return self.capture_rows[1]
            rows = self._capture_rows(folder)
            self.capture_rows = (folder, rows)
            return rows

    def _capture_rows(self, folder):
        entries = [e for e in folder.files if e.name] if folder is not None else self.qc.captures()
        self.capture_entries = {e.key: e for e in entries}
        return [
            dict(
                capture=e.key,
                name=e.name,
                model=capture_model(e.version),
                category="Neural Capture",
                author=e.author,
                version=e.version,
                device=e.device,
                instrument=e.instrument,
                gain=e.gain,
                date=e.date_ms_since_epoch,
            )
            for e in entries
        ]

    def read_capture_layout(self, details=True):
        from pyquadcortex.client import pa

        q = self.qc
        folders = self.capture_folders or {}
        if q.CAPTURES_LIBRARY not in folders:
            raise ValueError("캡처 폴더 조회에 실패했습니다. 다시 시도하세요.")
        if not details:
            return capture_layout(list(folders.values()))
        entries = folders[q.CAPTURES_LIBRARY].files
        known = {e.key for e in entries}

        def membership(reader):
            try:
                items = reader()
            except TimeoutError:
                return None
            paths = {
                f.key
                for f in folders.values()
                if any(e.key in known for e in f.files)
            }
            names = {x.name for x in items if x.folder_key in paths}
            return [e.key for e in entries if e.name in names or e.key in names]

        try:
            p = q._read_state(pa.PinnedModelsMessage, lambda m: True, 2)
            pinned = list(p.captures)
        except TimeoutError:
            pinned = None
        return capture_layout(
            list(folders.values()),
            pinned,
            membership(lambda: q.recents(timeout=2).items),
            membership(lambda: q.favorites(timeout=2, attempts=1)),
        )

    def save(self, request):
        from pyquadcortex.client import pa
        from time import sleep

        q = self.qc
        def location():
            entry = next(iter(q.recents().items), None)
            if entry is None or entry.is_factory or not entry.folder_key.startswith("/media/p4/Presets/"):
                raise ValueError("현재 프리셋의 쓰기 가능한 저장 위치를 확인할 수 없습니다.")
            return entry.folder_key, entry.name

        folder, name = location()
        listing = self.slot_index.folders.get(folder)
        entries = listing if listing is not None else q.list_presets(folder)
        version = self.slot_index.versions.get(folder, 0)
        matches = [e for e in entries if e.name == name]
        if len(matches) != 1 or matches[0].is_readonly:
            raise ValueError("현재 프리셋의 저장 슬롯을 확인할 수 없습니다.")
        target = matches[0]
        # Validate the live revision immediately before writing, after any slow listing.
        state = self.snapshot()
        if (state["name"] != name or state["rev"] != request.get("rev")
                or state["scene"] != request.get("scene") or location() != (folder, name)):
            raise ValueError("저장 전에 프리셋이 변경되었습니다.")
        latest_list = self.slot_index.folders.get(folder)
        if latest_list is not listing or self.slot_index.versions.get(folder, 0) != version:
            latest = [e for e in (latest_list or ()) if e.name == name]
            if (len(latest) != 1 or latest[0].index != target.index or latest[0].is_readonly
                    or latest[0].instrument != target.instrument):
                raise ValueError("저장 전에 프리셋 슬롯이 변경되었습니다.")
        self.clear_edit_history()
        write = pa.FileMessage(type=0)
        write.folder.key = folder
        write.folder.is_factory = False
        write.folder.files.add(index=target.index, name=name, instrument=target.instrument)
        q._file_operation(write, timeout=.15)
        deadline = clock_seconds() + 4
        while q.preset_dirty() and clock_seconds() < deadline:
            sleep(.05)
        result = self.snapshot()
        if result["dirty"] or result["name"] != name:
            raise ValueError("본체에서 현재 프리셋 저장을 확인하지 못했습니다.")
        result["savedName"] = name
        return result

    def directory_edit(self, action, data):
        q = self.qc
        def valid_name(value):
            if not isinstance(value,str) or not value.strip() or value.strip() in (".","..") or any(ord(c)<32 or c in '/\\' for c in value):
                raise ValueError("Invalid name")
            return value.strip()
        if action == "setlist-create":
            name = valid_name(data.get("name"))
            if any(f["name"].casefold()==name.casefold() for f in self.directory_folders.values()):
                raise ValueError("Setlist already exists")
            key = q.create_setlist(name)
            self.read_preset_folder(key)
            return {"folder":key}
        key = data.get("folder")
        folder = self.directory_folders.get(key)
        if not folder or not folder["local"] or not key.startswith("/media/p4/Presets/") or key == str(self.api.Setlist.FACTORY).rstrip("/"):
            raise ValueError("Select a writable setlist")
        target = self.read_preset_folder(key)
        slot = integer(data,"slot",0,255)
        if action == "preset-delete":
            name = valid_name(data.get("name"))
            if not any(e["slot"]==slot and e["name"]==name for e in target["entries"]):
                raise ValueError("Preset slot changed")
            if sum(e["name"] == name for e in target["entries"]) != 1:
                raise ValueError("Multiple presets have this name in the setlist")
            q.delete_preset(key,name)
            remaining = q.wait_for_listing(key,until=lambda es: not any(e.index==slot and e.name for e in es),timeout=5)
            if any(e.index==slot and e.name for e in remaining):
                raise ValueError("Device did not confirm deletion")
        else:
            if slot not in target["emptySlots"]:
                raise ValueError("Select an empty slot")
            if action == "save-as":
                state = self.snapshot()
                if any(state[k]!=data.get(k) for k in ("identity","rev","scene")):
                    raise ValueError("Preset changed")
                name = valid_name(data.get("name"))
                actual = q.save_current_preset(key,slot,name,instrument=integer(data,"instrument",0,5),confirm=True)
            else:
                src = data.get("source",{})
                src_key = src.get("folder")
                if src_key not in self.directory_folders or not self.directory_folders[src_key]["local"]:
                    raise ValueError("Unknown source setlist")
                row = next((e for e in self.read_preset_folder(src_key)["entries"] if e["slot"]==src.get("slot") and e["name"]==src.get("name")),None)
                if row is None or q.preset_dirty():
                    raise ValueError("Save current edits and verify the source before copying")
                actual = q.copy_preset(src_key,row["slot"],key,slot,name=row["name"],instrument=row["instrument"])
            if not actual:
                raise ValueError("Device did not confirm the saved preset")
        self.slots_valid_until = 0
        self.clear_edit_history()
        return self.read_preset_folder(key)

    def read_device_identity(self):
        if self.device_name or clock_seconds() < self.identity_retry_at:
            return
        from plugin_sync import device_key
        self.identity_retry_at = clock_seconds() + 5
        try:
            version = self.qc.version(timeout=1)
        except TimeoutError:
            return
        if version.HasField("custom_name") or version.device_serial_number:
            self.device_name = version.custom_name.strip() or "Quad Cortex"
            self.device_key = device_key(version.device_serial_number)

    def library(self):
        self.read_device_identity()
        return dict(
            deviceName=self.device_name or "Quad Cortex",
            deviceKey=self.device_key,
            models=[
                dict(
                    model=m.id,
                    name=m.name,
                    category=m.category,
                    plugin=m.plugin_id or None,
                )
                for m in self.qc.catalog
                if not (m.hidden or m.internal or m.category_hidden or m.superseded)
            ],
            inputs={int(v): v.name for v in self.api.Input},
            outputs={int(v): v.name for v in self.api.Output},
        )

    def preset_folder(self, f):
        key = f.key.rstrip("/")
        factory = key == str(self.api.Setlist.FACTORY).rstrip("/")
        if f.is_plugin or not (factory or key.startswith("/media/p4/Presets/") or f.is_downloads or f.is_cloud):
            return None
        group = "Factory Presets" if factory else "Downloads" if f.is_downloads else "Cloud Presets" if f.is_cloud else f.name
        entries = [dict(slot=x.index,name=x.name,author=x.author,instrument=x.instrument,folder=key) for x in f.files if x.name]
        empty_slots = [x.index for x in f.files if x.HasField("index") and not x.name and 0 <= x.index < 256] if not (f.is_downloads or f.is_cloud) else []
        return dict(key=key, name=group, entries=entries, emptySlots=empty_slots,
                    local=factory or key.startswith("/media/p4/Presets/"))

    def read_preset_folder(self, key):
        from pyquadcortex.client import pa
        msg = pa.FileMessage(action=pa.MessageAction.READ, type=0)
        msg.folder.key = key
        reply = self.qc._t.await_broadcast(pa.FileMessage, lambda: self.qc._t.send(msg),
                    match=lambda m: m.type == 0 and m.folder.key.rstrip("/") == key, timeout=5)
        folder = self.preset_folder(reply.folder)
        if folder is None:
            raise ValueError("프리셋 폴더 정보를 확인할 수 없습니다.")
        self.directory_folders = {**self.directory_folders, key:folder}
        return folder

    def scan_directory(self, on_user_ready=None, initial=False):
        from pyquadcortex.client import pa

        transport = self.qc._t
        user_key = str(self.api.Setlist.USER).rstrip("/")
        inbox = SimpleQueue()
        class Inbox:
            append = staticmethod(inbox.put)
        entry = (pa.FileMessage, lambda m: bool(m.folder.key), Inbox())
        with transport._lock:
            transport._collectors.append(entry)
        folders = {}
        capture_folders = {}
        try:
            if initial:
                startup = self.startup_directory
                for kind, key in zip((0, 2), startup.keys):
                    cached = startup.folders.get(key) if clock_seconds()-startup.started_at < 15 else None
                    if cached is None:
                        startup.read_folder(kind, key)
                    else:
                        inbox.put(cached)
                        if kind == 0 and key not in self.slot_index.folders:
                            self.slot_index.append(cached)
                startup.detach()
                self.startup_directory = None
            else:
                transport.send(pa.FileMessage(action=pa.MessageAction.READ))
            deadline = clock_seconds() + 12
            while True:
                if initial and user_key in folders and self.qc.CAPTURES_LIBRARY in capture_folders:
                    break
                try:
                    message = inbox.get(timeout=max(0, deadline-clock_seconds()))
                except Empty:
                    break
                f = message.folder
                if not initial and user_key in folders and (f.is_plugin or message.type != 0):
                    self.groups_ready.set()
                if f.key == self.qc.CAPTURES_LIBRARY or f.parent_key or f.is_downloads:
                    previous = capture_folders.get(f.key)
                    if previous is None or len(f.files) >= len(previous.files):
                        capture_folders[f.key] = f
                        if self.capture_root is not None or f.key == self.qc.CAPTURES_LIBRARY:
                            self.capture_folders = dict(capture_folders)
                        if f.key == self.qc.CAPTURES_LIBRARY:
                            self.capture_root = f
                            self.capture_ready.set()
                if message.type != 0:
                    continue
                folder = self.preset_folder(f)
                if folder is None:
                    continue
                key = folder["key"]
                entries, empty_slots = folder["entries"], folder["emptySlots"]
                if key not in folders or len(entries)+len(empty_slots)>len(folders[key]["entries"])+len(folders[key]["emptySlots"]) or (on_user_ready and key == user_key and len(f.files)):
                    folders = dict(folders)
                    folders[key] = folder
                    self.directory_folders = folders
                    if key == user_key and len(f.files):
                        self.slots = {p["slot"]: p["name"] for p in entries}
                        self.slots_valid_until = clock_seconds() + 60
                        if on_user_ready:
                            on_user_ready()
                            on_user_ready = None
        finally:
            if not initial:
                self.groups_ready.set()
            self.capture_ready.set()
            with transport._lock:
                transport._collectors.remove(entry)
        if self.qc.CAPTURES_LIBRARY in capture_folders:
            self.capture_folders = capture_folders
        if user_key not in folders:
            raise ValueError("본체 세트리스트 응답이 지연되었습니다. 다시 열어 주세요.")
        return list(folders.values())

    def request(self, action, d):
        q, api = self.qc, self.api
        # All editor requests run on the same serial USB worker.
        if action != "live":
            self.live_poll = None
        if action in ("save-as","setlist-create","preset-copy","preset-delete"):
            return self.directory_edit(action,d)
        if action == "gig-hold":
            index = integer(d,"index",0,7)
            phase,owner = d.get("phase"),d.get("owner")
            if phase not in ("down","keep","up") or not isinstance(owner,str) or not 1 <= len(owner) <= 80:
                raise ValueError("Invalid footswitch press")
            if phase == "down" and (q.gig.state()["mode"] != d.get("mode") or str(q.read_current_preset().hash) != d.get("identity") or getattr(self,"audition",None)):
                raise ValueError("Footswitch target changed")
            q.gig.footswitch(q._t,index,owner,phase)
            return {}
        if action in ("gig-mode", "gig-config", "gig-cycle", "gig-press"):
            from pyquadcortex.client import pa
            state = q.gig.state()
            if state["mode"] is None or not state["cycle"]:
                q._t.request(pa.ModeMessage(action=pa.MessageAction.READ), timeout=1)
                state = q.gig.state()
            current, cycle = state["mode"], state["cycle"]
            if action == "gig-mode":
                return state
            if action=="gig-config":
                if cycle!=d.get("previous"):
                    raise ValueError("Mode cycle changed")
                slots=d.get("cycle")
                if not isinstance(slots,list) or not all(type(n) is int and 0<=n<=8 for n in slots):
                    raise ValueError("Invalid mode cycle")
                q.set_mode_cycle(slots)
                from time import sleep
                q._t.request(pa.ModeMessage(action=pa.MessageAction.READ),timeout=1)
                deadline = clock_seconds() + 1
                while q.gig.state()["cycle"] != slots and clock_seconds() < deadline:
                    sleep(.02)
                if q.gig.state()["cycle"] != slots:
                    raise ValueError("Mode configuration was not confirmed")
                return q.gig.state()
            if current != d.get("mode"):
                raise ValueError("Footswitch mode changed")
            if action == "gig-cycle":
                if current not in cycle:
                    raise ValueError("Unknown footswitch mode")
                target = cycle[(cycle.index(current)+1) % len(cycle)]
                q._t.request(pa.ModeMessage(action=pa.MessageAction.UPDATE, mode=target),timeout=1)
                return q.gig.state()
            index = integer(d, "index", 0, 7)
            if str(q.read_current_preset().hash) != d.get("identity"):
                raise ValueError("Preset changed")
            for pressed in (True, False):
                q._t.send(pa.GigViewButtonMessage(action=pa.MessageAction.UPDATE, button_index=index, pressed=pressed))
            return self.snapshot()
        if action == "gig-visible":
            if type(d.get("shown")) is not bool:
                raise ValueError("Invalid Gig View state")
            from pyquadcortex.client import pa
            q._t.request(pa.ShowGigViewMessage(action=pa.MessageAction.UPDATE,show=d["shown"]),timeout=1)
            return {}
        if action in ("device-settings", "device-set"):
            from device_settings import device_settings
            return device_settings(q, action, d)
        if action in ("io-settings", "io-set"):
            from io_settings import io_request
            return io_request(q, action, d)
        if action in ("toolbar", "master-volume", "master-state"):
            from pyquadcortex.client import pa
            from time import monotonic, sleep
            def volume_state():
                msg = q.master_volume(timeout=.7)
                return dict(volume=msg.volume, engaged=msg.engaged if msg.HasField("engaged") else None)

            if action == "master-state":
                return volume_state()
            if action == "master-volume":
                target = d.get("value")
                if type(target) not in (int, float) or not 0 <= target <= 1:
                    raise ValueError("Invalid master volume")
                q.set_master_volume(target)
                deadline = monotonic() + .9
                while True:
                    actual = volume_state()
                    if abs(actual["volume"] - target) <= .005:
                        return actual
                    if monotonic() >= deadline:
                        raise ValueError("본체에서 마스터 볼륨 변경을 확인하지 못했습니다.")
                    sleep(.045)
            frames = self.read_history_frames()
            rev = revision(self.grid) if self.grid else None
            return dict(**volume_state(),
                        **{a:self.history_available(a, rev, frames) for a in ("undo","redo")})
        if action in ("cpu", "tuner", "global-tempo", "set-tempo"):
            return utility_request(self, action, d)
        if action == "live":
            startup = self.startup_directory
            if (self.grid is None and startup and startup.preset_ready.wait(1.5)
                    and clock_seconds()-startup.preset_at < 2.5):
                first = self.snapshot(startup.preset)
                if first["dirty"]:
                    return self.snapshot()  # Include edits made after the handshake push.
                return first
            if self.grid is not None:
                self.read_device_identity()
            cached = getattr(self, "live_poll", None)
            if d.get("known") and cached and clock_seconds() - cached[0] < .12:
                state = cached[1]
            else:
                state = self.snapshot()
                self.live_poll = (clock_seconds(), state)
            if d.get("known") == state["rev"]:
                return dict(unchanged=True, deviceName=self.device_name, scene=state["scene"], dirty=state["dirty"])
            return state
        if action == "capture-layout":
            return self.read_capture_layout()
        if action == "captures":
            return self.captures()
        if action == "library":
            return self.library()
        if action == "preset-directory":
            return self.scan_directory()
        if action == "presets":
            if clock_seconds() >= self.slots_valid_until:
                self.slots = {x.index: x.name for x in q.list_presets()}
                self.slots_valid_until = clock_seconds() + 60
            return [dict(slot=i, name=n) for i, n in self.slots.items()]
        if action == "scene":
            target = integer(d, "target", 0, 7)
            if "identity" in d and str(q.read_current_preset().hash) != d["identity"]:
                raise ValueError("씬 전환 전에 프리셋이 바뀌었습니다.")
            q.switch_scene(target)
            scene = int(q.active_scene())
            if scene != target:
                raise ValueError("Scene change was not confirmed")
            return dict(scene=scene)
        if action == "save":
            return self.save(d)
        state = self.snapshot()
        if state["rev"] != d.get("rev") or state["scene"] != d.get("scene"):
            raise ValueError("본체 상태가 변경되었습니다. 다시 읽은 뒤 시도하세요.")
        if action in ("undo", "redo"):
            from time import sleep, monotonic
            from pyquadcortex.client import pa
            previous_frames = self.read_history_frames()
            if not self.history_available(action, state["rev"], previous_frames):
                raise ValueError("현재 프리셋에서 되돌릴 편집 기록이 없습니다.")

            q._t.send(
                pa.UndoRedoMessage(action=pa.MessageAction.UPDATE, **{action: True})
            )
            until = monotonic() + .7
            while True:
                current = self.read_history_frames()
                if current != previous_frames:
                    break
                if monotonic() >= until:
                    raise ValueError("본체에서 편집 기록 변경을 확인하지 못했습니다.")
                sleep(.035)
        elif action == "recall":
            slot = integer(d, "slot", 0, 255)
            folder = d.get("folder", api.Setlist.USER)
            slots = self.slots
            if "folder" in d:
                listing = getattr(self,"directory_folders",{}).get(folder)
                if not listing or not listing["local"]:
                    raise ValueError("본체 세트리스트를 다시 열어 주세요.")
                slots = {x["slot"]:x["name"] for x in listing["entries"]}
            empty = d.get("empty") is True
            if empty:
                if "folder" not in d or slot not in listing["emptySlots"] or slot in slots:
                    raise ValueError("Preset slot changed")
            elif slot not in slots or slots[slot] != d.get("name"):
                raise ValueError("Preset slot changed")
            if state["dirty"] and not d.get("discard"):
                raise ValueError("Unsaved changes")
            self.clear_edit_history()
            path = api.Setlist.FACTORY if folder==str(api.Setlist.FACTORY).rstrip("/") else folder
            # Use the reply correlated with this recall. An immediate grid read
            # can still return the previous preset while the hardware switches.
            result = self.snapshot(q.read_preset(path, slot))
            if not empty and result["name"] != d["name"]:
                raise ValueError("요청한 프리셋과 본체 응답이 다릅니다.")
            return result
        else:
            try:
                before_frames = self.read_history_frames()
            except TimeoutError:
                before_frames = None
            self.edit(state, action, d)
        result = self.snapshot()
        if action in ("move", "delete"):
            from time import sleep
            target = (d["toRow"], d["toCol"]) if action == "move" else (d["row"], d["col"])
            expected = next(b["model"] for b in state["blocks"] if (b["row"], b["col"]) == (d["row"], d["col"])) if action == "move" else None
            deadline = clock_seconds() + 1
            while result["identity"] == state["identity"] and result["scene"] == state["scene"]:
                actual = next((b["model"] for b in result["blocks"] if (b["row"], b["col"]) == target), None)
                if actual == expected or clock_seconds() >= deadline:
                    break
                sleep(.05)
                result = self.snapshot()
        if action in ("undo", "redo"):
            stack = self.edit_history[action]
            expected = stack[-1][0 if action == "undo" else 1] if stack else None
            deadline = monotonic() + .8
            while (expected and result["rev"] != expected and result["identity"] == state["identity"]
                   and monotonic() < deadline):
                sleep(.04)
                result = self.snapshot()
            if not expected or result["rev"] != expected:
                self.clear_edit_history()
                raise ValueError("편집 기록이 변경되어 현재 프리셋 상태를 다시 읽었습니다.")
            self.edit_history["redo" if action=="undo" else "undo"].append(stack.pop())
            self.history_frames = self.read_history_frames()
        if action in (
            "scene-style", "scene-transfer", "expression", "expression-bypass", "stomp", "momentary",
            "place","model-version",
            "delete",
            "move",
            "assign",
            "edit",
            "bypass", "bypass-assign", "mute-mode", "ir-select", "block-apply", "block-reset", "block-native-preset",
            "input",
            "output",
            "route-edit",
            "route-assign",
            "lane-mute",
            "split",
        ):
            verify_edit(action, d, state, result)
            try:
                after_frames = self.read_history_frames()
            except TimeoutError:
                after_frames = None
            if self.history_frames != before_frames or (self.edit_history["undo"] and
                    self.edit_history["undo"][-1][1] != state["rev"]):
                self.clear_edit_history()
            if state["rev"] != result["rev"]:
                # A full native stack can have the same type codes before and after
                # a parameter write. Only accept that case for a known grid edit.
                if (before_frames is None or not after_frames or not after_frames[0] or
                        (before_frames == after_frames and (len(after_frames[0]) < 20 or after_frames[0][-1] != 0))):
                    self.clear_edit_history()
                else:
                    self.edit_history["undo"].append((state["rev"],result["rev"]))
                    self.edit_history["undo"] = self.edit_history["undo"][-len(after_frames[0]):]
                    self.edit_history["redo"].clear()
                    self.history_frames = after_frames
        return result

    def edit(self, state, action, d):
        q, api = self.qc, self.api
        if action in ("scene-style", "scene-transfer"):
            if state["identity"] != d.get("identity"):
                raise ValueError("Preset changed")
            source, value, option = scene_change(action, d)
            if action == "scene-transfer":
                q.copy_scene(source, value, swap=option)
            else:
                if value is not None:
                    q.set_scene_label(source, value.strip() or None)
                if option is not None:
                    q.set_scene_color(source, 0xff000000 | int(option[1:], 16))
            return
        row = integer(d, "row", 0, 3)
        if action in ("input", "output"):
            ports = api.Input if action == "input" else api.Output
            port = ports(d["value"])
            (q.set_chain_input if action == "input" else q.set_chain_output)(
                row, int(port)
            )
            return
        if action in ("route-edit","route-assign"):
            part = d.get("part")
            controls = state["lanes"][row]["controls"].get(part, [])
            param = next((p for p in controls if p["index"] == d.get("index")), None)
            value = d.get("value")
            if not param:
                raise ValueError("Invalid routing parameter")
            if action == "route-assign":
                field,mid,_ = ROUTE_MODELS[part]
                enabled = not param["assigned"]
                if part == "start":
                    q._t.send(q._combined_splitter_message(row,param["index"],scene_mode=enabled))
                else:
                    q._sub_param_scene_mode(field,mid,row,param["index"],enabled)
                return
            if type(value) not in (int, float) or not 0 <= value <= 1:
                raise ValueError("Invalid routing parameter")
            getattr(q, ROUTE_MODELS[part][2])(row, param["index"], value=value)
            return
        if action == "lane-mute":
            if type(d.get("mute")) != bool or not state["lanes"][row]["mute"]:
                raise ValueError("Invalid lane mute")
            q.set_lane_output(row, "MUTE", value=float(d["mute"]))
            return
        if action == "split":
            if row not in (0, 2):
                raise ValueError("Invalid split lane")
            start = integer(d, "start", -1, 7)
            end = integer(d, "end", -1, 7)
            if start == end == -1:
                q.clear_split(row)
            elif end == -1 or end >= start:
                q.set_split(row, start, end)
            else:
                raise ValueError("Merge precedes split")
            return
        col = integer(d, "col", 0, 7)
        block = next(
            (b for b in state["blocks"] if (b["row"], b["col"]) == (row, col)), None
        )
        if action=="model-version":
            choices=self.versions.get(block["model"],[]) if block else []
            choice=next((v for v in choices if v["id"]==d.get("model")),None)
            if not choice or choice["id"]==block["model"]:raise ValueError("Choose another version of this model")
            q.set_block(row,col,q.catalog.get(choice["id"]))
            return
        if action == "place":
            model = q.catalog.get(d["model"])
            if not model or model.hidden or model.internal or model.category_hidden:
                raise ValueError("Unknown model")
            if model.id in (14000, 14001) and not d.get("capture"):
                raise ValueError("Select a capture from the device library.")
            if d.get("capture"):
                if not self.capture_entries:
                    self.captures()
                entry = self.capture_entries.get(d["capture"])
                if not entry or model.id not in (14000, 14001):
                    raise ValueError("Capture library changed")
                d["model"] = capture_model(entry.version)
                place_capture(q, row, col, entry, d["model"], state["identity"])
            else:
                q.set_block(row, col, model)
            return
        if action in ("block-native-preset","block-reset"):
            if not block:raise ValueError("Empty slot")
            item=d.get("item") if action=="block-native-preset" else next((x for x in model_preset_list(q,block["model"]) if x.is_default),None)
            if item is not None:
                load_model_preset(q,row,col,item)
                return
        if action in ("block-apply","block-reset"):
            from pyquadcortex.client import preset
            message=preset.BinaryPreset()
            target=message.chains.add(row=row).models.add(column=col)
            if action=="block-apply":
                target.CopyFrom(d["record"])
                target.column=col
                for i,parameter in enumerate(target.params):
                    parameter.index=i
            else:
                if not block:raise ValueError("Empty slot")
                current=q.read_current_preset()
                saved=current.chains[row].models[col]
                if str(current.hash)!=state["identity"] or saved.hash!=block["model"]:
                    raise ValueError("The selected block changed")
                target.hash=saved.hash
                # Keep the capture/IR identity and the independent mute/bypass preference.
                for i,parameter in enumerate(saved.params):
                    if i==block.get("muteIndex") or any(v.HasField("string_value") for v in parameter.param_values):
                        copy=target.params.add()
                        copy.CopyFrom(parameter)
                        copy.index=i
            q.write_preset(message)
            if action=="block-apply" and "copiedBypass" in d:
                from pyquadcortex.client import bypass_state
                wanted=d["copiedBypass"]
                actual=bypass_state(q.read_current_preset(),row,col)
                if actual.scene_mode!=wanted.scene_mode:
                    q.set_param_scene_mode(row,col,len(target.params),wanted.scene_mode)
                    actual=bypass_state(q.read_current_preset(),row,col)
                    if actual.scene_mode!=wanted.scene_mode:
                        raise ValueError("Device did not confirm the copied scene assignment")
                active=state["scene"]
                scenes=range(8) if wanted.scene_mode else (active,)
                switched=False
                try:
                    for scene in scenes:
                        if actual.scenes[scene]!=wanted.scenes[scene]:
                            if wanted.scene_mode:
                                switched=True
                                q.switch_scene(scene)
                            q.set_bypass(row,col,wanted.scenes[scene])
                finally:
                    if switched:q.switch_scene(active)
                if bypass_state(q.read_current_preset(),row,col)!=wanted:
                    raise ValueError("Device did not confirm the copied bypass state")
            return
        if not block:
            raise ValueError("Empty slot")
        if action == "move":
            from time import sleep
            target = integer(d, "toRow", 0, 3), integer(d, "toCol", 0, 7)
            steps = block_move_steps(state["blocks"], (row, col), target, d.get("side"))
            current = state
            for origin, destination in steps:
                cells = {(b["row"], b["col"]): b for b in current["blocks"]}
                if destination in cells or origin not in cells:
                    raise ValueError("Grid changed during insertion")
                moved = cells[origin]
                q.move_block(*origin, *destination)
                deadline = clock_seconds() + 1
                while True:
                    current = self.snapshot()
                    if (current["identity"], current["scene"]) != (state["identity"], state["scene"]):
                        raise ValueError("Preset or scene changed during insertion")
                    cells = {(b["row"], b["col"]): b for b in current["blocks"]}
                    placed = cells.get(destination)
                    if origin not in cells and placed and all(
                            placed.get(key) == moved.get(key) for key in ("model", "capture")):
                        break
                    if clock_seconds() >= deadline:
                        raise ValueError("Device did not confirm the block move")
                    sleep(.05)
        elif action == "delete":
            q.remove_block(row, col)
        elif action == "ir-select":
            slots = block.get("irSlots")
            if not slots:
                raise ValueError("Select an IR Loader")
            slot = integer(d, "slot", 0, len(slots)-1)
            key = d.get("key")
            if key == "":
                q.set_param(row, col, param_index=2+8*slot, text="")
                q.set_param(row, col, param_index=22+slot, text="")
            else:
                entry = self.ir_entries.get(key)
                if not entry:
                    raise ValueError("Open the IR library again")
                q.set_ir(row, col, entry, slot=slot, model=None)
        elif action == "mute-mode":
            if block["model"]==27000 or block.get("muteIndex") is None or type(d.get("value")) is not bool:
                raise ValueError("No mute mode on this block")
            q.set_param(row,col,param_index=block["muteIndex"],value=float(d["value"]))
        elif action == "bypass-assign":
            # The power control follows the stored model parameters on the wire.
            # Its assignment is read back from the separate bypass table.
            q.set_param_scene_mode(row, col, block["bypassSceneIndex"], not block["bypassAssigned"])
        elif action == "bypass":
            if block["model"] == 27000:
                raise ValueError("Looper X has no block power switch")
            q.set_bypass(row, col, not block["bypass"][state["scene"]])
        elif action == "expression-bypass":
            pedal = integer(d, "pedal", 0, 2)
            mode = integer(d, "mode", 0, 2)
            delay = integer(d, "delay", 0, 5000)
            if type(d.get("invert")) != bool or type(d.get("latch")) != bool:
                raise ValueError("Invalid expression bypass settings")
            q.set_expression_bypass(row,col,pedal,mode,d["invert"],delay,d["latch"])
        elif action == "stomp":
            switch = integer(d, "switch", -1, 7)
            if d.get("secondary"):
                if not block.get("secondaryFunction") or (switch>=0 and switch==block["stomp"]):
                    raise ValueError("Choose a separate footswitch for the secondary function")
                from pyquadcortex.client import pa
                for operation in ([pa.MessageAction.DELETE] if switch==-1 else [pa.MessageAction.DELETE,pa.MessageAction.UPDATE]):
                    msg=pa.GridMessage(action=operation)
                    assignment=msg.preset.stomp_mode_assignments.add(row=row,column=col)
                    assignment.MergeFromString(bytes((0x20,1)))
                    if operation==pa.MessageAction.UPDATE:
                        assignment.stomp_index=switch
                    q._t.send(msg)
            elif switch>=0 and switch==block.get("secondaryStomp"):
                raise ValueError("Choose a separate bypass footswitch")
            elif switch == -1:
                q.clear_stomp_assignment(row, col)
            else:
                q.set_stomp_assignment(row, col, switch)
        elif action == "momentary":
            if block["model"]==27000 and d.get("value") is True:
                raise ValueError("Looper X does not accept momentary block bypass")
            switch = block["stomp"]
            if switch is None or sum(b["stomp"] == switch for b in state["blocks"]) != 1 or type(d.get("value")) != bool:
                raise ValueError("Footswitch mode unavailable")
            q.set_stomp_momentary(switch, d["value"])
        elif action == "expression":
            pedal = integer(d, "pedal", 0, 2)
            p = next((p for p in block["params"] if p["index"] == d.get("index") and "expression" in p and p["type"] != "grMeter" and p.get("expressionAllowed", True)), None)
            if not p:
                raise ValueError("Unknown expression parameter")
            limits = [d.get(k, p[k] if p["expression"] else default)
                      for k, default in (("expressionMin", 0), ("expressionMax", 1))]
            if any(type(x) not in (int, float) or not 0 <= x <= 1 for x in limits):
                raise ValueError("Invalid expression range")
            q.set_expression(row, col, p["index"], pedal, *limits)
        elif action in ("edit", "assign"):
            param = next(
                (p for p in block["params"] if p["index"] == d.get("index")), None
            )
            if not param or param["type"] == "grMeter":
                raise ValueError("Unknown or read-only parameter")
            if action == "assign":
                q.set_param_scene_mode(row, col, param["index"], not param["assigned"])
            else:
                value = d.get("value")
                if type(value) not in (int, float) or not 0 <= value <= 1:
                    raise ValueError("Invalid value")
                if "textOptions" in param:
                    options = param["textOptions"]
                    q.set_param(row, col, param_index=param["index"], text=options[round(value*(len(options)-1))])
                else:
                    q.set_param(row, col, param_index=param["index"], value=value)
        else:
            raise ValueError("Unknown action")


def verify_edit(action, data, before, after):
    """A completed HID write alone cannot confirm that the device accepted it."""
    if action in ("scene-style", "scene-transfer"):
        src, value, option = scene_change(action, data)
        ok = before["identity"] == after["identity"]
        if action == "scene-style":
            meta = after["sceneInfo"][src]
            ok &= (value is None or meta["label"] == value.strip()) and (option is None or meta["color"] == option)
        else:
            def contents(grid, i):
                return [grid["sceneInfo"][i], *(v[i] for v in scene_values(grid))]
            ok &= contents(after, value) == contents(before, src)
            if option:
                ok &= contents(after, src) == contents(before, value)
        if not ok:
            raise ValueError("본체에서 씬 변경 결과를 확인하지 못했습니다.")
        return
    row, col = data["row"], data.get("col")

    def cell(state, r, c):
        return next(
            (b for b in state["blocks"] if b["row"] == r and b["col"] == c), None
        )

    previous, current = cell(before, row, col), cell(after, row, col)
    success = False
    if before["identity"] != after["identity"] or before["scene"] != after["scene"]:
        raise ValueError("편집 중 프리셋 또는 씬이 바뀌었습니다.")
    if action in ("input", "output"):
        success = after["lanes"][row][action] == data["value"]
    elif action in ("route-edit","route-assign"):
        param = next(p for p in after["lanes"][row]["controls"][data["part"]] if p["index"] == data["index"])
        actual = param["values"][after["scene"] if param["assigned"] else 0]
        if action == "route-assign":
            old = next(p for p in before["lanes"][row]["controls"][data["part"]] if p["index"] == data["index"])
            success = old["assigned"] != param["assigned"]
        else:
            success = actual is not None and abs(actual - data["value"]) < .002
    elif action == "lane-mute":
        flags = after["lanes"][row]["mute"]
        success = bool(flags) and flags[after["scene"] if len(flags) > 1 else 0] == data["mute"]
    elif action == "split":
        split = next((s for s in after["splits"] if s["row"] == row), None)
        success = (
            split is None
            if data["start"] == data["end"] == -1
            else split == dict(row=row, start=data["start"], end=data["end"])
        )
    elif action == "move":
        dest = cell(after, data["toRow"], data["toCol"])
        success = dest and dest["model"] == previous["model"]
    elif action in ("place","model-version"):
        success = (
            current
            and current["model"] == data["model"]
            and (not data.get("capture") or current["capture"] == data["capture"])
        )
    elif action == "delete":
        success = current is None
    elif action == "ir-select" and current:
        slot = current["irSlots"][data["slot"]]
        success = slot["key"] == data["key"] and slot["name"] == data["name"]
    elif action in ("block-reset","block-native-preset"):
        success = current and previous and current["model"]==previous["model"] and current["capture"]==previous["capture"]
    elif action == "block-apply":
        record=data["record"]
        success=current and current["model"]==record.hash
        if success:
            for p in current["params"]:
                if p["type"]=="grMeter" or p.get("textOptions"):continue
                source=record.params[p["index"]]
                values=[v.float_value for v in source.param_values if v.HasField("float_value")]
                if values and (len(values)!=len(p["values"]) or any(b is None or abs(a-b)>.001 for a,b in zip(values,p["values"])) or p["assigned"]!=source.scene_mode):
                    success=False
                    break
    elif action == "mute-mode" and current:
        success = current["muteBypass"] == data["value"]
    elif action == "bypass-assign" and current:
        if current["bypassAssigned"] == previous["bypassAssigned"]:
            raise ValueError("본체에서 블록의 씬 할당 변경을 확인하지 못했습니다.")
        success = True
    elif action == "bypass" and current:
        scene = after["scene"]
        success = current["bypass"][scene] != previous["bypass"][scene]
    elif current and action == "expression-bypass":
        success = all(data[k] == v for k,v in current["expressionBypass"].items())
    elif current and action == "expression":
        p = next(p for p in current["params"] if p["index"] == data["index"])
        success = p["expression"] == data["pedal"] and all(
            abs(p[k] - data[k]) < .002 for k in ("expressionMin","expressionMax") if k in data)
    elif current and action == "stomp":
        key,other=("secondaryStomp","stomp") if data.get("secondary") else ("stomp","secondaryStomp")
        success = current.get(key)==(None if data["switch"]==-1 else data["switch"]) and current.get(other)==previous.get(other)
    elif current and action == "momentary":
        success = current["momentary"] == data["value"]
    elif current and action in ("edit", "assign"):
        param = next(p for p in current["params"] if p["index"] == data["index"])
        if action == "assign":
            old = next(p for p in previous["params"] if p["index"] == data["index"])
            success = param["assigned"] != old["assigned"]
        else:
            value = param["values"][after["scene"] if param["assigned"] else 0]
            if param.get("textOptions") and value is not None:
                old = next(p for p in previous["params"] if p["index"] == data["index"])
                wanted = old["textOptions"][round(data["value"]*(len(old["textOptions"])-1))]
                success = param["textOptions"][round(value*(len(param["textOptions"])-1))] == wanted
            else:
                success = value is not None and abs(value - data["value"]) < 0.002
    if not success:
        raise ValueError("편집 요청과 본체에서 다시 읽은 결과가 다릅니다.")
def model_preset_message():
    """CorOS 4.1 message 71, absent from pyquadcortex 0.40's registry."""
    from pyquadcortex import registry
    from pyquadcortex.client import preset
    from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
    if 71 in registry._BY_TYPE:
        return registry.class_for(71)
    file=descriptor_pb2.FileDescriptorProto(name="cortex_remote_model_preset.proto",
        package="cortex_remote",syntax="proto2",dependency=[preset.DESCRIPTOR.name])
    def message(name,fields):
        msg=file.message_type.add(name=name)
        for number,(key,kind,*target) in enumerate(fields,1):
            f=msg.field.add(name=key,number=number,type=kind,label=3 if key=="presets" else 1)
            if target:f.type_name=target[0]
    message("ID",[("value",9),("is_factory",8),("hash",13)])
    message("Item",[("id",11,".cortex_remote.ID"),("name",9),("is_default",8),("model",11,".Model")])
    message("ModelPresetMessage",[("action",5),("request_id",4),("presets",11,".cortex_remote.Item"),
        ("create_from_row",5),("create_from_column",5),("create_from_hash",5),("loaded_row",5),("loaded_column",5),
        ("loaded_hash",5),("loaded_capture_version",5),("loaded_preset_id",11,".cortex_remote.ID")])
    extra=file.message_type.add(name="GridFields")
    extra.field.add(name="model_preset_to_load",number=5,type=11,type_name=".cortex_remote.ID",label=1)
    descriptor=descriptor_pool.Default().Add(file).message_types_by_name["ModelPresetMessage"]
    cls=message_factory.GetMessageClass(descriptor)
    registry._TYPE_BY_CLASS[cls]=71
    registry._BY_TYPE[71]=cls
    return cls


def model_preset_list(q,model):
    from pyquadcortex.client import pa
    msg=model_preset_message()(action=pa.MessageAction.READ)
    reply=q._t.request(msg,5)
    return [item for item in reply.presets if item.id.hash==model]


def loaded_model_preset(q,row,col,model):
    from pyquadcortex.client import pa
    msg=model_preset_message()(action=pa.MessageAction.READ,loaded_row=row,loaded_column=col,loaded_hash=model)
    return q._t.request(msg,3).loaded_preset_id


def load_model_preset(q,row,col,item):
    from pyquadcortex.client import pa
    from google.protobuf import descriptor_pool,message_factory
    msg=pa.GridMessage(action=pa.MessageAction.UPDATE)
    if "model_preset_to_load" in msg.DESCRIPTOR.fields_by_name:
        msg.model_preset_to_load.ParseFromString(item.id.SerializeToString())
    else:
        fields=message_factory.GetMessageClass(descriptor_pool.Default().FindMessageTypeByName("cortex_remote.GridFields"))()
        fields.model_preset_to_load.ParseFromString(item.id.SerializeToString())
        msg.MergeFromString(fields.SerializeToString())
    msg.preset.chains.add(row=row).models.add(column=col,hash=item.id.hash)
    q._t.send(msg)
    if loaded_model_preset(q,row,col,item.id.hash)!=item.id:
        raise ValueError("The device did not confirm the selected virtual device preset")
