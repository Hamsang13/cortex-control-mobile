import React,{useEffect,useRef,useState} from "react";
import {SceneMark} from "./ChoiceParameter";

const bandName=/^\d+(?:\.\d+)?\s*(?:k\d*)?hz$/i;
export function isGraphicEQ(block){
  return block?.category==="Equalizer" && block.params.filter(p=>bandName.test(p.name)).length===9;
}
function GraphicBand({p,value,change,assign,scene,disabled,number}){
  const gesture=useRef(null);
  useEffect(()=>()=>clearTimeout(gesture.current?.timer),[]);
  const db=p.min+(p.max-p.min)*value;
  return <div className="geq-band"><output>{db.toFixed(1)} dB</output>
    <button type="button" role="slider" aria-label={p.name} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={+db.toFixed(1)} disabled={disabled}
      onContextMenu={e=>e.preventDefault()}
      onPointerDown={e=>{
        if(!e.isPrimary || e.button!==0)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const g={y:e.clientY,base:value,id:e.pointerId,travel:e.currentTarget.clientHeight,last:0};
        gesture.current=g;g.timer=setTimeout(()=>{g.held=true;assign();},550);
      }}
      onPointerMove={e=>{
        const g=gesture.current;if(!g || g.id!==e.pointerId || g.held)return;
        const delta=g.y-e.clientY;if(!g.moved && Math.abs(delta)<3)return;
        clearTimeout(g.timer);g.moved=true;
        const steps=(p.increments || 241)-1;
        g.value=Math.round(Math.min(1,Math.max(0,g.base+delta/g.travel))*steps)/steps;
        const send=performance.now()-g.last>=120;if(send)g.last=performance.now();
        change(g.value,send);
      }}
      onPointerUp={()=>{const g=gesture.current;if(g?.moved)change(g.value,true);}}
      onLostPointerCapture={()=>{clearTimeout(gesture.current?.timer);gesture.current=null;}}
      onKeyDown={e=>{
        if(e.key==="Enter"){if(!e.repeat)assign();return;}
        if(!["ArrowUp","ArrowDown","Home","End"].includes(e.key))return;
        e.preventDefault();change(e.key==="Home"?0:e.key==="End"?1:Math.min(1,Math.max(0,value+(e.key==="ArrowUp"?1:-1)/((p.increments||241)-1))),true);
      }}><i style={{bottom:100*value+"%"}}>{number}</i></button>
    <small>{p.name}</small>{p.assigned&&<SceneMark scene={scene}/>}</div>;
}
export default function GraphicPanel({block,scene,Parameter,menu,power,write,assign,readOnly}){
  const bands=block.params.filter(p=>bandName.test(p.name)).sort((a,b)=>a.index-b.index);
  const [draft,setDraft]=useState({}), generation=useRef({});
  const value=p=>draft[p.index]??p.values[p.assigned?scene:0]??.5;
  function change(p,v,send){
    const i=p.index,g=(generation.current[i]??0)+1;generation.current[i]=g;
    setDraft(old=>({...old,[i]:v}));
    if(send)Promise.resolve(write(p,v)).finally(()=>{
      if(generation.current[i]===g)setDraft(old=>{const next={...old};delete next[i];return next;});
    });
  }
  const pts=bands.map((p,i)=>[(i+.5)*10,100*(1-value(p))]);
  const curve=pts.reduce((path,[x,y],i)=>i?path+" C"+(x-5)+" "+pts[i-1][1]+" "+(x-5)+" "+y+" "+x+" "+y:"M"+x+" "+y,"");
  function reset(){
    for(const p of block.params){
      if(p.defaultNormalized!=null && Math.abs(value(p)-p.defaultNormalized)>.00001)write(p,p.defaultNormalized);
    }
  }
  return <section className="panel graphic-panel" style={{"--c":"#168af0"}}><div className="panelhead">{menu}<span>Equalizer</span><b className="grow">{block.name}</b><button disabled={readOnly} onClick={reset}>RESET</button>{power}</div>
    <div className={"geq-body"+(block.bypass[scene]?" bypassed":"")}><div className="geq-bands">
      <svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 90 100"><path d={curve} fill="none" stroke="white" vectorEffect="non-scaling-stroke"/></svg>
      {bands.map((p,i)=><GraphicBand key={p.index} p={p} number={i+1} value={value(p)} change={(v,send)=>change(p,v,send)} assign={()=>assign(p)} disabled={readOnly} scene={scene}/>)}</div>
      <div className="geq-side">{block.params.filter(p=>!bandName.test(p.name)).map(p=><Parameter key={p.index} p={p} scene={scene} readOnly={readOnly} commit={v=>write(p,v)} assign={()=>assign(p)}/>)}</div></div></section>;
}
