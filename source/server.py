import json
import os
import secrets
import socket
import sys
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from concurrent.futures import Future, ThreadPoolExecutor
from threading import Lock
from time import perf_counter

ROOT = Path(__file__).resolve().parent
from pi_settings import BrowserRegistry, remote_url, address, boot_proof, pi_request, read_config, hotspot_request
PI_PATH = Path(os.environ["QC_PI_CONFIG"]) if os.getenv("QC_PI_CONFIG") else None
PI_CONFIG = json.loads(os.environ["QC_RUNNING_CONFIG"]) if "QC_RUNNING_CONFIG" in os.environ else (read_config(PI_PATH) if PI_PATH else {})
PORT = address(PI_CONFIG["url"])[1] if PI_CONFIG else 8765
TOKEN = PI_CONFIG.get("key") or os.environ.get("QC_WEB_KEY") or secrets.token_urlsafe(18)
BROWSERS = BrowserRegistry(PI_PATH.parent, TOKEN) if PI_PATH else None
LOOPER_DEFAULT = [3,4,5,6,0,1,7,2]
LOOPER_CC = {"duplicate":49, "oneShot":50, "halfSpeed":51, "punch":52, "record":53,
             "play":54, "reverse":55, "undoRedo":56}
USB = ThreadPoolExecutor(max_workers=1)
DIRECTORY = ThreadPoolExecutor(max_workers=1)
connection = None
tuner_meter = None
live_meters = None
DEMO = "--demo" in sys.argv
from plugin_sync import GUIDE, load_plugin_status, read_controller, save_snapshot
from editor import Editor, connect_editor
from demo import Demo

editor = Demo() if DEMO else None
DLL_HANDLE = None
browse_only = "--browse" in sys.argv
usb_session = secrets.token_hex(12)
warm_snapshot = None
preview_stamp = None
cache_dir = Path(os.environ.get("QC_DATA_DIR", ROOT)) / ".device-library"


def store_library(action, entries):
    cache_dir.mkdir(exist_ok=True)
    target = cache_dir / (action + ".json")
    pending = target.with_suffix(".tmp")
    pending.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf8")
    pending.replace(target)
    return entries


def setup():
    global DLL_HANDLE
    if os.name == "nt":
        root = Path(sys.prefix) / "hidapi"
        candidates = [p.parent for p in root.rglob("hidapi.dll") if "x64" in p.parts]
        if os.getenv("QC_HID_DIR"):
            candidates.insert(0, Path(os.environ["QC_HID_DIR"]))
        for folder in candidates:
            if (folder / "hidapi.dll").is_file():
                DLL_HANDLE = os.add_dll_directory(str(folder.resolve()))
                break
    import pyquadcortex

    return pyquadcortex


def disconnect():
    global usb_session
    usb_session = secrets.token_hex(12)
    global connection, editor, tuner_meter, live_meters
    if connection is not None:
        client, connection, editor = connection, None, None
        frames, live_meters = live_meters, None
        if frames:
            frames.close()
        meter, tuner_meter = tuner_meter, None
        try:
            if meter is not None:
                from pitch import subscribe_gate_meters
                try:
                    subscribe_gate_meters(client, False)
                finally:
                    meter.close()
        finally:
            try:
                client.gig.release_all(client._t)
            finally:
                client.close()


usb_presence_at = float("-inf")
usb_present = False

def usb_attached():
    # Called on the serial USB worker. Check hotplug even when the editor serves cached state.
    global usb_presence_at, usb_present
    now = perf_counter()
    if now - usb_presence_at >= 1:
        import hid
        from pyquadcortex import hid_ids
        usb_present = bool(hid.enumerate(hid_ids.VENDOR_ID, hid_ids.PRODUCT_ID))
        usb_presence_at = now
    return usb_present


def ensure_usb_session():
    global connection, tuner_meter, live_meters
    if connection is not None and connection._t.device_lost is not None:
        try:
            disconnect()
        except Exception:
            # A vanished handle can no longer accept unsubscribe messages.
            pass
    if connection is None:
        from pitch import LiveMeterFrames, TunerMeter, subscribe_gate_meters
        connection = connect_editor(api)
        try:
            live_meters = LiveMeterFrames(connection)
            tuner_meter = TunerMeter(connection)
            subscribe_gate_meters(connection, True)
        except Exception:
            disconnect()
            raise


def virtual_preset_name(value, existing):
    name=value.strip() if isinstance(value,str) else ""
    if not 1<=len(name)<=24 or any(n.casefold()==name.casefold() for n in existing):
        raise ValueError("Choose an unused preset name (1–24 characters)")
    return name


