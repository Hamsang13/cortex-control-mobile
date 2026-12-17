import React,{useEffect,useRef,useState} from "react";
import {SceneMark} from "./ChoiceParameter.jsx";

const waves=["Sine","Triangle","Sawtooth","Square","Pulse","Pink noise","White noise"];
const clamp=n=>Math.max(0,Math.min(1,n));
const controls={3:"TUNING",12:"O1 STEPS",20:"U. AMOUNT",17:"O2 STEPS",13:"O1 DETUNE",21:"U. DETUNE",18:"O2 DETUNE",11:"O1 LEVEL",22:"U. WIDTH",16:"O2 LEVEL",29:"ENV. AMOUNT",30:"DECAY/ATTACK",32:"DECAY/ATTACK"};
function waveform(shape){
  return Array.from({length:101},(_,i)=>{
    const t=i/100;
    const y=[Math.sin(2*Math.PI*t),-2*Math.asin(Math.sin(2*Math.PI*t))/Math.PI,i===0?.75:2*t-1,t<.5?-1:1,t<.2?-1:1,
      .6*Math.sin(i*2.1)+.3*Math.sin(i*.4),Math.sin(i*18.73)*Math.cos(i*12.31)][shape]??0;
    return i+","+(30+y*21);
  }).join(" ");
}
export function Info({p}){
  const [open,setOpen]=useState(false),ref=useRef(null);
  useEffect(()=>{
    if(!open)return;
    const close=e=>{if(!ref.current?.contains(e.target))setOpen(false)};
    document.addEventListener("pointerdown",close,true);
    return ()=>document.removeEventListener("pointerdown",close,true);
  },[open]);
  if(!p?.tooltip)return null;
  return <span className="synth-info" ref={ref}><button aria-label={p.name+" info"} aria-expanded={open} onClick={()=>setOpen(!open)}>i</button>{open&&<span role="tooltip">{p.tooltip.replace(/<br\s*\/?\s*>/gi,"\n")}</span>}</span>;
}
export default function SynthPanel({block,scene,Parameter,menu,power,write,assign,readOnly}){
  const [tab,setTab]=useState(0),[preview,setPreview]=useState(null);
  const gesture=useRef(null),suppress=useRef(null);
  useEffect(()=>()=>clearTimeout(gesture.current?.timer),[]);
  const byId=new Map(block.params.map(p=>[p.index,p]));
  const val=i=>preview?.i===i?preview.n:byId.get(i)?.values[byId.get(i)?.assigned?scene:0]??0;
  const selected=i=>Math.round(val(i)*((byId.get(i)?.options?.length||2)-1));
  const change=(i,n)=>{if(!readOnly&&byId.has(i))return write(byId.get(i),clamp(n))};
  const mark=i=>byId.get(i)?.assigned&&<SceneMark scene={scene}/>;
  const field=(i,disabled=false,overrides={})=>{
    const p=byId.get(i);
    return p&&<Parameter key={i} p={{...p,integer:p.unit==="%"||p.unit==="st"||p.unit==="ms"||p.integer,name:controls[i]??p.name,...overrides}} scene={scene} disabled={disabled} readOnly={readOnly} commit={n=>change(i,n)} assign={()=>assign(p)}/>;
  };
  function stop(){clearTimeout(gesture.current?.timer);gesture.current=null}
  function start(e){
    const el=e.target.closest("[data-synth-param]");
    if(!el||el.disabled||readOnly||!e.isPrimary||e.button!==0)return;
    stop();suppress.current=null;
    const i=Number(el.dataset.synthParam),g={el,i,x:e.clientX,y:e.clientY,id:e.pointerId};
    gesture.current=g;el.setPointerCapture(e.pointerId);
    g.timer=setTimeout(()=>{g.held=true;suppress.current=el;assign(byId.get(i))},550);
  }
  function position(g,x){
    const r=g.el.getBoundingClientRect(),steps=byId.get(g.i)?.steps;
    const n=clamp((x-r.left)/r.width);
    return steps>1?Math.round(n*(steps-1))/(steps-1):n;
  }
  function move(e){
    const g=gesture.current;if(!g||g.id!==e.pointerId||g.held)return;
    if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>5){clearTimeout(g.timer);g.drag=true}
    if(g.drag&&g.el.getAttribute("role")==="slider"){
      const n=position(g,e.clientX);
      setPreview({i:g.i,n});
      if(n!==g.last&&(!g.sent||performance.now()-g.sent>=80)){
        g.last=n;g.sent=performance.now();change(g.i,n);
      }
    }
  }
  function finish(e,cancel){
    const g=gesture.current;if(!g||g.id!==e.pointerId)return;
    if(!cancel&&!g.held&&g.el.getAttribute("role")==="slider"){const n=position(g,e.clientX);if(n!==g.last)change(g.i,n)}
    if(g.drag)suppress.current=g.el;
    stop();setPreview(null);
  }
  const toggle=(i,label,disabled=false)=><button className="synth-toggle" data-synth-param={i} disabled={readOnly||disabled||!byId.has(i)}
    aria-pressed={!!val(i)} onClick={()=>change(i,val(i)?0:1)}>{label}<i/>{mark(i)}</button>;
  const choice=(i,label,j,n,disabled=false,content=label)=><button key={label} data-synth-param={i} disabled={readOnly||disabled||!byId.has(i)} aria-label={label}
    aria-pressed={selected(i)===j} onClick={()=>change(i,j/(n-1))}>{content}</button>;
  const bar=(i,disabled=false,label=controls[i]??byId.get(i)?.name)=>{
    const p=byId.get(i);if(!p)return null;
    const n=val(i),real=p.min+(p.max-p.min)*n**(p.exponent??1);
    const display=p.options?.[selected(i)]??Number(real.toFixed(i===48?1:0))+" "+p.unit;
    return <div key={i} className={"synth-slider bar-"+i}><span>{label}<Info p={p}/></span><button role="slider" data-synth-param={i}
      aria-label={label} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={real} aria-valuetext={String(display)}
      disabled={disabled||readOnly} style={{"--fill":(n*100)+"%"}} onKeyDown={e=>{
        if(!["ArrowRight","ArrowLeft","ArrowUp","ArrowDown","Home","End"].includes(e.key))return;
        e.preventDefault();change(i,e.key==="Home"?0:e.key==="End"?1:n+(["ArrowRight","ArrowUp"].includes(e.key)?1:-1)/(p.steps>1?p.steps-1:100));
      }}>{display}{i===40&&<i className="octave-track"><b style={{left:n*100+"%"}}/></i>}{mark(i)}</button></div>;
  };
  const graph=(wave,color)=><svg className="synth-wave" viewBox="0 0 100 60" preserveAspectRatio="none" aria-label={waves[selected(wave)]}>
    <polyline points={waveform(selected(wave))} fill="none" stroke={color} vectorEffect="non-scaling-stroke"/></svg>;
  const picker=(i,off)=><div className="wave-picker osc-voice">{waves.map((name,j)=>choice(i,name,j,7,off,<svg viewBox="0 0 100 60"><polyline points={waveform(j)} fill="none" stroke="currentColor" strokeWidth="5"/></svg>))}{mark(i)}</div>;
  const off=!val(38),filterOff=!val(23),freq=byId.get(25);
  const minHz=freq?.min??20,maxHz=freq?.max??20000,exp=freq?.exponent??1;
  const hz=minHz+(maxHz-minHz)*val(25)**exp,cutoff=Math.log(hz/minHz)/Math.log(maxHz/minHz),res=val(27);
  const response=x=>{
    const r=(maxHz/minHz)**(x-cutoff);
    return 52+12*Math.log2(1+r**(2+selected(24)))+4*Math.max(0,r-1)**2-60*res*Math.exp(-(Math.log(r)**2)/.35);
  };
  function moveFilter(e){
    if(readOnly||filterOff||!e.currentTarget.hasPointerCapture(e.pointerId))return;
    const r=e.currentTarget.getBoundingClientRect(),x=clamp((e.clientX-r.left)/r.width);
    change(25,((minHz*(maxHz/minHz)**x-minHz)/(maxHz-minHz))**(1/exp));
    change(27,(64-100*(e.clientY-r.top)/r.height)/60);
  }
  const env=val(32);
  return <section className="panel synth-panel" style={{"--c":"#e73851"}}>
    <div className="panelhead">{menu}<span>Synth</span><b className="grow">Overlord Synth</b>
    {["Parameters","Global & Amp"].map((s,i)=><button key={s} aria-pressed={tab===i} onClick={()=>setTab(i)}>{s}</button>)}{power}</div>
    <div className={block.bypass[scene]?"synth-body bypassed":"synth-body"} onPointerDownCapture={start} onPointerMoveCapture={move}
      onPointerUpCapture={e=>finish(e,false)} onPointerCancelCapture={e=>finish(e,true)}
      onContextMenu={e=>{if(e.target.closest("[data-synth-param]"))e.preventDefault()}}
      onClickCapture={e=>{if(e.detail&&suppress.current?.contains(e.target)){e.stopPropagation();suppress.current=null}}}
      onKeyDownCapture={e=>{const el=e.target.closest("[data-synth-param]");if(el&&!readOnly&&e.shiftKey&&e.key==="F10"&&!e.repeat){e.preventDefault();assign(byId.get(+el.dataset.synthParam))}}}>
    {tab===1?<><div className="synth-envelope">
      <svg viewBox="0 0 100 42" preserveAspectRatio="none"><path d={env>=.5?`M0 40 L${(env-.5)*100} 6 H100`:`M0 6 H${100*env} L100 40`} fill="none" stroke="var(--c)" vectorEffect="non-scaling-stroke"/></svg>
      <output style={{left:env*100+"%",transform:env>.22?"translateX(calc(-100% - 12px))":"translateX(12px)"}}>{env>=.5?"ATTACK":"DECAY"}<br/>{Math.round(Math.abs(env-.5)*200)} ms</output>
      <input type="range" aria-label="Decay / Attack" min="0" max="1" step=".001" value={env} disabled={readOnly} onChange={e=>change(32,+e.target.value)}/></div>
      <div className="synth-global">{[0,1,2,34,37,36,35,32,33,51].map(i=>field(i))}</div></>:
    <div className="synth-columns"><div>{toggle(38,"ARPEGGIATOR")}
      <svg className="synth-wave arp-plot" viewBox="0 0 100 60" preserveAspectRatio="none" aria-label="Arpeggiator pattern" style={{opacity:off?.26:1}}>{Array.from({length:16},(_,j)=>{
        const k=selected(39),n=k===1?7-j%8:k===2?Math.min(j,15-j):k===3?Math.abs(7-j):k===4?(j*5+3)%8:j%8;
        return <path key={j} d={`M${j*6} ${54-n*6}h5`} stroke={off||n>0&&!val(40+n)?"#777":"var(--c)"} vectorEffect="non-scaling-stroke"/>})}</svg>
      {[39,5,6].map(i=>field(i,off,{type:"comboBox"}))}{bar(40,off)}
      <div className="synth-notes-row">NOTES<div className="synth-notes"><span>ROOT</span>{[41,42,43,44,45,46,47].map(i=><React.Fragment key={i}>{toggle(i,i-39)}</React.Fragment>)}</div></div>
      <div className="synth-rate">{bar(val(49)?50:48,off,"RATE")}{toggle(49,"SYNC",off)}</div>{bar(3)}</div>
    <div><div className="osc-heading">{toggle(9,"OSC 1")}<span>OSCILLATOR</span>{toggle(14,"OSC 2")}</div>
      <div className="osc-plots"><div style={{opacity:val(9)?1:.25}}>{graph(10,"#fa4866")}</div><svg viewBox="0 0 100 60" preserveAspectRatio="none" className="synth-wave" aria-label="Unison voices">{selected(19)>0&&Array.from({length:selected(20)+1},(_,i)=>{
        const x=50+(i-selected(20)/2)*(8+val(21)*12);return <path key={i} d={`M${x} 0V60`} stroke="#ddd" vectorEffect="non-scaling-stroke"/>})}</svg><div style={{opacity:val(14)?1:.25}}>{graph(15,"#8b72ff")}</div></div>
      <div className="osc-sources">{picker(10,!val(9))}<div className="unison-source">UNISON SOURCE<div>{["OSC1","OSC2"].map((s,j)=><button key={s} data-synth-param={19} disabled={readOnly} aria-pressed={!!(selected(19)&(1<<j))} onClick={()=>change(19,(selected(19)^(1<<j))/3)}>{s}</button>)}{mark(19)}</div></div>{picker(15,!val(14))}</div>
      <div className="osc-knobs">{[12,20,17,13,21,18,11,22,16].map(i=>field(i,[12,13,11].includes(i)?!val(9):[17,18,16].includes(i)?!val(14):!selected(19)))}</div></div>
    <div>{toggle(23,"FILTER")}<div className="filter-content" data-off={filterOff}><div className="filter-plot" aria-label="Filter response"
      onPointerDown={e=>{if(!readOnly&&!filterOff&&e.button===0){e.currentTarget.setPointerCapture(e.pointerId);moveFilter(e)}}} onPointerMove={moveFilter}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">{[1,10,100,1000,10000].flatMap(base=>Array.from({length:9},(_,j)=>base*(j+1))).filter(f=>f>=minHz&&f<=maxHz).map(f=>{
        const x=100*Math.log(f/minHz)/Math.log(maxHz/minHz);return <path key={f} d={`M${x} 0v100`} stroke="#323232" vectorEffect="non-scaling-stroke"/>})}
        <polyline points={Array.from({length:151},(_,j)=>j/1.5+","+response(j/150)).join(" ")} fill="none" stroke="#aaa" vectorEffect="non-scaling-stroke"/></svg>
      <i style={{left:cutoff*100+"%",top:response(cutoff)+"%"}}/></div>
      <div className="synth-slope">SLOPE (dB)<div className="synth-choices">{["6","12","18","24"].map((s,j)=>choice(24,s,j,4,filterOff))}{mark(24)}</div><Info p={byId.get(24)}/></div>
      <div className="filter-gains">{[25,27,28,29,30,31].map(i=>bar(i,filterOff))}</div></div></div></div>}</div></section>;
}
