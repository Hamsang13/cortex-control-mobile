"""In-memory editor for running the web interface without a USB device."""

from copy import deepcopy
from editor import revision, scene_change, scene_values

MODELS = [
    (27000, "Looper X", "Looper"),
    (1, "Optical Comp", "Compressor"),
    (2, "Studio Amp", "Amp"),
    (3, "Tape Echo", "Delay"),
    (4, "Room Reverb", "Reverb"),
    (5, "2×12 Demo Cab", "Cabsim Guitar (M)"),
]


def cabinet_params():
    params = []

    def add(name, value, kind="float", minimum=0, maximum=10, unit="", **extra):
        params.append(dict(index=len(params), name=name, type=kind, min=minimum, max=maximum,
                           unit=unit, normalized=False, assigned=False, values=[value]*8,
                           options=[], steps=2 if kind=="switch" else None) | extra)

    mics = ["Ribbon 160", "Ribbon 10", "Dynamic 57", "Dynamic 421", "Condenser 414", "Condenser 184"]
    for mic in range(2):
        prefix = f"MIC {mic+1}"
        add(prefix+" · BYPASS", 0, "switch")
        add(prefix, .4 if mic==0 else 0, "comboBox", options=mics, textOptions=mics, steps=len(mics))
        add(prefix+" · LEVEL", .5, minimum=-40, maximum=6, unit="dB", exponent=1/4.9594844)
        add(prefix+" · PAN", .5)
        add(prefix+" · DISTANCE", 0)
        add(prefix+" · POSITION", .4)
        add(prefix+" · PHI", 0, "switch")
        add(prefix+" · GRID MODE", 1, "switch")
    add("HPF", 0, minimum=20, maximum=500, unit="Hz", exponent=10/3)
    add("LPF", 1, minimum=500, maximum=20000, unit="Hz", exponent=10/3)
    add("OUTPUT VOLUME", .5595, minimum=-96, maximum=12, unit="dB", exponent=.20284)
    return params


def looper_params():
    levels = ("float", -60, 0, "dB", [], 0.2630333)
    filters = ("float", 20, 20000, "Hz", [], None)
    def choice(kind, options):
        return (kind, 0, len(options)-1, "", options, 1)
    toggle = choice("switch", ["Momentary", "Toggle"])
    specs = [
        ("PLAYBACK LEVEL", 1, levels), ("OVERDUB LEVEL", 1, levels),
        ("HIGH PASS", 0, filters), ("LOW PASS", 1, filters),
        ("THRESHOLD", 0.13814111, ("float", -60, 0, "dB", [], 0.555000555)),
        ("RECORD MODE", 1, toggle), ("OVERDUB MODE", 1, toggle),
        ("DUPLICATE MODE", 1, choice("switch", ["Free", "Sync"])), ("PUNCH MODE", 1, toggle),
        ("ROUTING MODE", 0, choice("rotarySwitch", "Grid|In 1|In 2|Ret 1|Ret 2|In 1/2|Ret 1/2|Out1|Out2|Out3|Out4|Out1/2|Out3/4|Multi".split("|"))),
        ("QUANTIZE", 0, choice("rotarySwitch", ["OFF", "1 Beat"] + [f"{n} Beats" for n in [2,3,4,5,6,7,8,16]])),
        ("MIDI CLOCK START", 0, choice("switch", ["OFF", "ON"])),
        ("PRE ROLL", 0, choice("rotarySwitch", ["OFF", "1 BAR", "2 BARS", "4 BARS"])),
        ("METRONOME MUTE", 0, choice("toggleButton", ["MUTE", "UNMUTE"])),
        ("REC. LENGTH", 0, choice("rotarySwitch", ["OFF", "1 BAR"] + [f"{n} BARS" for n in range(2,33)])),
    ]
    return [dict(index=i, pos=i, name=name, values=[value]*8, assigned=False, type=kind,
                 min=low, max=high, unit=unit, exponent=exp, options=opts, steps=len(opts) or None,
                 normalized=unit=="Hz", integer=unit=="Hz")
            for i,(name,value,(kind,low,high,unit,opts,exp)) in enumerate(specs,8)]


def block(row, col, model):
    _, name, category = next(m for m in MODELS if m[0] == model)
    names = {
        1: ["LEVEL"],
        2: ["GAIN", "BASS", "MID", "TREBLE"],
        3: ["MIX", "FEEDBACK"],
        4: ["MIX"],
        5: [],
        27000: [],
    }[model]
    return dict(
        row=row,
        col=col,
        model=model,
        name=name,
        category=category,
        bypassAssigned=False,
        bypass=[False] * 8,
        params=cabinet_params() if model == 5 else looper_params() if model == 27000 else [
            dict(
                name=n,
                index=i,
                min=0,
                max=100,
                unit="%",
                normalized=False,
                values=[0.5] * 8,
                options=[],
                steps=None,
                assigned=False,
            )
            for i, n in enumerate(names)
        ],
    )