def block_tool(action, data):
    import base64
    from copy import deepcopy
    from editor import integer
    row, col = integer(data,"row",0,3), integer(data,"col",0,7)
    state = editor.request("live", {})
    if any(data.get(k)!=state[k] for k in ("identity","rev","scene")):
        raise ValueError("Grid changed. Select the block again.")
    block = next((b for b in state["blocks"] if (b["row"],b["col"])==(row,col)),None)
    if action!="block-paste" and not block:
        raise ValueError("Select a block first")
    model = block["model"] if block else None
    if action=="block-store" and any(v["id"]==model and v["legacy"] for v in block.get("versions", ())):
        raise ValueError("Saving a virtual device preset is unavailable for this Legacy model")
    if action=="block-preset-match":
        if DEMO:
            return {"matches":False}
        from editor import loaded_model_preset
        return {"matches":bool(loaded_model_preset(connection,row,col,model).value)}
    if action in ("block-presets","block-store","block-load","block-rename","block-delete","block-default") or (DEMO and action=="block-reset"):
        if not DEMO:
            from editor import loaded_model_preset,model_preset_list,model_preset_message
            from pyquadcortex.client import pa
            items=model_preset_list(connection,model)
            def listing(items):
                return {"entries":[dict(id=x.id.value,factory=x.id.is_factory,name=x.name,default=x.is_default) for x in items]}
            if action=="block-presets":
                loaded=loaded_model_preset(connection,row,col,model)
                return {**listing(items),"loaded":{"id":loaded.value,"factory":loaded.is_factory}}
            if action in ("block-load","block-rename","block-delete","block-default"):
                item=next((x for x in items if x.id.value==data.get("id") and x.id.is_factory is data.get("factory")),None)
                if item is None:raise ValueError("Virtual device preset changed")
                if action=="block-load":
                    return editor.request("block-native-preset",{**data,"item":item})
                if action!="block-default" and item.id.is_factory:
                    raise ValueError("Factory presets cannot be renamed or deleted")
                msg=model_preset_message()(action=pa.MessageAction.DELETE if action=="block-delete" else pa.MessageAction.UPDATE)
                update=msg.presets.add()
                update.id.CopyFrom(item.id)
                if action=="block-rename":
                    update.name=virtual_preset_name(data.get("name"),[x.name for x in items if not x.id.is_factory and x.id!=item.id])
                elif action=="block-default":
                    update.is_default=True
                connection._t.send(msg)
                from time import sleep
                for attempt in range(3):
                    if attempt:sleep(.12)
                    actual=model_preset_list(connection,model)
                    found=next((x for x in actual if x.id==item.id),None)
                    if action=="block-delete":
                        confirmed=found is None
                    elif action=="block-default":
                        confirmed=found and found.is_default
                    else:
                        confirmed=found and found.name==update.name
                    if confirmed:return listing(actual)
                raise ValueError("The device did not confirm the preset change")
        else:
            location=cache_dir / f"demo-virtual-presets-{model}.json"
            records=json.loads(location.read_text(encoding="utf8")) if location.exists() else {}
            default_id="SpecialFactoryModelPresetID"
            def demo_listing():
                has_default=any(r.get("virtualDefault") for r in records.values())
                return {"entries":[dict(id=default_id,factory=True,name="Neural DSP® Default",default=not has_default)]+[
                    dict(id=n,factory=False,name=n,default=bool(records[n].get("virtualDefault"))) for n in sorted(records,key=str.casefold)]}
            if action=="block-presets":return demo_listing()
            if action=="block-reset":
                default=next((r for r in records.values() if r.get("virtualDefault")),None)
                return editor.request("block-apply",{**data,"record":default}) if default else editor.request(action,data)
            if action in ("block-rename","block-delete","block-default","block-load"):
                key=data.get("id")
                factory=data.get("factory") is True
                if (factory and key!=default_id) or (not factory and key not in records):
                    raise ValueError("Virtual device preset changed")
                if factory and action=="block-load":return editor.request("block-reset",data)
                if factory and action not in ("block-default","block-load"):
                    raise ValueError("Factory presets cannot be renamed or deleted")
                if action=="block-rename":
                    new_name=virtual_preset_name(data.get("name"),[n for n in records if n!=key])
                    records[new_name]=records.pop(key)
                elif action=="block-delete":del records[key]
                elif action=="block-default":
                    for n,r in records.items():r["virtualDefault"]=not factory and n==key
                if action!="block-load":
                    store_library(location.stem,records)
                    return demo_listing()
        name=data.get("name") if action=="block-store" else data.get("id")
        if not isinstance(name,str) or not name.strip() or len(name)>24:
            raise ValueError("Enter a preset name (1–24 characters)")
        name=name.strip()
        if action=="block-store" and not DEMO:
            users=[x for x in items if not x.id.is_factory]
            if len(users)>=32 or any(x.name.casefold()==name.casefold() for x in users):
                raise ValueError("Choose an unused name and an available user preset slot")
            msg=model_preset_message()(action=pa.MessageAction.CREATE,create_from_row=row,create_from_column=col,create_from_hash=model)
            item=msg.presets.add(name=name);item.id.hash=model;item.id.is_factory=False
            connection._t.send(msg)
            actual=model_preset_list(connection,model)
            if not any(x.name==name and not x.id.is_factory for x in actual):
                raise ValueError("The device did not confirm saving the preset")
            return listing(actual)
    if action in ("block-store","block-copy"):
        if DEMO:
            record=deepcopy(block)
            record.pop("virtualDefault",None)
        else:
            current=connection.read_current_preset()
            raw=current.chains[row].models[col]
            if str(current.hash)!=state["identity"] or raw.hash!=model:
                raise ValueError("The selected model changed")
            record=(base64.b64encode(raw.SerializeToString()).decode("ascii"),
                    api.bypass_state(current,row,col))
        if action=="block-copy":
            key=secrets.token_urlsafe(18)
            copies=getattr(editor,"block_copies",{})
            if len(copies)>=32:copies.pop(next(iter(copies)))
            copies[key]=record
            editor.block_copies=copies
            return {"clipboard":key}
        if len(records)>=32 or any(n.casefold()==name.casefold() for n in records):
            raise ValueError("A preset with that name already exists")
        records[name]=record
        store_library(location.stem,records)
        return {"names":sorted(records,key=str.casefold)}
    if action=="block-paste":
        record=getattr(editor,"block_copies",{}).get(data.get("clipboard"))
    else:
        record=records.get(name)
    if record is None:
        raise ValueError("Preset or copied block is no longer available")
    if not DEMO:
        from pyquadcortex.client import preset
        encoded,bypass=record
        record=preset.Model.FromString(base64.b64decode(encoded,validate=True))
        data={**data,"copiedBypass":bypass}
        if action=="block-load" and record.hash!=model:
            raise ValueError("Preset model mismatch")
    return editor.request("block-apply",{**data,"record":record})


