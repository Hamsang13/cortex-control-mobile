import React, {useEffect, useLayoutEffect, useRef, useState} from "react";

import {useMeterFrame, inputReadings, meterReading, MeterTrack, outputReadings} from "./SignalTrack";



function branch(x, edge, y) {
  if (x === edge) return `M${x} ${y}v100`;
  const dir = Math.sign(edge - x);
  return `M${x} ${y}v40q0 10 ${10*dir} 10H${edge-10*dir}q${10*dir} 0 ${10*dir} 10v40`;
}

export function displayedInput(lanes,row) {
  const input=lanes[row].input;
  if (input || row<2) return input;
  const routed=lanes.slice(0,2).some(lane=>lane.output===18 || lane.output===16+(row-2));
  return routed ? 7 : input;
}

export function portLabel(name) {
  if (!name || name === "EMPTY") return "+";
  const names = {MULTIPLE:"Multi Out", PREV_ROW:"Prev. row", NEXT_ROW_3_4:"Row 3/4",
    NEXT_ROW_3:"Row 3", NEXT_ROW_4:"Row 4"};
  if (names[name]) return names[name];
  const [type,...numbers] = String(name).split("_");
  return [({INPUT:"In",OUTPUT:"Out",OUT:"Out",RETURN:"Return",SEND:"Send"})[type] || type,
    numbers.join("/")].filter(Boolean).join(" ");
}

export function Port({side, row, value, name, branched, indicator, open, selected}) {
  const meterFrame = useMeterFrame();
  const reduction = meterFrame.gates?.[row];
  const label = portLabel(name ?? (value || "EMPTY"));
  const readings = (side === "input" ? inputReadings : outputReadings)(value, meterFrame);
  return <button className={"port port-"+side} aria-label={`${row+1}행 ${side==="input"?"입력":"출력"} · ${label}`}
    aria-pressed={selected} disabled={branched} onClick={open}>
    {indicator && side==="input" && <i className="port-status" role="meter" aria-label="Gate gain reduction" aria-valuemin={0} aria-valuemax={40} aria-valuenow={reduction==null?undefined:(1-reduction)*40}><i style={{width:(reduction==null?0:(1-reduction)*100)+"%"}}/></i>}
    {label.split(" ").map((part,i)=><span key={i}>{part}</span>)}
    {side==="output" && indicator ? <span className="port-signal port-signal-muted" role="img" aria-label="Mute On" title="MUTE"/> :
      readings.length > 0 && <span className="port-signal" title={label}>
        <MeterTrack reading={meterReading(...readings)}/>
      </span>}
  </button>;
}

