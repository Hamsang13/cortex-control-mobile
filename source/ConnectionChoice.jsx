import React,{useEffect,useState} from "react";
import {bluetoothMode} from "./bleTransport";
import {watchPiRestart} from "./piReconnect";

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
      <label className="setting-field">{ko?"브라우저 이름":"Browser name"}<input value={name} required maxLength={64} placeholder="iPad" onChange={e=>setName(e.target.value)}/></label>
      <button disabled={!name.trim()}>{ko?"이 브라우저 기억하기":"Remember this browser"}</button>
    </form>}
    {(!state.direct || !here) && <p>{ko?"등록하거나 해제하려면 개인 Wi-Fi에 연결한 뒤 위 고정 주소를 여세요.":"To register or remove a browser, join the device Wi-Fi and open the address above."}</p>}
    {state.browsers.map(b=><div className="setting-field" key={b.id}><span>{b.name}</span><button onClick={()=>change("browser-revoke",{id:b.id})}>{ko?"등록 해제":"Remove"}</button></div>)}
    {note && <p role="status">{note}</p>}
    {here && <DisplayControls language={language}/>}
  </section>;
}

const defaultBluetoothUrl = "https://cortexRemote.hamsang";

export const modeNames={offline:"오프라인",hotspot:"핫스팟",ble:"블루투스"};
export function networkMode(network){
  return ["connected","trial"].includes(network?.phase)?"hotspot":"offline";
}