def audition_request(action,data):
    current=editor.request("live",{})
    pending=getattr(editor,"audition",None)
    stamp={k:current[k] for k in ("rev","scene","identity")}
    if any(data.get(k)!=v for k,v in stamp.items()):
        raise ValueError("Preset changed during audition")
    if pending and pending["stamp"]!=stamp:
        editor.audition=None
        raise ValueError("The hardware changed during audition")
    if action=="audition-accept":
        editor.audition=None
        return current
    if pending:
        current=editor.request("undo",stamp)
        editor.audition=None
        if current["rev"]!=pending["originalRev"]:
            raise ValueError("Original grid could not be confirmed")
    if action=="audition-cancel":
        return current
    row,col=data.get("row"),data.get("col")
    old=next((b for b in current["blocks"] if (b["row"],b["col"])==(row,col)),None)
    if not old:raise ValueError("Select a block to replace")
    placed=editor.request("place",{**data,**{k:current[k] for k in stamp}})
    if placed["rev"]!=current["rev"]:
        editor.audition=dict(row=row,col=col,original=old["name"],originalRev=current["rev"],
                             stamp={k:placed[k] for k in stamp})
    return placed


def device_request(action, data):
    global connection, editor, browse_only, tuner_meter, live_meters, warm_snapshot, preview_stamp
    if "usbSession" in data and data["usbSession"] != usb_session:
        raise ValueError("USB connection changed")
    if action == "live" and data.get("checkUsb") and not (DEMO or browse_only or usb_attached()):
        warm_snapshot = None
        if connection is not None:
            try:
                disconnect()
            except OSError:
                pass
        return {"usbMissing": True}
    if warm_snapshot is not None:
        stamp, snapshot = warm_snapshot
        warm_snapshot = None
        if action == "live" and perf_counter() - stamp < .85:
            return dict(snapshot, usbSession=usb_session)
    try:
        if action == "release":
            if DEMO:
                return {"paused": False}
            if editor is not None:
                store_library("preview", editor.snapshot())
            disconnect()
            browse_only = True
            return {"paused": True}
        if action == "connect":
            try:
                browse_only = False
                return device_request("live", {})
            except Exception:
                disconnect()
                raise
        if browse_only:
            if action in ("cpu", "tuner", "global-tempo", "io-settings"):
                path = cache_dir / (action + ".json")
                return json.loads(path.read_text(encoding="utf8")) if path.exists() else {}
            if action in ("library", "captures", "presets", "capture-layout", "preset-directory"):
                target = cache_dir / (action + ".json")
                if not target.exists():
                    raise ValueError("저장된 목록이 없습니다. USB 연결 후 읽어 주세요.")
                entries = json.loads(target.read_text(encoding="utf8"))
                if action == "library":
                    entries.pop("access", None)
                    entries.update(load_plugin_status(entries.get("deviceKey"),cache_dir / "controller-plugins"))
                return entries
            if action == "live":
                target = cache_dir / "preview.json"
                return {
                    "paused": True,
                    "preview": json.loads(target.read_text(encoding="utf8"))
                    if target.exists() and not data.get("knownPreview")
                    else None,
                }
            raise ValueError("USB 연결 후 편집할 수 있습니다.")
        if action == "capture-layout" and not data.get("refresh"):
            cached = cache_dir / "capture-layout.json"
            if cached.exists():
                return json.loads(cached.read_text(encoding="utf8"))
        if connection is not None and connection._t.device_lost is not None:
            disconnect()
        if action == "live" and data.get("knownSession") != usb_session:
            data = dict(data, known=None)
        if editor is None:
            ensure_usb_session()
            try:
                editor = Editor(api, connection, connection.startup_directory)
                connection.startup_directory = None
            except TimeoutError as exc:
                # A model catalog timeout must not tear down a healthy meter session.
                raise ValueError("모델 정보를 기다리고 있습니다.") from exc
        if "usbSession" in data and data["usbSession"] != usb_session:
            raise ValueError("USB connection changed")
        try:
            if action == "ir-library":
                if DEMO:
                    return {"entries": []}
                group = data.get("group", "library")
                if group not in ("library", "user", "recent", "favorites"):
                    raise ValueError("Unknown IR folder")
                q = connection
                entries = q.list_irs(folder=q.USER_IRS if group == "user" else None, timeout=5)
                if group in ("recent", "favorites"):
                    items = q.recents(timeout=3).items if group == "recent" else q.favorites(timeout=3, attempts=1)
                    names = {item.name for item in items if item.folder_key in (q.IR_LIBRARY, q.USER_IRS)}
                    entries = [e for e in entries if e.key in names or e.name in names]
                editor.ir_entries.update((e.key, e) for e in entries)
                return {"entries": [{"key": e.key, "name": e.name, "date": e.date,
                                     "timestamp": e.date_ms_since_epoch} for e in entries]}
            if action == "block-meter":
                row,col,idx=data.get("row"),data.get("col"),data.get("index")
                grid=editor.grid or {}
                block=next((b for b in grid.get("blocks",[]) if (b["row"],b["col"])==(row,col)),None)
                if grid.get("identity")!=data.get("identity") or not block or not any(p["index"]==idx and p["type"]=="grMeter" for p in block["params"]):
                    raise ValueError("Meter selection changed")
                if DEMO:return {"value":None}
                frames=live_meters
                from time import monotonic
                from pyquadcortex.client import pa
                now=monotonic()
                with frames.lock:
                    last=frames.block_subscriptions.get((row,col),0)
                    sample=frames.block_levels.get((row,col,idx))
                    if now-last>2:frames.block_subscriptions[row,col]=now
                if now-last>2:
                    t=connection._t
                    t.send(pa.GridModelMeterMessage(request_id=t.next_request_id(),row=row,column=col))
                return {"value":sample[1] if sample and sample[0]>=now-.5 else None}
            if action in ("looper-state","looper-action","looper-layout","looper-swap","looper-reset"):
                grid = editor.grid or {}
                if grid.get("identity") != data.get("identity") or not any(
                    b["model"] == 27000 and (b["row"], b["col"]) == (data.get("row"), data.get("col"))
                    for b in grid.get("blocks", [])
                ):
                    raise ValueError("Select the current Looper X block")
                if action in ("looper-layout","looper-swap","looper-reset"):
                    settings = None if DEMO else connection.settings()
                    order = list(getattr(editor, "loop_order", LOOPER_DEFAULT) if DEMO else settings.looper_stomp_assignments)
                    if sorted(order) != list(range(8)):
                        raise ValueError("Unknown Looper X footswitch layout")
                    if action != "looper-layout":
                        if order != data.get("previous"):
                            raise ValueError("Looper X footswitch layout changed")
                        if action == "looper-reset":
                            order = LOOPER_DEFAULT.copy()
                        else:
                            a,b = data.get("source"),data.get("destination")
                            if any(type(i) is not int or not 0 <= i < 8 for i in (a,b)):
                                raise ValueError("Unknown footswitch")
                            order[a],order[b] = order[b],order[a]
                        if DEMO:
                            editor.loop_order = order
                        else:
                            connection.update_settings(looper_stomp_assignments=order)
                            if list(connection.settings().looper_stomp_assignments) != order:
                                raise ValueError("Quad Cortex did not confirm the assignment")
                    ready = DEMO or bool(settings.midi_over_usb and 1 <= settings.midi_channel <= 16)
                    midi_error = ""
                    if ready and not DEMO:
                        from utilities import looper_midi_output
                        try:
                            looper_midi_output()
                        except (ValueError,OSError) as exc:
                            midi_error = str(exc)
                    return {"order":order,"canReset":order!=LOOPER_DEFAULT,
                            "midiReady":ready, "midiError":midi_error}
                if action == "looper-action":
                    control = data.get("control")
                    release = data.get("release") is True
                    if control not in LOOPER_CC or (release and control not in ("record","punch")):
                        raise ValueError("Unknown looper control")
                progress = None
                flags = {}
                if DEMO:
                    if getattr(editor, "loop_grid", None) is not grid:
                        editor.loop_grid, editor.loop_state = grid, 1
                        editor.loop_recorded = False
                        editor.loop_layers = 0
                        editor.loop_flags = dict(reverse=False, halfSpeed=False, oneShot=False, redoAvailable=False, duplicate=False,punch=False)
                    if action == "looper-action":
                        if release:
                            mode = 16 if control=="punch" else 14 if editor.loop_state==6 else 13
                            block = next(b for b in grid["blocks"] if b["model"]==27000)
                            param = next(p for p in block["params"] if p["index"]==mode)
                            if not param["values"][editor.scene]:
                                if control=="punch":
                                    editor.loop_flags["punch"] = False
                                elif editor.loop_state in (4,6):
                                    editor.loop_state = 2
                        elif control == "record":
                            if editor.loop_state not in (4,6):
                                editor.loop_layers += 1
                                editor.loop_flags["redoAvailable"] = False
                            editor.loop_state = 2 if editor.loop_state in (4,6) else 6 if editor.loop_recorded else 4
                            editor.loop_recorded = True
                        elif control == "undoRedo":
                            if editor.loop_flags["redoAvailable"]:
                                editor.loop_layers += 1
                                editor.loop_flags["redoAvailable"] = False
                            elif editor.loop_layers:
                                editor.loop_layers -= 1
                                editor.loop_flags["redoAvailable"] = True
                            editor.loop_recorded = editor.loop_layers > 0
                            if not editor.loop_recorded:
                                editor.loop_state = 1
                        elif control in editor.loop_flags:
                            editor.loop_flags[control] = not editor.loop_flags[control]
                        elif control == "play" and editor.loop_recorded:
                            editor.loop_state = 1 if editor.loop_state == 2 else 2
                    flags = dict(editor.loop_flags, undoCount=editor.loop_layers)
                    state = editor.loop_state
                elif action == "looper-state":
                    from pyquadcortex.client import pa
                    target = (data["identity"],data["row"],data["col"])
                    frames = live_meters
                    with frames.lock:
                        changed = frames.looper_target != target
                        if changed:
                            if frames.looper_target is not None:
                                frames.looper.Clear()
                            frames.looper_target = target
                        status = pa.LooperStatus()
                        status.CopyFrom(frames.looper)
                    if changed:
                        t = connection._t
                        t.send(pa.LooperMessage(action=pa.MessageAction.READ,request_id=t.next_request_id(),update_type=0))
                    state = status.state
                    if state:
                        flags["availableSeconds"] = status.free_samples / 96000
                    if state:
                        flags["loopSeconds"] = status.loop_length / 96000
                    for field, key in (("in_reverse","reverse"), ("half_speed","halfSpeed"),
                                       ("one_shot","oneShot"), ("redo_available","redoAvailable")):
                        if state:
                            flags[key] = bool(getattr(status, field))
                    if state:
                        flags["punch"] = state == 10
                        flags["duplicate"] = state == 9
                    if state:
                        flags["undoCount"] = status.undo_count
                    if state and 0 <= status.progress <= 1:
                        progress = status.progress
                else:
                    from utilities import send_looper_cc
                    if str(connection.read_current_preset().hash) != data["identity"]:
                        raise ValueError("Preset changed")
                    settings = connection.settings()
                    if not settings.midi_over_usb or not 1 <= settings.midi_channel <= 16:
                        raise ValueError("Check MIDI over USB and MIDI channel in Device Settings")
                    try:
                        send_looper_cc(settings.midi_channel, LOOPER_CC[control], 0 if release else 127)
                    except OSError as exc:
                        raise ValueError(str(exc)) from exc
                    return {}
                return {**flags, "progress": progress, "label": {1:"Ready",2:"Playing",4:"Recording",5:"Armed",6:"Overdubbing",9:"Duplicating",10:"Punching In"}.get(state,"—")}
            pending=getattr(editor,"audition",None)
            if pending and action in ("save-as","preset-delete","preset-copy","gig-press","place","model-version","move","delete","recall","scene","save","undo","redo","edit","assign","bypass","bypass-assign","expression","expression-bypass","stomp","momentary","ir-select","mute-mode","route-edit","route-assign","lane-mute","split","input","output","scene-style","scene-transfer","block-paste","block-load","block-reset","block-default","block-rename","block-delete"):
                raise ValueError("Accept or cancel the audition first")
            if action in ("block-apply","block-native-preset"):
                raise ValueError("Select a saved or copied block")
            if action in ("audition-start","audition-accept","audition-cancel"):
                result=audition_request(action,data)
            elif action in ("block-preset-match","block-presets","block-store","block-copy","block-paste","block-load","block-rename","block-delete","block-default") or (DEMO and action=="block-reset"):
                result=block_tool(action,data)
            else:
                result = editor.request(action, data)
            if isinstance(result, dict) and (action == "live" or "blocks" in result):
                pending=getattr(editor,"audition",None)
                rev=result.get("rev",data.get("known"))
                if pending and (pending["stamp"]["rev"]!=rev or result.get("scene")!=pending["stamp"]["scene"]):
                    pending=editor.audition=None
                result["audition"]={k:pending[k] for k in ("row","col","original")} if pending else None
                result["usbSession"] = usb_session
                if not DEMO:
                    result["gigState"]=connection.gig.state()
            if action == "live" and not DEMO and not hasattr(editor, "boot_read"):
                start_directory_read(editor, initial=True)
                start_directory_read(editor)
        except TimeoutError as exc:
            if action in ("looper-state","looper-action","looper-layout","looper-swap","looper-reset","device-settings","device-set","io-settings","io-set","cpu", "tuner", "global-tempo", "set-tempo", "master-volume", "master-state", "toolbar", "undo", "redo"):
                raise ValueError("본체에서 유틸리티 응답이 지연되었습니다.") from exc
            raise
        if not DEMO and isinstance(result, dict) and "rev" in result and "blocks" in result:
            stamp = (result["rev"], result["scene"], result["dirty"])
            if stamp != preview_stamp:
                store_library("preview", result)
                preview_stamp = stamp
        elif not DEMO and action == "live" and result.get("unchanged"):
            stamp = (data["known"], result["scene"], result["dirty"])
            if stamp != preview_stamp:
                store_library("preview", dict(editor.grid, rev=stamp[0], scene=stamp[1], dirty=stamp[2]))
                preview_stamp = stamp
        if action in ("cpu", "tuner", "global-tempo") and not DEMO:
            store_library(action, result)
        if action in ("io-settings", "io-set") and not DEMO and not (data.get("expressionOnly") or data.get("refresh")):
            store_library("io-settings", result)
        if action == "library" and not DEMO:
            result.update(load_plugin_status(result.get("deviceKey"),cache_dir / "controller-plugins"))
        if action == "capture-layout":
            cached = cache_dir / "capture-layout.json"
            if cached.exists():
                old = json.loads(cached.read_text(encoding="utf8"))
                if result["pinned"] is None:
                    result["pinned"] = old.get("pinned")
                for f in result["folders"]:
                    if f["members"] is None:
                        previous = next(
                            (x for x in old["folders"] if x["key"] == f["key"]), None
                        )
                        if previous:
                            f["members"] = previous["members"]
        if action in ("library", "captures", "presets", "capture-layout", "preset-directory") and not DEMO:
            store_library(action, result)
        return result
    except (KeyError, IndexError, TypeError) as exc:
        raise ValueError("Invalid editor request") from exc
    except ValueError:
        raise
    except Exception:
        disconnect()
        raise


