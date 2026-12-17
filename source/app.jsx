import {createPortal} from "react-dom";
import IRPanel from "./IRPanel";
import MultivoicerPanel from "./MultivoicerPanel.jsx";
import StudioPanel,{hasStudioPanel} from "./StudioPanel.jsx";
import GraphicPanel,{isGraphicEQ} from "./GraphicPanel.jsx";
import ParametricPanel from "./ParametricPanel.jsx";
import SynthPanel from "./SynthPanel.jsx";
import {useRemoteFeatures} from "./remoteFeatures";
import {ModelPhoto} from "./ModelPhoto";
import originalModels from "./original-models.json";
import {additionalOrigin, deviceList} from "./modelOrigins.mjs";
import SaveIcon from "./SaveIcon";
import {modeNames,networkMode} from "./ConnectionChoice";
import {bluetoothMode, bluetoothApi} from "./bleTransport";
import BluetoothRemote from "./BluetoothRemote";
import {useSettingsLanguage} from "./settingsLanguage";
import DeviceSettings from "./DeviceSettings";
import IOSettings from "./IOSettings";
import BlockMenu, {ExpressionPanel} from "./BlockMenu";
import CabinetPanel from "./CabinetPanel";
import {MeterProvider, PublishMeters, useMeterFrame, hidReading, meterReading, MeterTrack, outputReadings, physicalInputs, physicalOutputs} from "./SignalTrack";
import DeviceToolbar from "./DeviceToolbar";
import {GridRouting, Port, portLabel, displayedInput} from "./GridRouting";
import ChoiceParameter, {SceneMark} from "./ChoiceParameter";
import FooterTools from "./FooterTools";
import icons from "./cortex-icons.json";
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";

const letters = "ABCDEFGH",
  slotName = (i,size=8) => Math.floor(i / size) + 1 + letters[i % size];
const styles = [
  [/comp/i, "∿", "#46ef65"],
  [/amp/i, "▭", "#d9433f"],
  [/cab|irloader/i, "◉", "#7863ee"],
  [/capture/i, "▤", "#c5c5c5"],
  [/equalizer/i, "☷", "#287db0"],
  [/modulation/i, "∿", "#6949d4"],
  [/drive|dist|fuzz/i, "∿", "#f49a32"],
  [/delay/i, "〽", "#00dfcd"],
  [/reverb/i, "◇", "#00dfcd"],
  [/pitch/i, "♯", "#f8ca4c"],
  [/morph/i, "∿", "#ff8400"],
  [/synth/i, "♬", "#db4058"],
  [/filter|wah/i, "≋", "#5a98d8"],
];
function style(category) {
  return styles.find((s) => s[0].test(category)) || [null, "≋", "#aaa"];
}
function family(name = "") {
  if (/amplifier/i.test(name)) return "Amp";
  if (/cabsim/i.test(name)) return "Cab";
  if (/overdrive/i.test(name)) return "Overdrive";
  return name;
}
import pluginNames from "./plugin-names.json";
const gridPluginLabels = {1:"NAM",3:"PLI",4:"PAR",5:"NOL",9:"WON",10:"GOJ",11:"SLO",12:"HEN",13:"PET",15:"RAB",20:"MIS",21:"MAY"};
const captureIconByDevice = {1:"captureAmp", 2:"captureCombo", 3:"captureAmpCab", 5:"capturePedal", 6:"captureFuzz", 7:"captureCompressor", 8:"captureOverdrive"};
const captureColorFamily = {1:"Amp", 2:"Amp", 3:"Amp", 5:"Overdrive", 6:"Overdrive", 7:"Compressor", 8:"Overdrive"};
function Icon({ category, name = "", plugin, captureDevice, rail = false, selected = false }) {
  const map = {
    plugins: "plugin",
    "neural capture": "capture",
    equalizer: "eq",
    irloaders: "ir",
    "fx loop": "fxLoop",
    loopers: "looper",
  };
  const cat = family(category).toLowerCase();
  const special = /doubler/i.test(name)
    ? "doubler"
    : /multivoicer/i.test(name)
      ? "multivoicer"
      : /bit[ -]?crush/i.test(name)
        ? "bitcrusher"
        : null;
  const key = captureIconByDevice[captureDevice] || (cat === "neural capture" ? "capture" : special || map[cat] || cat);
  const source =
    icons[key + (rail ? "Rail" : plugin ? "Plugin" : "")] ||
    icons[key] ||
    icons.utility;
  const captureColor = captureColorFamily[captureDevice] ? style(captureColorFamily[captureDevice])[2] : null;
  const iconSource = React.useMemo(() => {
    const prefix = "data:image/svg+xml;base64,";
    if ((!selected && !captureColor) || !source.startsWith(prefix)) return source;
    const svg = new DOMParser().parseFromString(atob(source.slice(prefix.length)), "image/svg+xml");
    const frame = svg.documentElement.querySelector("rect[stroke]");
    if (!frame) return source;
    if (selected) frame.setAttribute("stroke-width", "6");
    if (captureColor) frame.setAttribute("stroke", captureColor);
    return prefix + btoa(new XMLSerializer().serializeToString(svg.documentElement));
  }, [source, selected, captureColor]);
  return (
    <img
      className="icon"
      draggable={false}
      src={iconSource}
      alt=""
      style={{ "--c": style(category)[2] }}
    />
  );
}
function placement(model) {
  return {
    model: model.model,
    ...(model.capture ? { capture: model.capture } : {}),
  };
}
const accessHints = {
  "hotspot-access":"리모트 디바이스의 개인 Wi-Fi에 연결한 뒤 고정 주소로 다시 여세요.",
  "shared-network":"개인 Wi-Fi에서 이 브라우저를 등록하거나 기존 접속 키로 여세요.",
  "key-required":"설치 시 표시된 키 포함 주소로 여세요.",
};
let performanceLocked = false, transportGeneration = 0;
const loadIRLibrary = group => api("ir-library",{group});
async function api(action, body = {}, onProgress) {
  if (performanceLocked && ["master-volume","device-set","io-set","plugin-refresh","undo","redo"].includes(action)) throw new Error("Performance lock");
  if (bluetoothMode) {
    const generation=transportGeneration;
    return bluetoothApi(action,body,onProgress,()=>generation===transportGeneration);
  }
  const response = await fetch("/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-QC-Key": location.hash.slice(1),
    },
    body: JSON.stringify(body),
  });
  if (response.status === 403) {
    const reply=await response.json().catch(()=>({}));
    const error=new Error(accessHints[reply.reason] || accessHints["key-required"]);
    error.accessDenied=true;
    throw error;
  }
  let data;
  const total = Number(response.headers.get("Content-Length"));
  if (onProgress && response.ok && total > 0 && response.body) {
    const reader=response.body.getReader(), decoder=new TextDecoder();
    let received=0, text="";
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      received+=value.byteLength;
      text+=decoder.decode(value,{stream:true});
      onProgress(Math.min(1,received/total));
    }
    data=JSON.parse(text+decoder.decode());
  } else data=await response.json();
  if (!response.ok) {
    if (["connect", "live"].includes(action) && /no RecallPresetMessage broadcast within/i.test(data.error)) {
      throw Error("본체에서 현재 프리셋 응답이 없습니다. Cortex Control이 열려 있으면 종료한 뒤 USB 연결을 누르세요. 이미 닫았다면 USB 케이블을 확인하세요.");
    }
    throw Error(data.error);
  }
  return data;
}
function GridCpuTotals({cpu,blocks,pair}) {
  const costs=[0,0];
  let known=Number.isFinite(cpu?.total) && Array.isArray(cpu?.columns);
  for(const block of blocks){
    const cost=cpu?.columns?.[block.row]?.[block.col];
    if(Number.isFinite(cost) && cost>=0) costs[Math.floor(block.row/2)]+=cost;
    else known=false;
  }
  const sum=costs[0]+costs[1];
  return costs.map((cost,index)=>{
    if (pair != null && index !== pair/2) return null;
    // Each row pair has half the total capacity. Allocate the overall load by block cost.
    const percent=cpu?.pairTotals?.[index] ??
      (known && sum>0 ? Math.min(100,2*cpu.total*cost/sum) :
        known && cpu.total===0 ? 0 : null);
    return <span key={index} className="cpu-pair" style={{bottom:pair==null && index===0?"50%":"0%"}}
      title="블록별 DSP 비용에 따른 행 그룹 추정 사용률">
      {index===0?"1–2":"3–4"} CPU {percent==null?"—":Math.round(percent)+"%"}
    </span>;
  });
}
const headerMeters = [
  ["IN", physicalInputs],
  ["OUT", physicalOutputs],
];

