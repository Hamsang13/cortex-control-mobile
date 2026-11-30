import React,{useRef,useState} from "react";
import {EqCurve} from "./IOSettings";
export default function ParametricPanel({block,scene,Parameter,menu,power,write,assign,readOnly}){
  const count=block.model===4000?8:3, [band,setBand]=useState(0),[point,setPoint]=useState(null);
  const params=new Map(block.params.map(p=>[p.index,p]));
  const value=i=>{const p=params.get(i);return p?.values[p.assigned?scene:0]??0;};
  const v=Object.fromEntries(block.params.map(p=>["eq."+p.index,value(p.index)]));
  const x=i=>Math.log((20+19980*value(5*i+1)**(1/.3))/20)/Math.log(1000);
  const coord=e=>{
    const r=e.currentTarget.parentElement.getBoundingClientRect(), clamp=n=>Math.min(1,Math.max(0,n));
    return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height),i:band};
  };
  const pending=useRef(false), lastWrite=useRef(-Infinity);
  const frequencyAt=x=>((20*1000**x-20)/19980)**.3;
  function sendPoint(i,{x,y}){
    lastWrite.current=performance.now();
    pending.current=true;
    const writes=[write(params.get(5*i+1),frequencyAt(x)),write(params.get(5*i),1-y)];
    Promise.allSettled(writes).then(()=>{pending.current=false;});
  }
  const active=value(5*band+4)>=.5;
  const field=(index,overrides={})=>{
    let p=params.get(index);if(!p)return null;
    if(point && point.i===band && (index===5*band || index===5*band+1)){
      const values=p.values.slice();
      values[p.assigned?scene:0]=index===5*band?1-point.y:frequencyAt(point.x);
      p={...p,values};
    }
    return <Parameter key={index} p={{...p,...overrides}} scene={scene} disabled={index!==count*5 && !active} readOnly={readOnly}
      commit={n=>write(p,n)} assign={()=>assign(p)}/>;
  };
  return <section className="panel peq-panel" style={{"--c":"#328dfa"}}><div className="panelhead">{menu}<span>Equalizer</span><b className="grow">{block.name}</b>{power}</div>
    <div className={block.bypass[scene]?"synth-body bypassed":"synth-body"}><div className="io-eq-graph">
      <EqCurve values={v} point={point} count={count} outputIndex={count*5}/>
      {[100,1000,10000].map(f=><small key={f} style={{left:(100*Math.log(f/20)/Math.log(1000))+"%"}}>{f>=1000?f/1000+"k":f}</small>)}
      {Array.from({length:count},(_,i)=><button key={i} aria-label={"Band "+(i+1)} aria-pressed={i===band} data-active={value(5*i+4)>=.5}
        style={{left:100*(point?.i===i?point.x:x(i))+"%",top:100*(point?.i===i?point.y:1-value(5*i))+"%"}}
        onClick={()=>setBand(i)} onPointerDown={e=>{setBand(i);if(!readOnly && value(5*i+4)>=.5)e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
          const next={...coord(e),i};setPoint(next);
          if(!pending.current && performance.now()-lastWrite.current>=120)sendPoint(i,next);}}
        onLostPointerCapture={()=>setPoint(null)} onPointerUp={e=>{
          if(!point || !e.currentTarget.hasPointerCapture(e.pointerId))return;
          sendPoint(i,coord(e));setPoint(null);
        }}>{i+1}</button>)}</div>
      <div className="params"><div className="peq-type">{field(5*band+3,{name:(band+1)+": TYPE",type:"comboBox",steps:5,options:["Peak","Hi pass","Lo pass","Hi shelf","Lo shelf"]})}<button className="peq-enable" disabled={readOnly} type="button" aria-label={(active?"Disable":"Enable")+" band "+(band+1)} onClick={()=>write(params.get(5*band+4),active?0:1)}>{active?"\u00d7":"+"}</button></div>
        {field(5*band,{name:(band+1)+": GAIN",min:-12,max:12,normalized:false})}{field(5*band+1,{name:(band+1)+": FREQUENCY"})}{field(5*band+2,{name:(band+1)+": Q"})}
        {field(count*5,{name:"OUTPUT"})}</div></div></section>;
}