def preload_preset():
    global warm_snapshot
    try:
        state = device_request("live", {})
        warm_snapshot = (perf_counter(), state)
    except Exception as exc:
        print(f"Initial preset read: {exc}", flush=True)


def renew_meters(frames):
    if live_meters is frames and connection is not None and not browse_only:
        from pitch import subscribe_gate_meters
        subscribe_gate_meters(connection, True)


def start_directory_read(current, refresh=False, initial=False):
    attr = "boot_read" if initial else "directory_read"
    pending = getattr(current, attr, None)
    if pending is None or (pending.done() and (refresh or pending.exception() is not None)):
        ready = Future()
        if not initial:
            current.groups_ready.clear()
        if initial:
            current.directory_ready = ready
        def scan():
            try:
                if refresh:
                    current.capture_details = None
                folders = current.scan_directory(lambda: ready.set_result(None),
                                                 initial=initial and current.startup_directory is not None)
            except Exception as exc:
                current.capture_ready.set()
                if not initial:
                    current.groups_ready.set()
                if not ready.done():
                    ready.set_exception(exc)
                raise
            if not ready.done():
                ready.set_result(None)
            if current is editor:
                if not initial:
                    store_library("preset-directory", folders)
                    index = [{k:f[k] for k in ("key","name","local")} for f in folders]
                    if current.device_key:
                        store_library("setlists-" + current.device_key, index)
                    current.folder_index = index
                if current.capture_root is not None:
                    store_library("captures", current.captures())
            return folders
        pending = DIRECTORY.submit(scan)
        setattr(current, attr, pending)
    return pending