def demo_route_controls(row):
    def make(names, defaults):
        result = []
        for i, (name, v) in enumerate(zip(names, defaults)):
            options = {"TYPE": ["Balance", "A/B", "Crossover"], "STEREO": ["Normal", "Split"],
                       "MODE": ["Regular", "Invert"]}.get(name, [])
            switch = bool(options) or name in ("MUTE","SOLO","BYPASS","PHASE")
            result.append(dict(index=i,name=name,type="switch" if switch else "float",values=[v]*8,
                               assigned=False, min=0,max=100,unit="%",normalized=True,
                               options=options,steps=(len(options) or 2) if switch else None))
        return result
    controls = {"input":make(["NOISE REDUCTION","BYPASS","INPUT GAIN"],[.3,0,.5]),
                "output":make(["VOLUME","PAN","MUTE","SOLO"],[.77,.5,0,0])}
    if row in (0,2):
        controls["start"]=make(["TYPE","STEREO","BALANCE","LEVEL TO A","LEVEL TO B","FREQUENCY","MODE"],
                               [0,0,.5,.77,.77,.5,0])
        controls["end"]=make(["LEVEL A","PAN A","LEVEL B","PAN B","PHASE","MIXER LEVEL"],
                             [.77,.5,.77,.5,0,.77])
    return controls


def demo_io():
    from io_settings import io_defaults
    return {**io_defaults(), "in_port.1.plugged":True}


