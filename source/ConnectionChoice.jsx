import React,{useEffect,useState} from "react";
import {bluetoothMode} from "./bleTransport";

let installPrompt;
window.addEventListener("beforeinstallprompt",event=>{
  event.preventDefault();
  installPrompt=event;
});
window.addEventListener("appinstalled",()=>{installPrompt=null});

function DisplayControls({language}){
  const isFullscreen=()=>Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const [fullscreen,setFullscreen]=useState(isFullscreen);
  const [fullscreenError,setFullscreenError]=useState(false);
  useEffect(()=>{
    const changed=()=>{setFullscreen(isFullscreen());setFullscreenError(false)};
    const failed=()=>setFullscreenError(true);
    for(const name of ["fullscreenchange","webkitfullscreenchange"])document.addEventListener(name,changed);
    for(const name of ["fullscreenerror","webkitfullscreenerror"])document.addEventListener(name,failed);
    return ()=>{
      for(const name of ["fullscreenchange","webkitfullscreenchange"])document.removeEventListener(name,changed);
      for(const name of ["fullscreenerror","webkitfullscreenerror"])document.removeEventListener(name,failed);
    };
  },[]);
  async function toggleFullscreen(){
    const target=isFullscreen()?document:document.documentElement;
    const action=target===document
      ? document.exitFullscreen || document.webkitExitFullscreen
      : target.requestFullscreen || target.webkitRequestFullscreen;
    setFullscreenError(false);
    try{
      if(!action || (target!==document && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled)===false)){
        setFullscreenError(true);return;
      }
      await action.call(target);
    }catch{setFullscreenError(true)}
  }
  const [help,showHelp]=useState(false);
  if(navigator.standalone || matchMedia("(display-mode: standalone)").matches)return null;
  const ko=language==="ko";
  const apple=/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
  async function add(){
    if(!installPrompt){showHelp(v=>!v);return}
    const prompt=installPrompt;
    installPrompt=null;
    try{await prompt.prompt()}catch{showHelp(true)}
  }
  return <div>
    <button type="button" aria-pressed={fullscreen} onClick={toggleFullscreen}>{fullscreen
      ? (ko?"전체 화면 종료":"Exit full screen") : (ko?"전체 화면":"Full screen")}</button>
    {fullscreenError && <p role="status">{ko?"현재 브라우저에서 전체 화면으로 전환할 수 없습니다. ‘홈 화면에 추가’ 안내를 확인하세요.":"Full screen is unavailable here. Use Add to Home Screen below for instructions."}</p>}
    <button type="button" onClick={add}>{ko?"홈 화면에 추가":"Add to Home Screen"}</button>
    {help && <p role="status">{apple
      ? (ko?"고정 주소를 Safari 또는 Chrome에서 여세요. 공유 → 홈 화면에 추가를 선택하세요. Safari에서는 더 보기 안에 있을 수 있습니다. ‘웹 앱으로 열기’가 보이면 켜세요.":"Open the device’s fixed address in Safari or Chrome. Tap Share → Add to Home Screen. In Safari, look under More if needed. Enable Open as Web App if offered.")
      : (ko?"브라우저 메뉴에서 앱 설치 또는 바로가기 만들기를 선택하세요.":"Open the browser menu and choose Install app or Create shortcut if available.")}</p>}
  </div>;
}