def known_folders(current):
    if current is not editor:
        raise ValueError("USB 연결이 변경되었습니다.")
    if current.folder_index is None:
        current.read_device_identity()
        if current.device_key:
            try:
                index = json.loads((cache_dir / ("setlists-" + current.device_key + ".json")).read_bytes())
                if isinstance(index,list) and index and all(isinstance(f,dict) and
                        isinstance(f.get("key"),str) and isinstance(f.get("name"),str) for f in index):
                    current.folder_index = index
            except (OSError, ValueError):
                pass
    return current.folder_index


def directory_data(action, data):
    current = editor
    collecting = False
    if DEMO:
        folders = current.request("preset-directory", {})
    elif browse_only:
        path = cache_dir / "preset-directory.json"
        folders = json.loads(path.read_text(encoding="utf8")) if path.exists() else []
    elif current is not None and action == "directory-index" and data.get("includeEntries"):
        pending = USB.submit(start_directory_read, current, bool(data.get("refresh"))).result()
        try:
            folders = pending.result()
        except (ValueError,TimeoutError):
            if current is not editor or not current.directory_folders:
                raise
            return dict(folders=list(current.directory_folders.values()), partial=True)
        if current is not editor:
            raise ValueError("USB 연결이 변경되었습니다.")
    elif current is not None:
        early = action == "directory-index" and data.get("early")
        if early:
            USB.submit(start_directory_read, current, initial=True).result()
            current.directory_ready.result()
            folders = list(current.directory_folders.values())
        else:
            if data.get("finishDiscovery") and getattr(current,"directory_read",None):
                current.directory_read.result()
            index = current.folder_index
            if action == "directory-group" and data.get("name") == "My Presets":
                index = [dict(name="My Presets", key=str(current.api.Setlist.USER))]
            if index is None:
                index = USB.submit(known_folders, current).result()
            refresh = bool(data.get("refresh")) and action == "directory-index"
            if index is None or refresh:
                pending = USB.submit(start_directory_read, current, refresh).result()
                if data.get("groups"):
                    current.groups_ready.wait()
                    collecting = not pending.done()
                if not collecting:
                    pending.result()
                index = list(current.directory_folders.values())
            if action == "directory-group":
                def read_group():
                    if current is not editor:
                        raise ValueError("USB 연결이 변경되었습니다.")
                    return [current.read_preset_folder(f["key"]) for f in index if f["name"] == data.get("name")]
                folders = USB.submit(read_group).result()
            else:
                folders = [{**f, **current.directory_folders.get(f["key"], {})} for f in index]
        if current is not editor:
            raise ValueError("USB 연결이 변경되었습니다.")
    else:
        raise ValueError("USB 연결을 기다리는 중입니다.")
    if action == "directory-index" and data.get("includeEntries"):
        return dict(folders=folders)
    if action == "directory-group":
        matching = [f for f in folders if f["name"] == data.get("name")]
        rows = [entry for f in matching for entry in f["entries"]]
        if data.get("includeSlots"):
            return dict(rows=rows, folders=[{k:f[k] for k in ("key","name","local","emptySlots") if k in f} for f in matching])
        return rows
    return dict(collecting=collecting, folders=[{k:f[k] for k in ("name","local","key","emptySlots") if k in f} for f in folders],
                presets=[entry for f in folders if f["name"]=="My Presets" for entry in f.get("entries",[])])


