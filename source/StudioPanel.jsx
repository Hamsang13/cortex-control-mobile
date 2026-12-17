import React,{useRef,useState,useEffect} from "react";
import {SceneMark} from "./ChoiceParameter";
import {Info} from "./SynthPanel";

const clamp=x=>Math.max(0,Math.min(1,x));
export function hasStudioPanel(block) {
  const count=block.model===30002?28:block.model===8043?26:0;
  return count>0 && block.params.length===count &&
    Array.from({length:count},(_,i)=>block.params.some(p=>p.index===i)).every(Boolean);
}

export default function StudioPanel({block,scene,menu,power,write,assign,readOnly,Parameter,openPresets}){
  const organ=block.model===30002;
  const [settings,setSettings]=useState(false),[draft,setDraft]=useState({});
  const gesture=useRef(null),sequence=useRef(0);
  useEffect(()=>()=>clearTimeout(gesture.current?.timer),[]);
  const params=new Map(block.params.map(p=>[p.index,p]));
  const value=i=>draft[i]??params.get(i).values[params.get(i).assigned?scene:0]??0;
  const mark=i=>params.get(i).assigned&&<SceneMark scene={scene}/>;
  function send(i,v){if(!readOnly)return write(params.get(i),v)}
  function start(e,i,axis,pan){
    if(readOnly||!e.isPrimary||e.button!==0||gesture.current)return;
    const el=e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const g=gesture.current={i,axis,pan,id:e.pointerId,x:e.clientX,y:e.clientY,el};
    g.timer=setTimeout(()=>{g.held=true;assign(params.get(i))},550);
  }
  function drag(e,end=false){
    const g=gesture.current;
    if(!g||e.pointerId!==g.id)return;
    if(end){clearTimeout(g.timer);gesture.current=null}
    if(g.held||readOnly)return;
    if(!g.moved&&Math.hypot(e.clientX-g.x,e.clientY-g.y)>4){g.moved=true;clearTimeout(g.timer)}
    const {i,el,axis,pan}=g;
    if(!g.moved&&!end)return;
    if(axis==="toggle"){if(end&&!g.moved)send(i,value(i)?0:1);return}
    if(axis==="graph"&&!g.moved)return;
    const r=(axis==="graph"?el.parentElement:el).getBoundingClientRect();
    const x=clamp((e.clientX-r.left)/r.width),y=clamp((e.clientY-r.top)/r.height);
    const p=params.get(i),steps=p.options.length||p.increments;
    const n=axis==="graph"?1-y:axis==="vertical"?y:x;
    const next={[i]:steps>1?Math.round(n*(steps-1))/(steps-1):n};
    if(pan!=null)next[pan]=x;
    setDraft(next);
    const id=++sequence.current;
    if(!end&&g.sent&&performance.now()-g.sent<85)return;
    g.sent=performance.now();
    const writes=Object.entries(next).map(([k,v])=>send(+k,v));
    if(end)Promise.allSettled(writes).then(()=>{if(sequence.current===id)setDraft({})});
  }
  function handlers(i,axis="horizontal",pan){
    return {onPointerDown:e=>start(e,i,axis,pan),onPointerMove:e=>drag(e),onPointerUp:e=>drag(e,true),
      onPointerCancel:()=>{clearTimeout(gesture.current?.timer);gesture.current=null;setDraft({})},
      onContextMenu:e=>e.preventDefault(),onKeyDown:e=>{
        if(e.shiftKey&&e.key==="F10"){e.preventDefault();assign(params.get(i));return}
        if(axis==="toggle")return;
        const target=pan!=null&&["ArrowLeft","ArrowRight"].includes(e.key)?pan:i;
        const p=params.get(target),step=1/Math.max(1,(p.options.length||p.increments||101)-1);
        const dir=axis==="vertical"?-1:1;
        const d={ArrowUp:dir,ArrowDown:-dir,ArrowLeft:-1,ArrowRight:1}[e.key];
        if(d){e.preventDefault();send(target,clamp(value(target)+d*step))}
      }};
  }
  function toggle(i,label){
    return <button disabled={readOnly} className="synth-toggle" aria-pressed={!!value(i)} {...handlers(i,"toggle")}
      onClick={e=>{if(!e.detail)send(i,value(i)?0:1)}}>{label}<i/>{mark(i)}</button>;
  }
  function control(i,disabled=false,label){
    const p=params.get(i),n=value(i),name=label||p.name;
    if((organ&&i===21)||(!organ&&[5,6,19].includes(i)))return <Parameter key={i} p={p} scene={scene} disabled={disabled} readOnly={readOnly} commit={v=>send(i,v)} assign={()=>assign(p)}/>;
    const real=p.min+(p.max-p.min)*n**(p.exponent??1);
    const digits=p.unit==="x"||organ&&p.unit==="Hz"?2:p.unit==="dB"||!organ&&[7,24].includes(i)?1:0;
    const distance=Math.round((n-.5)*100);
    const text=!organ&&[4,11,16].includes(i)?distance?Math.abs(distance)+(distance<0?" L":" R"):"C":
      p.options[Math.round(n*(p.options.length-1))]??(Math.abs(real)<.5*10**(-digits)?0:real).toFixed(digits)+" "+p.unit;
    return <div key={i} className="synth-slider"><span>{name}<Info p={p}/></span>
      {p.options.length===2?<div className="studio-pair">{p.options.map((s,j)=><button key={j} disabled={readOnly||disabled} aria-pressed={Math.round(n)===j} {...handlers(i,"toggle")} onPointerUp={e=>{
        const g=gesture.current;if(!g||e.pointerId!==g.id)return;clearTimeout(g.timer);gesture.current=null;if(!g.held&&!g.moved)send(i,j)
      }} onClick={e=>{if(!e.detail)send(i,j)}}>{s}{j===Math.round(n)&&mark(i)}</button>)}</div>:
      <button role="slider" aria-label={p.name} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={real} aria-valuetext={text}
        disabled={disabled||readOnly} style={{"--fill":n*100+"%"}} {...handlers(i)}>{text}{mark(i)}</button>}</div>;
  }
  function drawbars(){
    return <><div className="drawbars">{["SUB","FOUNDATION","BRILLIANCE"].map((s,j)=>
      <div key={s} style={{gridColumn:"span "+(j?4:2)}}>{toggle(25+j,s)}</div>)}
      {Array.from({length:10},(_,i)=>{
        const p=params.get(i),v=Math.round(value(i)*100);
        return <div className="drawbar" key={i} data-off={!value(i<2?25:i<6?26:27)}>
          <span>{p.name}{mark(i)}</span><button role="slider" aria-label={p.name} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v}
          disabled={readOnly||!value(i<2?25:i<6?26:27)} {...handlers(i,"vertical")} style={{"--level":v+"%"}}><i/></button><span>{v}%</span></div>
      })}</div>
      <div className="organ-sections">{[[11,12,13,14],[15,16,17,18,19],[20,21,22,23,24]].map((ids,k)=>
        <div key={k}><header>{k===0?toggle(10,"ROTOR"):k===1?"CABINET":"GLOBAL"}</header>{ids.map(i=>control(i,i<=18&&!value(10),i===14?"ACCELERATION":null))}</div>)}</div></>;
  }
  function harmony(){
    if(settings)return <><header>SETTINGS</header><div className="harmony-settings">{[19,20,22,24,25,21,23].map(i=>control(i))}</div></>;
    return <div className="harmony">
      <div><header>REVERB</header>{[0,1,2,3,4].map(i=>control(i))}</div>
      <div className="harmony-center"><div className="harmony-graph">{[[10,"A"],[3,"MR"],[15,"B"]].map(([i,s])=>{
        const off=i!==3&&!value(i-1),pos={left:value(i+1)*100+"%",bottom:value(i)*100+"%"};
        return <React.Fragment key={i}><i style={{left:pos.left,height:pos.bottom,opacity:off?.25:1}}/><button disabled={readOnly||off} aria-label={s+" level / pan"} style={pos} {...handlers(i,"graph",i+1)}>{s}</button></React.Fragment>
      })}</div><div className="harmony-layers">{[9,14].map(i=>{
        const off=!value(i),interval=value(6)>0;
        return <div key={i}>{toggle(i,i===9?"LAYER A":"LAYER B")}{control(i+1,off,"LEVEL")}{control(i+2,off,"PAN")}{control(i+(interval?4:3),off,interval?"INTERVAL":"SEMITONES")}</div>
      })}</div></div>
      <div><header>PITCH</header>{[5,6,7,8].map(i=>control(i))}</div></div>;
  }
  return <section className="panel synth-panel studio-panel" style={{"--c":organ?"#e4495e":"#00e4cd"}}>
    <div className="panelhead">{menu}<span>{block.category}</span><span className="grow"><button className="block-preset-link" onClick={openPresets}>{block.name}</button></span>
      {!organ&&["Params","Settings"].map((s,i)=><button key={s} aria-pressed={settings===!!i} onClick={()=>setSettings(!!i)}>{s}</button>)}{power}</div>
    <div className={"synth-body"+(block.bypass[scene]?" bypassed":"")}><div className="studio-inner">{organ?drawbars():harmony()}</div></div>
  </section>
}
