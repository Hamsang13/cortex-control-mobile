"""Import the plugin list displayed by Cortex Control for one USB device."""
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

GUIDE = "플러그인이 바뀌면 PC에 본체를 연결하고 Cortex Control의 Plugins에서 Refresh를 누른 뒤 Owned Plugins와 All Plugins를 펼쳐 주세요."
NAMES = json.loads(Path(__file__).with_name("plugin-names.json").read_text(encoding="utf8"))


def device_key(serial):
    return hashlib.sha256(str(serial).encode()).hexdigest() if serial else None


def read_controller():
    if os.name != "nt":
        raise ValueError(GUIDE)
    from server import setup
    setup()
    import hid
    from pyquadcortex import hid_ids
    from pyquadcortex.client import pa
    from pyquadcortex.session import open_device
    from pyquadcortex.transport import Transport
    if len(hid.enumerate(hid_ids.VENDOR_ID, hid_ids.PRODUCT_ID)) != 1:
        raise ValueError("Quad Cortex 한 대를 PC에 연결해 주세요.")
    script = """
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
$p=@(Get-Process -Name 'Cortex Control','Quad Cortex Control' -ErrorAction SilentlyContinue | Where-Object MainWindowHandle)
if($p.Count -ne 1){exit 1}
$r=[Windows.Automation.AutomationElement]::FromHandle($p[0].MainWindowHandle)
$c=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Text)
$n=@($r.FindAll([Windows.Automation.TreeScope]::Descendants,$c) | ForEach-Object {$_.Current.Name})
ConvertTo-Json -InputObject $n -Compress
"""
    try:
        # Read only the version on a separate HID handle. No session handshake or keepalive.
        dev = open_device()
        transport = Transport(dev)
        transport._running = True
        transport._rx.start()
        try:
            def serial():
                return transport.request(pa.VersionMessage(action=pa.MessageAction.READ),timeout=2).device_serial_number
            key = device_key(serial())
            result = subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-Command",script],
                capture_output=True, check=True, timeout=8, creationflags=subprocess.CREATE_NO_WINDOW)
            if not key or key != device_key(serial()):
                raise ValueError(GUIDE)
        finally:
            transport.stop()
            dev.close()
        labels = [n.strip().casefold() for n in json.loads(result.stdout.decode("utf-8-sig"))]
        start, end = labels.index("owned plugins"), labels.index("all plugins")
        if start >= end:
            raise ValueError(GUIDE)
        owned = [i for i,name in NAMES.items() if name.casefold() in labels[start+1:end]]
        locked = [i for i,name in NAMES.items() if name.casefold() in labels[end+1:]]
        if not (owned or locked) or set(owned).intersection(locked):
            raise ValueError(GUIDE)
        return {"deviceKey":key,"owned":owned}
    except Exception as exc:
        raise ValueError(GUIDE) from exc