plugin_job_lock = Lock()
plugin_job = {}


def plugin_refresh(action, data):
    from plugin_sync import probe_plugins

    with plugin_job_lock:
        if action == "plugin-refresh-status":
            if not plugin_job or data.get("ticket") != plugin_job["ticket"]:
                raise ValueError("검사 내역을 찾을 수 없습니다.")
            return dict(plugin_job)
        if plugin_job.get("phase") in ("prepare", "testing", "restore"):
            raise ValueError("이미 플러그인을 검사하고 있습니다.")
        if DEMO or browse_only or editor is None:
            raise ValueError("Quad Cortex를 USB로 연결하세요.")
        target = editor
        ticket = secrets.token_hex(8)
        plugin_job.clear()
        plugin_job.update(ticket=ticket, phase="prepare", completed=0, total=0)
        initial = dict(plugin_job)

    def report(phase, completed, total, product=None):
        with plugin_job_lock:
            plugin_job.update(phase=phase, completed=completed, total=total, product=product)

    def probe():
        try:
            if editor is not target:
                raise ValueError("USB 연결이 변경되었습니다.")
            result = probe_plugins(target, data, report)
            save_snapshot(result, cache_dir / "controller-plugins", probe=True)
        except Exception as exc:
            with plugin_job_lock:
                plugin_job.update(phase="error", error=str(exc) or type(exc).__name__)
            raise
        with plugin_job_lock:
            plugin_job.update(phase="done", result=result)
        return result

    future = USB.submit(probe)
    return initial if data.get("progress") else future.result()


