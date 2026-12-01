"""Read the Quad Cortex tuner meter over the existing HID connection."""
import math
from threading import Condition, Lock, Timer
from time import monotonic


def subscribe_gate_meters(client, enabled):
    from pyquadcortex.client import pa

    transport = client._t
    transport.send(pa.IOMeterMessage(request_id=transport.next_request_id(),
        **({} if enabled else {"action":pa.MessageAction.DELETE})))
    if enabled:
        transport.send(pa.IOSettingsMessage(action=pa.MessageAction.READ, request_id=transport.next_request_id()))
        for row in range(4):
            transport.send(pa.GridModelMeterMessage(
                request_id=transport.next_request_id(), row=row, column=-1))
    else:
        transport.send(pa.GridModelMeterMessage(action=pa.MessageAction.DELETE,
            request_id=transport.next_request_id(), row=-1, column=-1))


class LiveMeterFrames:
    """Keep the latest timestamped meter values without blocking USB edit requests."""
    def __init__(self, client):
        from pyquadcortex.client import pa
        self.transport = client._t
        self.lock = Lock()
        self.changed = Condition(self.lock)
        self.frame_id = 0
        self.last_subscription = monotonic()
        self.looper = pa.LooperStatus()
        self.looper_target = None
        self.block_levels = {}
        self.block_subscriptions = {}
        self.gates = {}
        self.io = {}
        self.last_clip = {}
        self.tuning = {}
        self.packet_counts = {"io":0, "pitch":0}
        self.plugged = {}
        self.expression = {}
        self.settings = {}
        self.settings_revision = monotonic()
        self.entries = [(pa.LooperMessage, None, self), (pa.TunerMessage, None, self), (pa.GridMessage, lambda m: m.HasField("update_type") and
                         m.update_type == pa.GridMessage.METER_UPDATE, self),
                        (pa.IOMeterMessage, None, self), (pa.IOSettingsMessage, None, self), (pa.GlobalEQMessage, None, self)]
        with self.transport._lock:
            self.transport._collectors.extend(self.entries)

    def append(self, msg):
        from pyquadcortex.client import pa
        stamp = monotonic()
        with self.lock:
            if isinstance(msg, pa.LooperMessage):
                if msg.HasField("status"):
                    self.looper.CopyFrom(msg.status)
                return
            if isinstance(msg, (pa.IOMeterMessage, pa.IOSettingsMessage, pa.GlobalEQMessage, pa.GridMessage)):
                self.frame_id += 1
                self.changed.notify_all()
            if isinstance(msg, pa.TunerMessage):
                if msg.HasField("meter"):
                    self.packet_counts["pitch"] += 1
                for field in ("meter", "input_port_id", "frequency"):
                    if msg.HasField(field):
                        self.tuning[field] = (stamp, getattr(msg, field))
            elif isinstance(msg, (pa.GlobalEQMessage, pa.IOSettingsMessage)):
                from google.protobuf.json_format import MessageToDict
                from io_settings import flatten_io
                fields = MessageToDict(msg, preserving_proto_field_name=True)
                is_eq = isinstance(msg, pa.GlobalEQMessage)
                changes = flatten_io({}, fields) if is_eq else flatten_io(fields, None)
                if any(self.settings.get(k) != v for k, v in changes.items()):
                    self.settings.update(changes)
                    self.settings_revision = stamp
                if is_eq:
                    return
                for port in msg.settings.exp_port:
                    if port.exp_port_id not in (1, 2):
                        continue
                    for field, value in port.ListFields():
                        if field.name in ("plugged", "level", "calibrating"):
                            self.expression[f"exp_port.{port.exp_port_id}.{field.name}"] = value
                for ports, field, channels in (
                    (msg.settings.in_port, "input_port_id", {1:"input_1", 2:"input_2"}),
                    (msg.settings.out_port, "output_port_id", {4:"xlr_1", 5:"xlr_2", 6:"out_3", 7:"out_4"}),
                ):
                    for port in ports:
                        channel = channels.get(getattr(port, field))
                        if channel and port.HasField("plugged"):
                            self.plugged[channel] = bool(port.plugged)
            elif isinstance(msg, pa.IOMeterMessage):
                self.packet_counts["io"] += 1
                for field, value in msg.ListFields():
                    if field.name not in ("action", "request_id"):
                        self.io[field.name] = (stamp, value)
                        if field.name in ("input_1","input_2","xlr_1","xlr_2","out_3","out_4") and value >= 1:
                            self.last_clip[field.name] = stamp
            else:
                for chain in msg.preset.chains:
                    for model in chain.models:
                        for param in model.params:
                            if param.param_values and param.param_values[0].HasField("float_value"):
                                v=param.param_values[0].float_value
                                if 0 <= v <= 1:
                                    self.block_levels[(chain.row,model.column,param.index)]=(stamp,v)
                    for model in chain.input_control:
                        for param in model.params:
                            if param.index == 2 and param.param_values:
                                value = param.param_values[0]
                                if value.HasField("float_value") and 0 <= value.float_value <= 1:
                                    self.gates[chain.row] = (stamp, value.float_value)

    def needs_subscription(self):
        now = monotonic()
        with self.lock:
            if now - self.last_subscription < 4:
                return False
            last_gate = max((stamp for stamp, value in self.gates.values()), default=0)
            last_io = max((stamp for stamp, value in self.io.values()), default=0)
            if min(last_gate, last_io) >= now - 3:
                return False
            self.last_subscription = now
            return True

    def snapshot(self, include_settings=False, known_revision=None, after_frame=None):
        with self.changed:
            if type(after_frame) is int and self.frame_id == after_frame:
                self.changed.wait_for(lambda: self.frame_id != after_frame, timeout=.08)
            cutoff = monotonic() - .5
            state = {"frameId": self.frame_id, "plugged": dict(self.plugged), "expression": dict(self.expression), **{name: {k:v for k,(stamp,v) in source.items() if stamp >= cutoff}
                    for name, source in (("gates", self.gates), ("io", self.io))}}

            state["clip"] = {k: True for k,t in self.last_clip.items() if t >= cutoff}
            if include_settings:
                state["settingsRevision"] = self.settings_revision
                if known_revision != self.settings_revision:
                    state["settings"] = dict(self.settings)
            return state

    def latest_pitch(self):
        with self.lock:
            sample = self.tuning.get("meter")
        if sample and sample[0]>=monotonic()-.65 and math.isfinite(sample[1]) and sample[1]>0:
            return sample[1]
        return None

    def lcd_sample(self):
        cutoff = monotonic() - .5
        channels = ("input_1", "input_2", "xlr_1", "xlr_2", "out_3", "out_4")
        with self.lock:
            levels = [self.io.get(k) for k in channels]
            pitch = self.tuning.get("meter")
            return {
                "packets":self.packet_counts.copy(),
                "levels": [item if item and item[0] >= cutoff else None for item in levels],
                "pitch": pitch if pitch and pitch[0] >= cutoff else None,
                "input": self.tuning.get("input_port_id", (0, None))[1],
                "ref": 440 + self.tuning.get("frequency", (0, 0))[1],
            }

    def close(self):
        with self.transport._lock:
            for entry in self.entries:
                self.transport._collectors.remove(entry)