function SignalMeters({ active, ioOpen, visible }) {
  const publish = React.useContext(PublishMeters);
  const frame = useMeterFrame();
  useEffect(() => {
    let current = true, timer;
    let settings, settingsRevision, frameId;
    async function refresh() {
      const start = performance.now();
      let values = {}, failed = false;
      try {
        if (!document.hidden) {
          values = await api("meters", {afterFrame:bluetoothMode ? undefined : frameId,
            ...(ioOpen ? {settings:true,settingsRevision} : {})});
          frameId = values.frameId;
          if (ioOpen) {
            settingsRevision = values.settingsRevision;
            settings = settingsRevision == null ? undefined : values.settings ?? settings;
            values.settings = settings;
          }
        }
      } catch {
        failed = true;
        // Clear stale readings while USB or the network is unavailable.
      }
      if (!current) return;
      publish(values);
      const delay = document.hidden || failed ? 500 : bluetoothMode ? 100 :
        Math.max(4, (frameId == null ? 50 : 25) - (performance.now() - start));
      timer = setTimeout(refresh, delay);
    }
    if (active) refresh();
    else publish({});
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [active, publish, ioOpen]);

  if (!visible) return null;
  return <div className="signal-meters" aria-label="Quad Cortex physical signal levels">
    {headerMeters.map(([type, channels]) => <div className="signal-line" key={type}>
      <span className="signal-label">{type} {channels.map((channel,i) =>
        <React.Fragment key={channel}>{i > 0 && "/"}<b data-connected={frame.plugged?.[channel]}>{i+1}</b></React.Fragment>
      )}</span>
      <div className="signal-bars">
      {channels.map((channel,i) => {
        if (type === "IN" && frame.plugged?.[channel] !== true) return null;
        const reading=hidReading(frame.io,channel);
        const clipping=reading?.clip || frame.clip?.[channel];
        const label=type+" "+(i+1)+(clipping?" CLIP":"");
        return <span className="signal-channel" key={channel} role="img" aria-label={label} title={label} data-clip={clipping}>
          <MeterTrack reading={reading}/>
        </span>;
      })}</div>
    </div>)}
  </div>;
}
const instrumentTags = {
  1: ["기타", "M14 9l5-6 2 2-6 6m-2-2c-2-1-4 0-4 2 0 1-1 2-3 2-3 0-4 5-1 7s7 1 7-2c0-2 1-3 2-3 2-1 2-4-1-6z M7 16l2 2"],
  2: ["베이스", "M11 14l8-11 2 1-9 12m-2-6c-1 1 0 3-3 3-4 0-5 5-2 7s7 1 8-3c0-2 2-3 3-3-2-2-4 1-5-1 M6 17l2 1"],
  3: ["신스", "M2 6h20v13H2z M7 12v7m5-7v7m5-7v7 M6 6v6h2V6m7 0v6h2V6"],
  4: ["보컬", "M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M6 10v1a6 6 0 0 0 12 0v-1m-6 7v4m-4 0h8"],
  5: ["기타 악기", "M9 17V6l11-3v11m-11 3c0 3-6 5-6 2 0-3 6-5 6-2zm11-3c0 3-6 5-6 2 0-3 6-5 6-2z"],
};
function InstrumentTag({value}) {
  const tag=instrumentTags[value];
  if (!tag) return null;
  return <svg className="instrument-tag" viewBox="0 0 24 24" role="img" aria-label={tag[0]}
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <title>{tag[0]}</title><path d={tag[1]}/>
  </svg>;
}
function DirectoryFrame({close,children,onKeyDown}) {
  const ref=useRef(null);
  useLayoutEffect(()=>{
    const node=ref.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  return <dialog ref={ref} className="preset-directory-view tablet-directory" aria-label="Directory" onKeyDown={onKeyDown}
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{
      if(e.target!==ref.current || !ref.current.matches(":modal"))return;
      const r=ref.current.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
    }}>{children}</dialog>;
}
function useDialogViewport(dialog,editing){
  useLayoutEffect(()=>{
    if(!editing || !window.visualViewport)return;
    const viewport=window.visualViewport, node=dialog.current;
    function position(){
      node.style.left=(viewport.offsetLeft+viewport.width/2)+"px";
      node.style.top=(viewport.offsetTop+viewport.height/2)+"px";
      node.style.maxHeight=Math.max(0,viewport.height-16)+"px";
      node.style.maxWidth=Math.max(0,viewport.width-24)+"px";
    }
    position();
    viewport.addEventListener("resize",position);
    viewport.addEventListener("scroll",position);
    return ()=>{
      viewport.removeEventListener("resize",position);
      viewport.removeEventListener("scroll",position);
    };
  },[dialog,editing]);
}
function PresetNameEditor({name,disabled,onDone}) {
  const dialog=useRef(null), field=useRef(null);
  const [editing,setEditing]=useState(false);
  useDialogViewport(dialog,editing);
  function open(){
    field.current.value=name;
    dialog.current.showModal();
    field.current.focus({preventScroll:true});
    field.current.select();
    setEditing(true);
  }
  function apply(e){
    e.preventDefault();
    const value=field.current.value.trim();
    if(!value){field.current.focus();return;}
    onDone(value);
    dialog.current.close();
  }
  return <><button className="preset-name-trigger" type="button" aria-haspopup="dialog" disabled={disabled} onClick={open}>
    <small>Preset name</small> {name || "Edit name"}</button>
    <dialog className="preset-name-editor" ref={dialog} aria-labelledby="preset-name-title"
      onClose={()=>setEditing(false)} onCancel={e=>{e.preventDefault();e.stopPropagation();dialog.current.close();}}
      onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
      <form onSubmit={apply}>
        <header><label id="preset-name-title" htmlFor="preset-name-input">Preset name</label>
          <button type="button" aria-label="Cancel name edit" onClick={()=>dialog.current.close()}>×</button></header>
        <input id="preset-name-input" ref={field} required enterKeyHint="done" autoComplete="off"
          onKeyDown={e=>{if(e.key==="Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229))e.preventDefault();}}/>
        <button type="submit">Done</button>
      </form>
    </dialog></>;
}
function ActionDialog({request,close,accept}){
  const dialog=useRef(null);
  const [value,setValue]=useState("");
  useLayoutEffect(()=>{
    const node=dialog.current;
    node.showModal();
    node.querySelector(request.input?"input":"button").focus({preventScroll:true});
    return ()=>node.close();
  },[request]);
  useDialogViewport(dialog,true);
  return <dialog className="preset-name-editor action-dialog" ref={dialog} aria-labelledby="action-title"
    aria-describedby={request.message?"action-message":undefined}
    onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>e.stopPropagation()}>
    <form onSubmit={e=>{e.preventDefault();if(!request.input || value.trim())accept(value.trim());}}>
      <header><strong id="action-title">{request.title}</strong><button type="button" aria-label="Close" onClick={close}>×</button></header>
      {request.message && <p id="action-message">{request.message}</p>}
      {request.input && <label>{request.input}<input value={value} onChange={e=>setValue(e.target.value)} enterKeyHint="done"
        onKeyDown={e=>{if(e.key==="Enter" && (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229))e.preventDefault();}}/></label>}
      <div className="actions"><button type="button" onClick={close}>Cancel</button>
        <button type="submit" disabled={Boolean(request.input) && !value.trim()}>{request.action}</button></div>
    </form>
  </dialog>;
}
function RefreshPrompt({preset, choose}) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className="refresh-prompt" ref={dialog} aria-labelledby="refresh-title"
    onCancel={e=>{e.preventDefault();choose("cancel")}}>
    <h2 id="refresh-title">플러그인 목록 갱신</h2>
    <p>검사 중에는 빈 프리셋으로 이동해 연주 소리가 바뀝니다. {preset.dirty && "현재 프리셋에 저장하지 않은 변경사항이 있습니다."}</p>
    <div className="actions">
      {preset.dirty ? <><button onClick={()=>choose("save")}>저장 후 갱신</button>
      <button onClick={()=>choose("skip")}>편집 버리고 갱신</button></> : <button onClick={()=>choose("refresh")}>검사 시작</button>}
      <button autoFocus onClick={()=>choose("cancel")}>취소</button>
    </div>
  </dialog>;
}
function Modal({ title, close, children, className="" }) {
  return (
    <div className="shade" onClick={close}>
      <section
        className={"dialog "+className}
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}{className && <button aria-label="Close" onClick={close}>&times;</button>}</h2>
        {children}
        {!className && <div className="actions">
          <button onClick={close}>닫기</button>
        </div>}
      </section>
    </div>
  );
}
function BlockPower({block,scene,disabled,action}) {
  const hold = useRef(null), suppress = useRef(false);
  const cancel = () => { clearTimeout(hold.current); hold.current=null; };
  useEffect(() => cancel, [block.row,block.col,block.model,scene,disabled]);
  return <button type="button" className="block-power" disabled={disabled}
    aria-label={"블록 전원 · "+(block.bypassAssigned?"씬 할당됨":"씬 미할당")}
    aria-pressed={!block.bypass[scene]} title="전원 전환 · 길게 눌러 씬 할당"
    onContextMenu={e=>e.preventDefault()} onPointerDown={e=>{
      if (!e.isPrimary || e.button!==0) return;
      cancel(); suppress.current=false;
      e.currentTarget.setPointerCapture(e.pointerId);
      hold.current=setTimeout(()=>{suppress.current=true;action("bypass-assign")},550);
    }} onPointerMove={e=>{
      if(hold.current===null)return;
      const r=e.currentTarget.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom){cancel();suppress.current=true}
    }} onPointerUp={cancel} onPointerCancel={()=>{cancel();suppress.current=true}} onLostPointerCapture={cancel}
    onKeyDown={e=>{suppress.current=false;if(e.shiftKey && e.key==="Enter"){e.preventDefault();if(!e.repeat)action("bypass-assign")}}}
    onClick={()=>{if(!suppress.current)action("bypass");suppress.current=false}}>
    {block.bypassAssigned && <SceneMark scene={scene}/>}
    {block.muteBypass?<b aria-label="Mute">M</b>:<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 2v10M6.2 5.5a9 9 0 1 0 11.6 0"/></svg>}
  </button>;
}
function displayNumber(p,v){
  const [xs,ys]=p.points||[[],[]];
  if(xs.length>1 && xs.length===ys.length){
    const j=xs.findIndex(x=>x>=v);
    if(j<=0)return ys[j===0?0:ys.length-1];
    return ys[j-1]+(ys[j]-ys[j-1])*(v-xs[j-1])/(xs[j]-xs[j-1]);
  }
  if(p.curve==="LOG_SKEW" && p.min>0 && p.max>0)return p.min*Math.pow(p.max/p.min,v);
  return p.normalized?v*100:p.min+(p.max-p.min)*Math.pow(v,p.exponent??1);
}
function RotaryScale({count,value}) {
  const selected=Math.round(value*(count-1));
  return <svg className="rotary-scale" aria-hidden="true" viewBox="0 0 60 60">
    {Array.from({length:count},(_,i)=>{
      const angle=(-225+270*i/(count-1))*Math.PI/180;
      return <circle key={i} cx={30+26*Math.cos(angle)} cy={30+26*Math.sin(angle)}
        r={Math.min(3,42/count)} fill={i===selected?"var(--c)":"#111"}/>;
    })}
  </svg>;
}
function ExpressionKnob(props) {
  const {p} = props;
  const {expression} = useMeterFrame();
  const port = "exp_port." + p.expression;
  const level = expression?.[port + ".level"];
  const min = p.expressionMin ?? 0, max = p.expressionMax ?? 1;
  const pedalValue = expression?.[port + ".plugged"] !== false && Number.isFinite(level)
    ? min + (max - min) * Math.max(0, Math.min(1, level)) : null;
  return <Knob {...props} pedalValue={pedalValue}/>;
}
function Knob({ p, scene, commit, assign, disabled, readOnly, pedalValue }) {
  const current = p.values[p.assigned ? scene : 0];
  const [preview, setPreview] = useState(null),
    gesture = useRef(null);
  useEffect(() => () => clearTimeout(gesture.current?.timer), []);
  const value = preview ?? pedalValue ?? current ?? 0;
  const positions=p.steps || p.increments || 0;
  function start(e) {
    if (readOnly || !e.isPrimary || e.button!==0 || current == null || gesture.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const g = {
      sensitivity: e.ctrlKey || e.altKey ? 2400 : 240,
      y: e.clientY,
      dragThreshold: e.pointerType === "touch" ? 9 : 4,
      base: current,
      value: current,
      id: e.pointerId,
      last: performance.now(),
    };
    gesture.current = g;
    g.timer = setTimeout(() => {
      g.held = true;
      assign();
    }, 550);
  }
  function move(e) {
    const g = gesture.current;
    if (!g || g.held || g.id !== e.pointerId) return;
    const delta = g.y - e.clientY;
    if (Math.abs(delta) < g.dragThreshold && !g.moved) return;
    clearTimeout(g.timer);
    g.moved = true;
    g.value = Math.max(0, Math.min(1, g.base + delta / g.sensitivity));
    if (positions > 1)
      g.value = Math.round(g.value * (positions - 1)) / (positions - 1);
    setPreview(g.value);
    if (performance.now() - g.last >= 55) {
      g.last = performance.now();
      commit(g.value);
    }
  }
  async function end(cancel) {
    const g = gesture.current;
    if (!g) return;
    clearTimeout(g.timer);
    gesture.current = null;
    if (!cancel && !g.held) {
      if (g.moved) await commit(g.value);
      else if (p.steps === 2) await commit(value > 0.5 ? 0 : 1);
    }
    if (!gesture.current) setPreview(null);
  }
  const knob=useRef(null), wheel=useRef(null);
  wheel.current=e=>{
    if(readOnly || disabled || current==null || gesture.current || !e.deltaY || e.ctrlKey)return;
    e.preventDefault();
    const step=positions>1 ? 1/(positions-1) : e.altKey ? .001 : .01;
    const n=Math.max(0,Math.min(1,value-Math.sign(e.deltaY)*step));
    commit(positions>1 ? Math.round(n*(positions-1))/(positions-1) : n);
  };
  useEffect(()=>{
    const node=knob.current;
    const adjust=e=>wheel.current(e);
    node.addEventListener("wheel",adjust,{passive:false});
    return ()=>node.removeEventListener("wheel",adjust);
  },[]);
  const real = displayNumber(p,value);
  const scaleSteps=p.type==="rotarySwitch" && !p.expression ? p.options?.length || p.steps || 0 : 0;
  const endpoint=p.endpoints?.[value===0?0:value===1?2:value===.5?1:-1];
  const stereoPan=["L|C|R","50 L|C|50 R"].includes(p.endpoints?.join("|"));
  const formatted = endpoint ?? (stereoPan ? Math.round(Math.abs(value-.5)*100)+" "+(value<.5?"L":"R") : p.crusher && p.index===4 ? (1+Math.round(value*15))+" bits" : p.crusher && p.unit==="Hz" && real>=1000 ? +(real/1000).toFixed(2)+"k Hz" : p.crusher && p.unit==="%" ? Math.round(real)+" %" : p.offAt===value ? "OFF" : p.pan ? (Math.abs(value-.5)<.005?"C":(value<.5?"L ":"R ")+Math.round(Math.abs(value-.5)*200)) : p.level && value < .01 ? "Off" :
    p.options[Math.round(value * (p.options.length - 1))] ??
    (p.steps > 1 && !(["float","floatWithLed","fader"].includes(p.type) && !p.normalized)
      ? String(Math.round(value * (p.steps - 1)) + 1)
      : real.toFixed(p.digits ?? (p.integer ? 0 : 1)).replace(/^-0(?=([.]0+)?$)/,"0") + " " + (p.normalized && !p.curve && !p.points ? "%" : p.unit)));
  return (
    <button
      ref={knob} onDoubleClick={()=>{if(!readOnly && !disabled && Number.isFinite(p.defaultNormalized))commit(p.defaultNormalized);}}
      className={"param"+(scaleSteps>1?" stepped-rotary":"")+(p.type==="fader"?" model-fader":"")+(p.crusher && p.index===4?" bit-depth":"")}
      style={{"--sweep":value*270+"deg","--fill":value*100+"%"}}
      disabled={disabled || readOnly}
      aria-label={p.name + " " + formatted}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={() => end(false)}
      onPointerCancel={() => end(true)}
      onKeyDown={(e) => {
        if (readOnly) return;
        if (e.key === "Enter" && !e.repeat) assign();
        if (["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          commit(
            Math.max(
              0,
              Math.min(
                1,
                value +
                  (e.key === "ArrowUp" ? 1 : -1) /
                    (positions > 1 ? positions - 1 : 100),
              ),
            ),
          );
        }
      }}
    >
      <small>
        {p.name}
      </small>
      {p.assigned && <SceneMark scene={scene}/>}
      {scaleSteps>1 && <RotaryScale count={scaleSteps} value={value}/>}
      {p.type==="fader"?<span className="fader-track"><i style={{bottom:(value*100)+"%"}}/></span>:<i className={"dial" + (p.expression ? " expression-dial" : "")} style={{ "--angle": value * 270 - 135 + "deg" }}>{p.expression ? "X"+p.expression : null}</i>}
      <output>{current == null ? "—" : formatted}</output>
    </button>
  );
}
// Display precision observed in Quad Cortex Control 4.2. Wire values stay normalized.
const precision42 = {
  1200: {"GAIN TRIM":0}, 3009:{MIX:0},
  5031: {RELEASE:2}, 5032:{ATTACK:2, RELEASE:2},
  5033: {RATIO:2, RELEASE:0}, 5034:{RATIO:2, RELEASE:0},
  7048: {MIX:0,RATE:2,DEPTH:0}, 7049:{SPEED:0,DEPTH:0},
  8042: {MIX:0,DECAY:0,"PRE DELAY":0,BASS:0,TREBLE:0,DIFFUSION:0,MODULATION:0,OUTPUT:2},
  9023: {RANGE:0,ATTACK:0,DECAY:0}, 18021:{ATTACK:0}
};
function displayParam(model,p){
  const digits=precision42[model]?.[p.name];
  return digits==null?p:{...p,digits};
}
function ParameterControl(props) {
  const { p } = props;
  if (["comboBox", "switch", "toggleButton"].includes(p.type) ||
      (!p.type && (p.steps === 2 || p.options?.length > 2))) {
    return <ChoiceParameter {...props} pressButton={props.pressButton || p.type==="toggleButton"} />;
  }
  return p.expression ? <ExpressionKnob {...props}/> : <Knob {...props}/>;
}
const ExpressionAssignment=React.createContext(null);
function BlockParameter(props){
  const assignment=React.useContext(ExpressionAssignment);
  const p=props.p;
  const [help,setHelp]=useState(false);
  const ref=useRef(null);
  useEffect(()=>{
    if(!help)return;
    const close=e=>{if(!ref.current?.contains(e.target))setHelp(false);};
    document.addEventListener("pointerdown",close,true);
    return ()=>document.removeEventListener("pointerdown",close,true);
  },[help]);
  if(p.type==="grMeter")return <ReductionMeter p={p} target={props.meterTarget}/>;
  const control=<ParameterControl {...props}/>;
  if(assignment && !p.textOptions && p.expressionAllowed!==false)return <div className="param-help-cell exp-assign-cell">{control}
    <label><input type="checkbox" aria-label={"Assign "+p.name+" to expression pedal"} checked={!!p.expression} onChange={()=>assignment.write(p,p.expression?0:assignment.pedal||1)}/></label>
    {!!p.expression && <button aria-label={"Switch "+p.name+" expression pedal"} onClick={()=>assignment.write(p,3-p.expression)}>X{p.expression}</button>}</div>;
  if(!p.tooltip)return control;
  return <div className="param-help-cell" ref={ref}>{control}<button className="param-info" type="button" aria-label={p.name+" info"}
    aria-expanded={help} onClick={()=>setHelp(!help)}>i</button>{help&&<span role="tooltip">{p.tooltip.split(/<br\s*\/?\s*>/i).map((line,i)=><React.Fragment key={i}>{i>0&&<br/>}{line}</React.Fragment>)}</span>}</div>;
}
function ReductionMeter({p,target}){
  const [level,setLevel]=useState(null);
  const key=target && JSON.stringify(target);
  useEffect(()=>{
    let alive=true,timer;
    async function poll(){
      try{const data=await api("block-meter",{...JSON.parse(key),index:p.index});if(alive)setLevel(data.value??null);}
      catch{if(alive)setLevel(null);}
      if(alive)timer=setTimeout(poll,160);
    }
    setLevel(null);if(key)poll();
    return ()=>{alive=false;clearTimeout(timer);};
  },[key,p.index]);
  return <div className="param model-gr"><small>{p.name}</small><meter aria-label={p.name} min="0" max={p.max-p.min} value={level==null?0:p.max-displayNumber(p,level)}/><output>{level==null?"—":displayNumber(p,level).toFixed(1)+" dB"}</output></div>;
}
function isInactive(p, params, scene) {
  const indices = raw => String(raw ?? "").split(",").map(v=>v.trim())
    .filter(v=>/^\d+$/.test(v)).map(Number);
  const steps = indices(p.toggleStep);
  function fails(index, expected) {
    const control = params.find(x=>x.index===index) || p.hiddenControls?.find(x=>x.index===index);
    const value = control?.values[control.assigned ? scene : 0];
    if (value == null) return false;
    const count = control.options?.length || control.steps;
    // With mixed conditions the step mask belongs to the selector, while
    // the accompanying binary link switch still uses its own on/off value.
    const match = steps.length && (expected || !indices(p.toggleOn).length)
      ? steps.includes(Math.round(value * (count - 1))) : value >= 0.5;
    return match !== expected;
  }
  return indices(p.toggleOn).some(index=>fails(index,true)) ||
    indices(p.toggleOff).some(index=>fails(index,false));
}
const gigColors = [
  "#ff2727",
  "#0a74e0",
  "#ffd236",
  "#ff02c2",
  "#45f862",
  "#ff7000",
  "#6954ff",
  "#00ffdd",
];
const gigPalette = { "#ff02c2": "#e44a5d" };
const gigShades = {
  "#ff2727": "#2a1414",
  "#0a74e0": "#111c26",
  "#ffd236": "#2a1b10",
  "#45f862": "#17291a",
  "#ff7000": "#2a2515",
  "#6954ff": "#1b182a",
  "#00ffdd": "#102a26",
};
const nativeOrder = [
  "Plugins",
  "Amp",
  "Neural Capture",
  "Cab",
  "Overdrive",
  "Delay",
  "Reverb",
  "Compressor",
  "Pitch",
  "Modulation",
  "Morph",
  "Synth",
  "Filter",
  "Equalizer",
  "IRLoaders",
  "Wah",
  "FX Loop",
  "Loopers",
  "Utility",
];
const nameCollator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});
const byName = (a, b) => nameCollator.compare(a || "", b || "");
function categoryRank(category) {
  const index = nativeOrder.indexOf(family(category));
  return index < 0 ? nativeOrder.length : index;
}

function hasInstrumentSelector(category) {
  return ["Amp", "Cab", "Overdrive"].includes(family(category));
}
function libraryInstrument(category) {
  return /\bbass\b/i.test(category) ? "BASS" : "GUITAR";
}
function stereoCab(category) {
  return /\(ST\)$/i.test(category);
}

function PagedRows({ rows, render, listKey }) {
  return <ScrollPage key={listKey} rows={rows} render={render} />;
}
function ScrollPage({ rows, render }) {
  const [limit, more] = useState(80),
    end = useRef(null);
  useEffect(() => {
    if (!end.current || limit >= rows.length) return;
    const target = end.current;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          more((n) => Math.min(rows.length, n + 80));
        }
      },
      { root: target.closest(".models"), rootMargin: "0px 0px 200px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [limit, rows.length]);
  return (
    <>
      {rows.slice(0, limit).map(render)}
      {limit < rows.length && (
        <div ref={end} className="scroll-end" aria-hidden="true" />
      )}
    </>
  );
}

const captureTypes = {
  1: "Amp",
  2: "Combo Amp",
  3: "Amp + Cab",
  5: "Pedal",
  6: "Fuzz",
  7: "Compressor",
  8: "Overdrive",
};
const sortFields = {
  name: "Name",
  date: "Date Added",
  author: "Author",
  instrument: "Preferred Instrument",
  device: "Capture Type",
  gain: "Gain",
};
function CaptureBrowser({ t, captures, layout, error, retry, render }) {
  const [tab, setTab] = useState("Folder"),
    [folder, setFolder] = useState(""),
    [query, search] = useState("");
  const [sort, setSort] = useState("name"),
    [desc, reverse] = useState(false),
    [options, showOptions] = useState(""),
    [type, filterType] = useState(""),
    [version, filterVersion] = useState("");
  const folders = layout?.folders || [],
    current = folders.find((f) => f.key === folder);
  const roots = folders
    .filter((f) => f.parent === "local_nc_root")
    .sort((a, b) => {
      const rank = [
        "Factory Captures V1",
        "Factory Captures V2",
        "My Captures",
        "Downloads",
        "Recent",
        "Favorites",
      ];
      const idx = (f) => (rank.includes(f.name) ? rank.indexOf(f.name) : 99);
      return idx(a) - idx(b) || byName(a.name, b.name);
    });
  const children = folders
    .filter((f) => f.parent === folder)
    .sort((a, b) => byName(a.name, b.name));
  const rows = React.useMemo(() => {
    const allowed =
      tab === "Folder" && current ? new Set(current.members || []) : null;
    const pins = new Set(layout?.pinned || []),
      needle = query.trim().toLowerCase();
    return (captures || [])
      .filter(
        (m) =>
          (!allowed || allowed.has(m.capture)) &&
          (!type || m.device === +type) &&
          (!version || String(m.version) === String(version)) &&
          (!needle ||
            [m.name, m.author].some((t) => t?.toLowerCase().includes(needle))),
      )
      .map((m) => ({ ...m, pinned: pins.has(m.capture) }))
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
        let order =
          sort === "device"
            ? byName(captureTypes[a.device], captureTypes[b.device])
            : ["gain", "date", "instrument"].includes(sort)
              ? (a[sort] || 0) - (b[sort] || 0)
              : byName(a[sort], b[sort]);
        return (
          (desc ? -1 : 1) * (order || byName(a.name, b.name)) ||
          byName(a.capture, b.capture)
        );
      });
  }, [captures, layout, current, tab, query, type, version, sort, desc]);
  const key = [tab, folder, query, type, version, sort, desc].join("|");
  const results = (
    <>
      {current?.members === null && tab === "Folder" ? (
        <small>{t("본체 목록 미확인")}</small>
      ) : !captures ? null : rows.length ? (
        <PagedRows listKey={key} rows={rows} render={render} />
      ) : (
        <small>{t("항목 없음")}</small>
      )}
    </>
  );
  const contents = (
    <>
      {children.map((f) => (
        <button
          className="folder-btn"
          key={f.key}
          onClick={() => setFolder(f.key)}
        >
          {f.name}
          <span>›</span>
        </button>
      ))}
      {results}
    </>
  );
  return (
    <div className="capture-browser">
      <div className="capture-tools">
        <input
          aria-label="캡처 검색"
          placeholder="Search"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <button
          aria-label="캡처 필터"
          onClick={() => showOptions(options === "filter" ? "" : "filter")}
        >
          ⚲
        </button>
        <button
          aria-label="캡처 정렬"
          onClick={() => showOptions(options === "sort" ? "" : "sort")}
        >
          ≡↓
        </button>
      </div>
      {options === "sort" && (
        <div className="capture-tools">
          <select
            aria-label="정렬 기준"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              reverse(e.target.value === "date");
            }}
          >
            {Object.entries(sortFields).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <button aria-label="정렬 방향" onClick={() => reverse(!desc)}>
            {desc ? "↓" : "↑"}
          </button>
        </div>
      )}
      {options === "filter" && (
        <div className="capture-tools">
          <select
            aria-label="캡처 유형"
            value={type}
            onChange={(e) => filterType(e.target.value)}
          >
            <option value="">All types</option>
            {Object.entries(captureTypes).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="캡처 버전"
            value={version}
            onChange={(e) => filterVersion(e.target.value)}
          >
            <option value="">All versions</option>
            <option value="1">V1</option>
            <option value="2">V2</option>
          </select>
        </div>
      )}
      <div className="capture-tabs">
        {["Folder", "Library"].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t.toUpperCase()}
          </button>
        ))}
      </div>
      {Object.entries(error).filter(([,message])=>message).map(([part,message])=>
        <button key={part} title={message} onClick={()=>retry(part)}>
          {t(part==="layout"?"캡처 폴더를 읽지 못했습니다.":"캡처 목록을 읽지 못했습니다.")} · {t("다시 읽기")}
        </button>)}
      {tab === "Folder" && options === "filter" && (
        <button
          onClick={()=>retry(null)}
        >
          {t("본체 목록 다시 읽기")}
        </button>
      )}
      {tab === "Library" || (!current && (query || type || version)) ? (
        results
      ) : !layout ? (
        <>{!error.layout && <small>{t("폴더 읽는 중…")}</small>}{results}</>
      ) : current && current.parent !== "local_nc_root" ? (
        <>
          <button
            className="folder-btn"
            onClick={() => setFolder(current.parent)}
          >
            ‹　{current.name}
          </button>
          {contents}
        </>
      ) : (
        roots.map((f) => (
          <React.Fragment key={f.key}>
            <button
              className="folder-btn"
              aria-expanded={folder === f.key}
              onClick={() => setFolder(folder === f.key ? "" : f.key)}
            >
              {f.name.toUpperCase()}
              <span>{folder === f.key ? "⌃" : "⌄"}</span>
            </button>
            {folder === f.key && (
              <div className="capture-children">{contents}</div>
            )}
          </React.Fragment>
        ))
      )}
    </div>
  );
}

const phoneEditorQuery = "(max-width:599px) and (orientation:portrait)";
function ParameterPage({compact, multiple, turn, children, muted}) {
  const touches = useRef(new Map()), swipe = useRef(null), suppressClick = useRef(false);
  useEffect(()=>{touches.current.clear();swipe.current=null;suppressClick.current=false},[compact]);
  function down(e) {
    if (!compact || e.pointerType !== "touch") return;
    const points=touches.current;
    if (!points.size) suppressClick.current=false;
    points.set(e.pointerId,{x:e.clientX,y:e.clientY,target:e.target});
    if (points.size<2) return;
    if (points.size===2 && !swipe.current) {
      const [a,b]=points.values();
      swipe.current={x:(a.x+b.x)/2,y:(a.y+b.y)/2, dx:0,dy:0};
      suppressClick.current=true;
      // Cancel the first finger's dial drag or pending scene-assignment timer.
      a.target.dispatchEvent(new PointerEvent("pointercancel",{bubbles:true,pointerId:[...points.keys()][0],pointerType:"touch"}));
    } else if (swipe.current) swipe.current.cancelled=true;
    for (const id of points.keys()) if (e.currentTarget.hasPointerCapture(id)===false) {
      try { e.currentTarget.setPointerCapture(id); } catch {}
    }
    e.stopPropagation();
  }
  function move(e) {
    const points=touches.current, p=points.get(e.pointerId);
    if (!p) return;
    p.x=e.clientX;p.y=e.clientY;
    const s=swipe.current;
    if (!s) return;
    e.stopPropagation();
    if(points.size===2){
      const [a,b]=points.values();
      s.dx=(a.x+b.x)/2-s.x;s.dy=(a.y+b.y)/2-s.y;
    }
  }
  function finish(e) {
    // Synthetic cancellation above is for the control, not the swipe.
    if (e.type==="pointercancel" && !e.nativeEvent.isTrusted) return;
    const points=touches.current,s=swipe.current;
    if (!points.delete(e.pointerId) || !s) return;
    e.stopPropagation();
    if(e.type==="pointercancel")s.cancelled=true;
    if(!points.size){
      swipe.current=null;
      if(!s.cancelled && Math.abs(s.dx)>=32 && Math.abs(s.dx)>1.4*Math.abs(s.dy))turn(s.dx<0?1:-1);
    }
  }
  return <div data-paged={multiple || undefined} className={"params parameter-page"+(muted?" muted":"")}
    onPointerDownCapture={down} onPointerMoveCapture={move} onPointerUpCapture={finish}
    onPointerCancelCapture={finish} onPointerLeave={e=>{
      if(!swipe.current && !e.currentTarget.contains(e.relatedTarget instanceof Node?e.relatedTarget:null))touches.current.delete(e.pointerId);
    }}
    onClickCapture={e=>{if(compact && suppressClick.current && e.detail){e.preventDefault();e.stopPropagation()}}}>
    {children}</div>;
}