def operate(action, data):
    if action in ("captures", "capture-layout") and not (DEMO or browse_only):
        current = editor
        if current is None:
            raise ValueError("USB 연결을 기다리는 중입니다.")
        if action == "captures":
            if not hasattr(current, "boot_read"):
                USB.submit(start_directory_read, current, initial=True).result()
            current.capture_ready.wait()
            if current is not editor:
                raise ValueError("USB 연결이 변경되었습니다.")
            if current.capture_root is None and data.get("preload"):
                return None
            if current.capture_root is not None:
                result = current.captures()
            else:
                # Fallback HID listing also stays off the interactive USB queue.
                result = DIRECTORY.submit(current.captures).result()
            if current is not editor:
                raise ValueError("USB 연결이 변경되었습니다.")
            return result
        else:
            scan = USB.submit(start_directory_read, current, bool(data.get("refresh"))).result()
            if data.get("early") and not data.get("refresh"):
                current.capture_ready.wait()
                if current is editor and current.capture_folders:
                    return current.read_capture_layout(details=False)
            try:
                scan.result()
            except ValueError:
                if not current.capture_folders:
                    raise
            if current is not editor:
                raise ValueError("USB 연결이 변경되었습니다.")
            if data.get("early"):
                return current.read_capture_layout(details=False)
            def details():
                if current.capture_details is None:
                    result = current.read_capture_layout()
                    if current is editor:
                        store_library("capture-layout", result)
                        current.capture_details = result
                    return result
                return current.capture_details
            result = DIRECTORY.submit(details).result()
            if current is not editor:
                raise ValueError("USB 연결이 변경되었습니다.")
            return result
    if action == "captures" and data.get("preload") and (DEMO or browse_only):
        return None
    if action == "io-settings" and data.get("preview"):
        from io_settings import io_defaults
        return io_defaults()
    if action == "external-wifi":
        from pi_settings import external_wifi
        return external_wifi(PI_CONFIG, data)
    if action in ("online-check","online-install"):
        if not os.environ.get("QC_HEALTH_ID"):
            raise ValueError("리모트 디바이스 설치 환경이 필요합니다.")
        from pi_settings import online_update
        return online_update(data.get("build"), action == "online-install")
    if action == "update-status":
        if not os.environ.get("QC_HEALTH_ID"):
            return {"available": False}
        from updater import state
        current = state()
        return {"available": True, "status": current["status"], "ticket": current.get("ticket")}
    if action == "settings-language":
        from pi_settings import settings_language
        return settings_language(PI_PATH, data)
    if action in ("pi-settings", "pi-set"):
        return pi_request(PI_PATH, data, action == "pi-set")
    if action in ("directory-index", "directory-group"):
        return directory_data(action, data)
    if action == "presets" and not DEMO and not browse_only:
        current = editor
        if current is not None:
            entries = current.cached_presets()
            if entries is not None:
                return entries
    snapshots = cache_dir / "controller-plugins"
    if action == "plugin-import":
        return save_snapshot(data,snapshots)
    if action in ("plugin-refresh", "plugin-refresh-status"):
        return plugin_refresh(action, data)
    if action == "preview":
        cached = {}
        if not DEMO:
            for entry in ("preview", "library", "presets"):
                try:
                    cached[entry] = json.loads((cache_dir / (entry + ".json")).read_text(encoding="utf8"))
                    if entry == "library":
                        cached[entry].pop("access", None)
                        for field in ("owned", "inactive", "unknown", "checkedAt"):
                            cached[entry].pop(field, None)
                except (OSError, ValueError):
                    pass
        return cached
    if action == "io-meter":
        frames = live_meters
        return frames.snapshot()["io"] if frames and not browse_only else {}
    if action == "beat":
        client = connection
        if client is None or browse_only or DEMO:
            return {}
        from pyquadcortex.client import pa
        try:
            msg = client._t.await_broadcast(
                pa.GlobalTempoMessage, lambda: None, timeout=.24,
                match=lambda m: m.HasField("metronome_status"),
            )
            return {"beat": msg.metronome_status.current_beat}
        except TimeoutError:
            return {}
    if action == "gate-meter":
        row = data.get("row")
        if type(row) is not int or not 0 <= row < 4:
            raise ValueError("Invalid input gate row")
        frames = live_meters
        return {"value": frames.snapshot()["gates"].get(row) if frames and not browse_only else None}
    if action == "meters":
        if browse_only or DEMO or connection is None:
            return {}
        frames = live_meters
        if frames and frames.needs_subscription():
            USB.submit(renew_meters, frames)
        return frames.snapshot(data.get("settings") is True, data.get("settingsRevision"), data.get("afterFrame")) if frames else {}
    if action in ("pitch", "tuner-stop", "tuner-input", "tuner-mute"):
        meter = tuner_meter
        if DEMO and action == "tuner-mute":
            return USB.submit(device_request, action, data).result()
        if (meter is None or browse_only) and action in ("tuner-mute", "tuner-input") and not DEMO:
            raise ValueError("본체가 연결된 상태에서 변경할 수 있습니다.")
        if meter is None or browse_only or DEMO:
            return {}
        owner = data.get("owner")
        if not isinstance(owner, str) or not 1 <= len(owner) <= 80:
            raise ValueError("Invalid tuner session")
        if action == "pitch":
            frames=live_meters
            if frames and meter.lease(owner,data.get("mode")):
                return {"hz":frames.latest_pitch()}
            return {"hz":None}
        if action == "tuner-input":
            return meter.set_control(owner, "input_port_id", data.get("input"))
        if action == "tuner-mute":
            return meter.set_control(owner, "mute", data.get("mute"))
        meter.stop(owner)
        return {}
    return USB.submit(device_request, action, data).result()


def maintain_lcd_connection():
    # Same serial worker, connection and tuner lease manager as the web editor.
    if browse_only or DEMO:
        return
    if not usb_attached():
        if connection:
            disconnect()
        return
    ensure_usb_session()
    if live_meters and live_meters.needs_subscription():
        renew_meters(live_meters)