def probe_plugins(editor, request, report):
    """Test one model per product on an unsaved empty user slot."""
    from time import monotonic, sleep

    q = editor.qc
    editor.read_device_identity()
    if not editor.device_key:
        raise ValueError("본체 식별을 기다린 뒤 다시 시도하세요.")
    original = editor.snapshot()
    def validate_original(state):
        if any(state[k] != request.get(k) for k in ("identity", "rev", "scene")):
            raise ValueError("프리셋 상태가 변경되었습니다. 다시 시도하세요.")
        if state["dirty"] and request.get("discard") is not True:
            raise ValueError("저장하거나 편집 버리기를 선택하세요.")
    validate_original(original)
    recent = next(iter(q.recents().items), None)
    if not recent or recent.name != original["name"]:
        raise ValueError("현재 프리셋의 복귀 위치를 확인할 수 없습니다.")
    folder = recent.folder_key.rstrip("/")
    listing = editor.read_preset_folder(folder)
    matches = [e["slot"] for e in listing["entries"] if e["name"] == recent.name]
    if len(matches) != 1 or not listing["local"]:
        raise ValueError("현재 프리셋의 복귀 슬롯을 확인할 수 없습니다.")
    user = str(editor.api.Setlist.USER).rstrip("/")
    empty = editor.read_preset_folder(user)["emptySlots"]
    if not empty:
        raise ValueError("My Presets에 검사용 빈 슬롯이 필요합니다.")
    models = {}
    for m in sorted(q.catalog, key=lambda m: m.id):
        key = str(m.plugin_id)
        if not m.internal and not m.hidden and key in NAMES:
            models.setdefault(key, m)
    if not models:
        raise ValueError("검사 가능한 플러그인 모델이 없습니다.")
    validate_original(editor.snapshot())
    total = len(models)
    completed = 0
    report("prepare", completed, total)
    scratch = None
    owned, inactive, unknown = [], [], []
    def read_cell():
        p = q.read_current_preset()
        if str(p.hash) != scratch or int(q.active_scene()) != scene:
            raise ValueError("검사 중 프리셋 또는 씬이 변경되었습니다.")
        cells = [(r,c,b.hash) for r,chain in enumerate(p.chains)
                 for c,b in enumerate(chain.models) if b.hash]
        if any((r,c) != (0,0) for r,c,_ in cells):
            raise ValueError("검사용 그리드가 변경되었습니다.")
        return (cells[0][2] if cells else 0, editor.api.bypass_state(p,0,0).scenes[scene])
    def wait_for(model, bypass=None, previous=0):
        deadline = monotonic() + 1.2
        while True:
            actual, off = read_cell()
            if actual == model and (bypass is None or off == bypass):
                return True
            if actual not in (0, model, previous):
                raise ValueError("검사 슬롯의 모델이 변경되었습니다.")
            if monotonic() >= deadline:
                return False
            sleep(.08)
    try:
        preset = q.read_preset(user, max(empty))
        scratch = str(preset.hash)
        scene = int(q.active_scene())
        if read_cell()[0]:
            raise ValueError("검사 슬롯이 비어 있지 않습니다.")
        for key, model in models.items():
            report("testing", completed, total, key)
            if read_cell()[0]:
                raise ValueError("다음 검사에 사용할 슬롯이 비어 있지 않습니다.")
            q.set_block(0,0,model,verify=False)
            if not wait_for(model.id):
                unknown.append(key)
                # A late placement must never be mistaken for the next product.
                unknown.extend(k for k in models if k not in owned+inactive+unknown)
                break
            q.set_bypass(0,0,True)
            if not wait_for(model.id, True):
                unknown.append(key)
            else:
                q.set_bypass(0,0,False)
                if wait_for(model.id, False):
                    owned.append(key)
                elif read_cell() == (model.id, True):
                    inactive.append(key)
                else:
                    unknown.append(key)
            if read_cell()[0] != model.id:
                raise ValueError("검사 슬롯이 변경되었습니다.")
            q.remove_block(0,0)
            if not wait_for(0, previous=model.id):
                raise ValueError("검사 블록 삭제를 확인할 수 없습니다.")
            completed += 1
    finally:
        if scratch is not None:
            report("restore", completed, total)
            current = q.read_current_preset()
            if str(current.hash) != scratch:
                raise ValueError("본체에서 다른 프리셋을 선택하여 자동 복귀를 중단했습니다.")
            restored = q.read_preset(folder, matches[0])
            if str(restored.hash) != original["identity"]:
                raise ValueError("원래 프리셋 복귀를 확인할 수 없습니다.")
            if int(q.active_scene()) != original["scene"]:
                q.switch_scene(original["scene"])
            final = editor.snapshot()
            if final["identity"] != original["identity"] or final["scene"] != original["scene"]:
                raise ValueError("원래 프리셋과 씬을 확인할 수 없습니다.")
    from time import time
    return dict(deviceKey=editor.device_key, owned=owned, inactive=inactive, unknown=unknown, checkedAt=int(time()))


def save_snapshot(data, directory, *, probe=False):
    import tempfile
    key, owned = data.get("deviceKey"), data.get("owned")
    if not isinstance(key,str) or not re.fullmatch("[a-f0-9]{64}",key) or not isinstance(owned,list) or any(not isinstance(i,str) or i not in NAMES for i in owned):
        raise ValueError("잘못된 플러그인 목록입니다.")
    directory.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w",encoding="utf8",dir=directory,delete=False) as f:
        json.dump(({k:data[k] for k in ("owned","inactive","unknown","checkedAt")} if probe else sorted(set(owned))),f)
    Path(f.name).replace(directory / (key+".json"))
    return {"deviceKey":key,"owned":owned}


def load_plugin_status(key,directory):
    defaults = dict(owned=None, inactive=[], unknown=[], checkedAt=None)
    if not isinstance(key,str) or not re.fullmatch("[a-f0-9]{64}",key):
        return defaults
    path=directory / (key+".json")
    value=json.loads(path.read_text(encoding="utf8")) if path.is_file() else None
    return defaults | (value if isinstance(value, dict) else {"owned": value})


if __name__ == "__main__":
    from getpass import getpass
    from urllib.parse import urlsplit
    from urllib.request import Request,urlopen
    try:
        snapshot=read_controller()
        dest=urlsplit(getpass("Pi Cortex Remote URL (including #key): ").strip())
        if dest.scheme not in ("http","https") or not dest.hostname or not dest.fragment:
            raise ValueError("Pi Cortex Remote의 키 포함 주소를 입력하세요.")
        request=Request(dest._replace(path="/api/plugin-import",query="",fragment="").geturl(),
            json.dumps(snapshot).encode(),{"X-QC-Key":dest.fragment,"Content-Type":"application/json"})
        with urlopen(request,timeout=8) as response:
            if json.load(response).get("deviceKey") != snapshot["deviceKey"]:
                raise ValueError("Pi 저장 응답을 확인할 수 없습니다.")
        print("Synced:",", ".join(NAMES[i] for i in snapshot["owned"]) or "(none)")
    except Exception as exc:
        sys.exit(str(exc))
