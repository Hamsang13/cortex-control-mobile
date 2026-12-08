"""Footer controls for the connected Quad Cortex."""
import math


def tempo_values(preset):
    if not preset.tempoProgramData:
        return []
    return [
        [v.float_value for v in param.param_values if v.HasField("float_value")][
            :8 if param.scene_mode else 1
        ]
        for param in preset.tempoProgramData[0].params[:10]
    ]


def utility_request(editor, action, data):
    from pyquadcortex.client import pa

    q = editor.qc
    if action == "cpu":
        live = None
        if not getattr(editor, "module_cost", None):
            try:
                message = q._t.request(pa.CPULoadMessage(action=pa.MessageAction.READ), .18)
                if message.HasField("cpu_total_load"):
                    columns = [[c.cpu_load for c in row.columns] for row in message.chains]
                    live = dict(total=message.cpu_total_load, columns=columns, estimated=False)
                    if editor.grid and all(
                        block["row"] < len(columns) and block["col"] < len(columns[block["row"]])
                        for block in editor.grid["blocks"]
                    ):
                        return live
            except TimeoutError:
                pass
            try:
                message = q._t.request(pa.ModuleStatsMessage(action=pa.MessageAction.READ), 2)
            except TimeoutError:
                if live is not None:
                    return live
                raise
            editor.module_cost = {item.id: item.cpu_percent for item in message.stats}
            editor.capacity = sum(item.cpu_percent for item in message.core_stats)
        preset = q.read_current_preset()
        columns = [[editor.module_cost.get(block.hash) if block.hash else 0 for block in row.models]
                   for row in preset.chains]
        total = sum(x for row in columns for x in row if x is not None)
        pair_totals = []
        for row in (0, 2):
            costs = [cost for chain in columns[row:row+2] for cost in chain]
            pair_totals.append(min(100, 200 * sum(costs) / editor.capacity)
                               if editor.capacity > 0 and None not in costs else None)
        return dict(identity=str(preset.hash), columns=columns, estimated=True, pairTotals=pair_totals,
                    total=live["total"] if live is not None else
                    100 * total / editor.capacity if editor.capacity > 0 else None)
    if action == "tuner":
        m = q.tuner(timeout=1)
        return dict(input=m.input_port_id, reference=440 + m.frequency, mute=m.mute)
    if action == "global-tempo":
        m = q._read_state(pa.GlobalTempoMessage, lambda m: bool(m.params), 1)
        return {p.index: p.param_values[0].float_value for p in m.params if p.param_values}
    index, value = data.get("index"), data.get("value")
    if type(index) != int or index not in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9):
        raise ValueError("Unknown tempo control")
    if type(value) not in (float, int) or not math.isfinite(value) or not 0 <= value <= 1:
        raise ValueError("Invalid tempo value")
    p = q.read_current_preset()
    scene = int(q.active_scene())
    if str(p.hash) != data.get("identity") or scene != data.get("scene"):
        raise ValueError("프리셋 또는 씬이 변경되었습니다.")
    if data.get("global") or index == 1:
        raise ValueError("글로벌 템포 모드는 본체에서 설정하세요.")
    params = p.tempoProgramData[0].params
    if params[index].scene_mode:
        m = pa.GridMessage(action=pa.MessageAction.UPDATE)
        target = m.preset.tempoProgramData.add(hash=q.TEMPO_CONTROL).params.add(index=index)
        for i, item in enumerate(params[index].param_values):
            v = target.param_values.add()
            v.CopyFrom(item)
            if i == scene:
                v.float_value = value
        q._t.send(m)
    else:
        q.set_tempo_param(index, value=value)
    actual = tempo_values(q.read_current_preset())
    values = actual[index]
    if abs(values[scene if len(values) > 1 else 0] - value) > .003:
        raise ValueError("본체에서 템포 변경을 확인하지 못했습니다.")
    return actual


def send_looper_cc(channel, cc, value=127):
    """Send a single transport press to the Quad Cortex USB MIDI output."""
    looper_midi_output((0xb0 + channel - 1, cc, value))


def looper_midi_output(message=None):
    """Open the QC MIDI port; send only when a transport message is supplied."""
    import os
    import sys
    from pathlib import Path
    if sys.platform == "linux":
        from pyquadcortex.hid_ids import VENDOR_ID, PRODUCT_ID
        ports = []
        for node in Path("/sys/class/sound").glob("midiC*D*"):
            for parent in node.resolve().parents:
                if (parent / "idVendor").exists():
                    ids = tuple(int((parent / key).read_text().strip(), 16)
                                for key in ("idVendor", "idProduct"))
                    if ids == (VENDOR_ID, PRODUCT_ID):
                        ports.append(Path("/dev/snd") / node.name)
                    break
        if len(ports) == 1:
            fd = os.open(ports[0], os.O_WRONLY | os.O_NONBLOCK)
            try:
                if message is not None and os.write(fd, bytes(message)) != 3:
                    raise OSError("Incomplete MIDI message")
            finally:
                os.close(fd)
            return
    elif sys.platform == "win32":
        import ctypes as c
        class Caps(c.Structure):
            _fields_ = [("mid", c.c_ushort), ("pid", c.c_ushort), ("version", c.c_uint32),
                        ("name", c.c_wchar * 32), ("technology", c.c_ushort),
                        ("voices", c.c_ushort), ("notes", c.c_ushort),
                        ("channels", c.c_ushort), ("support", c.c_uint32)]
        midi = c.windll.winmm
        ports = []
        for index in range(midi.midiOutGetNumDevs()):
            caps = Caps()
            if not midi.midiOutGetDevCapsW(index, c.byref(caps), c.sizeof(caps)) and "quad cortex" in caps.name.lower():
                ports.append(index)
        if len(ports) == 1:
            handle = c.c_void_p()
            if midi.midiOutOpen(c.byref(handle), ports[0], 0, 0, 0):
                raise ValueError("Quad Cortex MIDI output is busy")
            try:
                if message is not None and midi.midiOutShortMsg(handle, int.from_bytes(bytes(message),"little")):
                    raise ValueError("Quad Cortex MIDI output failed")
            finally:
                midi.midiOutClose(handle)
            return
    raise ValueError("A single Quad Cortex USB MIDI output is required")