def publish_lcd():
    from time import monotonic, sleep
    endpoint = "/run/cortex-lcd/frames"
    future = None
    last_error = None
    next_check = 0
    next_usb = 0
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sock:
        sock.setblocking(False)
        while True:
            if not os.path.exists(endpoint):
                sleep(1)
                continue
            now = monotonic()
            if now >= next_check:
                # A directory or model-catalog read can occupy the USB worker for seconds.
                # The tuner lease uses its own lock, just like the web footer's meter.
                meter = tuner_meter
                if meter is not None and not browse_only:
                    try:
                        meter.lease("local-lcd","footer")
                    except Exception as exc:
                        if str(exc) != last_error:
                            print(f"LCD tuner: {exc}", flush=True)
                            last_error = str(exc)
                next_check = now + 1
            if now >= next_usb and (future is None or future.done()):
                error = str(future.exception()) if future and future.exception() else None
                if error and error != last_error:
                    print(f"LCD USB: {error}", flush=True)
                last_error = error
                future = USB.submit(maintain_lcd_connection)
                next_usb = now + 1
            frames = live_meters
            data = frames.lcd_sample() if frames and not browse_only else {}
            data.update(stamp=now, connected=bool(frames and not browse_only))
            try:
                sock.sendto(json.dumps(data, allow_nan=False).encode(), endpoint)
            except (OSError, ValueError):
                pass
            sleep(.04)


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        if self.path not in ("/api/meters", "/api/io-meter", "/api/gate-meter", "/api/master-state") or code != 200:
            super().log_request(code, size)

    def send(self, status, content, mime, cookie=None):
        self.send_response(status)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/app-health" and os.environ.get("QC_HEALTH_ID") and self.client_address[0] == "127.0.0.1":
            return self.send(200, os.environ["QC_HEALTH_ID"].encode(), "text/plain")
        if self.path.startswith("/wifi-ready/") and PI_CONFIG:
            from pi_settings import external_wifi
            try:
                network = external_wifi(PI_CONFIG, {"action":"status"})
            except (OSError, ValueError):
                network = {}
            if network.get("phase") != "trial" or network.get("ticket") != self.path.split("/")[-1]:
                return self.send_error(404)
            self.path = "/pi-ready"
        if self.path == "/pi-ready" and PI_CONFIG:
            self.send_response(200)
            data = boot_proof(PI_CONFIG).encode("ascii")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path == "/app.js":
            return self.send(200, (ROOT / "app.js").read_bytes(), "text/javascript")
        if self.path.partition("?")[0] != "/":
            return self.send_error(404)
        self.send(200, (ROOT / "index.html").read_bytes(), "text/html; charset=utf-8")

    def do_POST(self):
        key = self.headers.get("X-QC-Key")
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        canonical = remote_url(PI_CONFIG) if PI_CONFIG else ""
        same_origin = bool(canonical and canonical == origin == "http://" + host)
        direct = bool(PI_CONFIG.get("wifi") and hotspot_request(self.connection.getsockname(), self.client_address[0], host, origin))
        current = None
        if same_origin and BROWSERS and self.headers.get("Cookie"):
            cookies = SimpleCookie()
            try:
                cookies.load(self.headers["Cookie"])
                if "cortex_browser" in cookies:
                    current = BROWSERS.identify(cookies["cortex_browser"].value)
            except CookieError:
                pass
        if key != TOKEN and not (key is not None and (direct or current)):
            reason = "shared-network" if PI_CONFIG else "key-required"
            if PI_CONFIG and self.connection.getsockname()[0] == address(PI_CONFIG["url"])[0]:
                reason = "hotspot-access"
            return self.send(403, json.dumps({"reason":reason}).encode(), "application/json")
        cookie = None
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.path == "/api/update-zip":
                if not os.environ.get("QC_HEALTH_ID"):
                    raise ValueError("업데이트 설치 환경이 필요합니다.")
                from updater import upload
                self.connection.settimeout(30)
                result = upload(self.rfile, length)
                return self.send(202, json.dumps(result).encode(), "application/json")
            if not 0 < length <= 1024:
                raise ValueError("잘못된 요청 크기입니다.")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("잘못된 요청입니다.")
            action = self.path.removeprefix("/api/")
            started = perf_counter()
            if action == "device-reset":
                if not direct or not PI_CONFIG:
                    return self.send(403,b'{"reason":"hotspot-access"}',"application/json")
                from pi_settings import external_wifi
                if data.get("action") not in ("prepare-full","reset-full","reset-network","forget-external"):
                    raise ValueError("Unknown reset action")
                result = external_wifi(PI_CONFIG,data,allow_reset=True)
            elif action.startswith("browser-"):
                if action != "browser-status" and not (direct and same_origin and BROWSERS):
                    return self.send(403, b'{"reason":"hotspot-access"}', "application/json")
                if action == "browser-register" and not current:
                    token = BROWSERS.update(name=data.get("name"))
                    current = BROWSERS.identify(token)
                    cookie = f"cortex_browser={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000"
                elif action == "browser-revoke":
                    BROWSERS.update(remove=str(data.get("id","")))
                    if current == data.get("id"):
                        current = None
                        cookie = "cortex_browser=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"
                elif action not in ("browser-status","browser-register"):
                    raise ValueError("Unknown browser action")
                result = dict(url=canonical, direct=direct, current=current, available=bool(BROWSERS),
                              browsers=BROWSERS.browsers() if direct and same_origin and BROWSERS else [])
            else:
                result = operate(action, data)
                if current and action == "pi-set" and "reconnect" in result and not data.get("key") and result["hostname"] == socket.gethostname().lower() and address(result["url"])[1] == PORT:
                    result["reconnect"]["url"] = remote_url({"url":result["url"]})+"/"
                if current and action == "external-wifi" and isinstance(result,dict):
                    result.pop("accessKey", None)

            if self.path not in ("/api/meters", "/api/io-meter", "/api/gate-meter", "/api/master-state"):
                print(f"{self.path} {perf_counter() - started:.2f}s", flush=True)
            status = 200
        except Exception as exc:
            status = 400 if isinstance(exc, ValueError) else 503
            result = dict(error=str(exc) or type(exc).__name__)
        self.send(status, json.dumps(result).encode(), "application/json", cookie)


if __name__ == "__main__":
    if not DEMO:
        api = setup()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    try:
        ips = set(socket.gethostbyname_ex(socket.gethostname())[2]) | {"127.0.0.1"}
    except OSError:
        ips = {"127.0.0.1"}
    for ip in sorted(ips):
        print(f"http://{ip}:{PORT}/" + ("" if PI_CONFIG or os.getenv("QC_WEB_KEY") else f"#{TOKEN}"), flush=True)
    if not DEMO and not browse_only:
        USB.submit(preload_preset)
    if sys.platform == "linux" and PI_CONFIG and not DEMO:
        from threading import Thread
        Thread(target=publish_lcd, daemon=True, name="lcd-telemetry").start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        USB.submit(disconnect).result()
        USB.shutdown()
        DIRECTORY.shutdown()