export function GridRouting({state,disabled,commit,open,selection,pair,singleRow=null}) {
  const [drag,setDrag] = useState(null);
  const pointer = useRef(null);
  const wire = useRef(null);
  const [layout,setLayout]=useState({width:470,port:48});
  useLayoutEffect(()=>{
    const board=wire.current.closest(".board");
    const measure=()=>setLayout({width:board.clientWidth,port:parseFloat(getComputedStyle(board).getPropertyValue("--port-width"))});
    measure();
    const observer=new ResizeObserver(measure);observer.observe(board);
    return ()=>observer.disconnect();
  },[]);
  const {width,port}=layout, step=(width-2*port)/8;
  const gapX=gap=>port+gap*step;
  const first = singleRow ?? pair ?? 0, count = singleRow!=null ? 1 : pair == null ? 4 : 2;
  useEffect(()=>{
    const board=wire.current.closest(".board");
    let hold=null, suppress=false;
    function cancel(){clearTimeout(hold?.timer);hold=null}
    function start(e){
      cancel();suppress=false;
      if(!e.isPrimary || e.button!==0 || e.target.closest(".port,.tile,.del,.route-node"))return;
      const path=document.elementsFromPoint(e.clientX,e.clientY)
        .find(node=>node.hasAttribute("data-wire-row") && wire.current.contains(node));
      if (!path) return;
      const lane=Number(path.dataset.wireRow);
      const row=lane & ~1, part=path.dataset.part || "start";
      hold={id:e.pointerId,x:e.clientX,y:e.clientY,timer:setTimeout(()=>{
        suppress=true;open(row,part);
      },550)};
    }
    function move(e){if(hold?.id===e.pointerId && Math.hypot(hold.x-e.clientX,hold.y-e.clientY)>7)cancel()}
    function click(e){if(suppress){suppress=false;e.preventDefault();e.stopPropagation()}}
    function context(e){if(hold || suppress)e.preventDefault()}
    board.addEventListener("pointerdown",start,true);
    board.addEventListener("pointermove",move,true);
    board.addEventListener("pointerleave",cancel);
    window.addEventListener("pointerup",cancel,true);
    window.addEventListener("pointercancel",cancel,true);
    board.addEventListener("click",click,true);
    board.addEventListener("contextmenu",context);
    return ()=>{cancel();board.removeEventListener("pointerdown",start,true);
      board.removeEventListener("pointermove",move,true);board.removeEventListener("pointerleave",cancel);
      window.removeEventListener("pointerup",cancel,true);window.removeEventListener("pointercancel",cancel,true);
      board.removeEventListener("click",click,true);board.removeEventListener("contextmenu",context)};
  },[open,first,count]);
  function points(row) {
    return (drag?.row===row ? drag : state.splits.find(s=>s.row===row)) ||
      {row,start:-1,end:-1};
  }
  function move(e) {
    const g = pointer.current;
    if (!g || g.id!==e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX-g.x,e.clientY-g.y)<5) return;
    g.moved=true;
    const bounds=e.currentTarget.closest(".board").getBoundingClientRect();
    const y=(e.clientY-bounds.top)/bounds.height*count+first;
    const x=(e.clientX-bounds.left)/bounds.width*width;
    const gap=Math.round((x-port)/step);
    const split=g.part==="start";
    const parked=y>=g.row+1 && (split ? x<gapX(.7) : x>gapX(7.3));
    const valid=y>=g.row && y<=g.row+1 && x>=port/3 && x<=width-port/3;
    const v=parked ? -1 : split ? gap : gap-1;
    g.candidate=null;
    if ((parked || valid) && (parked || (v>=0 && v<=7))) {
      const candidate={...g.original,[g.part]:v};
      if(candidate.start<0 || candidate.end<0 || candidate.start<=candidate.end)
        g.candidate=candidate;
    }
    setDrag(g.candidate || {...g.original});
  }
  function finish(e,cancel=false) {
    const g=pointer.current;
    if(!g || g.id!==e.pointerId)return;
    pointer.current=null;setDrag(null);
    if(cancel)return;
    if(!g.moved)open(g.row,g.part);
    else if(g.candidate && g.candidate[g.part]!==g.original[g.part]){open(g.row,g.part);commit(g.candidate);}
  }
  return <>
    <svg ref={wire} className="wires" viewBox={`0 ${first*100} ${width} ${count*100}`} preserveAspectRatio="none" >
      {state.lanes.map((lane,row)=>{
        if (row<first || row>=first+count) return null;
        const y=row*100+50, lower=row%2===1;
        const p=points(lower?row-1:row);
        const left=lower && p.start>=0 ? gapX(0) : port/2;
        const right=lower && p.end>=0 ? gapX(8) : width-port/2;
        const hasLine=Boolean(displayedInput(state.lanes,row) || lane.output || p.start>=0 || p.end>=0 || state.blocks.some(b=>b.row===row));
        const branches=lower?[]:["start","end"].flatMap((part,i)=>p[part]<0?[]:[
          {part,path:branch(gapX(p[part]+i),gapX(i*8),y)}
        ]);
        const straight=hasLine?`M${left} ${y}H${right}`:"";
        return <g key={row} fill="none" stroke="#bdbdbd" strokeWidth="1.6">
          {(hasLine || branches.length>0) && <path d={[straight,...branches.map(b=>b.path)].join(" ")} vectorEffect="non-scaling-stroke"/>}
          {hasLine && <path data-wire-row={row} className="wire-hit" stroke="transparent" strokeWidth="18"
            tabIndex={0} role="button" aria-label={`${row+1}행 배선 편집`}
            onKeyDown={e=>{if(["Enter"," "].includes(e.key)){e.preventDefault();open(row & ~1,"start")}}}
            d={straight}/>}
          {drag?.row===row && Array.from({length:9},(_,gap)=><circle key={gap} cx={gapX(gap)} cy={y} r="3.8" fill="#151515" stroke="white"/>)}
          {branches.map(({part,path})=><path data-wire-row={row} className="wire-branch" stroke="transparent"
            strokeWidth="12" data-part={part} key={part} d={path} vectorEffect="non-scaling-stroke"/>)}
        </g>;
      })}
    </svg>
    {[0,2].filter(row=>selection?.row===row && ["start","end"].includes(selection.part)).map(row=>{
      const p=points(row);
      return ["start","end"].map((part,i)=>{
        const parked=p[part]<0, x=parked?(i?width-port:port):gapX(p[part]+i);
        const y=(row-first+(parked?1:0)+.5)*100/count;
        return <button key={row+part} className={"route-node "+part+(parked?" parked":"")}
          style={{left:x/width*100+"%",top:y+"%"}} aria-label={`${i?"Mixer":"Splitter"} ${row+1}/${row+2}`}
          onKeyDown={e=>{if(e.key==="Escape"){pointer.current=null;setDrag(null)}}}
          onClick={e=>{if(e.detail===0)open(row,part)}}
          onPointerDown={e=>{
            if(!e.isPrimary || e.button!==0)return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pointer.current={id:e.pointerId,x:e.clientX,y:e.clientY,part,row,original:{...p}};
          }}
          onPointerMove={disabled?undefined:move} onPointerUp={finish}
          onPointerCancel={e=>finish(e,true)} onLostPointerCapture={e=>finish(e,true)}>
          {i?"M":"S"}
        </button>;
      });
    })}
  </>;
}
