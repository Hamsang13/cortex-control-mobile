import React,{useRef,useState} from "react";

const voices=[
  {active:5,level:6,interval:7,detune:8,delay:9,pan:10,semitones:40},
  {active:11,level:12,interval:13,detune:14,delay:15,pan:16,semitones:41},
  {active:17,level:18,interval:19,detune:20,delay:21,pan:22,semitones:42},
  {active:23,level:24,interval:25,detune:26,delay:27,pan:28,semitones:43}
];
const clamp=n=>Math.min(1,Math.max(0,n));
export default function MultivoicerPanel({block,scene,Parameter,menu,power,write,assign,readOnly}){
  const params=new Map(block.params.map(p=>[p.index,p]));
  const value=i=>{const p=params.get(i);return p?.values[p.assigned?scene:0]??0;};
  const [draft,setDraft]=useState(null),pending=useRef(false),last=useRef(0);
  const levels=value(48)>=.5,chromatic=value(2)===0,midi=value(50)>0;
  function field(i,name,disabled=false){
    const p=params.get(i);if(!p)return null;
    const display={...p,name:name??p.name};
    if([10,16,22,28].includes(i))display.endpoints=["50 L","C","50 R"];
    if(i===49)display.options=p.options.map(label=>label.split("\u00a4").pop().trim());
    return <Parameter key={i} p={display} scene={scene} readOnly={readOnly} disabled={disabled}
      commit={n=>write(p,n)} assign={()=>assign(p)}/>;
  }
  function view(on){if(!readOnly)write(params.get(48),on?1:0);}
  function voiceStrip(n){
    const v=voices[n],off=!midi && !value(v.active);
    return <div key={n} className="mv-strip">{midi?<span className="mv-voice-label">VOICE {n+1}</span>:field(v.active,"VOICE "+(n+1))}
      {midi?<span className="mv-note">-</span>:field(chromatic?v.semitones:v.interval,chromatic?"SEMITONES":"INTERVAL",off)}
      {levels?field(v.level,"LEVEL",off):field(v.detune,"DETUNE",off)}
      {levels?field(v.pan,"PAN",off):field(v.delay,"DELAY",off)}</div>;
  }
  const markers=voices.map((v,i)=>({label:String(i+1),x:levels?v.pan:v.delay,y:levels?v.level:v.detune,disabled:!midi && !value(v.active)}));
  if(levels)markers.push({label:"DI",x:null,y:0});
  function move(e,m,finish=false){
    if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
    const box=e.currentTarget.parentElement.getBoundingClientRect();
    const x=clamp((e.clientX-box.left)/box.width),y=clamp(1-(e.clientY-box.top)/box.height);
    setDraft(finish?null:{label:m.label,x,y});
    if(!finish && (pending.current || performance.now()-last.current<120))return;
    pending.current=true;last.current=performance.now();
    const writes=[write(params.get(m.y),y)];
    if(m.x!=null)writes.push(write(params.get(m.x),x));
    Promise.allSettled(writes).then(()=>{pending.current=false;});
  }
  return <section className="panel mv-panel" style={{"--c":"#f9c731"}}><div className="panelhead">{menu}<span>Pitch</span><b className="grow">{block.name}</b>{field(50,"MIDI CH")}{power}</div>
    <div className={block.bypass[scene]?"mv-body bypassed":"mv-body"}><div className="mv-voices">
      {voiceStrip(0)}{voiceStrip(1)}<div className="mv-center"><div className="mv-tabs">
      <button disabled={readOnly} aria-pressed={levels} onClick={()=>view(true)}>LEVEL/PAN</button>
      <button disabled={readOnly} aria-pressed={!levels} onClick={()=>view(false)}>DETUNE/DELAY</button></div>
      <div className="mv-chart">{markers.map(m=>{
        const d=draft?.label===m.label?draft:null;
        const x=m.x==null?.5:d?.x??value(m.x),y=d?.y??value(m.y);
        return <React.Fragment key={m.label}><i className="mv-stem" style={{left:100*x+"%",height:100*y+"%"}}/><button className="mv-marker" aria-label={"Voice position "+m.label}
          disabled={readOnly||m.disabled} style={{left:100*x+"%",bottom:100*y+"%"}}
          onPointerDown={e=>{if(e.isPrimary && !e.button)e.currentTarget.setPointerCapture(e.pointerId);}}
          onPointerMove={e=>move(e,m)} onPointerUp={e=>{if(draft)move(e,m,true);}} onLostPointerCapture={()=>setDraft(null)}>{m.label}</button></React.Fragment>;
      })}</div><div className="mv-master">{(levels?[44,45,0]:[46,47]).map(i=>field(i))}</div></div>
      {voiceStrip(2)}{voiceStrip(3)}</div><div className="mv-global"><header>GLOBAL SETTINGS</header><div>
      {field(1,"KEY",midi)}{field(2,"SCALE",midi)}{field(4,"QUANTIZE",midi)}{field(49,"VOICING",midi)}{field(34)}{field(31)}
      {field(3)}{field(51)}{field(33)}{field(35)}</div></div></div></section>;
}