class TunerMeter:
    def __init__(self, client):
        from pyquadcortex.client import pa

        self.client = client
        self.transport = client._t
        self.pa = pa
        self.lock = Lock()
        self.users = {}
        self.mode = "off"
        self.timer = None
        self.closed = False

    def _sync(self):
        modes = [mode for mode, _ in self.users.values()]
        mode = "panel" if "panel" in modes else "footer" if modes else "off"
        if mode == self.mode:
            return
        # Cortex Control sends ShowTuner, then the independent meter switch.
        # Footer-only pitch must not engage the panel's mute-while-tuning mode.
        pa, t = self.pa, self.transport
        self.mode = None
        t.send(pa.ShowTunerMessage(action=pa.MessageAction.UPDATE,
                                   request_id=t.next_request_id(), show=mode == "panel"))
        t.send(pa.TunerMessage(action=pa.MessageAction.UPDATE,
                               request_id=t.next_request_id(), enable_meter=mode != "off"))
        if mode != "off":
            t.send(pa.TunerMessage(action=pa.MessageAction.READ))
        self.mode = mode

    def _schedule(self):
        if self.timer is None and self.users:
            wait = max(.05, min(end for _, end in self.users.values()) - monotonic())
            self.timer = Timer(wait, self._expire)
            self.timer.daemon = True
            self.timer.start()

    def _expire(self):
        with self.lock:
            self.timer = None
            if self.closed:
                return
            now = monotonic()
            self.users = {k: v for k, v in self.users.items() if v[1] > now}
            try:
                self._sync()
            finally:
                self._schedule()

    def stop(self, owner):
        with self.lock:
            if not self.closed:
                self.users.pop(owner, None)
                self._sync()

    def set_control(self, owner, field, value):
        if field == "input_port_id" and (type(value) != int or value not in (1, 2, 3, 4, 5, 8, 9)):
            raise ValueError("Invalid tuner input")
        if field == "mute" and type(value) != bool:
            raise ValueError("Invalid tuner mute")
        if field not in ("input_port_id", "mute"):
            raise ValueError("Unknown tuner control")
        with self.lock:
            if self.closed or self.users.get(owner, (None,))[0] != "panel":
                raise ValueError("튜너를 연 상태에서 설정을 변경하세요.")
            self.transport.send(self.pa.TunerMessage(
                action=self.pa.MessageAction.UPDATE,
                request_id=self.transport.next_request_id(), **{field: value}))
            actual = self.client.tuner(timeout=1)
            if getattr(actual, field) != value:
                raise ValueError("본체에서 튜너 설정 변경을 확인하지 못했습니다.")
            return dict(input=actual.input_port_id, reference=440 + actual.frequency, mute=actual.mute)

    def close(self):
        with self.lock:
            self.closed = True
            if self.timer:
                self.timer.cancel()
            self.users.clear()
            self._sync()

    def lease(self, owner, mode):
        if mode not in ("panel", "footer"):
            raise ValueError("Invalid tuner mode")
        with self.lock:
            if self.closed:
                return False
            self.users[owner] = (mode, monotonic() + 2)
            self._schedule()
            self._sync()
            return True

    def read(self, owner, mode):
        if not self.lease(owner, mode):
            return {"hz": None}
        try:
            msg = self.transport.await_broadcast(
                self.pa.TunerMessage, lambda: None, timeout=.20,
                match=lambda m: m.HasField("meter"),
            )
        except TimeoutError:
            return {"hz": None}
        hz = msg.meter
        return {"hz": hz if math.isfinite(hz) and hz > 0 else None}