export function BrowserSettings({api,language}) {
  const [state,setState]=useState(null),[note,setNote]=useState(""),[name,setName]=useState("");
  const ko=language==="ko";
  useEffect(()=>{
    let active=true;
    if (!bluetoothMode) api("browser-status").then(v=>{if(active)setState(v)})
      .catch(e=>{if(active)setNote(e.message)});
    return ()=>{active=false};
  },[api]);
  if(bluetoothMode || !state?.available)return note?<p role="status">{note}</p>:null;
  const here=state.url===location.origin;
  async function change(action,body){
    try{
      await api(action,body);
      const updated=await api("browser-status");
      setState(updated);
      if(action==="browser-register"){
        if(!updated.current)throw Error(ko?"브라우저의 쿠키 설정을 확인하세요.":"Check that cookies are enabled.");
        if(location.hash)history.replaceState(null,"",location.pathname+location.search);
      }
      setNote("");
    }catch(e){setNote(e.message)}
  }
  async function copy(){
    try {
      if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(state.url+"/");
      else {
        const el=document.createElement("textarea");el.value=state.url+"/";
        (document.querySelector("dialog[open]") || document.body).append(el);
        el.select();const ok=document.execCommand("copy");el.remove();if(!ok)throw Error();
      }
      setNote(ko?"주소를 복사했습니다.":"Address copied.");
    } catch {setNote(state.url+"/")}
  }
  return <section className="pi-update"><h3>{ko?"브라우저 접속":"Browser access"}</h3>
    <p><a href={state.url+"/"}>{state.url}/</a> <button onClick={copy}>{ko?"주소 복사":"Copy address"}</button></p>
    {state.current && <p>{ko?"이 브라우저는 등록되어 있습니다.":"This browser is remembered."}</p>}
    {state.direct && here && !state.current && <form onSubmit={e=>{e.preventDefault();change("browser-register",{name})}}>
      <label className="setting-field">{ko?"브라우저 이름":"Browser name"}<input value={name} required maxLength={64} placeholder={ko?"이 브라우저":"This browser"} onChange={e=>setName(e.target.value)}/></label>
      <button disabled={!name.trim()}>{ko?"이 브라우저 기억하기":"Remember this browser"}</button>
    </form>}
    {(!state.direct || !here) && <p>{ko?"등록하거나 해제하려면 개인 Wi-Fi에 연결한 뒤 위 고정 주소를 여세요.":"To register or remove a browser, join the device Wi-Fi and open the address above."}</p>}
    {state.browsers.map(b=><div className="setting-field" key={b.id}><span>{b.name}</span><button onClick={()=>change("browser-revoke",{id:b.id})}>{ko?"등록 해제":"Remove"}</button></div>)}
    {note && <p role="status">{note}</p>}
    {here && <DisplayControls language={language}/>}
  </section>;
}

export function ResetControls({api,pi,network,language,external=false}){
  const ko=language==="ko", dialog=React.useRef(null);
  const [kind,setKind]=useState(""),[token,setToken]=useState(""),[note,setNote]=useState(""),[busy,setBusy]=useState(false);
  if(bluetoothMode || !network?.canReset)return null;
  const text=(a,b)=>ko?a:b;
  const labels={"forget-external":text("외부 Wi-Fi 지우기","Forget external Wi-Fi"),"reset-network":text("핫스팟 초기화","Reset hotspot"),"reset-full":text("디바이스 전체 초기화","Reset remote device")};
  function open(action){setKind(action);setToken("");setNote("");dialog.current.showModal()}
  async function submit(){
    setBusy(true);setNote("");
    try{
      if(kind==="reset-full" && !token){
        const result=await api("device-reset",{action:"prepare-full"});
        setToken(result.token);
      }else{
        await api("device-reset",{action:kind,token});
        dialog.current.close();
        setNote(kind==="forget-external"?text("외부 Wi-Fi를 지웠습니다.","External Wi-Fi removed."):text("재부팅 후 Cortex-Remote-Setup에 연결하세요.","After restart, join Cortex-Remote-Setup."));
      }
    }catch(e){setNote(e.message)}finally{setBusy(false)}
  }
  return <section className="pi-update">{!external && <h3>{text("초기화","Reset")}</h3>}
    {(external?["forget-external"]:["reset-network","reset-full"]).map(id=><button key={id} onClick={()=>open(id)}>{labels[id]}</button>)}
    <dialog ref={dialog} className="preset-name-editor action-dialog" onCancel={e=>{if(busy)e.preventDefault()}}>
      <h3>{labels[kind]}</h3>
      {kind==="forget-external"?<p>{text("인터넷 공유를 끄고 외부망 정보를 삭제합니다. 개인 핫스팟은 유지됩니다.","Turn off sharing and remove external networks. Your device hotspot stays active.")}</p>:<>
        {kind==="reset-full" && !token?<p>{text("접속 키, 브라우저 등록, Wi-Fi 정보, 디바이스 설정과 캐시가 삭제됩니다. 앱 버전과 Quad Cortex 프리셋은 유지됩니다.","Remove access keys, remembered browsers, Wi-Fi, device preferences and caches. Keep the installed app and Quad Cortex presets.")}</p>:
        <><strong>{pi?.ssid} · {network.host}</strong><p>{text("재부팅 후 아래 Wi-Fi에 연결해 설정하세요.","After restart, join this setup network.")}</p><p>Cortex-Remote-Setup · {text("암호","Password")}: CortexSetup1</p></>}
      </>}
      <p role="status">{note}</p>
      <div className="reset-dialog-actions">
        <button disabled={busy} onClick={()=>dialog.current.close()}>{text("취소","Cancel")}</button>
        {token && <button disabled={busy} onClick={()=>setToken("")}>{text("뒤로","Back")}</button>}
        <button disabled={busy} onClick={submit}>{kind==="reset-full"&&!token?text("계속","Continue"):labels[kind]}</button>
      </div>
    </dialog>
    {!dialog.current?.open && note && <p role="status">{note}</p>}
  </section>
}