function LooperIcon({control,playing,redo}) {
  const paths={
    oneShot:<><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6" stroke="#191919" strokeWidth="1.8"/></>,
    duplicate:<path d="M6 17a6 6 0 0 1 0-12h10a6 6 0 0 1 0 12h-3m2-3-4 3 4 3" fill="none" stroke="currentColor" strokeWidth="2"/>,
    halfSpeed:<path d="M1 6h8M1 10h5m-4 9 7-6 4 2-3 5m-3-8 5-6 4 5 4-1" fill="none" stroke="currentColor" strokeWidth="2.4"/>,
    punch:<><path d="M6 16V9a6 6 0 0 1 12 0v6l-2 4H9l-5-6 1-2 3 2z"/><path d="M8 21h9" stroke="currentColor" strokeWidth="2"/></>,
    record:<circle cx="12" cy="12" r="10"/>,
    play:playing?<rect x="4" y="4" width="16" height="16"/>:<path d="M6 2v20l16-10z"/>,
    reverse:<path d="M15 4 4 12l11 8zm2 0h4v16h-4z"/>,
    undoRedo:<path transform={redo?"translate(24 0) scale(-1 1)":undefined} d="M7 6h4V2L3 8l8 5V9H9a7 7 0 1 1-5 8l-2 1A10 10 0 1 0 12 6z"/>
  };
  return <><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">{paths[control]}</svg>
    {control==="oneShot"?"1":control==="halfSpeed"?"1/2":null}</>;
}

function LooperPanel({identity,usbSession,block,online,locked=false,showControls=true}) {
  const [actionError,setActionError]=useState("");
  const [state,set]=useState(null), [error,report]=useState("");
  const sending=useRef(false), sequence=useRef(0), wakeStatus=useRef(null);
  const target={identity,usbSession,row:block.row,col:block.col};
  const controls=[["record","Record / Overdub"],["play","Play / Stop"],["undoRedo",state?.redoAvailable?"Redo":"Undo / Redo"],
    ["oneShot","One Shot"],["duplicate","Duplicate"],["halfSpeed","Half Speed"],["punch","Punch In / Out"],["reverse","Reverse"]];
  const [midiReady,setMidiReady]=useState(null), [midiError,setMidiError]=useState(""), [portCheck,setPortCheck]=useState(0);
  const [order,setOrder]=useState(null), [swap,setSwap]=useState(null);
  useEffect(()=>{
    let alive=true;
    setOrder(null);setSwap(null);setMidiReady(null);setMidiError("");
    if(online)api("looper-layout",target).then(r=>{if(alive){setOrder(r.order);setMidiReady(r.midiReady);setMidiError(r.midiError || "");setActionError("");}}).catch(e=>{if(alive)setActionError(e.message);});
    return ()=>{alive=false;};
  },[identity,usbSession,block.row,block.col,online,portCheck]);
  async function enableLooperMidi(){
    try{
      const settings=await api("device-settings",{usbSession});
      if(!settings.midi_over_usb)await api("device-set",{usbSession,key:"midi_over_usb",previous:false,value:true});
      setPortCheck(n=>n+1);
    }catch(e){setActionError(e.message);}
  }
  async function assign(slot){
    if(swap==null){setSwap(slot);return;}
    setSwap(null);
    if(swap===slot)return;
    try {setOrder((await api("looper-swap",{...target,previous:order,source:swap,destination:slot})).order);}
    catch(e){setActionError(e.message);}
  }
  useEffect(()=>{
    let alive=true,timer,inFlight=false,requested=false;
    async function poll(){
      if(!alive)return;
      clearTimeout(timer);
      if(inFlight){requested=true;return;}
      inFlight=true;
      const version=sequence.current;
      try {
        if(!sending.current){
          const next=await api("looper-state",target);
          if(alive && version===sequence.current){set(next);report("");}
        }
      } catch(e){if(alive && version===sequence.current){set(null);report(e.message);}}
      finally {
        inFlight=false;
        if(alive)timer=setTimeout(poll,requested?0:150);
        requested=false;
      }
    }
    if(online){wakeStatus.current=poll;poll();}
    return ()=>{alive=false;wakeStatus.current=null;sequence.current++;clearTimeout(timer);};
  },[identity,usbSession,block.row,block.col,online]);
  const held=useRef(null);
  const writes=useRef(Promise.resolve());
  function command(control,release=false){
    if(!online)return;
    const send=async()=>{
      ++sequence.current;
      sending.current=true;
      setActionError("");
      try {await api("looper-action",{...target,control,release});}
      catch(e){setActionError(e.message);}
      finally{sending.current=false;wakeStatus.current?.();}
    };
    writes.current=writes.current.then(send);
  }
  function press(control){
    if(held.current)return;
    held.current=control;
    command(control);
  }
  function release(control){
    if(held.current!==control)return;
    held.current=null;
    command(control,true);
  }
  useEffect(()=>{
    if(!online || !showControls || !order)return;
    function shortcut(e){
      const n=Number(e.code?.replace(/^Digit/,""));
      if(!e.altKey || n<1 || n>8 || !Number.isInteger(n) || e.target.closest?.("input,textarea,select,[role=dialog]"))return;
      const control=controls[order[(n+3)%8]][0];
      e.preventDefault();
      if(e.type==="keydown" && !e.repeat){
        if(control==="record" || control==="punch")press(control);else command(control);
      }
    }
    function keyUp(e){
      if(/^Digit[1-8]$/.test(e.code) && held.current)release(held.current);
    }
    function cancel(){if(held.current)release(held.current);}
    window.addEventListener("keydown",shortcut);window.addEventListener("keyup",keyUp);window.addEventListener("blur",cancel);
    return ()=>{window.removeEventListener("keydown",shortcut);window.removeEventListener("keyup",keyUp);window.removeEventListener("blur",cancel);cancel();};
  },[online,showControls,order,identity,usbSession,block.row,block.col]);
  const clock=n=>n==null?"—":Math.floor(Math.round(n)/60)+":"+String(Math.round(n)%60).padStart(2,"0");
  if(!showControls)return null;
  const playing=["Playing","Recording","Overdubbing","Punching In"].includes(state?.label);
  return <section className="loop-transport" aria-label="Looper transport">
    <div className="loop-status"><span>{state?.label || "—"}<br/>{clock(state?.loopSeconds)}</span>
      <div className="loop-position" role="progressbar" aria-label="Loop position" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={state?.progress==null?undefined:Math.round(state.progress*100)}>
        <i style={{width:(state?.progress || 0)*100+"%"}}/></div>
      <span>Available<br/>{clock(state?.availableSeconds)}</span></div>
    {midiReady===false && <div role="status">Check MIDI over USB and the MIDI channel in Device Settings.
      {!locked && <button onClick={enableLooperMidi}>Enable MIDI over USB</button>}</div>}
    {(midiError || actionError) && <button onClick={()=>setPortCheck(n=>n+1)}>Check MIDI output again</button>}
    {midiError && <div role="status">{midiError}</div>}
    {(actionError || error) && <div role="alert">{actionError || error}</div>}
    <div className="looper-controls">
    {(order || [3,4,5,6,0,1,7,2]).map((id,i)=>{const [control,label]=controls[id], pedal=control==="punch" || control==="record";
      return <div className="loop-switch" key={control}>
        {!locked && order && <button className="loop-swap" title={"Swap footswitch "+letters[i]} aria-pressed={swap===i}
          onClick={()=>assign(i)}>&#8644;</button>}
        <button className={"loop-action loop-"+control} aria-label={letters[i]+" · "+label} title={label+" (Alt+"+((i+4)%8+1)+")"}
        disabled={!online || (control==="undoRedo" && state?.undoCount===0 && state?.redoAvailable===false)}
        aria-pressed={state?.[control]}
        onPointerDown={e=>{if(pedal && e.button===0){e.currentTarget.setPointerCapture(e.pointerId);press(control);}}}
        onLostPointerCapture={()=>release(control)}
        onKeyDown={e=>{if(pedal && ["Enter"," "].includes(e.key)){e.preventDefault();if(!e.repeat)press(control);}}}
        onKeyUp={e=>{if(pedal && ["Enter"," "].includes(e.key)){e.preventDefault();release(control);}}}
        onBlur={()=>release(control)}
        onClick={e=>{if(!pedal)command(control);else if(e.detail===0 && !held.current){press(control);release(control);}}}>
        <small className="loop-letter">{letters[i]}</small><small className="loop-shortcut">Alt+{(i+4)%8+1}</small>
        <LooperIcon control={control} playing={playing} redo={state?.redoAvailable}/></button></div>})}
  </div></section>;
}
const gigRows = [
  ["PRESET","PRESET"], ["SCENE","SCENE"], ["STOMP","STOMP"],
  ["PRESET","SCENE"], ["PRESET","STOMP"], ["SCENE","PRESET"],
  ["SCENE","STOMP"], ["STOMP","PRESET"], ["STOMP","SCENE"],
];
function GigScenes({state:s,current,enabled,locked,select,run,mode,currentEntry,folders,recall,onError}) {
  const [edit,setEdit]=useState(null), [copy,setCopy]=useState(null), [over,setOver]=useState(null);
  const drag=useRef(null), skipClick=useRef(false), root=useRef(null);
  const held=useRef(null);
  function releaseHold(){
    const press=held.current;
    if(!press)return;
    held.current=null;
    clearInterval(press.timer);
    press.started.then(()=>api("gig-hold",{...press.target,phase:"up"})).catch(e=>onError(e.message));
  }
  function startHold(index){
    if(held.current)return;
    const target={index,mode,identity:s.identity,usbSession:s.usbSession,owner:Date.now().toString(36)+Math.random().toString(36)};
    const press={target,started:api("gig-hold",{...target,phase:"down"})};
    held.current=press;
    press.started.then(()=>{
      if(held.current===press)press.timer=setInterval(()=>api("gig-hold",{...target,phase:"keep"}).catch(()=>releaseHold()),900);
    }).catch(e=>{if(held.current===press)held.current=null;onError(e.message);});
  }
  useEffect(()=>{
    window.addEventListener("blur",releaseHold);
    return ()=>{window.removeEventListener("blur",releaseHold);releaseHold();};
  },[mode,s?.usbSession,s?.identity]);
  const stamp={identity:s?.identity,rev:s?.rev,scene:s?.scene};
  useEffect(()=>{
    function outside(e){ if(!root.current?.contains(e.target))setCopy(null); }
    function escape(e){ if(e.key==="Escape"){setCopy(null);setEdit(null);} }
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape)};
  },[]);
  function finishEdit(){
    if(!edit)return;
    const {source,label,color,initial,original,stamp}=edit;
    setEdit(null);
    const change={};
    if(label.trim()!==initial)change.label=label.trim();
    if(color!==original)change.color=color;
    if(Object.keys(change).length)run("scene-style",{source,...change,...stamp});
  }
  function start(e,i){
    if(locked||!enabled||edit||copy||e.button!==0||!e.isPrimary)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={i,x:e.clientX,y:e.clientY,moved:false,stamp};
    skipClick.current=false;
  }
  function move(e){
    const d=drag.current;
    if(!d||!e.isPrimary)return;
    if(!d.moved && Math.hypot(e.clientX-d.x,e.clientY-d.y)<6)return;
    if(!d.moved){d.moved=true;e.currentTarget.setPointerCapture(e.pointerId);}
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-gig-scene]");
    setOver(target && root.current.contains(target)?Number(target.dataset.gigScene):null);
  }
  function end(e){
    const d=drag.current;
    drag.current=null;setOver(null);
    if(!d?.moved)return;
    skipClick.current=true;
    const tile=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-gig-scene]");
    if(!tile||!root.current.contains(tile))return;
    const target=Number(tile.dataset.gigScene);
    if(target!==d.i)run("scene-transfer",{source:d.i,target,swap:!e.altKey,...d.stamp});
  }
  return <div ref={root} className="gig-scenes">{Array.from(letters,(letter,i)=>{
    const rowMode=gigRows[mode]?.[i < 4 ? 0 : 1];
    if (rowMode !== "SCENE") {
      const stomps=s?.blocks.filter(b=>b.stomp===i || b.secondaryStomp===i) || [];
      const bankSize=mode===0 ? 8 : 4;
      const slot=currentEntry && currentEntry.slot-currentEntry.slot%bankSize+i%bankSize;
      const folder=folders.find(f=>f.key===currentEntry?.folder);
      const entry=folder?.entries?.find(e=>e.slot===slot);
      const preset=rowMode==="PRESET", available=preset ? !!entry : rowMode==="STOMP" && stomps.length>0;
      const active=preset ? !!entry && slot===currentEntry?.slot : stomps.some(b=>{
        if(b.secondaryStomp!==i)return !b.bypass[s.scene];
        const parameter=b.params.find(p=>p.index===b.secondaryIndex);
        return parameter?.values[parameter.assigned?s.scene:0]>0;
      });
      const label=preset ? entry?.name || "Empty" : (stomps.length===1 ? s?.singleStompLabels?.[i] : s?.stompLabels?.[i]) || stomps.map(b=>b.secondaryStomp===i ? b.secondaryFunction : b.name).join(" / ") || "—";
      const color=preset ? "#47d9dd" : style(stomps[0]?.category || "")[2];
      return <div className="gig-tile" key={letter} data-stomp-drop={rowMode==="STOMP" ? i : undefined} style={{"--scene-color":color,"--scene-shade":"#202020"}}>
        <button className={"scene-face"+(active?" active":"")} disabled={!enabled || !available}
          aria-pressed={active} onPointerDown={e=>{if(!preset && e.isPrimary && e.button===0){e.currentTarget.setPointerCapture(e.pointerId);startHold(i);}}}
          onPointerUp={preset?undefined:releaseHold} onLostPointerCapture={preset?undefined:releaseHold}
          onKeyDown={e=>{if(!preset && [" ","Enter"].includes(e.key)){e.preventDefault();if(!e.repeat)startHold(i);}}}
          onKeyUp={e=>{if(!preset && [" ","Enter"].includes(e.key)){e.preventDefault();releaseHold();}}}
          onClick={e=>{if(preset)recall(entry);else if(e.detail===0 && !held.current)run("gig-press",{index:i,mode});}}>
          <b aria-hidden="true">{letter}</b><span>{label}</span></button></div>;
    }
    const info=s?.sceneInfo?.[i], label=info?.label||(s?.defaultScene===i?"Default scene":"Scene "+letter);
    const color=info?.color||gigColors[i], active=current===i;
    return <div className="gig-tile" key={letter} data-gig-scene={i} data-drop={over===i||copy?.source===i}
      style={{"--scene-color":gigPalette[color]||color,"--scene-shade":gigShades[color]}}>
      <button className={"scene-face"+(active?" active":"")} disabled={!enabled} aria-pressed={active}
        aria-label={letter+" · "+label} onPointerDown={e=>start(e,i)} onPointerMove={move} onPointerUp={end}
        onPointerCancel={()=>{drag.current=null;setOver(null)}} onClick={()=>{
          if(skipClick.current){skipClick.current=false;return}
          if(copy){setCopy(null);if(copy.source!==i)run("scene-transfer",{...copy,target:i,swap:false});}
          else select(i);
        }}><b aria-hidden="true">{letter}</b><span>{copy?"복사할 씬 선택":label}</span></button>
      {enabled&&!locked&&!copy&&edit?.source!==i&&<div className="scene-tools">
        <button aria-label={letter+" 씬 이름과 색상 편집"} title="Edit scene" onClick={()=>{
          setEdit({source:i,label,initial:label,original:color,color,stamp});
        }}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m4 16-1 5 5-1L20 8l-4-4z"/></svg></button>
        <button aria-label={letter+" 씬 교환 또는 복사"} title="Drag and drop to swap, hold ALT to replace"
          onPointerDown={e=>start(e,i)} onPointerMove={move} onPointerUp={end}
          onPointerCancel={()=>{drag.current=null;setOver(null)}} onClick={()=>{
            if(skipClick.current){skipClick.current=false;return}setCopy({source:i,...stamp});
          }}>⇄</button></div>}
      {edit?.source===i&&<form className="scene-inline" onSubmit={e=>{e.preventDefault();finishEdit()}}
        onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))finishEdit()}}>
        <input aria-label={letter+" 씬 이름"} autoFocus value={edit.label} onFocus={e=>e.target.select()}
          onChange={e=>setEdit({...edit,label:e.target.value})}/>
        <div>{["#ffd236","#ff7000","#ff2727","#ff02c2","#6954ff","#0a74e0","#00ffdd","#45f862"].map(c=>
          <button type="button" key={c} aria-label={c} aria-pressed={edit.color===c} style={{"--swatch":c}}
            onPointerDown={e=>e.preventDefault()} onClick={()=>setEdit({...edit,color:c})}/>)}</div>
      </form>}
    </div>;
  })}</div>;
}

// Only factory-owned folder membership can establish a factory capture's identity.
function indexFactoryOrigins(layout) {
  const byId = new Map();
  const folders = layout?.folders || [];
  const byKey = new Map(folders.map(f => [f.key, f]));
  for (const version of [1, 2]) {
    const root = byKey.get(version+"_f");
    if (root?.parent !== "local_nc_root" || root.name !== "Factory Captures V"+version) continue;
    const section = "V"+version;
    for (const id of root.members || []) byId.set(id, {version});
    for (const folder of folders) {
      const original = lookupOrigin(section, folder.name);
      if (!original) continue;
      let parent = folder.parent;
      const seen = new Set();
      while (parent && parent !== root.key && !seen.has(parent)) {
        seen.add(parent);
        parent = byKey.get(parent)?.parent;
      }
      if (parent !== root.key) continue;
      for (const id of folder.members || []) {
        const entry = byId.get(id);
        if (entry?.version === version) {
          entry.original = entry.original === undefined || entry.original === original ? original : null;
        }
      }
    }
  }
  return byId;
}