function ExternalWifiForm({api, busy, ownSsid, currentSsid, join, t}) {
  const [attempt,rescan]=useState(0), [scan,setScan]=useState({phase:"loading",names:[]});
  const [selected,setSelected]=useState(""), [manual,setManual]=useState(false);
  const [typed,setTyped]=useState(""), [password,setPassword]=useState("");
  useEffect(()=>{
    let active=true;
    setScan(previous=>({...previous,phase:"loading"}));
    api("external-wifi",{action:"scan"}).then(({ssids})=>{
      if (!active) return;
      const names=[...new Set(ssids.filter(name=>typeof name==="string" && name && name!==ownSsid && name!==currentSsid))];
      setScan({phase:"ready",names});
    }).catch(()=>{if(active)setScan(previous=>({...previous,phase:"failed"}))});
    return ()=>{active=false};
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
  const current=bluetoothMode?"ble":networkMode(network);
  const [choice,setChoice]=useState(null);
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[entry,setEntry]=useState("");
  const mode=choice??current, phase=network?.phase;
  const station=networkMode(network)==="hotspot";
  const changing=["scheduled","recovering","offline-pending"].includes(phase);
  const endpoint=network?.host&&pi?.url ? "http://"+network.host+":"+new URL(pi.url).port : pi?.url;
  function select(next){
    setChoice(next);setMessage("");setEntry(next==="ble"?defaultBluetoothUrl:"");
  }
  async function act(action,ssid,password,enabled){
    setBusy(true);setMessage("");
    try{
      const result=await api("external-wifi",{action,...(action==="automatic"?{enabled}:action==="join"?{ssid,password}:action==="confirm"?{ticket:network.ticket}:{})});
      if(action==="join"){
        onNetwork(result);
        setMessage(bluetoothMode?t("90초 안에 연결 유지를 누르세요."):
          language==="en"?`Connect your iPad to ${ssid} and select Keep connection within 90 seconds.`:"iPad를 "+ssid+"에 연결하고 90초 안에 이 설정에서 연결 유지를 누르세요.");
        if(!bluetoothMode)watchPiRestart({url:result.url+"/"+(result.accessKey ? "#"+result.accessKey : ""),proof:result.proof,wifiTicket:result.ticket});
      }else if(action==="offline"||action==="forget"||(action==="automatic"&&!enabled&&result.phase==="offline-pending")){
        onNetwork(result.phase?result:{...network,phase:"idle"});
        setMessage(language==="en"?`Connect your iPad to ${pi?.ssid||"the device hotspot"}.`:"iPad Wi-Fi에서 "+(pi?.ssid||"리모트 디바이스 핫스팟")+"에 연결하세요.");
        if(!bluetoothMode && result.url && result.proof)watchPiRestart({url:result.url+"/",proof:result.proof});
      }else{onNetwork(result);setMessage(action==="confirm"?t("외부 Wi-Fi를 저장했습니다."):"");}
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
      <option value="offline">{t("오프라인 (기본)")}</option><option value="hotspot">{t("핫스팟")}</option><option value="ble">{t("블루투스")}</option>
    </select></label>
    <p>{t({offline:"iPad를 리모트 디바이스의 Wi-Fi에 직접 연결합니다. 인터넷이 없는 곳에서도 리모트를 쓸 수 있습니다.",hotspot:"리모트 디바이스와 iPad를 같은 공유기 또는 휴대폰 핫스팟에 연결합니다.",ble:"iPad의 인터넷 Wi-Fi를 유지하고 Bluefy에서 리모트 디바이스와 연결합니다."}[mode])}</p>
    {mode==="ble"?<>
      <div className="setting-field"><span>{t("Bluetooth 기기")}</span><strong>Cortex Remote</strong></div>
      {!bluetoothMode&&<form onSubmit={e=>{e.preventDefault();openBluetooth()}}>
        <label className="setting-field">{t("리모트 HTTPS 주소")}<input required type="url" value={entry} onChange={e=>setEntry(e.target.value)}/></label>
        <button>{t("Bluetooth 연결 열기")}</button></form>}
    </>:<>
      {mode==="offline"&&<div className="setting-field"><span>{t("Wi-Fi 이름")}</span><strong>{pi?.ssid||"—"}</strong></div>}
      {network?.version>=3 && <label className="setting-field"><span>{t("저장한 Wi-Fi에 자동 연결")}</span><input type="checkbox" checked={!!network.autoWifi} disabled={busy}
        onChange={e=>{setChoice(e.target.checked?"hotspot":"offline");act("automatic",undefined,undefined,e.target.checked)}}/></label>}
      {network?.version>=3 && <p>{t(network.autoWifi?"저장한 Wi-Fi가 보이면 자동 연결하고, 끊기면 오프라인 모드로 돌아갑니다.":"개인 핫스팟을 사용합니다. 저장한 Wi-Fi 정보는 유지됩니다.")}</p>}
      {mode==="hotspot"&&station&&<div className="setting-field"><span>{t("외부 Wi-Fi")}</span><strong>{network.ssid||t("연결됨")}</strong></div>}
      <div className="setting-field"><span>{t("리모트 주소")}</span><code>{endpoint?.replace(/^https?:\/\//,"")||"—"}</code></div>
      {mode==="hotspot"&&!network?.version&&<p>{t("외부 Wi-Fi 설정은 리모트 디바이스 네트워크 서비스에 연결하면 사용할 수 있습니다.")}</p>}
      {mode==="hotspot"&&network?.version&&(network.version<3||network.autoWifi)&&!changing&&phase!=="trial"&&<ExternalWifiForm api={api} t={t} busy={busy}
        ownSsid={pi?.ssid} currentSsid={station?network.ssid:""} join={(ssid,password)=>act("join",ssid,password)}/>}
      {changing&&<p role="status">{t("리모트 디바이스가 Wi-Fi를 전환하고 있습니다.")}</p>}
      {mode==="hotspot"&&phase==="trial"&&<button disabled={busy} onClick={()=>act("confirm")}>{t("연결 유지")}</button>}
      {mode==="offline"&&station&&<button disabled={busy} onClick={()=>act(network.canOffline?"offline":"forget")}>{t(network.canOffline?"리모트 디바이스 핫스팟으로 전환":"외부 Wi-Fi를 지우고 리모트 디바이스 핫스팟으로 전환")}</button>}
      {bluetoothMode&&endpoint&&!changing&&mode===networkMode(network)&&<form onSubmit={openWifi}>{station && <label className="setting-field">{t("Wi-Fi 리모트 접속 키")}<input type="password" required autoComplete="off" value={entry} onChange={e=>setEntry(e.target.value)}/></label>}<button>{t("Wi-Fi 리모트 열기")}</button></form>}
    </>}
    {message&&<p role="status">{message}</p>}

  </>;
}