class Demo:
    def __init__(self):
        self.io = demo_io()
        self.global_tempo = [0.4,0,1,.613137,0,.5,.1,0,0,0]
        self.grid = dict(
            tempo=[[v] for v in self.global_tempo],
            sceneInfo=[dict(label="", color=c) for c in ("#ff2727","#0a74e0","#ffd236","#ff02c2","#45f862","#ff7000","#6954ff","#00ffdd")],
            name="Demo · Clean",
            identity="demo-0",
            lanes=[dict(input=1, output=19, mute=[False], controls=demo_route_controls(row)) for row in range(4)],
            blocks=[block(0, 0, 1), block(0, 2, 2), block(0, 4, 3), block(0, 6, 5), block(1, 6, 27000)],
            splits=[],
        )
        self.blank = dict(deepcopy(self.grid), blocks=[], name="Empty")
        self.current_slot = 0
        self.saved = {
            0: deepcopy(self.grid),
            1: dict(deepcopy(self.grid), name="Demo · Drive", identity="demo-1"),
        }
        self.scene = 0
        self.current_folder = "demo"
        self.setlists = {"demo": ("My Presets", self.saved)}
        self.volume = .5
        self.knob_volume = self.volume
        self.tuner_mute = False
        self.dirty = False
        self.undo = []
        self.redo = []

    def request(self, a, d):
        g = self.grid
        if a in ("gig-mode", "gig-config", "gig-cycle"):
            mode = getattr(self, "gig_mode", 1)
            cycle=getattr(self,"cycle",[0,1,2])
            if a=="gig-config":
                cycle=self.cycle=d["cycle"]
                mode=mode if mode in cycle else cycle[0]
            self.gig_mode=cycle[(cycle.index(mode)+1)%len(cycle)] if a=="gig-cycle" else mode
            return {"mode":self.gig_mode,"cycle":cycle}
        if a == "gig-visible":
            return {}
        if a == "gig-hold":
            if d["phase"] != "keep":
                for block in g["blocks"]:
                    if block.get("stomp") == d["index"] and (block.get("momentary") or d["phase"] == "down"):
                        block["bypass"][self.scene] = not block["bypass"][self.scene]
            return {}
        if a == "gig-press":
            for block in g["blocks"]:
                if block.get("stomp") == d["index"]:
                    block["bypass"][self.scene] = not block["bypass"][self.scene]
            return dict(**g, rev=revision(g), scene=self.scene, dirty=self.dirty)
        if a in ("device-settings", "device-set"):
            from device_settings import demo_settings, validate_edit
            if not hasattr(self, "device_settings"):
                self.device_settings = demo_settings()
            if a == "device-set":
                key, value = validate_edit(self.device_settings, d)
                self.device_settings[key] = value
            return self.device_settings.copy()
        if a == "io-settings":
            return self.io.copy()
        if a == "io-set":
            key = d["key"]
            if self.io[key] != d["previous"]:
                raise ValueError("I/O setting changed")
            self.io[key] = d["value"]
            return self.io.copy()
        if a == "toolbar":
            return dict(volume=self.volume,engaged=self.volume==self.knob_volume,undo=bool(self.undo),redo=bool(self.redo))
        if a == "master-state":
            return dict(volume=self.volume,engaged=self.volume==self.knob_volume)
        if a == "master-volume":
            v=d.get("value")
            if type(v) not in (int,float) or not 0 <= v <= 1:
                raise ValueError("Invalid master volume")
            self.volume=v
            return dict(volume=v,engaged=v==self.knob_volume)
        if a == "cpu":
            return {}
        if a == "tuner-mute":
            if type(d.get("mute")) != bool:
                raise ValueError("Invalid tuner mute")
            self.tuner_mute = d["mute"]
        if a in ("tuner", "tuner-mute"):
            return dict(reference=440, mute=self.tuner_mute)
        if a == "global-tempo":
            return self.global_tempo
        if a == "set-tempo":
            if self.scene != d.get("scene") or g["identity"] != d.get("identity"):
                raise ValueError("State changed")
            if d.get("global") and d["index"] != 1:
                self.global_tempo[d["index"]] = d["value"]
                return self.global_tempo
            g["tempo"][d["index"]] = [d["value"]]
            self.dirty = True
            return g["tempo"]
        if a == "library":
            return dict(
                deviceName="Quad Cortex (Demo)",
                models=[dict(model=i, name=n, category=c) for i, n, c in MODELS],
                inputs={1: "INPUT_1", 2: "INPUT_2"},
                outputs={19: "MULTIPLE", 1: "XLR_1_2"},
            )
        if a == "preset-directory":
            return [dict(key=key,name=name,local=True,emptySlots=[i for i in range(256) if i not in slots],
                         entries=[dict(slot=i,name=v["name"],folder=key,instrument=0) for i,v in slots.items()])
                    for key,(name,slots) in self.setlists.items()]
        if a == "setlist-create":
            name=d["name"].strip()
            if not name or any(name.casefold()==v[0].casefold() for v in self.setlists.values()):
                raise ValueError("Invalid setlist name")
            key="demo/"+name
            self.setlists[key]=(name,{})
            return {"folder":key}
        if a in ("preset-copy","preset-delete","save-as"):
            slots=self.setlists[d["folder"]][1]
            slot=d["slot"]
            if type(slot) is not int or not 0<=slot<256:
                raise ValueError("Invalid slot")
            if a=="preset-delete":
                if slots.get(slot,{}).get("name")!=d["name"]:
                    raise ValueError("Preset slot changed")
                del slots[slot]
            else:
                if slot in slots:
                    raise ValueError("Select an empty slot")
                if a=="save-as":
                    if revision(g)!=d["rev"] or self.scene!=d["scene"] or g["identity"]!=d["identity"]:
                        raise ValueError("Preset changed")
                    saved=dict(deepcopy(g),name=d["name"])
                else:
                    source=d["source"]
                    saved=deepcopy(self.setlists[source["folder"]][1][source["slot"]])
                    if saved["name"]!=source["name"] or self.dirty:
                        raise ValueError("Preset changed")
                slots[slot]=dict(saved,identity=f"{d['folder']}-{slot}")
            return next(f for f in self.request("preset-directory",{}) if f["key"]==d["folder"])
        if a == "presets":
            return [dict(slot=i, name=v["name"]) for i, v in self.saved.items()]
        if a == "scene":
            self.scene = d["target"]
            return dict(scene=self.scene)
        if a != "live":
            if revision(g) != d.get("rev") or self.scene != d.get("scene"):
                raise ValueError("State changed")
            if a in ("undo", "redo"):
                source, dest = (
                    (self.undo, self.redo) if a == "undo" else (self.redo, self.undo)
                )
                if source:
                    dest.append((deepcopy(g), self.dirty))
                    self.grid, self.dirty = source.pop()
            elif a in ("scene-style", "scene-transfer"):
                if d.get("identity") != g["identity"]:
                    raise ValueError("Preset changed")
                src, value, option = scene_change(a, d)
                self.undo.append((deepcopy(g), self.dirty))
                self.redo.clear()
                if a == "scene-style":
                    if value is not None:
                        g["sceneInfo"][src]["label"] = value.strip()
                    if option is not None:
                        g["sceneInfo"][src]["color"] = option
                else:
                    for values in [g["sceneInfo"], *scene_values(g)]:
                        old = values[value]
                        values[value] = deepcopy(values[src])
                        if option:
                            values[src] = old
                self.dirty = True
            elif a == "recall":
                if self.dirty and not d.get("discard"):
                    raise ValueError("Unsaved changes")
                self.undo.clear()
                self.redo.clear()
                slot = d["slot"]
                dest = d.get("folder") or "demo"
                saved = self.setlists[dest][1]
                if type(slot) is not int or not 0 <= slot < 256 or (slot not in saved) != (d.get("empty") is True):
                    raise ValueError("Preset slot changed")
                self.current_folder, self.saved = dest, saved
                self.current_slot = slot
                self.grid = deepcopy(saved[slot] if slot in saved else dict(self.blank,identity=f"demo-{slot}"))
                self.scene = 0
                self.dirty = False
            elif a == "save":
                self.undo.clear()
                self.redo.clear()
                slot = self.current_slot
                self.saved[slot] = deepcopy(g)
                self.dirty = False
            else:
                row, col = d["row"], d.get("col")
                b = next(
                    (x for x in g["blocks"] if (x["row"], x["col"]) == (row, col)), None
                )
                if a == "bypass" and b and b["model"] == 27000:
                    raise ValueError("Looper X has no block power switch")
                self.undo.append((deepcopy(g), self.dirty))
                self.redo.clear()
                if a in ("input", "output"):
                    g["lanes"][row][a] = d["value"]
                elif a in ("route-edit", "route-assign"):
                    lane=g["lanes"][row]
                    p=next(p for p in lane["controls"][d["part"]] if p["index"]==d["index"])
                    if a=="route-assign":
                        p.update(values=[p["values"][self.scene if p["assigned"] else 0]]*8,
                                 assigned=not p["assigned"])
                    else:
                        p["values"][self.scene if p["assigned"] else 0]=d["value"]
                    if p["name"]=="MUTE":
                        lane["mute"]=[v>=.5 for v in (p["values"] if p["assigned"] else p["values"][:1])]
                elif a == "lane-mute":
                    g["lanes"][row]["mute"] = [d["mute"]]
                elif a == "split":
                    g["splits"] = [s for s in g["splits"] if s["row"] != row]
                    if d["start"] >= 0 or d["end"] >= 0:
                        g["splits"].append(
                            dict(row=row, start=d["start"], end=d["end"])
                        )
                elif a in ("block-apply","block-reset"):
                    replacement=deepcopy(d["record"]) if a=="block-apply" else block(row,col,b["model"])
                    if b:g["blocks"].remove(b)
                    replacement.update(row=row,col=col)
                    g["blocks"].append(replacement)
                elif a == "place":
                    if b:
                        g["blocks"].remove(b)
                    g["blocks"].append(block(row, col, d["model"]))
                elif a == "delete":
                    g["blocks"].remove(b)
                elif a == "move":
                    other = next(
                        (
                            x
                            for x in g["blocks"]
                            if (x["row"], x["col"]) == (d["toRow"], d["toCol"])
                        ),
                        None,
                    )
                    if other:
                        raise ValueError("Destination occupied")
                    b.update(row=d["toRow"], col=d["toCol"])
                elif a == "mute-mode":
                    b["muteBypass"] = d["value"]
                elif a == "bypass-assign":
                    b["bypassAssigned"] = not b["bypassAssigned"]
                    if not b["bypassAssigned"]:
                        b["bypass"] = [b["bypass"][self.scene]] * 8
                elif a == "bypass":
                    target = not b["bypass"][self.scene]
                    if b["bypassAssigned"]:
                        b["bypass"][self.scene] = target
                    else:
                        b["bypass"] = [target] * 8
                elif a == "expression-bypass":
                    b["expressionBypass"] = {k:d[k] for k in ("pedal","mode","delay","invert","latch")}
                elif a == "expression":
                    p = next(p for p in b["params"] if p["index"] == d["index"])
                    p.update(expression=d["pedal"], expressionMin=d.get("expressionMin", p.get("expressionMin", 0)),
                             expressionMax=d.get("expressionMax", p.get("expressionMax", 1)))
                elif a == "stomp":
                    b["stomp"] = None if d["switch"] == -1 else d["switch"]
                elif a == "momentary":
                    b["momentary"] = d["value"]
                elif a in ("assign", "edit"):
                    p = b["params"][d["index"]]
                    if a == "assign":
                        value = p["values"][self.scene if p["assigned"] else 0]
                        p.update(assigned=not p["assigned"], values=[value] * 8)
                    else:
                        p["values"][self.scene if p["assigned"] else 0] = d["value"]
                else:
                    raise ValueError("Unknown action")
                self.dirty = True
        return dict(
            **self.grid, rev=revision(self.grid), scene=self.scene, dirty=self.dirty
        )