// The device omits spaces in some names and the publisher uses typographic
// apostrophes, including before two-digit cabinet years. Preserve model numbers.
function originKey(name) {
  return name.replace(/[’‘]/g, "'").replace(/'(\d{2})\b/g, "$1").replace(/\s/g, "").toLowerCase();
}
const normalizedOrigins = Object.fromEntries(Object.entries(originalModels).map(([section, table]) => {
  const aliases = new Map();
  for (const [name, original] of Object.entries(table)) {
    const key = originKey(name);
    aliases.set(key, aliases.has(key) && aliases.get(key) !== original ? null : original);
  }
  return [section, aliases];
}));
function lookupOrigin(section, name) {
  const table = originalModels[section];
  return Object.hasOwn(table, name) ? table[name] : normalizedOrigins[section].get(originKey(name));
}
function originalModelName(model, factoryOrigins) {
  if (model.plugin) return null;
  const name = model.name || "";
  if (model.capture) {
    const entry = factoryOrigins.get(model.capture);
    if (!entry || entry.version !== Number(model.version)) return null;
    const section = "V"+entry.version;
    return lookupOrigin(section, name) || lookupOrigin(section, name.replace(/ \d+$/, "")) || entry.original || null;
  }
  return lookupOrigin("native", name) || lookupOrigin("native", name.replace(/ \((M|ST|S\/C)\)$/, "")) || null;
}

const ListOrigin = React.memo(function ListOrigin({model, factoryOrigins}) {
  const hint = modelHintDetails(model, factoryOrigins);
  if (!hint.original) return null;
  return <small className="list-origin">{hint.kind !== "documented" && hint.label+" · "}{hint.original}</small>;
});

function modelHintDetails(model, factoryOrigins) {
  const original = originalModelName(model, factoryOrigins);
  if (original) return {label: "Based on", text: original, original, photo:original, kind:"documented", source:deviceList};
  const match = additionalOrigin(model, factoryOrigins, originalModels);
  if (match) {
    const toneOnly = match.kind === "similar" || match.kind === "titleTone";
    const label = match.kind === "documented" ? "Based on" : toneOnly ? "Similar tone" : "Likely model";
    return {...match,label,text:match.original,photo:toneOnly ? null : match.original};
  }
  const label = model.plugin ? pluginNames[model.plugin] || "Plugin"
    : model.capture ? "Neural Capture" : "Quad Cortex";
  return {label, text: model.name};
}

function App() {
  const {features,changeFeature}=useRemoteFeatures();
  performanceLocked=features.performanceLock;
  const session=useRef(0), lastLooper=useRef(null);
  const settingsLanguage=useSettingsLanguage(api);
  const {language,t}=settingsLanguage;
  const [network,setNetwork]=useState(null);
  const networkEpoch=useRef(0);
  const updateNetwork=useCallback(result=>{networkEpoch.current++;setNetwork(result)},[]);
  useEffect(()=>{
    let mounted=true,timer;
    async function read(){
      const before=networkEpoch.current;
      let next;
      try {
        if(!document.hidden)next=await api("external-wifi",{action:"status"});
        if(mounted && next && before===networkEpoch.current)setNetwork(next);
      } catch {
        // A transient network request failure must not close an in-progress Wi-Fi scan.
      }
      if(mounted)timer=setTimeout(read,!next || ["scheduled","trial","recovering","offline-pending"].includes(next.phase)?2000:15000);
    }
    read();
    return ()=>{mounted=false;clearTimeout(timer)};
  },[network?.phase]);
  const linkLabel=bluetoothMode?modeNames.ble:network?.version?modeNames[networkMode(network)]:"";
  const [compactParams,setCompactParams]=useState(()=>matchMedia(phoneEditorQuery).matches);
  useEffect(()=>{
    const media=matchMedia(phoneEditorQuery),resize=()=>setCompactParams(media.matches);
    media.addEventListener("change",resize);
    return ()=>media.removeEventListener("change",resize);
  },[]);
  const [libraryOpen,setLibraryOpen]=useState(false);
  const [instrument, setInstrument] = useState("GUITAR");
  const [cabStereo, setCabStereo] = useState(false);
  const libraryToggle=useRef(null);
  useEffect(()=>{
    const portrait=window.matchMedia(phoneEditorQuery);
    const reset=()=>setLibraryOpen(false);
    portrait.addEventListener("change",reset);
    return ()=>portrait.removeEventListener("change",reset);
  },[]);
  useEffect(()=>{
    if(!libraryOpen)return;
    function escape(event){
      if(event.key==="Escape" && !event.target.closest(".refresh-prompt,.action-dialog")){
        setLibraryOpen(false);
        libraryToggle.current?.focus();
      }
    }
    function outside(event){
      if(!event.target.closest("#block-library, .library-toggle, .refresh-prompt, .action-dialog"))setLibraryOpen(false);
    }
    document.addEventListener("keydown",escape);
    document.addEventListener("click",outside,true);
    return ()=>{
      document.removeEventListener("keydown",escape);
      document.removeEventListener("click",outside,true);
    };
  },[libraryOpen]);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const trialTicket=network?.phase==="trial"?network.ticket:null;
  const shownTrial=useRef(null);
  useEffect(()=>{
    if(trialTicket && shownTrial.current!==trialTicket){
      shownTrial.current=trialTicket;
      setSettingsOpen(true);
    }
  },[trialTicket]);
  const [ioOpen,setIOOpen]=useState(false);
  const [liveState, S] = useState(null),
    [preview, setPreview] = useState(null),
    [paramsOpen, setParamsOpen] = useState(false),
    [lib, L] = useState({ models: [], inputs: {}, outputs: {} }),
    [usbPaused, setPaused] = useState(false),
    [captures, setCaptures] = useState(null),
    [filter, setFilter] = useState(""),
    [product, setProduct] = useState(""),
    [captureError, setCaptureError] = useState({}),
    [picked, P] = useState(null),
    [category, C] = useState(""),
    [page, G] = useState(0),
    [modal, M] = useState(null),
    [slots, Q] = useState([]),
    [cachedSlots, setCachedSlots] = useState([]),
    [bank, K] = useState(0),
    [search, F] = useState(""),
    [pendingScene, J] = useState(null),
    [busy, B] = useState(false),
    [msg, T] = useState(""),
    [gig, H] = useState(false),
    [drag, D] = useState(null);
  const [cpu,setCpu] = useState(null), [overlay,setOverlay] = useState(false);
  const s = liveState ?? preview;
  const paused = !liveState;
  const [gigMode,setGigMode]=useState(null), [modeDraft,setModeDraft]=useState(null);
  const modeDrag=useRef(null);
  const [modePreview,setModePreview]=useState(null), [modeSource,setModeSource]=useState(null);
  function dropMode(index,destination) {
    if(index===destination)return;
    setModeDraft(draft=>{
      if(!draft)return draft;
      const cycle=[...draft.cycle], mode=cycle[index], other=cycle[destination];
      if(mode==null || other==null || mode>=3 || other>=3)return draft;
      if(mode!==other && !cycle.some(n=>n>=3)){
        cycle[destination]=gigRows.findIndex(([upper,lower])=>upper===gigRows[mode][0] && lower===gigRows[other][0]);
        cycle.splice(index,1);
      }else{
        [cycle[index],cycle[destination]]=[cycle[destination],cycle[index]];
      }
      return {...draft,cycle};
    });
  }
  async function openModeConfig(){
    setModeSource(null);setModePreview(null);
    if(!liveState)return;
    try{const r=await api("gig-mode",{usbSession:s.usbSession});setModeDraft({previous:r.cycle,cycle:r.cycle});}
    catch(error){T(error.message);}
  }
  useEffect(()=>{
    if(!liveState){setGigMode(null);return;}
    if(liveState.gigState)return;
    let stopped=false,timer;
    async function read(){
      try {
        const result=await api("gig-mode",{usbSession:liveState.usbSession});
        if(!stopped)setGigMode(result.mode);
      } catch {if(!stopped)setGigMode(null);}
      if(!stopped)timer=setTimeout(read,1000);
    }
    read();
    return ()=>{stopped=true;clearTimeout(timer)};
  },[!!liveState,liveState?.usbSession,!!liveState?.gigState]);
  const modeHold=useRef(null), modeHeld=useRef(false);
  const cancelModeHold=()=>clearTimeout(modeHold.current);
  useEffect(()=>()=>clearTimeout(modeHold.current),[]);
  function modeButton(className){
    const label=gigRows[gigMode] ? [...new Set(gigRows[gigMode])].join(" / ") : "—";
    return <button className={className} disabled={gigMode==null || !liveState || performanceLocked}
      title={label} aria-label={"Switch footswitch mode: "+label}
      onPointerDown={e=>{
        if(!e.isPrimary || e.button!==0)return;
        cancelModeHold();
        modeHeld.current=false;
        modeHold.current=setTimeout(()=>{modeHeld.current=true;openModeConfig()},550);
      }}
      onPointerUp={cancelModeHold} onPointerLeave={cancelModeHold} onPointerCancel={cancelModeHold}
      onContextMenu={e=>{e.preventDefault();cancelModeHold();if(!modeHeld.current)openModeConfig()}}
      onClick={async()=>{
        if(modeHeld.current){modeHeld.current=false;return}
        try {
          const result=await api("gig-cycle",{mode:gigMode,usbSession:s.usbSession});
          if(latest.current?.usbSession===s.usbSession)setGigMode(result.mode);
        } catch(error){T(error.message);}
      }}><img alt="" width="18" height="18" src={icons[["modePreset","modeScene","modeStomp"][gigMode] ?? "modeHybrid"]}/></button>;
  }
  const gigSync=useRef({enabled:features.syncGigView,pending:null,needsSync:false});
  useEffect(()=>{
    const sync=gigSync.current;
    if(!features.syncGigView){
      sync.enabled=false;
      sync.pending=null;
      sync.needsSync=false;
      return;
    }
    if(!sync.enabled)sync.needsSync=true;
    sync.enabled=true;
    if(sync.needsSync && liveState){
      sync.needsSync=false;
      syncDeviceGig(gig);
    }
  },[features.syncGigView,liveState?.usbSession]);
  function showGig(shown){
    H(shown);
    return syncDeviceGig(shown);
  }
  async function syncDeviceGig(shown){
    const sync=gigSync.current;
    if(!sync.enabled || !liveState)return;
    const request={shown,usbSession:liveState.usbSession,settled:false,expires:0};
    sync.pending=request;
    try{
      await api("gig-visible",{shown,usbSession:request.usbSession});
    }catch(error){
      if(sync.pending===request && sync.enabled)T(error.message);
    }finally{
      request.settled=true;
      request.expires=Date.now()+1500;
    }
  }
  function followDeviceGig(reply,prevState,pendingAtRead){
    const sync=gigSync.current;
    const shown=reply.gigState.shown;
    if(!sync.enabled || sync.needsSync || typeof shown!=="boolean")return;
    const request=sync.pending;
    const usbSession=reply.usbSession ?? prevState?.usbSession;
    if(request && request.usbSession===usbSession){
      if(request!==pendingAtRead || !request.settled)return;
      if(shown!==request.shown && Date.now()<request.expires)return;
    }
    sync.pending=null;
    if(prevState?.usbSession!==usbSession || prevState?.gigState?.shown!==shown)H(shown);
  }
  useEffect(()=>{
    if(!gig)return;
    const shortcut=e=>{
      if((e.ctrlKey||e.metaKey)&&e.code==="Period"&&!e.repeat&&!e.target.closest("input,textarea,[contenteditable=true]")){
        e.preventDefault();setParamsOpen(v=>!v);
      }
    };
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[gig]);
  const deviceName = (liveState ? liveState.deviceName : preview?.deviceName || lib.deviceName) || "Quad Cortex";
  useEffect(()=>{if(features.performanceLock){setLibraryOpen(false);stream.current.pending.length=0;}},[features.performanceLock]);
  const directorySlots = slots.length ? slots : cachedSlots;
  const stream = useRef({ writing: false, pending: [] }),
    history = useRef({ undo: [], redo: [] });
  const mode = useRef(null);
  const hadConnection=useRef(false), nextPoll=useRef(0);
  const [accessEntry,setAccessEntry]=useState("");
  const [waitingReason,setWaitingReason]=useState("");
  function waitForDevice(reason) {
    setWaitingReason(reason);
    if(mode.current!=="waiting"){
      transportGeneration++;session.current++; epoch.current++; sceneNext.current=null; stream.current.pending.length=0;
      history.current={undo:[],redo:[]};
      latest.current=null;S(null);setCaptures(null);Q([]);P(null);M(null);D(null);J(null);
      setIOOpen(false);setOverlay(false);setRefreshPrompt(null);setLibraryOpen(false);
      pointer.current=null;mode.current="waiting";
    }
  }
  const latest = useRef(null),
    lock = useRef(false),
    epoch = useRef(0),
    pointer = useRef(null),
    sceneNext = useRef(null),
    reading = useRef(false);
  function acceptTempo(source,tempo) {
    const current=latest.current;
    if (!current || current.identity!==source.identity || current.scene!==source.scene || current.usbSession!==source.usbSession) return;
    epoch.current++;
    accept({...current,tempo,dirty:true});
  }
  function accept(next) {
    if (latest.current?.identity !== next.identity || latest.current?.usbSession !== next.usbSession) {
      const selected=lastLooper.current;
      const restore=selected?.identity===next.identity && next.blocks?.some(b=>
        b.model===27000 && b.row===selected.row && b.col===selected.col);
      P(restore?{row:selected.row,col:selected.col}:null);
      if(restore)setParamsOpen(true);
      C("");
      G(0);
      history.current = { undo: [], redo: [] };
    }
    hadConnection.current=true;setWaitingReason("");
    setPreview(next);
    latest.current = next;
    S(next);
  }
  const [pluginNotice,setPluginNotice]=useState(""), [syncingPlugins,setSyncingPlugins]=useState(false);
  const [pluginProgress,setPluginProgress]=useState(null);
  const [refreshPrompt,setRefreshPrompt] = useState(null);
  const pluginRefreshPending = useRef(false);
  const libraryRequest = useRef(0);
  function requestPluginRefresh() {
    if (pluginRefreshPending.current || lock.current) return;
    const preset=latest.current;
    if (preset) setRefreshPrompt(preset);
  }
  async function chooseRefresh(choice) {
    const requested=refreshPrompt;
    setRefreshPrompt(null);
    if (choice==="cancel" || !requested || lock.current || pluginRefreshPending.current) return;
    const current=latest.current;
    if (!current || current.usbSession!==requested.usbSession || current.identity!==requested.identity || current.rev!==requested.rev || current.scene!==requested.scene || current.dirty!==requested.dirty) {
      setPluginNotice("프리셋 상태가 바뀌었습니다. Refresh를 다시 눌러 주세요.");
      return;
    }
    if (choice==="save" && !await run("save",{identity:requested.identity,rev:requested.rev,scene:requested.scene})) return;
    await refreshPlugins(choice==="skip");
  }
  async function refreshPlugins(discard=false) {
    if (pluginRefreshPending.current) return;
    pluginRefreshPending.current=true;
    const version=epoch.current;
    setPluginProgress(null);
    setSyncingPlugins(true);
    setPluginNotice("");
    try {
      const preset=latest.current;
      if (!preset) throw Error("Quad Cortex를 USB로 연결하세요.");
      let status=await api("plugin-refresh",{identity:preset.identity,rev:preset.rev,scene:preset.scene,discard,progress:true});
      while (status.ticket && !["done","error"].includes(status.phase)) {
        if (version!==epoch.current) return;
        setPluginProgress(status);
        await new Promise(resolve=>setTimeout(resolve,350));
        status=await api("plugin-refresh-status",{ticket:status.ticket});
      }
      if (status.phase==="error") throw Error(status.error);
      const result=status.result || status;
      if(version!==epoch.current)return;
      if(lib.deviceKey && result.deviceKey && lib.deviceKey!==result.deviceKey){
        L(previous=>({...previous,owned:null}));
        setPluginNotice("현재 라이브러리와 Cortex Control의 본체가 다릅니다. USB로 본체를 다시 연결하세요.");
        return;
      }
      L(previous=>({...previous,...result}));
      setPluginNotice([result.owned && ("보유 플러그인 "+result.owned.length+"개 확인"), result.unknown?.length && ("미확인 "+result.unknown.length+"개")].filter(Boolean).join(" · "));
    } catch(error) {
      if(version===epoch.current)setPluginNotice(error.message);
    } finally {
      pluginRefreshPending.current=false;
      setSyncingPlugins(false);
    }
  }
  const pluginOwnershipUnconfirmed=model=>Boolean(model.plugin) && !lib.owned?.includes(String(model.plugin));
  const [previewChecked,setPreviewChecked]=useState(false);
  const [libraryPending,setLibraryPending]=useState(false);
  const pendingLibrary = useRef(null);
  async function loadLibrary() {
    setLibraryPending(true);
    const request = ++libraryRequest.current;
    try {
      const library = await api("library");
      if (request === libraryRequest.current) L(library);
    } catch (e) {
      if (request === libraryRequest.current) T(e.message);
    } finally {
      if (request === libraryRequest.current) setLibraryPending(false);
    }
  }
  async function refresh(force = false) {
    if (
      pluginRefreshPending.current || lock.current ||
      reading.current ||
      (!force && (document.hidden || pointer.current || Date.now()<nextPoll.current))
    )
      return;
    const version = epoch.current;
    reading.current = true;
    try {
      const prevState = latest.current;
      const pendingGigAtRead=gigSync.current.pending;
      const reply = await api("live", {
        checkUsb:true, knownSession:prevState?.usbSession, known: prevState?.rev,
        knownPreview: mode.current === "browse" && !force,
      });
      if (version !== epoch.current) return;
      if(reply.usbMissing){
        nextPoll.current=Date.now()+1000;
        setPaused(false);waitForDevice("usb");return;
      }
      nextPoll.current=0;
      if (reply.paused) {
        if (reply.preview) setPreview(previous =>
          previous?.rev === reply.preview.rev && previous.scene === reply.preview.scene &&
          previous.dirty === reply.preview.dirty ? previous : reply.preview);
        if (mode.current !== "browse") {
          setWaitingReason("released");
          setCaptures(null);
          S(null);
          P(null);
          latest.current = null;
          setPaused(true);
          mode.current = "browse";
          T("");
        }
        return;
      }
      setPaused(false);
      if(reply.gigState){
        setGigMode(reply.gigState.mode);
        followDeviceGig(reply,prevState,pendingGigAtRead);
      }
      mode.current = "live";
      const next = reply.unchanged
        ? { ...prevState, gigState:reply.gigState, audition:reply.audition??null, deviceName: reply.deviceName, scene: reply.scene, dirty: reply.dirty }
        : reply;
      if (!latest.current || force) pendingLibrary.current=loadLibrary();
      if (version === epoch.current) {
        const prev = latest.current;
        if (
          !prev || Boolean(prev.audition)!==Boolean(next.audition) ||
          JSON.stringify(prev.gigState)!==JSON.stringify(next.gigState) ||
          prev.usbSession !== next.usbSession ||
          prev.deviceName !== next.deviceName ||
          prev.rev !== next.rev ||
          prev.scene !== next.scene ||
          prev.dirty !== next.dirty
        )
          accept(next);
        if (!prev || force) T("");
      }
    } catch (e) {
      if (version === epoch.current) {
        T(e.message);
        nextPoll.current=Date.now()+1500;
        waitForDevice(e instanceof TypeError || e.accessDenied ? "remote" : "sync");
      }
    } finally {
      reading.current = false;
    }
  }
  useEffect(() => {
    let mounted = true;
    api("preview").then(cached => {
      if (!mounted) return;
      if (cached.presets) setCachedSlots(cached.presets);
      if (mode.current || latest.current) return;
      if (cached.preview) setPreview(cached.preview);
      if (cached.library) L(cached.library);
    }).catch(() => {}).finally(()=>{if(mounted)setPreviewChecked(true)});
    refresh(true);
    const timer = setInterval(() => refresh(), 250),
      wake = () => refresh(true);
    const offline=()=>waitForDevice("remote");
    window.addEventListener("offline",offline);window.addEventListener("online",wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      mounted = false;
      clearInterval(timer);
      window.removeEventListener("offline",offline);window.removeEventListener("online",wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);
  useEffect(() => {
    setFilter("");
  }, [category]);
  const captureGeneration = useRef(0);
  const captureSequence = useRef({layout:0,rows:0});
  const [captureLayout,setCaptureLayout] = useState(null);
  const factoryOrigins = React.useMemo(()=>features.modelHint || features.listOrigin ? indexFactoryOrigins(captureLayout) : null,[captureLayout, features.modelHint, features.listOrigin]);
  const [modelHint,setModelHint] = useState(null);
  const modelHintTimer = useRef(null);
  useEffect(()=>()=>clearTimeout(modelHintTimer.current),[]);
  async function readCaptures(refresh=false, only=null) {
    const generation=captureGeneration.current;
    async function read(part, action, apply) {
      const sequence=++captureSequence.current[part];
      const current=()=>generation===captureGeneration.current && sequence===captureSequence.current[part];
      setCaptureError(old=>({...old,[part]:null}));
      try {
        const result=await api(action,action==="capture-layout"?{refresh}:{});
        if (current()) apply(result);
      } catch(error) {
        if (current()) setCaptureError(old=>({...old,[part]:error.message}));
      }
    }
    const layout=only==="rows" ? null : read("layout","capture-layout",setCaptureLayout);
    if (refresh) await layout;
    if (generation!==captureGeneration.current) return;
    await Promise.all([layout,only==="layout" ? null : read("rows","captures",setCaptures)]);
  }
  async function toggleUsb() {
    if (lock.current) return;
    let release;
    lock.current = new Promise(resolve=>{release=resolve});
    epoch.current++;
    B(true);
    try {
      if (usbPaused) {
        const state = await api("connect");
        accept(state);
        loadLibrary();
        setPaused(false);
        mode.current = "live";
        T("");
      } else {
        if (!(await api("release")).paused) return;
        setPreview(latest.current);
        latest.current = null;
        S(null);
        P(null);
        setPaused(true);setWaitingReason("released");
        mode.current = "browse";
        T("");
      }
      setCaptures(null);
      Q([]);
    } catch (e) {
      T(e.message);
    } finally {
      lock.current = false;
      release();
      B(false);
    }
  }
  async function run(a, d = {}, done) {
    if(performanceLocked && !["scene","recall","gig-press"].includes(a))return false;
    const generation=session.current;
    if (lock.current) {
      if (a === "scene") {
        sceneNext.current = {
          target: d.target,
          identity: latest.current?.identity,
        };
        J(d.target);
      }
      return false;
    }
    const before = latest.current;
    if (!before) return;
    let release;
    lock.current = new Promise(resolve=>{release=resolve});
    epoch.current++;
    B(a === "edit" || a === "route-edit" ? {parameter:d.index} : true);
    if (a === "scene") J(d.target);
    try {
      const result = await api(a, {
        usbSession: before.usbSession,
        rev: before.rev,
        identity: before.identity,
        scene: before.scene,
        ...d,
      });
      if(generation!==session.current)return false;
      if (a === "scene") accept({ ...before, scene: result.scene });
      else accept(result);
      T(result.savedName ? "저장됨 · " + result.savedName : "");
      done?.(result);
      return true;
    } catch (e) {
      if(generation!==session.current)return false;
      sceneNext.current=null;stream.current.pending.length=0;T(e.message);
      try {
        const fresh=await api("live",{checkUsb:true});
        if(generation!==session.current)return false;
        if(Array.isArray(fresh.blocks))accept(fresh);else waitForDevice("usb");
      } catch {waitForDevice("remote");}
    } finally {
      lock.current = false;
      release();
      B(false);
      const next = sceneNext.current;
      sceneNext.current = null;
      if (
        next &&
        next.identity === latest.current?.identity &&
        next.target !== latest.current?.scene
      )
        run("scene", { target: next.target });
      else J(null);
    }
  }
  function previewCabinet(p, value) {
    if (mode.current !== "browse") return;
    setPreview(previous => {
      if (previous?.identity !== s.identity || previous.scene !== s.scene) return previous;
      return {...previous, blocks:previous.blocks.map(b => {
        if (b.row !== active.row || b.col !== active.col || b.model !== active.model) return b;
        return {...b, params:b.params.map(param => param.index !== p.index ? param : {
          ...param, values:param.values.map((v,i)=>i===(param.assigned?s.scene:0)?value:v)
        })};
      })};
    });
  }
  function queueEditorEdit(action, data, done) {
    if(performanceLocked || !latest.current)return;
    const queue = stream.current;
    const next = {action, data, done, identity:s.identity, scene:s.scene,
      row:route?.row ?? active?.row, part:route?.part, col:active?.col, model:active?.model};
    const last = queue.pending.at(-1);
    if (action === "edit" && data.continuous && last?.data.continuous &&
        ["action","identity","scene","row","part","col","model"].every(k=>last[k]===next[k]) &&
        last.data.index===data.index) queue.pending.pop();
    queue.pending.push(next);
    if (!queue.writing) queue.writing = Promise.resolve().then(async () => {
      try {
        while (queue.pending.length) {
          while (lock.current) await lock.current;
          const n = queue.pending.shift(), now = latest.current;
          if (!n || !now || now.identity!==n.identity || now.scene!==n.scene) continue;
          const block = now.blocks.find(b=>b.row===n.row && b.col===n.col);
          if (!n.part && block?.model!==n.model) continue;
          const target = n.part ? {row:n.row,part:n.part} : {row:n.row,col:n.col};
          const {continuous, ...details} = n.data;
          const {index,value}=details;
          if (n.action==="expression-bypass") Object.assign(target,block.expressionBypass ??
            {pedal:0,mode:0,delay:0,invert:false,latch:false},details);
          if (n.action==="edit") {
            const params = n.part ? now.lanes[n.row].controls[n.part] : block.params;
            const param = params.find(p=>p.index===index);
            if (!param || isInactive(param,params,n.scene)) continue;
            const previous=param.values[param.assigned?n.scene:0];
            target.value=typeof value==="function"?value(previous):value;
            if (Math.abs(previous-target.value)<1e-6) continue;
          }
          if (!await remember(n.action==="edit" && n.part?"route-edit":n.action,
              {...details,...target},n.done)) break;
        }
      } finally {
        queue.pending.length=0;
        queue.writing=null;
      }
    });
    return queue.writing;
  }
  function writeKnob(p,value) {
    const discrete = p.steps>1 || p.options?.length>1 || typeof value==="function";
    return queueEditorEdit("edit",{index:p.index,value,continuous:!discrete});
  }
  const [initialLoading,setInitialLoading]=useState(true);
  const presetRequest = useRef(null);
  const [loadingPresets, setLoadingPresets] = useState(false);
  function readPresets(refresh=false) {
    if (!refresh && presetRequest.current) return presetRequest.current;
    const request = api("directory-index",{includeEntries:true,refresh}).then(data => {
      const entries=data.folders.filter(f=>f.name==="My Presets").flatMap(f=>f.entries);

      if (presetRequest.current === request) {
        setFolders(previous=>data.partial
          ? [...previous.filter(f=>!data.folders.some(next=>next.key===f.key)),...data.folders]
          : data.folders);
        if (data.partial) setDirectoryError("일부 프리셋 폴더를 읽지 못했습니다.");
        if (refresh) setFolderName(name=>data.folders.some(f=>f.name===name) ? name : "My Presets");
        if (!data.partial || data.folders.some(f=>f.name==="My Presets")) {
          Q(entries);
          setCachedSlots(entries);
        }
      }
      return entries;
    }).catch(error => {
      if (presetRequest.current === request) presetRequest.current = null;
      throw error;
    }).finally(() => {
      if (!presetRequest.current || presetRequest.current === request) setLoadingPresets(false);
    });
    presetRequest.current = request;
    setLoadingPresets(true);
    return request;
  }
  useEffect(() => {
    if (!liveState) return;
    let current=true;
    setFolders([]);Q([]);setDirectoryError("");
    const directory = readPresets().catch(error => {if(current)setDirectoryError(error.message)});
    const request = presetRequest.current;
    const firstFolder = api("directory-index",{early:true}).then(data=>{
      if (!current || presetRequest.current !== request) return;
      const mine = data.folders.filter(f=>f.name==="My Presets")
        .map(f=>({...f,entries:(data.presets || []).filter(row=>row.folder===f.key)}));
      if (!mine.length) return directory;
      setFolders(previous=>previous.length ? previous : mine);
    }).catch(()=>directory);
    Promise.allSettled([Promise.race([directory,firstFolder]), readCaptures(), pendingLibrary.current]).then(()=>{
      if(current)setInitialLoading(false);
    });
    return () => {
      current=false;
      presetRequest.current = null;
      ++captureGeneration.current;
      setCaptureLayout(null);
      setLoadingPresets(false);
    };
  }, [Boolean(liveState),usbPaused]);
  const [folders,setFolders]=useState([]),[folderName,setFolderName]=useState("My Presets");
  const [directoryError,setDirectoryError]=useState(""),[directorySelection,setDirectorySelection]=useState(null);
  const directoryNames=[...new Set(["Downloads","Cloud Presets","Factory Presets","My Presets",...folders.map(f=>f.name)])];
  const isDirectory=modal?.kind==="presets";
  const [directoryTab,setDirectoryTab]=useState("Presets"), [multi,setMulti]=useState(false);
  const [selectedSlots,setSelectedSlots]=useState([]),[clipboard,setClipboard]=useState([]);
  const [directoryBusy,setDirectoryBusy]=useState(false), [saveDraft,setSaveDraft]=useState(null);
  const directoryWriteLock=useRef(false);
  const [irRows,setIRRows]=useState([]);
  useEffect(()=>{
    if(!isDirectory || directoryTab!=="IRs")return;
    let current=true;
    setIRRows([]);
    loadIRLibrary("library").then(r=>{if(current)setIRRows(r.entries);})
      .catch(e=>{if(current)setDirectoryError(e.message);});
    return ()=>{current=false;};
  },[isDirectory,directoryTab,liveState?.usbSession]);
  useEffect(()=>{setSelectedSlots([]);setMulti(false);setClipboard([]);},[liveState?.usbSession,isDirectory]);
  useEffect(()=>{setSelectedSlots([]);setDirectorySelection(null);setSaveDraft(null);},[folderName,isDirectory,directoryTab,liveState?.usbSession]);
  const [actionDialog,setActionDialog]=useState(null);
  function askAction(options){
    const state=latest.current;
    if(state)setActionDialog({...options,usbSession:state.usbSession,identity:state.identity,rev:state.rev,scene:state.scene,dirty:state.dirty});
  }
  function acceptAction(value){
    const request=actionDialog, current=latest.current;
    setActionDialog(null);
    if(!request || !current || ["usbSession","identity","rev","scene","dirty"].some(k=>current[k]!==request[k])){
      T("프리셋 상태가 변경되었습니다. 다시 시도하세요.");return;
    }
    request.apply(value);
  }
  useEffect(()=>setActionDialog(null),[liveState?.usbSession]);
  async function directoryWrite(operation){
    if(directoryWriteLock.current || performanceLocked || !latest.current)return;
    directoryWriteLock.current=true;setDirectoryBusy(true);setDirectoryError("");
    const stamp=latest.current;
    const command=(action,data)=>api(action,{usbSession:stamp.usbSession,identity:stamp.identity,rev:stamp.rev,scene:stamp.scene,...data});
    try {await operation(command);setSelectedSlots([]);}
    catch(error){setDirectoryError(error.message);}
    finally{
      try{await readPresets(true);}catch(error){setDirectoryError(error.message);}
      directoryWriteLock.current=false;setDirectoryBusy(false);
    }
  }
  const writableFolder=folders.find(f=>f.name===folderName && f.local && (f.key.startsWith("/media/p4/Presets/") || f.key==="demo" || f.key.startsWith("demo/")) && f.name!=="Factory Presets");
  function saveAs(){
    if(!writableFolder)return;
    const slots=[...(writableFolder.emptySlots || [])].sort((a,b)=>Math.abs(a-(currentEntry?.slot??0))-Math.abs(b-(currentEntry?.slot??0)) || a-b);
    if(!slots.length){setDirectoryError("No empty slot");return;}
    setSaveDraft({slot:slots[0],name:s?.name || "",identity:s.identity,rev:s.rev,scene:s.scene});
  }
  function submitSaveAs(e){
    e.preventDefault();
    if(!saveDraft?.name.trim() || !writableFolder)return;
    const {identity,rev,scene,name,slot}=saveDraft;
    if(!writableFolder.emptySlots.includes(slot) || identity!==s.identity || rev!==s.rev || scene!==s.scene){
      setDirectoryError("Preset or slot changed. Open Save As again.");setSaveDraft(null);return;
    }
    directoryWrite(async command=>{
      await command("save-as",{folder:writableFolder.key,slot,name:name.trim(),instrument:currentEntry?.instrument??0,identity,rev,scene});
      setSaveDraft(null);
    });
  }
  function pastePresets(){
    const first=directorySelection?.folder===writableFolder?.key && directorySelection?.empty ? directorySelection.slot : 0;
    const slots=(writableFolder?.emptySlots || []).filter(slot=>slot>=first).sort((a,b)=>a-b);
    if(slots.length<clipboard.length){setDirectoryError("Not enough empty slots");return;}
    askAction({title:"Paste presets",message:"Each source will play on the Quad Cortex. Preset tags are not copied.",action:"Paste",apply:()=>directoryWrite(async command=>{
      for(const [index,source] of clipboard.entries()){
        await command("preset-copy",{folder:writableFolder.key,slot:slots[index],source});
        setClipboard(remaining=>remaining.filter(v=>v!==source));
      }
    })});
  }
  function selectDirectoryRow(entry,event){
    if(modal?.intent==="recall" && !multi && !event.ctrlKey && !event.metaKey){recall(entry);return;}
    if(!(event.ctrlKey || event.metaKey || multi)){setDirectorySelection(entry);return;}
    if(entry.empty){setDirectorySelection(entry);return;}
    if(!multi && directorySelection && !directorySelection.empty && directorySelection.slot!==entry.slot){
      setSelectedSlots([directorySelection,entry]);setMulti(true);return;
    }
    setMulti(true);
    setSelectedSlots(rows=>rows.some(r=>r.slot===entry.slot && r.folder===entry.folder)
      ? rows.filter(r=>r.slot!==entry.slot || r.folder!==entry.folder) : [...rows,entry]);
  }
  function refreshDirectory() {
    setDirectoryError("");
    readPresets(true).catch(error=>setDirectoryError(error.message));
  }
  const directoryRows = React.useMemo(()=>{
    if (!isDirectory) return [];
    return folders.filter(f=>f.name===folderName).flatMap(f=>{
      const empty = f.local ? (f.emptySlots || []).map(slot=>({folder:f.key,slot,name:"Empty",empty:true})) : [];
      return [...f.entries,...empty].sort((a,b)=>a.slot-b.slot);
    });
  },[isDirectory,folders,folderName]);
  const [recalled,setRecalled]=useState(null);
  const bankWidth=[3,4,5,7].includes(liveState?.gigState?.mode ?? gigMode) ? 4 : 8;
  const deviceLocation=liveState?.gigState?.location;
  const liveFolder=folders.find(f=>f.key===deviceLocation?.folder);
  const recalledEntry=recalled && s && recalled.identity===s.identity && recalled.usbSession===s.usbSession
    && (!deviceLocation || (recalled.folder===deviceLocation.folder && recalled.slot===deviceLocation.slot)) ? recalled : null;
  const deviceEntry=deviceLocation && liveFolder?.entries?.find(e=>e.slot===deviceLocation.slot);
  const currentEntry=deviceLocation ? {...deviceLocation,...deviceEntry,empty:!deviceEntry &&
    (recalledEntry?.empty ?? liveFolder?.emptySlots?.includes(deviceLocation.slot))} :
    recalledEntry ?? directorySlots.find(x=>x.name===s?.name);
  const presetName=s?.name?.trim();
  const presetTitle=s ? (!presetName || (currentEntry?.empty && presetName==="Quad Cortex") ? "Empty" : presetName) : "Quad Cortex";
  function directory(intent="manage") {
    setDirectoryTab("Presets");setFolderName(intent==="save-as" ? "My Presets" : folders.find(f=>f.key===currentEntry?.folder)?.name || "My Presets");K(Math.floor((currentEntry?.slot??0)/bankWidth));F("");
    M({kind:"presets",intent});
  }
  useEffect(()=>{
    if(modal?.intent==="save-as" && writableFolder && s){
      saveAs();M({kind:"presets",intent:"manage"});
    }
  },[modal?.intent,writableFolder,s?.identity]);
  async function recall(entry) {
    const stamp=latest.current;
    if(!stamp || !entry)return;
    if(lock.current)await lock.current;
    if(lock.current||stamp.identity!==latest.current?.identity||stamp.usbSession!==latest.current?.usbSession)return;
    if(folders.some(f=>f.key===entry.folder&&!f.local)){
      setDirectorySelection(entry);
      return;
    }
    if (!s || !entry) return;
    const load=()=>run("recall", { ...entry, discard: s.dirty }, result => {
      setRecalled({...entry,identity:result.identity,usbSession:result.usbSession});
      M(null);
      P(null);
      C("");
      G(0);
    });
    if(s.dirty)askAction({title:"프리셋 전환",message:"미저장 편집을 버리고 "+entry.name+"로 전환할까요?",action:"버리고 전환",apply:load});
    else load();
  }
  async function adjacent(offset) {
    const generation=session.current;
    try {
      const entries = await readPresets();
      if(generation!==session.current)return;
      Q(entries);
      const i = entries.findIndex((x) => x.name === s?.name);
      if (i < 0) {
        M({ kind: "presets" });
        return;
      }
      recall(entries[i + offset]);
    } catch (e) {
      T(e.message);
    }
  }
  const at = (r, c) => s?.blocks.find((b) => b.row === r && b.col === c),
    active = picked && at(picked.row, picked.col);
  function reveal(block) {
    const plugin =
      block?.plugin || lib.models.find((m) => m.model === block?.model)?.plugin;
    if (!plugin && block && hasInstrumentSelector(block.category)) {
      setInstrument(libraryInstrument(block.category));
      if (family(block.category) === "Cab") setCabStereo(stereoCab(block.category));
    }
    C(plugin ? "Plugins" : block?.category || "");
    if (plugin) setProduct(plugin);
  }
  const route = picked?.part && s ? picked : null;
  useEffect(()=>{
    if(liveState)lastLooper.current=active?.model===27000?{identity:s.identity,row:active.row,col:active.col}:null;
  },[liveState,active]);
  const editorRow = (active || route)?.row;
  const mainRef = useRef(null);
  const [needsTwoRows, setNeedsTwoRows] = useState(false);
  const looperSelected = active?.model===27000;
  const editorVisible = editorRow != null && (!performanceLocked || looperSelected) && (!gig || paramsOpen);
  const singleRow=editorVisible && [18012,30001].includes(active?.model) && !drag ? editorRow : null;
  const pair = editorVisible && needsTwoRows && !drag ? editorRow & ~1 : null;
  useLayoutEffect(() => {
    if (!editorVisible) return;
    const main = mainRef.current, shell = main.closest(".shell");
    const grid = main.querySelector(".scroll"), board = grid.querySelector(".board");
    const panel = main.querySelector(".panel"), gigPanel = main.querySelector(".gig-panel");
    const footer = shell.querySelector("footer");
    function measure() {
      if(!panel)return;
      // Measure the same layout in both states; the compact rules also resize the editor and Gig View.
      const compactPair=board.getAttribute("data-pair");
      if(compactPair!=null)board.removeAttribute("data-pair");
      const rowHeight = parseFloat(getComputedStyle(board).gridTemplateRows);
      const gridTop = grid.getBoundingClientRect().top - shell.getBoundingClientRect().top;
      const required = gridTop + rowHeight * 4 + grid.offsetHeight - grid.clientHeight
        + parseFloat(getComputedStyle(panel).marginTop) + panel.scrollHeight
        + (gigPanel?.offsetHeight || 0) + footer.offsetHeight + parseFloat(getComputedStyle(shell).paddingBottom);
      if(compactPair!=null)board.setAttribute("data-pair",compactPair);
      setNeedsTwoRows(required > document.documentElement.clientHeight + 1);
    }
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [main, board, panel, ...(panel?.children || []), main.querySelector(".bar"),
                      shell.querySelector("header"), gigPanel, footer]) {
      if (el) observer.observe(el);
    }
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [editorVisible, active?.model, route?.part, gig, page]);
  const editingBranch = route?.part === "start" || route?.part === "end";
  useEffect(()=>{
    if (!editingBranch) return;
    function dismiss(event) {
      if (event.isPrimary && event.button === 0 &&
          !event.target.closest(".route-node, .branch-panel, .folded-editor, .param-options")) P(null);
    }
    document.addEventListener("pointerdown", dismiss, true);
    return ()=>document.removeEventListener("pointerdown", dismiss, true);
  },[editingBranch]);
  const openRoute = useCallback((row,part)=>{
    P({row,part}); setParamsOpen(true); C(""); G(0);
    if ((part==="input" || part==="output") && !window.matchMedia(phoneEditorQuery).matches)
      setLibraryOpen(true);
  },[]);
  function select(row, col) {
    const block = at(row, col);
    P({ row, col });
    setParamsOpen(!!block);
    if (!block && !performanceLocked) setLibraryOpen(true);
    reveal(block);
    G(0);
  }
  function remember(action, d, done) {
    if ((action === "move" || action === "delete") && latest.current?.audition) {
      const verb = action === "move" ? "move" : "delete";
      askAction({
        title: "Accept audition and " + verb + " block?",
        message: "This keeps the auditioned sound in the grid. Cancel to continue auditioning.",
        action: "Accept and " + verb,
        apply: async () => {
          if (await run("audition-accept")) applyEdit();
        },
      });
      return;
    }
    return applyEdit();

    function applyEdit() {
      return run(action, d, (result) => {
        history.current.undo.push(picked);
        history.current.redo = [];
        done?.(result);
      });
    }
  }
  function placeModel(model, target, audition=false) {
    clearTimeout(modelHintTimer.current);
    if (features.modelHint) {
      setModelHint(modelHintDetails(model, factoryOrigins));
      modelHintTimer.current = setTimeout(()=>setModelHint(null),2000);
    }
    if (target?.col == null) return;
    const {row,col} = target;
    if(audition && at(row,col)){
      const pending=s?.audition;
      if(pending && (pending.row!==row||pending.col!==col))return;
      if(at(row,col).model===model.model && (at(row,col).capture||"")===(model.capture||"")){
        if(pending)return run("audition-accept");
        return;
      }
      return run("audition-start",{row,col,...placement(model)},()=>{P({row,col});G(0)});
    }
    return remember("place", {row,col,...placement(model)}, () => {
      P({row,col});
      reveal(model);
      G(0);
      if (window.matchMedia(phoneEditorQuery).matches) setLibraryOpen(false);
    });
  }
  useEffect(()=>{
    if(!s?.audition||paused)return;
    const key=e=>{
      if(e.repeat||e.target.closest("input,textarea,select,dialog,[role=dialog]"))return;
      if(e.key==="Escape"||e.key==="Enter"){e.preventDefault();run(e.key==="Escape"?"audition-cancel":"audition-accept");}
    };
    document.addEventListener("keydown",key);
    return ()=>document.removeEventListener("keydown",key);
  },[s?.audition,s?.rev,paused]);
  function travel(action) {
    const h = history.current,
      source = h[action],
      other = h[action === "undo" ? "redo" : "undo"];
    run(action, {}, (result) => {
      other.push(picked);
      const old = source.pop();
      if (old) {
        const b = result.blocks.find(
          (b) => b.row === old.row && b.col === old.col,
        );
        P(old.part || b ? old : null);
        reveal(b);
      } else {
        P(null);
        C("");
      }
      G(0);
    });
  }
  const editorToggle = gig && <button className="editor-fold" aria-expanded={paramsOpen}
    aria-label={(paramsOpen?"Collapse":"Expand")+" parameter editor"} onClick={()=>setParamsOpen(v=>!v)}>
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d={paramsOpen?"m3 6 5 5 5-5":"m3 10 5-5 5 5"} fill="none" stroke="currentColor" strokeWidth="1.6"/></svg>
  </button>;
  function closeParameterEditor(){
    P(null);
    setParamsOpen(false);
    reveal(null);
    G(0);
  }
  const editorScene = pendingScene ?? s?.scene;
  function stepEditorScene(offset){
    const scene = sceneNext.current?.target ?? pendingScene ?? latest.current?.scene;
    if(scene==null)return;
    run("scene",{target:(scene+offset+letters.length)%letters.length});
  }
  const powerButton = active && <div className="block-editor-actions">
    <div className="block-editor-scene">
      <button type="button" disabled={paused} aria-label="Previous scene" title="Previous scene" onClick={()=>stepEditorScene(-1)}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m8 4-4 4 4 4m5-8-4 4 4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </button>
      <span aria-label={"Current scene "+letters[editorScene]}>{letters[editorScene]}</span>
      <button type="button" disabled={paused} aria-label="Next scene" title="Next scene" onClick={()=>stepEditorScene(1)}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 4 4 4-4 4m5-8 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </button>
    </div>
    {!looperSelected && <BlockPower key={[s.identity,active.row,active.col,active.model].join("-")} block={active} scene={s.scene} disabled={paused} action={action=>queueEditorEdit(action,{})}/>}
    <button type="button" className="block-editor-done" aria-label="Return to Grid" title="Return to Grid" onClick={()=>{
      closeParameterEditor();
      if(gig)showGig(false);
    }}>
      <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path d="m4 9 3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </button>
  </div>;
  const perPage=10;
  let displayedParams=active?.params;
  if(active?.model===18007){
    const mode=active.params.find(p=>p.index===2);
    const modeValue=mode?.values[mode.assigned?s.scene:0]??0;
    const chromatic=mode?.options?.[Math.round(modeValue*(mode.options.length-1))]==="Chromatic";
    const hidden=chromatic?[7,11]:[20,21];
    displayedParams=active.params.filter(p=>!hidden.includes(p.index));
  }
  const panelSlots=displayedParams?.flatMap(p=>[...Array(p.leadingSpaces||0).fill(null),p])??[];
  const pageCount=looperSelected ? 2 : Math.ceil(panelSlots.length/perPage);
  const shownPage=Math.min(page,Math.max(0,pageCount-1));
  const [copied,setCopied]=useState(null);
  const canPaste=copied && copied.session===s?.usbSession;
  const [looperLayoutVersion,setLooperLayoutVersion]=useState(0);
  const queryBlock=(a,d={})=>api(a,{usbSession:s.usbSession,identity:s.identity,rev:s.rev,scene:s.scene,row:active.row,col:active.col,...d});
  function paste(row,col){
    if(canPaste)return remember("block-paste",{row,col,clipboard:copied.key},()=>P({row,col}));
  }
  const [assignmentKey,setAssignmentKey]=useState(null),[assignmentPedal,setAssignmentPedal]=useState(1);
  const selectedKey=active && JSON.stringify([s.usbSession,s.identity,active.row,active.col,active.model]);
  const assigning=!!selectedKey && assignmentKey===selectedKey && !paused && !performanceLocked && !s.audition && (!gig||paramsOpen);
  useEffect(()=>{if(!assigning)setAssignmentKey(null);},[assigning]);
  useEffect(()=>{
    if(!assigning)return;
    const escape=e=>{if(e.key==="Escape")setAssignmentKey(null)};
    window.addEventListener("keydown",escape);return ()=>window.removeEventListener("keydown",escape);
  },[assigning]);
  const blockMenuRef=useRef(null);
  const editorMenu = active && <BlockMenu menuRef={blockMenuRef} key={[s.identity,active.row,active.col,active.model].join("-")} onExpression={()=>{setAssignmentPedal(active.params.find(p=>p.expression)?.expression || active.expressionBypass?.pedal || 0);setAssignmentKey(selectedKey)}} block={active} blocks={s.blocks} disabled={paused||!!s.audition} action={blockAction} query={queryBlock} color={style(active.category)[2]} onLooperReset={()=>setLooperLayoutVersion(v=>v+1)} copy={key=>setCopied({session:s.usbSession,key})} paste={canPaste?()=>paste(active.row,active.col):null}/>;
  function blockAction(a, d = {}, done) {
    if (a==="assign") return queueEditorEdit(a,{index:d.index},done);
    if (active) return queueEditorEdit(a,d,done);
  }
  function gesture(e, src) {
    if (!s || busy || pointer.current) return;
    const g = { src, x: e.clientX, y: e.clientY, id: e.pointerId };
    pointer.current = g;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    function target(ev) {
      return document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest("[data-cell]");
    }
    function overDelete(ev) {
      return src.row!=null && Boolean(document.elementFromPoint(ev.clientX,ev.clientY)?.closest("[data-grid-delete]"));
    }
    function dropSide(ev,cell) {
      const tile=cell.querySelector(".tile");
      if(!tile)return null;
      const bounds=cell.getBoundingClientRect();
      const x=ev.clientX-bounds.left-tile.offsetLeft;
      const y=ev.clientY-bounds.top-tile.offsetTop;
      const horizontalTolerance=3;
      if(x < -horizontalTolerance || x > tile.offsetWidth+horizontalTolerance || y<0 || y>tile.offsetHeight)return null;
      return x<tile.offsetWidth/2?"before":"after";
    }
    function preview(ev,cell) {
      if(!cell || src.row==null)return {};
      const [row,col]=cell.dataset.cell.split(":").map(Number);
      if(!at(row,col) || (row===src.row && col===src.col))return {};
      const side=dropSide(ev,cell);
      if(!side)return {outside:true};
      function plan(destination, direction) {
        for(let slot=destination;slot>=0 && slot<8;slot+=direction){
          if(row===src.row && slot===src.col)return slot===destination?{noop:true}:null;
          if(at(row,slot))continue;
          const shifts={};
          const width=cell.getBoundingClientRect().width;
          for(let shifted=destination;shifted!==slot;shifted+=direction)
            shifts[row+":"+shifted]=direction*width;
          return {shifts,destination,side:direction>0?"before":"after"};
        }
        return null;
      }
      return (side==="before"?plan(col,1):plan(col,-1) ?? plan(col+1,1)) ?? {blocked:true};
    }
    function move(ev) {
      if (ev.pointerId !== g.id) return;
      const dx = ev.clientX - g.x,
        dy = ev.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) < 7) return;
      if (!g.moved && libraryOpen && src.row==null) {
        if (ev.pointerType==="touch" && Math.abs(dy)>Math.abs(dx)) return;
        if (window.matchMedia(phoneEditorQuery).matches) setLibraryOpen(false);
      }
      g.moved = true;
      const deleting=overDelete(ev);
      const cell=deleting?null:target(ev);
      const insertion=preview(ev,cell);
      D({
        x: ev.clientX,
        y: ev.clientY,
        category: src.category,
        captureDevice: src.capture ? src.device ?? captureDevices.get(src.capture) : undefined,
        cell: insertion.outside?null:cell?.dataset.cell,
        source: src.row==null?null:src.row+":"+src.col,
        deleting,
        ...insertion,
      });
    }
    function stop(ev) {
      if (ev.pointerId !== g.id) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", stop);
      el.removeEventListener("pointercancel", stop);
      pointer.current = null;
      D(null);
      if (ev.type === "pointercancel") return;
      if (g.moved) {
        if(overDelete(ev)){
          const live=latest.current;
          if(!paused && !performanceLocked && live?.identity===s.identity &&
             live.usbSession===s.usbSession && live.rev===s.rev && live.scene===s.scene){
            remember("delete",{row:src.row,col:src.col},()=>{
              P(selection=>selection?.row===src.row && selection?.col===src.col?null:selection);
            });
          }
          return;
        }
        const stompTile=document.elementFromPoint(ev.clientX,ev.clientY)?.closest("[data-stomp-drop]");
        if(stompTile && src.row!=null && !performanceLocked && !paused){
          if(latest.current?.rev===s.rev && latest.current?.usbSession===s.usbSession && latest.current?.identity===s.identity)
            remember("stomp",{row:src.row,col:src.col,switch:Number(stompTile.dataset.stompDrop),identity:s.identity,rev:s.rev,scene:s.scene});
          return;
        }
        const cell = target(ev);
        if (!cell) return;
        const [row, col] = cell.dataset.cell.split(":").map(Number);
        if (src.row == null) placeModel(src,{row,col});
        else if (src.row !== row || src.col !== col) {
          const insertion=preview(ev,cell);
          if(insertion.outside || insertion.blocked || insertion.noop)return;
          const destination=insertion.destination ?? col;
          remember(
            "move",
            { row: src.row, col: src.col, toRow: row, toCol: destination,
              side: insertion.side },
            () => {
              P({ row, col:destination });
              reveal(src);
              G(0);
            },
          );
        }
      } else if (src.row != null) select(src.row, src.col);
      else placeModel(src,picked,true);
    }
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
  }
  const scenes = Array.from(letters, (letter, i) => (
    <button
      key={letter}
      className={"scene " + ((pendingScene ?? s?.scene) === i ? "active" : "")}
      aria-pressed={s?.scene === i}
      disabled={!liveState}
      onClick={() => run("scene", { target: i })}
    >
      {letter}
    </button>
  ));
  const close = () => M(null),
    categories = !lib.models.length ? nativeOrder : [
      ...new Set([
        ...lib.models.filter((m) => !m.plugin).map((m) => family(m.category)),
        ...(lib.models.some((m) => m.plugin) ? ["Plugins"] : []),
      ]),
    ]
      .filter((c) => !/(deprecated|internal|^splitter$|^mixer$)/i.test(c))
      .sort((a, b) => {
        return categoryRank(a) - categoryRank(b) || a.localeCompare(b);
      });
  const plugins = [
    ...new Set(lib.models.map((m) => m.plugin).filter(Boolean)),
  ].sort((a, b) => (pluginNames[a] || a).localeCompare(pluginNames[b] || b));
  const captureDevices = React.useMemo(()=>new Map((captures || []).map(m=>[m.capture,m.device])),[captures]);
  const items = React.useMemo(() => {
    let entries =
      category === "Neural Capture"
        ? captures || []
        : category === "Plugins"
          ? lib.models.filter((m) => m.plugin === product)
          : lib.models.filter(
              (m) => !m.plugin && family(m.category) === family(category)
                && (!hasInstrumentSelector(category) || libraryInstrument(m.category) === instrument)
                && (family(category) !== "Cab" || stereoCab(m.category) === cabStereo),
            );
    const needle = filter.trim().toLowerCase();
    return entries
      .filter(
        (m) =>
          !needle ||
          [m.name, m.author].some((t) => t?.toLowerCase().includes(needle)),
      )
      .sort(
        (a, b) =>
          (category === "Plugins"
            ? categoryRank(a.category) - categoryRank(b.category)
            : 0) || byName(a.name, b.name),
      );
  }, [category, captures, lib, product, filter, instrument, cabStereo]);
  const modelRow = (m) => {
    const inactive=Boolean(m.plugin && lib.inactive?.includes(String(m.plugin)));
    return (
      <button
        key={m.capture || m.model}
        data-plugin-inactive={inactive || undefined}
        title={!inactive && pluginOwnershipUnconfirmed(m) ? t("미확인") : undefined}
        className={
          "entry model " +
          (active?.model === m.model &&
          (!m.capture || m.capture === active.capture)
            ? "on"
            : "")
        }
        onPointerDown={(e) => gesture(e, m)}
        onClick={(e) => {
          if (e.detail === 0) placeModel(m,picked,true);
        }}
      >
        <Icon category={m.category} name={m.name} plugin={m.plugin} captureDevice={m.capture ? m.device : undefined} />
        {m.capture && m.pinned && <svg className="pin" role="img" aria-label="Pinned" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="m9 2 5 5-2 .7-2 2v2L4.3 6h2l2-2L9 2ZM7 9l-4 4"/>
        </svg>}
        <span>
          {m.name}
          {features.listOrigin && <ListOrigin model={m} factoryOrigins={factoryOrigins}/>}
          {m.capture && (
            <small>
              V{m.version} · {m.author}
            </small>
          )}
        </span>
      </button>
    );
  };
  const modelList = (
    <>
      {(category !== "Plugins" || product) && (
        <input
          className="libsearch"
          aria-label="라이브러리 검색"
          placeholder="Search"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
          }}
        />
      )}
      {((category === "Neural Capture" && captures) ||
        (category === "Plugins" && product)) && <small>{items.length}개</small>}
      <PagedRows rows={items} render={modelRow} listKey={[category, product, filter, instrument, cabStereo].join("|")}/>
    </>
  );
  // The app bundle is ready. The remaining lights follow actual request boundaries.
  const loadingStep = liveState ? (loadingPresets ? 3 : 4) : previewChecked ? 2 : 1;
  return (
    <div className="shell">
      {initialLoading && !usbPaused && !waitingReason && (
        <div className="preset-loading" role="status">
          <div className="splash-chain" aria-hidden="true">
            {["pitch","overdrive","amp","cab","reverb"].map((key,i)=><div key={key} className="splash-block" style={{"--fill":(i<loadingStep?100:i>loadingStep?0:25)+"%"}}>
              <img src={icons[key]} alt=""/><img className="splash-color" src={icons[key]} alt=""/>
            </div>)}
          </div>
          <span>{t(!liveState?"프리셋을 읽는 중…":loadingPresets?"프리셋 목록을 읽는 중…":"폴더 읽는 중…")}</span>
        </div>
      )}
      <header>
        <div className="desk-heading">
          <div className="device-heading-row"><strong className="device-name" title={deviceName}>
            <img src={icons.neuralLogo} alt="" /><span>{deviceName}</span>
          </strong><button className="settings-launch" aria-label="Device Settings" title="Device Settings" onClick={()=>setSettingsOpen(true)}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="m9.8 3 .6-2h3.2l.6 2 2 .9 2-.7 2.2 2.2-.8 2 .9 2 2.1.6v3.2l-2.1.6-.9 2 .8 2-2.2 2.2-2-.7-2 .9-.6 2h-3.2l-.6-2-2-.9-2 .7-2.2-2.2.8-2-.9-2-2.1-.6V10l2.1-.6.9-2-.8-2 2.2-2.2 2 .7z"/><circle cx="12" cy="11.6" r="3.2"/>
            </svg></button></div>
          <span className="desk-status" lang={language} role="status" title={t(msg) || undefined}>
            <span data-connected={!!liveState}>{linkLabel && t(linkLabel)+" · "}{t(usbPaused ? "USB 대기" : liveState ? "USB 연결됨" : waitingReason==="usb" ? "USB 미연결" : msg ? "USB 연결 확인 필요" : "USB 연결 중…")}</span>
            {busy ? " · "+t("처리 중…") : !paused && msg && " · " + t(msg)}
          </span>
        </div>
        {!paused && <><nav>
          <button className={!gig && !modal ? "current" : ""} onClick={() => {M(null);if(gig)showGig(false)}}>
            GRID
          </button>
          <button className={modal?"current":""} onClick={() => directory()}>DIRECTORY</button>
          <button className={gig && !modal ? "current" : ""} onClick={() => {M(null);showGig(!gig)}}>
            GIG VIEW
          </button>
        </nav>
        <SignalMeters visible={features.meters} active={!!liveState && !paused} ioOpen={ioOpen} />
        <DeviceToolbar api={api} online={!!liveState && !paused && !performanceLocked} busy={busy} revision={s?.rev} travel={travel} report={T}/>
        <button className="io-launch" title="I/O Settings" aria-label="I/O Settings" onClick={()=>setIOOpen(true)}>I/O</button>
</>}
      </header>
      {paused && <section className={"usb-wait"+(hadConnection.current?" usb-interrupted":"")} lang={language} aria-label={t("연결 안내")} role="status">
        <img src={icons.neuralLogo} alt=""/>
        <h2>{t(waitingReason==="remote"?"리모트 디바이스에 접속해 주세요":waitingReason==="sync"?"Quad Cortex 연결을 확인해 주세요":"Quad Cortex를 연결해 주세요")}</h2>
        <p>{t(waitingReason==="remote"?(Object.values(accessHints).includes(msg)?msg:"리모트 디바이스와의 네트워크 연결을 확인해 주세요."):usbPaused?"USB 연결을 누르면 본체와 다시 연결합니다.":waitingReason==="sync"?"USB 케이블과 본체 상태를 확인해 주세요. 연결을 다시 시도하고 있습니다.":hadConnection.current?"USB 연결이 끊겼습니다. 다시 연결하면 현재 프리셋과 씬을 불러옵니다.":"본체 전원을 켜고 USB 데이터 케이블로 연결하면 현재 프리셋을 불러옵니다.")}</p>
        {waitingReason==="remote" && Object.values(accessHints).includes(msg) && <form onSubmit={e=>{
          e.preventDefault();
          const key=accessEntry.trim().split("#").pop();
          if(!key)return;
          history.replaceState(null,"",location.pathname+location.search+"#"+encodeURIComponent(key));
          setAccessEntry("");refresh(true);
        }}>
          <input type="password" aria-label={t("기존 접속 키")} placeholder={t("기존 접속 키")} value={accessEntry} onChange={e=>setAccessEntry(e.target.value)}/>
          <button disabled={!accessEntry.trim()}>{t("연결")}</button>
        </form>}
        {usbPaused && <button onClick={toggleUsb} disabled={busy}>{t("USB 연결")}</button>}
      </section>}
      {(!paused || hadConnection.current) && <ExpressionAssignment.Provider value={assigning?{pedal:assignmentPedal,write:(p,pedal)=>{if(pedal)setAssignmentPedal(pedal);blockAction("expression",{index:p.index,pedal});}}:null}><div inert={paused} className={"workspace"+(assigning?" assigning":"")+(libraryOpen?" library-open":"")}>
        <button disabled={performanceLocked} ref={libraryToggle} className="library-toggle" aria-controls="block-library"
          aria-expanded={libraryOpen} aria-label={libraryOpen?"라이브러리 닫기":"라이브러리 열기"}
          onClick={()=>setLibraryOpen(v=>!v)}><span aria-hidden="true"/></button>
        {
          assigning ? <ExpressionPanel block={active} action={blockAction} pedal={assignmentPedal} setPedal={setAssignmentPedal} close={()=>setAssignmentKey(null)}/> : <aside inert={performanceLocked} id="block-library" aria-label="블록 라이브러리" className={category && !route ? "expanded" : ""}>
            <div className="rail">
                {categories.map((c) => (
                  <button
                    key={c}
                    title={c}
                    aria-label={c}
                    aria-pressed={family(category) === c}
                    onClick={() => {if(route)P(null); C(c); setLibraryOpen(true)}}
                  >
                    <Icon category={c} rail={family(category) !== c} />
                    <span className="category-label">{c}</span>
                  </button>
                ))}
              </div>
            {route && ["input","output"].includes(route.part) ?
              <PortList route={route} lane={{...s.lanes[route.row],input:displayedInput(s.lanes,route.row)}} lib={lib} disabled={paused}
                back={()=>P(null)} choose={value=>queueEditorEdit(route.part,{value},()=>setLibraryOpen(false))}/> :
            <div className="models">
              {!lib.models.length && <div role="status">
                <p>{t(libraryPending ? "이펙터 목록을 불러오는 중…" : liveState ? "이펙터 목록을 불러오지 못했습니다." : "Quad Cortex를 USB로 연결하면 모델 목록이 표시됩니다.")}</p>
                {!libraryPending && liveState && <button onClick={loadLibrary}>{t("다시 불러오기")}</button>}
              </div>}
              {category && !lib.models.length ? <button onClick={()=>C("")}>‹　{category}</button> : category ? (
                <>
                  <div className="model-list-heading">
                    <button onClick={() => C("")}>‹　{family(category)}</button>
                    {family(category) === "Cab" && <button className="cab-mode" role="switch" aria-label="Stereo cabinet"
                      aria-checked={cabStereo} onClick={()=>setCabStereo(on=>!on)}>
                      {cabStereo ? "STEREO" : "MONO"}<i aria-hidden="true"/>
                    </button>}
                  </div>
                  {hasInstrumentSelector(category) && <div className="instrument-selector" role="group" aria-label="Instrument">
                    {["GUITAR", "BASS"].map(value=><button key={value} aria-pressed={instrument===value}
                      onClick={()=>setInstrument(value)}>{value}</button>)}
                  </div>}
                  {category === "Plugins" ? (
                    <>{features.probe && <><button onClick={requestPluginRefresh} disabled={syncingPlugins || busy}>Refresh ↻</button>
                    {lib.checkedAt && <small>{t("마지막 검사")} · {new Date(lib.checkedAt*1000).toLocaleString()}</small>}
                    <small className="plugin-sync-note" role="status">{pluginNotice || "Refresh를 누르면 빈 프리셋으로 잠시 이동해 블록을 켜고 끌 수 있는지 검사합니다."}</small></>}
                    {[["OWNED PLUGINS",plugins.filter(id=>lib.owned?.includes(String(id)))],["ALL PLUGINS",plugins.filter(id=>!lib.owned?.includes(String(id)))]].filter(([,ids])=>ids.length).map(([title,ids])=><details key={title} className="plugin-section" open>
                      <summary>{title}</summary>
                        {ids.map((id) => (
                          <section className="plugin-group" key={id}>
                            <button
                              className="entry product"
                              aria-expanded={product === id}
                              onClick={() => {
                                setProduct(product === id ? "" : id);
                                setFilter("");
                              }}
                            >
                              <span aria-hidden="true">
                                {product === id ? "▾" : "▸"}
                              </span>
                              {pluginNames[id] || "Plugin " + id}
                              {lib.unknown?.includes(id) && <small> · {t("미확인")}</small>}
                            </button>
                            {product === id && (
                              <div className="plugin-children">{modelList}</div>
                            )}
                          </section>
                        ))}
                    </details>)}</>
                  ) : category === "Neural Capture" ? (
                    <CaptureBrowser t={t} layout={captureLayout} captures={captures}
                      error={captureError} retry={part=>readCaptures(true,part)}
                      render={modelRow}
                    />
                  ) : (
                    modelList
                  )}
                </>
              ) : (
                categories.map((c) => (
                  <button className="entry" key={c} onClick={() => C(c)}>
                    <Icon category={c} />
                    {c}
                  </button>
                ))
              )}
            </div>}
          </aside>
        }
        <main ref={mainRef} onClick={event=>{
          if (!active && !route) return;
          const target=event.target;
          const gridBackground=target.closest(".scroll") && !target.closest("button");
          if (target===event.currentTarget || gridBackground) closeParameterEditor();
        }}>
          {s?.audition && !paused && <div className="audition-bar"><span>Auditioning · Replacing {s.audition.original}</span>
            <button onClick={()=>run("audition-cancel")}>Cancel · Esc</button><button onClick={()=>run("audition-accept")}>Accept · Enter</button></div>}
          {canPaste && picked?.col!=null && !at(picked.row,picked.col) && !paused && !performanceLocked && <button onClick={()=>paste(picked.row,picked.col)}>Paste Virtual Device</button>}
          <div className="bar">
            <div className="preset-navigation">
              <button
                disabled={!s || busy}
                aria-label="이전 프리셋"
                onClick={() => adjacent(-1)}
              >
                ‹
              </button>
              <button className="preset" data-dirty={Boolean(s?.dirty)} onContextMenu={e=>{if(!paused && !performanceLocked){e.preventDefault();directory("save-as");}}} onClick={() => directory("recall")}>
                {currentEntry ? slotName(currentEntry.slot,bankWidth) + "　" : ""}
                {presetTitle}
                {s?.dirty ? "*" : ""}
              </button>
              <button
                disabled={!s || busy}
                aria-label="다음 프리셋"
                onClick={() => adjacent(1)}
              >
                ›
              </button>
            </div>
            <button
              disabled={performanceLocked || !s || paused || busy || !s.dirty}
              aria-label="현재 프리셋 저장" title="현재 프리셋 저장"
              onClick={() => liveFolder?.name==="Factory Presets" ? directory("save-as") : run("save")}
            >
              <SaveIcon/>
            </button>
            {scenes}
            {modeButton("grid-mode")}
            {features.modelHint && modelHint && <span className="model-origin-hint" role="status">{features.modelPhoto && <ModelPhoto original={modelHint.photo}/>}<span><small>{modelHint.label}</small>{modelHint.text}</span></span>}
          </div>
          {
            <>
              <div className="scroll">
                <div className="board" data-pair={pair ?? undefined} data-single-row={singleRow??undefined}>
                  {drag?.source && !paused && !performanceLocked && <div className="grid-delete-drop"
                    data-grid-delete="" data-over={drag.deleting}>Delete this block</div>}
                  {s && <GridRouting key={s.identity+"-"+s.rev+"-"+s.scene} state={s} pair={pair} singleRow={singleRow} disabled={busy || paused || performanceLocked}
                    selection={route} open={openRoute}
                    commit={points=>remember("split",points)} />}
                  {s?.lanes.map((lane, row) => (singleRow!=null ? row===singleRow : pair == null || (row & ~1) === pair) && (
                    <React.Fragment key={row}>
                      <Port side="input" selected={route?.row===row && route.part==="input"} row={row} value={displayedInput(s.lanes,row)} name={lib.inputs[displayedInput(s.lanes,row)]} indicator={lane.input!==0 && (lane.gate?.[s.scene] ?? lane.gate?.[0])}
                        branched={s.splits.some(v=>row===v.row+1 && v.start>=0)}
                        open={()=>!performanceLocked && openRoute(row,"input")} />
                      {Array.from({ length: 8 }, (_, col) => {
                        const b = at(row, col),
                          selected = picked?.row === row && picked?.col === col,
                          cell = row + ":" + col;
                        const plugin = b && (b.plugin || lib.models.find(m => m.model === b.model)?.plugin);
                        const productName = plugin && (pluginNames[plugin] || "Plugin");
                        return (
                          <div
                            key={col}
                            data-cell={cell}
                            onClick={e => {
                              if (e.target === e.currentTarget) select(row, col);
                            }}
                            className={
                              "cell " + (drag?.source ? "grid-move-preview " : "") +
                              (selected ? "target " : "") +
                              (drag?.cell === cell ? drag.blocked ? "drop-blocked" : "drop" : "")
                            }
                          >
                            {b ? (
                              <>
                                <button
                                  className={
                                    "tile " +
                                    (selected ? "selected " : "") +
                                    (b.bypass[s.scene] ? "muted" : "")
                                  }
                                  title={overlay && Number.isFinite(cpu?.columns?.[row]?.[col])
                                    ? b.name+" · CPU "+cpu.columns[row][col].toFixed(1)+"%" : b.name}
                                  data-drag-source={drag?.source===cell}
                                  style={{"--preview-shift":(drag?.shifts?.[cell]??0)+"px"}}
                                  data-muted-block={Boolean(b.muteBypass && b.bypass[s.scene])}
                                  aria-label={productName ? b.name + " ? " + productName : b.name}
                                  aria-pressed={selected}
                                  onContextMenu={(e) => e.preventDefault()}
                                  onPointerDown={(e) => !performanceLocked && gesture(e, b)}
                                  onClick={(e) => {
                                    if (performanceLocked || e.detail === 0) select(row, col);
                                  }}
                                >
                                  {overlay && Number.isFinite(cpu?.columns?.[row]?.[col]) && <span className="cpu-meter"
                                    style={{"--load":Math.max(0,Math.min(100,cpu.columns[row][col]))+"%","--fill":style(b.category)[2]}}/>}
                                  <Icon
                                    selected={selected}
                                    captureDevice={b.capture ? captureDevices.get(b.capture) : undefined}
                                    category={b.category}
                                    name={b.name}
                                    plugin={plugin}
                                  />
                                  {(b.capture || [14000,14001].includes(b.model)) && <span className="grid-capture-mark"
                                    role="img" aria-label="Neural Capture" title="Neural Capture"><img alt="" draggable={false} src={icons.captureMark}/></span>}
                                  {Boolean(plugin) && <span className="grid-plugin-label" title={productName} style={{backgroundColor:style(b.category)[2]}}>{gridPluginLabels[plugin] || "PLG"}</span>}
                                </button>
                                <button
                                  disabled={performanceLocked} className="del"
                                  aria-label={b.name + " 삭제"}
                                  onClick={() =>
                                    remember("delete", { row, col }, () => {
                                      P(null);
                                      C("");
                                    })
                                  }
                                >
                                  ×
                                </button>
                              </>
                            ) : (
                              <button
                                disabled={performanceLocked} className="empty"
                                aria-label={
                                  row + 1 + "행 " + (col + 1) + "열 추가"
                                }
                                onClick={() => select(row, col)}
                              >
                                ＋
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <Port side="output" selected={route?.row===row && route.part==="output"} row={row} value={lane.output} name={lib.outputs[lane.output]} indicator={lane.output!==0 && (lane.mute?.[s.scene] ?? lane.mute?.[0])}
                        branched={s.splits.some(v=>row===v.row+1 && v.end>=0)}
                        open={()=>!performanceLocked && openRoute(row,"output")} />
                    </React.Fragment>
                  ))}
                  {features.pairCpu && overlay && s && <GridCpuTotals cpu={cpu} blocks={s.blocks}
                    pair={singleRow==null ? pair : singleRow & ~1}/>}
                </div>
              </div>
              {gig && !paramsOpen && (active || route) && (!performanceLocked || looperSelected) &&
                <section className="panel folded-editor"><div className="panelhead"><span className="grow">{active?.name || ({input:"Input gate control",output:"Lane output control",start:"Splitter",end:"Mixer"})[route?.part]}</span>{editorToggle}</div></section>}
              {!performanceLocked && route && (!gig || paramsOpen) && <RoutePanel key={[s.identity,s.scene,route.row,route.part].join("-")} route={route} state={s}
                open={openRoute} toggle={editorToggle} paused={paused} commit={writeKnob}
                setPoints={points=>queueEditorEdit("split",points)}
                assign={p=>queueEditorEdit("route-assign",{index:p.index})}/>}
              {looperSelected && performanceLocked && (!gig || paramsOpen) && <><div className="panelhead"><span className="grow">{active.name}</span>{editorToggle}</div><LooperPanel key={[s.identity,active.row,active.col,looperLayoutVersion].join(":")} identity={s.identity} usbSession={s.usbSession} block={active} online={!!liveState} locked={performanceLocked} showControls={performanceLocked || !shownPage} /></>}
              {!performanceLocked && active && (!gig || paramsOpen) && (active.irSlots ? <IRPanel key={[s.identity,active.row,active.col,active.model].join(":")} block={active} scene={s.scene} Parameter={BlockParameter} menu={editorMenu} power={powerButton} readOnly={paused} write={writeKnob} assign={p=>blockAction("assign",{index:p.index})} select={(slot,entry)=>blockAction("ir-select",{slot,key:entry.key,name:entry.name})} load={loadIRLibrary}/> : !assigning && hasStudioPanel(active) ? <StudioPanel
                key={[s.identity,active.row,active.col,active.model,s.scene].join(":")} block={active} scene={s.scene}
                Parameter={BlockParameter} menu={editorMenu} power={powerButton} readOnly={paused} write={writeKnob}
                openPresets={()=>{if(!paused&&!s.audition)blockMenuRef.current?.openPresets()}}
                assign={p=>blockAction("assign",{index:p.index,rev:s.rev,scene:s.scene})}/> : isGraphicEQ(active) ? <GraphicPanel key={[s.identity,active.row,active.col,active.model,s.scene].join(":")} block={active} scene={s.scene} Parameter={BlockParameter} menu={editorMenu} power={powerButton} readOnly={paused} write={writeKnob} assign={p=>blockAction("assign",{index:p.index,rev:s.rev,scene:s.scene})}/> : [4000,4001].includes(active.model) ? <ParametricPanel key={[s.identity,active.row,active.col].join(":")} block={active} scene={s.scene} Parameter={BlockParameter} menu={editorMenu} power={powerButton} readOnly={paused} write={writeKnob} assign={p=>blockAction("assign",{index:p.index,rev:s.rev,scene:s.scene})}/> : [18012,30001].includes(active.model) ? React.createElement(active.model===18012?MultivoicerPanel:SynthPanel,{key:[s.identity,active.row,active.col,active.model,s.scene].join(":"),block:active,scene:s.scene,Parameter:BlockParameter,menu:editorMenu,power:powerButton,readOnly:paused,write:writeKnob,assign:p=>blockAction("assign",{index:p.index,rev:s.rev,scene:s.scene})}) : active.params.some(p=>p.index===1 && p.textOptions) && active.params.some(p=>p.index===9 && p.textOptions) ?
                <CabinetPanel isInactive={isInactive} menu={editorMenu} key={[s.identity,active.row,active.col,active.model,s.scene,usbPaused].join("-")} block={active} scene={s.scene}
                  readOnly={paused} previewCabinet={usbPaused ? previewCabinet : null} commit={writeKnob} Parameter={BlockParameter}
                  assign={p=>blockAction("assign",{index:p.index,rev:s.rev,scene:s.scene})}
                  powerButton={powerButton}/> : (
                <section
                  className={"panel effect-panel"+(looperSelected?" loop-editor":active.model===26003?" crusher-panel":"")}
                  style={{ "--c": active.model===26003?"#ff8400":style(active.category)[2] }}
                >
                  <div className="panelhead">
                    {editorMenu}<span>{active.category}</span>
                    <span className="grow"><button className="block-preset-link" disabled={paused||!!s.audition}
                      aria-label={active.name+" · Virtual Device Presets"} title="Virtual Device Presets"
                      onClick={()=>blockMenuRef.current?.openPresets()}>
                      {active.name}{active.legacy && " (Legacy)"}
                    </button></span>
                    {pageCount>1 && Array.from(
                      { length: pageCount },
                      (_, i) => (
                        <button
                          key={i}
                          aria-label={"파라미터 페이지 "+(i+1)} aria-pressed={shownPage===i}
                          className={shownPage === i ? "on" : ""}
                          onClick={() => G(i)}
                        >
                          {i + 1}
                        </button>
                      ),
                    )}
                    {powerButton}
                  </div>
                  {looperSelected && !shownPage && <LooperPanel key={[s.identity,active.row,active.col,looperLayoutVersion].join(":")} identity={s.identity} usbSession={s.usbSession} block={active} online={!!liveState} locked={performanceLocked} showControls={performanceLocked || !shownPage} />}
                  <ParameterPage key={[s.identity,active.row,active.col,active.model].join("-")}
                    compact={compactParams} multiple={pageCount>1} muted={active.bypass[s.scene]}
                    turn={delta=>G(Math.max(0,Math.min(pageCount-1,shownPage+delta)))}>
                    {(looperSelected ? active.params.filter(p=>shownPage ? p.index>=13 : p.index<13) : panelSlots.slice(shownPage*perPage,(shownPage+1)*perPage)).map((p,i) => p==null?<div key={"space-"+i} aria-hidden="true"/>: (
                      <BlockParameter
                        key={[
                          s.identity,
                          active.model,
                          active.row,
                          active.col,
                          p.index,
                          s.scene,
                        ].join("-")}
                        meterTarget={liveState?{row:active.row,col:active.col,identity:s.identity,usbSession:s.usbSession}:null}
                        p={active.model===26003?{...p,crusher:true}:looperSelected && [10,11].includes(p.index)?{...p,offAt:p.index===10?0:1}:displayParam(active.model,p)}
                        readOnly={paused}
                        disabled={isInactive(p, active.params, s.scene) || (looperSelected && [19,20,22].includes(p.index) && !active.params.find(x=>x.index===18)?.values[s.scene])}
                        scene={s.scene}
                        commit={(value) => writeKnob(p, value)}
                        assign={() => blockAction("assign",{index:p.index,rev:s.rev,scene:s.scene})}
                      />
                    ))}
                  </ParameterPage>
                </section>
              ))}
              {gig && (
                <section className="gig-panel" aria-label="Gig view">
                  <div className="gig-side">
                    <div>Gig view <button aria-label="Modes configuration" disabled={!liveState} onClick={openModeConfig}>⋮</button></div>
                    {modeButton("gig-mode")}
                    <button
                      disabled={!active && !route}
                      aria-pressed={paramsOpen}
                      onClick={() => setParamsOpen(!paramsOpen)}
                    >
                      Parameter Editor　◉
                    </button>
                  </div>
                  <GigScenes onError={T} mode={gigMode} currentEntry={currentEntry} folders={folders} recall={recall} locked={performanceLocked} key={String(s?.identity)+String(!!liveState)+performanceLocked} run={run} state={s} current={pendingScene ?? s?.scene} enabled={liveState} select={i=>run("scene",{target:i})}/>
                </section>
              )}
            </>
          }
        </main>
      </div></ExpressionAssignment.Provider>}
      {!paused && <><footer>
        <FooterTools report={T} {...{api,paused,busy,run,refresh,acceptTempo,cpu,setCpu,overlay,setOverlay}} s={liveState || (usbPaused ? preview : null)} />
        <button className="foot-gig" aria-pressed={gig} onClick={() => showGig(!gig)}>
          GIG VIEW
        </button>
        <span className="foot-version">Cortex Remote v0.1.0 (BETA)</span>
        <button className="foot-tribute" aria-label="Neural DSP에 감사 인사" onClick={e=>{
          const el=e.currentTarget;
          el.getAnimations().forEach(a=>a.cancel());
          el.animate([{opacity:0},{opacity:1,offset:.18},{opacity:1,offset:.60},{opacity:0}],
                     {duration:2000});
        }}>With respect to Neural DSP</button>
      </footer>
      {drag && (
        <div className="ghost" style={{ left: drag.x, top: drag.y }}>
          <Icon category={drag.category} captureDevice={drag.captureDevice} />
        </div>
      )}
      {syncingPlugins && <div className="shade"><section className="dialog plugin-progress" role="dialog" aria-modal="true" aria-labelledby="plugin-progress-title">
        <h2 id="plugin-progress-title">플러그인 목록 갱신</h2>
        <div role="status">{pluginProgress?.phase==="restore" ? "원래 프리셋과 씬으로 복귀 중…" :
          pluginProgress?.product ? (pluginNames[pluginProgress.product] || pluginProgress.product)+" 검사 중…" : "검사 준비 중…"}</div>
        <progress aria-label="플러그인 검사 진행률" value={pluginProgress?.completed || 0} max={pluginProgress?.total || 1}/>
        {pluginProgress?.total>0 && <small>{pluginProgress.completed} / {pluginProgress.total}개 검사 완료</small>}
      </section></div>}
      {refreshPrompt && <RefreshPrompt preset={refreshPrompt} choose={chooseRefresh}/>}
      </>}
      {settingsOpen && <DeviceSettings features={features} changeFeature={changeFeature} key={trialTicket || "settings"} settingsLanguage={settingsLanguage} api={api} network={network} onNetwork={updateNetwork} online={!!liveState && !paused && !performanceLocked} close={()=>setSettingsOpen(false)}/>}
      {!paused && ioOpen && <IOSettings api={api} readOnly={paused || performanceLocked} close={()=>setIOOpen(false)}/>}
      {modeDraft && <Modal className="mode-config-dialog" title="Modes Configuration" close={()=>setModeDraft(null)}>
        <p>Drag a mode onto another to create a Hybrid. The dragged mode uses the upper row.</p>
        <div className="mode-cycle-cards" aria-label="Mode cycle"><span className="mode-cycle-label">CYCLE</span>
          {modeDraft.cycle.map((mode,index)=><div className="mode-card-wrap" key={index}><span className="mode-insert-gap" data-mode-gap={index}/><button key={index} type="button" data-mode-card={index} aria-pressed={modeSource===index}
            data-drop={mode<3 && modePreview?.mode<3 && modePreview?.target===index}
            onClick={e=>{
              if(modeDrag.current?.moved && e.detail!==0){modeDrag.current=null;return}
              setModeSource(modeSource===index?null:index);
            }}
            onContextMenu={e=>e.preventDefault()}
            onPointerDown={e=>{
              if(!e.isPrimary || e.button!==0)return;
              modeDrag.current={index,id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onDragStart={e=>e.preventDefault()}
            onPointerMove={e=>{
              const drag=modeDrag.current;
              if(drag?.id!==e.pointerId || !e.buttons)return;
              if(!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
              drag.moved=true;
              const target=document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-mode-card]");
              setModePreview({x:e.clientX,y:e.clientY,mode,target:target?Number(target.dataset.modeCard):null});
            }}
            onPointerCancel={()=>{modeDrag.current=null;setModePreview(null)}}
            onPointerUp={e=>{
              const drag=modeDrag.current;
              if(drag?.id!==e.pointerId)return;
              setModePreview(null);
              if(!drag.moved)return;
              setModeSource(null);
              const hit=document.elementFromPoint(e.clientX,e.clientY);
              const target=hit?.closest("[data-mode-card]");
              const gap=hit?.closest("[data-mode-gap]");
              if(target)dropMode(drag.index,Number(target.dataset.modeCard));
              if(gap)setModeDraft(draft=>{
                const cycle=[...draft.cycle], slot=Number(gap.dataset.modeGap);
                const [moved]=cycle.splice(drag.index,1);
                cycle.splice(slot-Number(drag.index<slot),0,moved);
                return {...draft,cycle};
              });
            }}>{[...new Set(gigRows[mode])].map(name=><span className="mode-card-row" key={name}><img alt="" draggable={false} width="20" height="20" src={icons[({SCENE:"modeScene",PRESET:"modePreset",STOMP:"modeStomp"})[name]]}/>{name}</span>)}</button>
            {mode<3 && modeSource===index && <button className="remove-mode-card" aria-label="Remove selected mode"
              disabled={modeDraft.cycle.length===1} onClick={()=>{
                setModeDraft({...modeDraft,cycle:modeDraft.cycle.filter((_,j)=>j!==index)});
                setModeSource(null);
              }}>&times;</button>}
            {mode>=3 && <div className="hybrid-actions">
              <button aria-label="Swap Hybrid rows" onClick={()=>setModeDraft({...modeDraft,cycle:modeDraft.cycle.map((n,j)=>j===index?gigRows.findIndex(([upper,lower])=>upper===gigRows[mode][1] && lower===gigRows[mode][0]):n)})}>&#8645;</button>
              <button aria-label="Split Hybrid" disabled={modeDraft.cycle.length>=3} onClick={()=>{
                const parts=gigRows[mode].map(name=>gigRows.findIndex(([upper,lower])=>upper===name && lower===name));
                setModeDraft({...modeDraft,cycle:[...new Set(modeDraft.cycle.flatMap((n,j)=>j===index?parts:[n]))]});
              }}>&#8801;</button>
            <button aria-label="Remove Hybrid" onClick={()=>setModeDraft({...modeDraft,cycle:modeDraft.cycle.filter((_,j)=>j!==index)})}>&times;</button>
            </div>}{index===modeDraft.cycle.length-1 && <span className="mode-insert-gap" data-mode-gap={index+1}/>}</div>)}
        </div>
        {modePreview && createPortal(<div className="mode-drag-preview" aria-hidden="true"
          style={{left:modePreview.x,top:modePreview.y}}>{[...new Set(gigRows[modePreview.mode])].join(" / ")}</div>,document.body)}
        {modeDraft.cycle.some(mode=>mode>=3) && <div className="mode-foot-preview" role="img" aria-label="Hybrid footswitch layout">
          <div className="mode-foot-display" aria-hidden="true"><i/><b/><i/></div>
          {gigRows[modeDraft.cycle.find(mode=>mode>=3)].map((name,index)=><div key={index} data-mode={name}><span>{name}</span>{Array.from({length:4},(_,i)=><i key={i}/>)}<em aria-hidden="true"/></div>)}
        </div>}
        {modeDraft.cycle.length<3 && <details className="mode-add-options">
          <summary>+ Add mode</summary>
          <div>{[1,0,2].filter(mode=>!modeDraft.cycle.includes(mode)).map(mode=>
            <button key={mode} type="button" onClick={e=>{
              e.currentTarget.closest("details").open=false;
              setModeDraft({...modeDraft,cycle:[...modeDraft.cycle,mode]});
            }}>{gigRows[mode][0]}</button>)}</div>
        </details>}
        <details className="mode-cycle-options"><summary>Edit slots</summary>
        {modeDraft.cycle.map((n,i)=><div key={i}><select aria-label={"Mode slot "+(i+1)} value={n}
          onChange={e=>setModeDraft({...modeDraft,cycle:modeDraft.cycle.map((m,j)=>i===j?Number(e.target.value):m)})}>
          {gigRows.map((rows,v)=><option key={v} value={v}>{[...new Set(rows)].join(" / ")}</option>)}</select>
          <button disabled={modeDraft.cycle.length===1} onClick={()=>setModeDraft({...modeDraft,cycle:modeDraft.cycle.filter((_,j)=>j!==i)})}>Remove</button></div>)}
        </details>
        <div className="mode-cycle-actions"><button type="button" onClick={()=>setModeDraft({...modeDraft,cycle:[1,0,2]})}>Reset to defaults</button>
        <button disabled={performanceLocked || new Set(modeDraft.cycle).size!==modeDraft.cycle.length || modeDraft.cycle.filter(m=>m>=3).length>1 || modeDraft.cycle.every(m=>m>=3)} onClick={async()=>{
          try{const r=await api("gig-config",{...modeDraft,usbSession:s.usbSession});setGigMode(r.mode);setModeDraft(null);}
          catch(error){T(error.message);}
        }}>Done</button></div>
      </Modal>}
      {!paused && modal && (
        <DirectoryFrame close={close} onKeyDown={e=>{
          if(!isDirectory || directoryTab!=="Presets" || performanceLocked || paused || directoryBusy || e.target.closest("input,textarea,select") || !(e.ctrlKey || e.metaKey))return;
          const key=e.key.toLowerCase();
          if(key==="c" && (selectedSlots.length || directorySelection && !directorySelection.empty)){
            e.preventDefault();setClipboard(selectedSlots.length ? selectedSlots : [directorySelection]);setMulti(true);
          }else if(key==="v" && writableFolder && clipboard.length && !s.dirty){
            e.preventDefault();pastePresets();
          }
        }}>
          <aside><div role="group" aria-label="Directory type">{["Presets","Captures","IRs"].map(tab=><button key={tab} aria-pressed={directoryTab===tab} onClick={()=>{setDirectoryTab(tab);F("");setDirectoryError("");}}>{tab}</button>)}</div>{directoryTab==="Presets" && directoryNames.map(name=><button key={name} aria-pressed={folderName===name} onClick={()=>{setFolderName(name);setDirectorySelection(null);K(0);F("")}}>{name}</button>)}{directoryTab==="Presets" && <button disabled={paused||performanceLocked||directoryBusy} onClick={()=>askAction({title:"New Setlist",input:"Setlist name",action:"Create",apply:name=>directoryWrite(command=>command("setlist-create",{name}))})}>New Setlist</button>}</aside>
          <section><div className="directory-tools"><div className="directory-search"><input aria-label="프리셋 검색" placeholder="Search" hidden={directoryTab==="Captures"} value={search} onChange={e=>F(e.target.value)}/><button hidden={directoryTab!=="Presets"} aria-label="Refresh Directory" title="Refresh Directory" onClick={refreshDirectory}>↻</button></div>
            {directoryTab==="Presets" && <div className="directory-actions" role="group" aria-label="Preset actions">            <button disabled={!s||paused||!writableFolder||performanceLocked||directoryBusy} onClick={saveAs}>Save As…</button>
            <button aria-pressed={multi} disabled={directoryBusy||performanceLocked} onClick={()=>{setMulti(!multi);setSelectedSlots([]);}}>Select</button>
            {!multi && <button disabled={!directorySelection || paused || directoryBusy || !folders.some(f=>f.local && f.key===directorySelection.folder)} onClick={()=>recall(directorySelection)}>Load</button>}
            {multi && <><button disabled={!selectedSlots.length||directoryBusy} onClick={()=>setClipboard(selectedSlots)}>Copy</button>
            <button disabled={!writableFolder||!clipboard.length||directoryBusy||s.dirty} onClick={pastePresets}>Paste</button>
            <button disabled={!writableFolder||!selectedSlots.length||directoryBusy} onClick={()=>{
              askAction({title:"Delete presets",message:"Delete "+selectedSlots.length+" selected presets?",action:"Delete",apply:()=>directoryWrite(async command=>{
                for(const entry of selectedSlots)await command("preset-delete",entry);
              })});
            }}>Delete</button></>}
            </div>}
            <button className="directory-close" onClick={close} aria-label="Directory 닫기">×</button></div>
          {directoryError && <button onClick={refreshDirectory}>{t(directoryError)} · {t("다시 읽기")}</button>}
          {directoryTab==="Captures" ? <CaptureBrowser t={t} layout={captureLayout} captures={captures} error={captureError}
            retry={part=>readCaptures(true,part)} render={m=><div className="entry" key={m.capture}><Icon category={m.category} captureDevice={m.device}/>{m.name} <small>{m.author}</small></div>}/>
          :directoryTab==="IRs" ? <div>{irRows.filter(ir=>ir.name.toLowerCase().includes(search.toLowerCase())).map(ir=><div className="entry" key={ir.key}>{ir.name}</div>)}</div>
          :<>
          {saveDraft && writableFolder && <div className="directory-save-as">
            <PresetNameEditor name={saveDraft.name} disabled={directoryBusy} onDone={name=>setSaveDraft(d=>d && {...d,name})}/>
            <label>Empty slot <select value={saveDraft.slot} onChange={e=>setSaveDraft({...saveDraft,slot:Number(e.target.value)})}>
              {writableFolder.emptySlots.map(slot=><option key={slot} value={slot}>{slotName(slot,bankWidth)}</option>)}</select></label>
            <button type="button" disabled={directoryBusy || !saveDraft.name.trim()} onClick={submitSaveAs}>Save</button>
            <button type="button" disabled={directoryBusy} onClick={()=>setSaveDraft(null)}>Cancel</button>
          </div>}
          {!loadingPresets && !directoryError && !directoryRows.length && <p>{t("항목 없음")}</p>}
          {loadingPresets && !directoryRows.length && <p role="status">{t("프리셋 목록을 읽는 중…")}</p>}
          <div className="picker"><div className="banks">{!["Downloads","Cloud Presets"].includes(folderName) && Array.from({length:256/bankWidth},(_,i)=><button key={i} className={bank===i?"on":""} onClick={()=>{
            K(i);F("");requestAnimationFrame(()=>document.querySelector(`.preset-directory-view [data-bank="${i}"]`)?.scrollIntoView({block:"start"}));
          }}>{i+1}</button>)}</div>
          <div className="directory" key={folderName}>
            {(["Downloads","Cloud Presets"].includes(folderName)?[null]:Array.from({length:256/bankWidth},(_,i)=>i)).map(group=>{
              const rows=directoryRows.filter(x=>(group===null||Math.floor(x.slot/bankWidth)===group)&&x.name.toLowerCase().includes(search.toLowerCase()));
              if(!rows.length)return null;
              return <section key={group??"all"} data-bank={group}>
                {group!==null && <small>BANK {group+1}</small>}
                {rows.map((x,i)=><button key={JSON.stringify([x.folder,x.slot,x.name,i])} aria-pressed={multi ? selectedSlots.some(r=>r.folder===x.folder && r.slot===x.slot) : directorySelection?.folder===x.folder && directorySelection?.slot===x.slot} disabled={paused||directoryBusy} onClick={e=>selectDirectoryRow(x,e)} onDoubleClick={()=>{if(!multi && modal?.intent!=="recall")recall(x);}} onKeyDown={e=>{if(e.key==="Enter"&&!multi){e.preventDefault();recall(x);}}}>{group!==null && <span className="preset-slot">{slotName(x.slot,bankWidth)}</span>}<span className="preset-name" title={x.name}><span>{x.name}</span><InstrumentTag value={x.instrument}/></span>{x.author && <small title={x.author}>{x.author}</small>}</button>)}
              </section>;
            })}</div></div></>}</section>
        </DirectoryFrame>
      )}
      {actionDialog && !paused && <ActionDialog request={actionDialog} close={()=>setActionDialog(null)} accept={acceptAction}/>}
    </div>
  );
}
function PortList({route,lane,lib,disabled,back,choose}){
  const input=route.part==="input";
  const groups=input ? [["Mono",[1,2,4,5,8,9,10,11]],["Stereo",[3,6,12,13]],["Routing",[7,0]]] :
    [["Stereo",[19,1,2,3,22,14,15]],["Mono",[4,5,6,7,8,9,20,21,10,11,12,13]],["Routing",[16,17,18,0]]];
  const ports=lib[route.part+"s"];
  return <div className="models port-list"><button onClick={back}>‹　{route.part.toUpperCase()}</button>
    {groups.map(([name,ids])=><details key={route.part+name} open><summary>{name.toUpperCase()}</summary>
      {ids.filter(id=>ports[id]!=null && !(input && id===7 && route.row<2) && !(!input && route.row>=2 && [16,17,18].includes(id))).map(id=>
        <button key={id} className="entry" aria-pressed={lane[route.part]===id} disabled={disabled}
          onClick={()=>choose(id)}>{id===0?"Not In Use":id===19?"Multiple Outputs":
          portLabel(ports[id]).replace(/^In /,"Input ").replace(/^USB /,input?"USB Input ":"USB Output ").replace(/^(XLR|Out) /,"Output ")}</button>)}
    </details>)}</div>;
}

function GateMeter({value,disabled}){
  const db=disabled || value==null ? null : (value-1)*40;
  return <div className="param gate-meter" aria-disabled={disabled || undefined}>
    <small>GAIN REDUCTION</small>
    <div role="meter" aria-label="Gain reduction" aria-valuemin={-40} aria-valuemax={0}
      aria-valuenow={db??undefined} aria-valuetext={db==null?"—":db.toFixed(1)+" dB"} className="gate-track">
      <i style={{width:(db==null?0:-db/40*100)+"%"}}/>
    </div>
    <output>{db==null?"—":db.toFixed(1)+" dB"}</output>
  </div>;
}

const quickSplits = [
  ["분기 해제",-1,-1,"M19 4l10 12m0-12L19 16",44,16,4,16],
  ["분기만",0,-1,"M4 4v8q0 4 4 4h36",4,4,44,16],
  ["전체 병렬",0,7,"M4 4v8q0 4 4 4h32q4 0 4-4V4",4,4,44,4],
  ["중앙 병렬",3,4,"M20 4v3q0 3-3 3H6q-3 0-3 3t3 3h36q3 0 3-3t-3-3H31q-3 0-3-3V4",20,4,28,4],
  ["병합만",-1,7,"M4 16h36q4 0 4-4V4",44,4,4,16],
];

function RoutePanel({route,state,open,toggle,paused,commit,assign,setPoints}){
  const meterFrame = useMeterFrame();
  const {part,row}=route, params=state.lanes[row].controls?.[part] || [];
  const outputLevels=part==="output"?outputReadings(state.lanes[row].output,meterFrame):[];
  const pair=part==="start" || part==="end";
  const current=p=>p?.values[p.assigned?state.scene:0];
  const type=Math.round((current(params.find(p=>p.name==="TYPE"))??0)*2);
  const gate=part==="input"?params.find(p=>p.name==="BYPASS"):null;
  const gateEnabled=gate ? current(gate)<.5 : false;
  const split=state.splits.find(v=>v.row===row);
  const inactive=p=> isInactive(p,params,state.scene) || (gate && !gateEnabled && p.name==="NOISE REDUCTION") || (pair && !(split?.[part]>=0)) || (part==="start" && (
    (p.name==="BALANCE" && type!==0) || (["LEVEL TO A","LEVEL TO B"].includes(p.name) && type!==1) ||
    (["FREQUENCY","MODE"].includes(p.name) && type!==2)));
  return <section className={"panel "+(pair?"branch-panel":"port-panel")} style={{"--c":pair?(part==="start"?"#168bea":"#eb1e9d"):"#ddd"}}>
    <div className="panelhead">{pair?["start","end"].map(k=>
      <button key={k} aria-pressed={part===k} onClick={()=>open(row,k)}>{k==="start"?"Splitter":"Mixer"} {(row+1)+"/"+(row+2)}</button>):
      <span className="grow route-title">{part==="input"?"Input gate control":"Lane output control"} <b>Path {row+1}</b></span>}
      {pair && <div className="quick-splits" aria-label="Quick Splits">
        {quickSplits.map(([label,start,end,path,sx,sy,mx,my])=>{
          const selected=(split?.start??-1)===start && (split?.end??-1)===end;
          return <button key={label} title={label} aria-label={label} aria-pressed={selected} disabled={paused}
            onClick={()=>setPoints({row,start,end})}>
            <svg viewBox="0 0 48 20" width="42" height="20" aria-hidden="true"><path d={path} fill="none" stroke="currentColor"/>
              <circle cx={sx} cy={sy} r="2.5" fill="#168bea"/><circle cx={mx} cy={my} r="2.5" fill="#eb1e9d"/>
            </svg></button>;
        })}
      </div>}
      {gate && <button disabled={paused} aria-label="Input gate" aria-pressed={gateEnabled} onClick={()=>commit(gate,v=>v<.5?1:0)}>⏻</button>}
      {toggle}
    </div>
    <div className="params">{params.filter(p=>p!==gate).map(p=><React.Fragment key={p.index+"-"+state.scene}>
      {part==="input" && p.name==="INPUT GAIN" && gate && <GateMeter value={meterFrame.gates?.[row]} disabled={!gateEnabled}/>}
      <BlockParameter
      p={p} pressButton={part==="output" && ["MUTE","SOLO"].includes(p.name)}
      scene={state.scene} readOnly={paused} disabled={paused||inactive(p)}
      commit={value=>commit(p,value)} assign={()=>assign(p)}/></React.Fragment>)}
      {outputLevels.length>0 && <div className="param route-output-meter">
        <small>{state.lanes[row].output===19?"MULTI OUT LEVEL":"OUTPUT LEVEL"}</small>
        <div>{outputLevels.map((reading,i)=><MeterTrack key={i} reading={reading}/>)}</div>
        <output>{meterReading(...outputLevels)?.db > -40 ? meterReading(...outputLevels).db.toFixed(1)+" dB" : "—"}</output>
      </div>}</div>
  </section>;
}
createRoot(document.getElementById("root")).render(<MeterProvider>{bluetoothMode ? <BluetoothRemote><App /></BluetoothRemote> : <App />}</MeterProvider>);
