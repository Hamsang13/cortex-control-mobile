"""One-time local hotspot enrollment; run as the service account."""
import json
import html
import re
import secrets
import socket
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs
from pi_settings import remote_url, validate_hostname, write_config

HOST = "10.42.0.1:8765"
URL = "http://" + HOST


def label(en, ko):
    return f'<span lang="en">{html.escape(en)}</span><span lang="ko">{html.escape(ko)}</span>'


PAGE_START = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Cortex Remote</title>
<style>
body { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
input:is(:not([type]), [type=text], [type=search], [type=email], [type=url], [type=tel], [type=password], [type=number]), textarea {
  -webkit-user-select: text; user-select: text; -webkit-touch-callout: default;
}
*{box-sizing:border-box}html{color-scheme:dark}body{margin:0;min-height:100vh;min-height:100dvh;padding-bottom:calc(clamp(36px,6vh,64px) + env(safe-area-inset-bottom,0px));background:#0b0b0c;color:#eee;font:15px/1.5 system-ui,sans-serif}
header{display:flex;align-items:center;justify-content:space-between;padding:10px clamp(16px,4vw,48px);border-bottom:1px solid #303032;background:#121213}
header strong{font-size:17px}
header label{display:flex;align-items:center;gap:7px;color:#ddd;font-size:13px}
header select{min-height:40px;padding:0 9px;border:1px solid #555;border-radius:7px;background:#222224;color:#fff;font:inherit;cursor:pointer}
header select:focus-visible{outline:2px solid #5ce477}
@media(max-width:380px){header label>span{display:none}}
main{max-width:490px;margin:clamp(24px,8vh,80px) auto 0;padding:24px 24px 32px;background:#1a1a1c;border:1px solid #343436;border-radius:12px}
h1{font-size:22px;margin:0}p{color:#bcbcbf}form label{display:block;margin:16px 0}
input,button{font:inherit;width:100%;padding:10px 12px;border-radius:6px}input{display:block;margin-top:5px;background:#111113;color:#eee;border:1px solid #444}
input[hidden]{display:none}input:focus-visible,button:focus-visible{outline:2px solid #5ce477}button{cursor:pointer;background:#65e882;border:0;color:#101713;font-weight:650}a{color:#65e882}
dialog{max-width:min(390px,90vw);background:#1a1a1c;color:#eee;border:1px solid #444;border-radius:10px}dialog::backdrop{background:#000a}dialog button+button{margin-top:8px}details{margin:14px 0}summary{cursor:pointer;color:#65e882;padding:6px 0}
.address-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:5px}
.address-row input{margin:0;width:clamp(85px,32vw,148px);min-width:0}
.address-row button{width:auto;margin-left:auto;padding:8px 10px;background:#303034;color:#eee}
.address-row small{white-space:nowrap;color:#bcbcbf}
html[lang=en] span[lang=ko],html[lang=ko] span[lang=en]{display:none}
@media(max-width:540px){main{margin:20px 12px 0;padding:18px 18px 26px}}
</style><header><strong>Cortex Remote</strong><label title="Language / 언어">
<span lang="en">Language</span><span lang="ko">언어</span>
<select aria-label="Language / 언어" id="language" form="setup-form" name="language"><option value="en">English</option><option value="ko">한국어</option></select></label></header><main>"""

LANGUAGE_SCRIPT = """<script>
const menu=document.querySelector('#language');
function applyLanguage(lang){menu.value=lang;document.documentElement.lang=lang}
if(document.documentElement.dataset.languageFixed){applyLanguage(document.documentElement.lang)}
else try{applyLanguage(localStorage.getItem('cortex.settings.language')==='ko'?'ko':'en')}catch{}
menu.onchange=()=>{applyLanguage(menu.value);try{localStorage.setItem('cortex.settings.language',menu.value)}catch{}};
</script></html>"""


def home_screen_controls():
    return f"""<details><summary>{label("Add to Home Screen","홈 화면에 추가")}</summary>
<p>{label("After joining your private Wi-Fi, open the remote address in Safari. Tap Share, then Add to Home Screen.",
"개인 Wi-Fi에 연결한 뒤 Safari에서 리모트 주소를 여세요. 공유 메뉴에서 홈 화면에 추가를 누르세요.")}</p></details>"""


def copy_controls(value, field="remoteUrl"):
    address = field == "remoteUrl"
    caption = label("Remote address","리모트 주소") if address else label("Wi-Fi password","Wi-Fi 비밀번호")
    button = label("Copy remote address","리모트 주소 복사") if address else label("Copy Wi-Fi password","Wi-Fi 비밀번호 복사")
    return f"""<label>{caption}
<input id="{field}" readonly value="{html.escape(value, quote=True)}"></label>
<button type="button" id="{field}Copy">{button}</button>
<p role="status" id="{field}Status"></p>
<script>
document.querySelector('#{field}Copy').onclick=async()=>{{
 const input=document.querySelector('#{field}');
 let copied=false;
 try{{if(navigator.clipboard){{await navigator.clipboard.writeText(input.value);copied=true}}}}catch{{}}
 if(!copied){{input.focus();input.select();input.setSelectionRange(0,input.value.length);
 try{{copied=document.execCommand('copy')}}catch{{}}}}
 document.querySelector('#{field}Status').textContent=document.documentElement.lang==='ko'?
 (copied?'복사했습니다.':'선택한 주소를 길게 눌러 복사하세요.'):(copied?'Copied.':'Touch and hold the selected address to copy.');
}};
</script>"""


class Setup(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def page(self, body, status=200, language=None):
        start = PAGE_START if language is None else PAGE_START.replace('<html lang="en">', f'<html lang="{language}" data-language-fixed="1">', 1)
        data = (start + body + "</main>" + LANGUAGE_SCRIPT).encode()
        self.send_response(status)
        self.send_header("Content-Type","text/html; charset=utf-8")
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path != "/" or self.headers.get("Host") != HOST:
            return self.send_error(404)
        recovery = self.server.config.with_name(".network-recovery.json")
        previous = json.loads(recovery.read_text()) if recovery.exists() else {}
        hostname = html.escape(previous.get("hostname") or socket.gethostname().lower(), quote=True)
        self.page(f"""<h1>{label("Initial setup","Cortex Remote 최초 설정")}</h1>
<p>{label("Keep your Wi-Fi name and password. Saving will close the setup hotspot.","새 Wi-Fi 이름과 비밀번호를 보관하세요. 저장하면 설치용 Wi-Fi가 닫힙니다.")}</p>
<p>{label("If this setup window does not open automatically, visit","설정창이 자동으로 열리지 않으면 다음 주소를 여세요.")} <a href="{URL}/">{URL}/</a></p>
{home_screen_controls()}
<form method="post" action="{URL}/" id="setup-form"><input type="hidden" name="proof" value="{self.server.nonce}">
<label>{label("Wi-Fi name","사용할 Wi-Fi 이름")}<input name="ssid" required maxlength="32" value="Cortex-Remote-{secrets.token_hex(2)}"></label>
<label>{label("Wi-Fi password","새 Wi-Fi 비밀번호")}<input name="wifi" maxlength="63" autocomplete="new-password"></label>
<label for="hostname">{label("Remote address name (optional)","리모트 주소 이름 (선택)")}</label>
<div class="address-row"><small>http://</small>
<input id="hostname" name="hostname" value="{hostname}" data-default-name="{hostname}" maxlength="63" autocapitalize="none" spellcheck="false">
<small>.local:8765/</small><button type="button" id="copy-preview">{label("Copy","복사")}</button></div>
<input id="copy-preview-fallback" readonly hidden aria-label="Remote address">
<small id="copy-preview-status" role="status"></small>
<input type="hidden" name="open_confirmed" value="0">
<p>{label("On the new Wi-Fi, open the link shown after saving.", "새 Wi-Fi에 연결한 뒤 저장 완료 화면의 링크를 여세요.")}</p><button>{label("Save and start hotspot","저장하고 개인 핫스팟 시작")}</button></form>
<dialog id="open-wifi-dialog" aria-labelledby="open-wifi-title">
<h2 id="open-wifi-title">{label("Create an open Wi-Fi network?","비밀번호 없는 Wi-Fi로 설정할까요?")}</h2>
<p>{label("Anyone nearby can join this Wi-Fi. Cortex Remote still requires its access key.",
"주변 누구나 이 Wi-Fi에 연결할 수 있습니다. Cortex Remote에 접속하려면 접속 키가 필요합니다.")}</p>
<button type="button" id="cancel-open">{label("Cancel","취소")}</button>
<button type="button" id="confirm-open">{label("Save without a Wi-Fi password","비밀번호 없이 저장")}</button></dialog>
<script>
const setupForm=document.querySelector('#setup-form');
const confirmDialog=document.querySelector('#open-wifi-dialog');
document.querySelector('#copy-preview').onclick=async()=>{{
 const field=setupForm.elements.hostname;
 const name=(field.value.trim() || field.dataset.defaultName).toLowerCase();
 const status=document.querySelector('#copy-preview-status');
 const ko=document.documentElement.lang==='ko';
 if(!/^[a-z0-9](?:[a-z0-9-]{{0,61}}[a-z0-9])?$/.test(name)){{
   status.textContent=ko?'주소 이름은 영문·숫자·하이픈으로 입력하세요.':'Use letters, numbers, and internal hyphens.';
   return;
 }}
 const url='http://'+name+'.local:8765/';
 let copied=false;
 try{{if(navigator.clipboard){{await navigator.clipboard.writeText(url);copied=true}}}}catch{{}}
 if(!copied){{
   const fallback=document.querySelector('#copy-preview-fallback');
   fallback.value=url;fallback.hidden=false;fallback.focus();fallback.select();fallback.setSelectionRange(0,url.length);
   try{{copied=document.execCommand('copy')}}catch{{}}
   if(copied)fallback.hidden=true;
 }}
 status.textContent=copied?(ko?'복사했습니다.':'Copied.'):(ko?'선택한 주소를 길게 눌러 복사하세요.':'Touch and hold the selected address to copy.');
}};

setupForm.addEventListener('submit', event=>{{
 if(setupForm.elements.wifi.value || setupForm.elements.open_confirmed.value==='1')return;
 event.preventDefault();confirmDialog.showModal();
}});
document.querySelector('#cancel-open').onclick=()=>confirmDialog.close();
document.querySelector('#confirm-open').onclick=()=>{{
 setupForm.elements.open_confirmed.value='1';confirmDialog.close();setupForm.requestSubmit();
}};
</script>""")

    def setup_error(self, en, ko, language, status=400):
        self.page(f'<h1>{label("Setup could not be saved", "설정을 저장하지 못했습니다")}</h1>'
                  f'<p role="alert">{label(en, ko)}</p>'
                  f'<a href="{URL}/">{label("Back to initial setup", "초기 설정으로 돌아가기")}</a>',
                  status, language)

    def do_POST(self):
        origin = self.headers.get("Origin")
        if self.path != "/" or self.headers.get("Host") != HOST or origin not in (None, "null", URL):
            return self.setup_error("Open the setup address directly and try again.",
                                    "초기 설정 주소를 직접 열고 다시 시도하세요.", "en", 403)
        # Captive assistants can send an opaque Origin. Every save still
        # requires the nonce read from this Pi's setup page.
        language = "en"
        try:
            n = int(self.headers.get("Content-Length",0))
            if not 0 < n < 2048:
                return self.send_error(400)
            values = parse_qs(self.rfile.read(n).decode(), strict_parsing=True, keep_blank_values=True)
            language = "ko" if values.get("language") == ["ko"] else "en"
            if values["proof"] != [self.server.nonce]:
                return self.setup_error("This setup page expired. Open it again and retry.",
                                        "설정 페이지가 만료됐습니다. 다시 열어 시도하세요.", language, 403)
            cfg = {k:values[k][0] for k in ("ssid","wifi")}
            if cfg["ssid"] in ("Cortex Remote","Cortex-Remote-Setup"):
                return self.setup_error("Choose a name different from the setup network.",
                                        "설치용 Wi-Fi와 다른 이름을 입력하세요.", language)
            if not cfg["ssid"].strip() or not cfg["ssid"].isprintable() or len(cfg["ssid"].encode()) > 32:
                return self.setup_error("Use a Wi-Fi name of at most 32 bytes. Korean characters use multiple bytes.",
                                        "Wi-Fi 이름은 최대 32바이트입니다. 한글은 한 글자에 여러 바이트를 사용합니다.", language)
            if not cfg["wifi"] and values.get("open_confirmed") != ["1"]:
                return self.setup_error("Confirm the open Wi-Fi setting before saving.",
                                        "비밀번호 없는 Wi-Fi 설정을 확인해 주세요.", language)
            if cfg["wifi"] and not re.fullmatch(r"[ -~]{8,63}", cfg["wifi"]):
                return self.setup_error("Use 8–63 English letters, numbers, spaces, or symbols for the password.",
                                        "비밀번호는 영문·숫자·공백·기호로 8~63자를 입력하세요.", language)
            try:
                saved = self.server.config.with_name(".network-recovery.json")
                previous = json.loads(saved.read_text()) if saved.exists() else {}
                requested = values.get("hostname", [""])[0].strip().lower()
                cfg["hostname"] = validate_hostname(requested or previous.get("hostname") or socket.gethostname().lower())
            except ValueError:
                return self.setup_error("Use letters, numbers, and internal hyphens for the address name.",
                                        "주소 이름은 영문·숫자·하이픈으로 입력하세요.", language)
            cfg["language"] = language
            cfg.update(key=secrets.token_urlsafe(18), url=URL, revision=secrets.token_hex(8))
            if previous:
                cfg = dict(previous, ssid=cfg["ssid"], wifi=cfg["wifi"], url=URL,
                           revision=cfg["revision"], language=cfg["language"], hostname=cfg["hostname"])
            write_config(self.server.config, cfg)
        except (KeyError, ValueError):
            return self.setup_error("Check the Wi-Fi name and password, then retry.",
                                    "Wi-Fi 이름과 비밀번호를 확인하고 다시 시도하세요.", language)
        ssid = cfg["ssid"]
        fragment = "" if cfg["wifi"] else "#" + cfg["key"]
        remote = remote_url(cfg) + "/" + fragment
        instruction = label(f"Join {ssid} in Wi-Fi Settings, then open Cortex Remote.",
                            f"Wi-Fi 설정에서 {ssid}에 연결한 뒤 Cortex Remote를 여세요.")
        wifi_details = copy_controls(cfg["wifi"], "wifiPassword") if cfg["wifi"] else f'<p>{label("This Wi-Fi has no password.","이 Wi-Fi에는 비밀번호가 없습니다.")}</p>'
        self.page(f'<h1>{label("Settings saved", "설정을 저장했습니다")}</h1>'
                  f'<p>{instruction}</p>'
                  f'<p>{label("The setup Wi-Fi stays open for 20 seconds so you can copy these details. Switching typically takes about 20–40 seconds after saving. If the new network does not appear, check the Wi-Fi list again.",
                              "아래 정보를 복사할 수 있도록 초기 Wi-Fi가 20초 동안 열려 있습니다. 새 Wi-Fi가 보이기까지는 저장 후 약 20~40초가 걸릴 수 있습니다. 보이지 않으면 Wi-Fi 목록을 다시 확인하세요.")}</p>'
                  + wifi_details + copy_controls(remote) + home_screen_controls() + f'<a href="{remote}">{label("Open Cortex Remote","Cortex Remote 열기")}</a>'
                  + f'<p>{label("Manual address","수동 접속 주소")} <a href="{URL}/{fragment}">{URL}/</a></p>',
                  language=cfg["language"])


def enroll(path):
    with HTTPServer(("10.42.0.1",8765), Setup) as server:
        server.nonce = secrets.token_urlsafe(24)
        server.config = path
        while not path.exists():
            server.handle_request()


if __name__ == "__main__":
    enroll(Path(sys.argv[1]))