const defaultBluetoothUrl = "https://cortexRemote.hamsang";

export const modeNames={offline:"오프라인",hotspot:"핫스팟",ble:"블루투스"};
export function networkMode(network){
  return (network?.version>=4 || ["connected","trial"].includes(network?.phase))?"hotspot":"offline";
}

function ExternalWifiForm({api, busy, ownSsid, currentSsid, join, t}) {
  const [attempt,rescan]=useState(0), [scan,setScan]=useState({phase:"loading",names:[]});
  const [selected,setSelected]=useState(""), [manual,setManual]=useState(false);
  const [typed,setTyped]=useState(""), [password,setPassword]=useState("");
  useEffect(()=>{
    let active=true, retryTimer;
    setScan(previous=>({...previous,phase:"loading"}));
    async function search(retry){
      try{
        const {ssids}=await api("external-wifi",{action:"scan"});
        if(!active)return;
        const names=[...new Set(ssids.filter(name=>typeof name==="string" && name && name!==ownSsid && name!==currentSsid))];
        if(names.length || !retry){
          setScan({phase:"ready",names});
          return;
        }
      }catch{
        if(!active)return;
        if(!retry){
          setScan(previous=>({...previous,phase:"failed"}));
          return;
        }
      }
      // The uplink interface may still be starting when the first scan runs.
      retryTimer=setTimeout(()=>search(false),1200);
    }
    search(true);
    return ()=>{active=false;clearTimeout(retryTimer)};
  },[api,attempt,ownSsid,currentSsid]);
  const names=scan.names;
  const ssid=manual?typed:selected;
  return <form onSubmit={e=>{e.preventDefault();if(ssid && !busy)join(ssid,password)}}>
    <label className="setting-field">{t("주변 Wi-Fi")}<select disabled={busy} value={manual?"manual":selected?"ssid:"+selected:""}
      onChange={e=>{const v=e.target.value;setManual(v==="manual");setSelected(v.startsWith("ssid:")?v.slice(5):"");setPassword("")}}>
      <option value="" disabled>{t("네트워크 선택")}</option>
      {selected && !names.includes(selected) && <option value={"ssid:"+selected}>{selected}</option>}
      {names.map(name=><option key={name} value={"ssid:"+name}>{name}</option>)}
      <option value="manual">{t("이름 직접 입력")}</option>
    </select></label>
    {scan.phase==="loading"?<p role="status">{t("주변 Wi-Fi 검색 중…")}</p>:
      <>{(scan.phase==="failed" || !names.length) && <p role="status">{t(scan.phase==="failed"?"Wi-Fi 검색에 실패했습니다. 이름을 직접 입력할 수 있습니다.":"검색된 외부 Wi-Fi가 없습니다. 이름을 직접 입력할 수 있습니다.")}</p>}
        <button type="button" disabled={busy} onClick={()=>rescan(n=>n+1)}>{t("다시 검색")}</button></>}
    {manual && <label className="setting-field">{t("외부 Wi-Fi 이름")}<input required disabled={busy} value={typed}
      onChange={e=>{setTyped(e.target.value);setPassword("")}}/></label>}
    {(manual || selected) && <label className="setting-field">{t("Wi-Fi 비밀번호")}<input required disabled={busy} type="password" minLength={8} maxLength={63} autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/></label>}
    <button disabled={busy || !ssid || password.length<8}>{t("이 Wi-Fi에 연결")}</button>
  </form>;
}

export default function ConnectionChoice({api,pi,network,onNetwork,t,language}){
  const [mode,select]=useState(bluetoothMode?"ble":"hotspot");
  const [editing,setEditing]=useState(false),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const [entry,setEntry]=useState(bluetoothMode?"":defaultBluetoothUrl);
  const phase=network?.phase, connected=phase==="connected", changing=["scheduled","recovering"].includes(phase);
  const endpoint=network?.host&&pi?.url ? "http://"+network.host+":"+new URL(pi.url).port : pi?.url;
  const ko=language==="ko", shared=connected || phase==="scheduled";
  const autoReconnect=Boolean(network?.autoReconnect);
  const waiting=autoReconnect && !shared && !changing;
  const label=ko?"인터넷 공유":"Internet sharing";
  async function act(action,ssid,password){
    setBusy(true);setMessage("");
    try{
      onNetwork(await api("external-wifi",{action,...(ssid?{ssid,password}:{})}));
      setEditing(false);
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  function openBluetooth(){
    try{
      const url=new URL(entry || defaultBluetoothUrl);
      if(url.protocol!=="https:")throw Error(t("HTTPS 주소를 입력하세요."));
      url.hash="";url.searchParams.set("transport","ble");location.assign(url);
    }catch(e){setMessage(e.message)}
  }
  function openWifi(e){
    e.preventDefault();
    try{
      const url=new URL(endpoint);
      url.hash=entry;location.assign(url);
    }catch(e){setMessage(e.message)}
  }
  return <>
    <label className="setting-field"><span>{t("연결 모드")}</span><select aria-label={t("연결 모드")} value={mode} disabled={busy} onChange={e=>select(e.target.value)}>
      <option value="hotspot">{ko?"디바이스 핫스팟":"Device hotspot"}</option><option value="ble">{t("블루투스")}</option>
    </select></label>
    {mode==="ble"?<>
      <div className="setting-field"><span>{t("Bluetooth 기기")}</span><strong>Cortex Remote</strong></div>
      {!bluetoothMode&&<form onSubmit={e=>{e.preventDefault();openBluetooth()}}>
        <label className="setting-field">{t("리모트 HTTPS 주소")}<input required type="url" value={entry} onChange={e=>setEntry(e.target.value)}/></label>
        <button>{t("Bluetooth 연결 열기")}</button></form>}
    </>:<>
      <div className="setting-field"><span>{t("Wi-Fi 이름")}</span><strong>{pi?.ssid||"—"}</strong></div>
      <div className="setting-field"><span>{t("리모트 주소")}</span><code>{endpoint?.replace(/^https?:\/\//,"")||"—"}</code></div>
      {network?.version>=4 ? <>
        <label className="setting-field"><span>{label}</span><button type="button" role="switch" aria-label={label}
          aria-checked={shared || editing || autoReconnect} disabled={busy || changing} onClick={()=>{
            setMessage("");
            if(shared || editing || autoReconnect)act("stop-sharing");
            else if(network.savedSsid)act("resume-sharing");
            else setEditing(true);
          }}>{shared || editing || autoReconnect?"On":"Off"}</button></label>
        {waiting && <div className="setting-field"><span role="status">{ko?"저장된 Wi-Fi 대기 중":"Waiting for saved Wi-Fi"} · {network.savedSsid}</span>
          {!editing && <button type="button" disabled={busy} onClick={()=>setEditing(true)}>{ko?"다른 Wi-Fi 선택":"Choose another Wi-Fi"}</button>}
        </div>}
        {editing && !shared && !changing && <ExternalWifiForm api={api} t={t} busy={busy} ownSsid={pi?.ssid} join={(ssid,password)=>act("share",ssid,password)}/>}
        {editing && <p>{ko?"채널이 바뀌면 핫스팟이 잠시 재연결될 수 있습니다. 현재 기기는 같은 Wi-Fi에 두세요.":"A channel change may briefly reconnect the hotspot. Keep this device on the same Wi-Fi."}</p>}
        <ResetControls api={api} pi={pi} network={network} language={language} external/>
        {connected && <div className="setting-field"><span>{t("외부 Wi-Fi")}</span><strong>{network.ssid}</strong></div>}
        {changing && <p role="status">{t("리모트 디바이스가 Wi-Fi를 전환하고 있습니다.")}</p>}
        {network.errorCode && !changing && <p role="status">{ko?"외부 Wi-Fi 연결이 끊겼거나 연결할 수 없습니다. 핫스팟에서 다시 시도하세요.":"External Wi-Fi is unavailable. Retry from the device hotspot."}</p>}
      </> : <p>{ko?"인터넷 공유에는 최신 리모트 디바이스 네트워크 서비스가 필요합니다.":"Internet sharing requires the updated remote device network service."}</p>}
      {bluetoothMode && endpoint && <form onSubmit={openWifi}><button>{t("Wi-Fi 리모트 열기")}</button></form>}
    </>}
    {message&&<p role="status">{message}</p>}

  </>;
}
