import React, {useEffect, useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";

const items = ["Virtual Device Presets", "Save Current Parameters as…", "Reset to Defaults",
  "Assign Expression Pedal", "Assign footswitch", "Change bypass to mute", "Copy Virtual Device"];

function PedalRange({param,disabled,write,reverse}) {
  const fields=["expressionMin","expressionMax"];
  const [draft,setDraft]=useState(null);
  const values=fields.map((field,i)=>draft?.field===field ? draft.value : Math.round((param[field]??i)*100));
  function commit(field,value) {
    setDraft(null);
    if(value!==Math.round((param[field]??(field==="expressionMin"?0:1))*100))write(field,value/100);
  }
  return <div className="pedal-range">
    <div className="pedal-endpoints"><output>Heel {values[0]}% ? Toe {values[1]}%</output><button type="button" disabled={disabled || values[0]===values[1]} onClick={reverse}>Reverse</button></div>
    <div className="pedal-track" style={{"--lo":Math.min(...values)+"%","--hi":Math.max(...values)+"%"}}>
      {fields.map((field,i)=><input key={field} type="range" aria-label={param.name+(i?" toe":" heel")}
        min="0" max="100" value={values[i]} disabled={disabled}
        onChange={e=>setDraft({field,value:e.target.valueAsNumber})}
        onPointerUp={e=>commit(field,e.currentTarget.valueAsNumber)}
        onPointerCancel={()=>setDraft(null)} onKeyUp={e=>commit(field,e.currentTarget.valueAsNumber)}
        onBlur={()=>{if(draft?.field===field)commit(field,draft.value)}}/>)}
    </div></div>;
}

export default function BlockMenu({block, blocks, disabled, action, query, copy, paste, onLooperReset, onExpression, color, menuRef}) {
  const [view, setView] = useState(null);
  const [loaded,setLoaded]=useState(null);
  const [names,setNames]=useState([]),[name,setName]=useState(""),[error,setError]=useState("");
  const dialogTitle=useRef(null);
  useEffect(()=>{if(view==="presets")dialogTitle.current?.focus();},[view]);
  const [factory,setFactory]=useState(true),[entry,setEntry]=useState(null),[operation,setOperation]=useState("");
  const looper=block.model===27000;
  const legacy=block.versions?.some(version=>version.id===block.model && version.legacy);
  const [layout,setLayout]=useState(null);
  const [working,setWorking]=useState(false);
  const [matchesPreset,setMatchesPreset]=useState(false);
  useEffect(()=>{
    if(view!=="menu")return;
    let active=true;
    setMatchesPreset(false);
    setLayout(null);
    if(looper)query("looper-layout").then(r=>{if(active)setLayout(r);}).catch(e=>{if(active)setError(e.message);});
    query("block-preset-match").then(r=>{if(active)setMatchesPreset(r.matches);}).catch(()=>{});
    return ()=>{active=false;};
  },[view,block.row,block.col,block.model]);
  async function selectItem(i){
    setError("");
    try {
      if(i===0){if(working)return;setView("menu");setWorking(true);const r=await query("block-presets");setNames(r.entries);setLoaded(r.loaded);setFactory(r.loaded?.id?r.loaded.factory:true);setEntry(null);setOperation("");setView("presets");}
      if(i===1){setName("");setView("save");}
      if(i===2){close();action("block-reset");}
      if(i===3){close();onExpression();}
      if(i===4)setView("stomp");
      if(i===5 && looper){
        setWorking(true);
        await query("looper-reset",{previous:layout.order});
        onLooperReset();close();
      }else if(i===5){close();action("mute-mode",{value:!block.muteBypass});}
      if(i===6){setWorking(true);copy((await query("block-copy")).clipboard);close();}
    }catch(e){setError(e.message);}
    finally{setWorking(false);}
  }
  React.useImperativeHandle(menuRef,()=>({openPresets:()=>selectItem(0)}));
  async function manage(kind){
    if(working || !entry)return;
    setWorking(true);setError("");
    try{
      const result=await query("block-"+kind,{id:entry.id,factory:entry.factory,name:name.trim()});
      setNames(result.entries);setEntry(null);setOperation("");
    }catch(e){setError(e.message);}
    finally{setWorking(false);}
  }
  async function save(e){
    e.preventDefault();if(!name.trim()||working)return;
    setWorking(true);
    try{await query("block-store",{name:name.trim()});close();}
    catch(e){setError(e.message);}
    finally{setWorking(false);}
  }
  const [position, setPosition] = useState({});
  const trigger = useRef(null), popup = useRef(null);
  function close() { setView(null); trigger.current?.focus(); }
  useEffect(() => {
    if (!view) return;
    const outside = e => {
      if (!popup.current?.contains(e.target) && !trigger.current?.contains(e.target)) setView(null);
    };
    const escape = e => { if (e.key === "Escape") close(); };
    const resized = () => setView(null);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", resized);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", resized);
    };
  }, [view]);
  function open() {
    if (view) return close();
    setError("");setView("menu");
  }
  useLayoutEffect(()=>{
    if (!view || view==="presets") return;
    const box=trigger.current.getBoundingClientRect(), menu=popup.current;
    const above=box.top-4, below=innerHeight-box.bottom-4;
    const up=above>=menu.scrollHeight || above>below;
    setPosition({left:Math.max(4,Math.min(box.left,innerWidth-menu.offsetWidth-4)),
      maxHeight:Math.max(40,up?above:below),...(up?{bottom:innerHeight-box.top}:{top:box.bottom})});
  },[view,block.versions?.length]);
  return <><button ref={trigger} aria-label="Virtual device menu" aria-expanded={!!view} onClick={open}>⋮</button>
    {view && createPortal(<div ref={popup} className={view==="presets"?"virtual-preset-backdrop":"device-menu device-menu-"+view} style={view==="expression"||view==="presets"?{}:position} onPointerDown={e=>{if(view==="presets" && e.target===e.currentTarget)close();}}>
      {error && view!=="presets" && <div role="alert">{error}</div>}
      {view==="menu" && <>{items.map((name,i)=><React.Fragment key={name}>
        {i===2 && block.versions?.map(v=><button key={v.id} aria-pressed={v.id===block.model}
          disabled={disabled||working||v.id===block.model} onClick={()=>{close();action("model-version",{model:v.id});}}>
          {v.name}{v.legacy?" (Legacy)":""}</button>)}
        <button className={i===6?"device-menu-divider":undefined} disabled={disabled||working||(i===1 && (legacy || matchesPreset))||(i===5 && (looper?!layout?.canReset:block.muteIndex==null))}
        onClick={()=>selectItem(i)}>{i===5 && looper?"Reset Looper X actions":i===5 && block.muteBypass?"Change mute to bypass":name}</button></React.Fragment>)}
        {<button disabled={disabled||!paste} onClick={()=>{close();paste();}}>Paste Virtual Device</button>}</>}
      {view==="presets" && <section className="virtual-preset-dialog" role="dialog" aria-modal="true" aria-label="Virtual Device Presets" style={{"--c":color}} onKeyDown={e=>{
          if(e.key!=="Tab")return;
          const buttons=[...e.currentTarget.querySelectorAll("button:not(:disabled), input")];
          if(e.shiftKey && document.activeElement===buttons[0]){e.preventDefault();buttons.at(-1)?.focus();}
          if(!e.shiftKey && document.activeElement===buttons.at(-1)){e.preventDefault();buttons[0]?.focus();}
        }}>
        <div className="virtual-preset-title"><span>{block.category} <b>{block.name}</b></span><button ref={dialogTitle} aria-label="Close virtual presets" onClick={close}>×</button></div>
        <nav aria-label="Virtual device preset groups"><small>VIRTUAL DEVICE PRESETS</small>
          {[true,false].map(f=><button key={String(f)} aria-pressed={factory===f} onClick={()=>{setFactory(f);setEntry(null);setOperation("");setError("");}}>{f?"Factory Presets":"User Presets"}</button>)}
        </nav><div className="virtual-preset-list"><small>{factory?"FACTORY PRESETS":"USER PRESETS"}</small>
          {error && <div role="alert">{error}</div>}
          {names.filter(n=>n.factory===factory).sort((a,b)=>Number(b.id==="SpecialFactoryModelPresetID")-Number(a.id==="SpecialFactoryModelPresetID") || a.name.localeCompare(b.name)).map(n=><div className="virtual-preset-row" key={n.id}>
            <button aria-pressed={loaded?.id===n.id && loaded?.factory===factory} disabled={working} onClick={()=>{close();action("block-load",{id:n.id,factory})}}>{n.name}</button>
            {n.default && <small>DEFAULT</small>}
            <button aria-label={"Options for "+n.name} aria-expanded={entry?.id===n.id} onClick={()=>{setEntry(entry?.id===n.id?null:n);setName(n.name);setOperation("");setError("");}}>⋮</button>
            {entry?.id===n.id && <div className="virtual-preset-actions">
              {operation==="rename"?<form onSubmit={e=>{e.preventDefault();manage("rename")}}>
                <input aria-label="Preset name" autoFocus maxLength={24} value={name} onChange={e=>setName(e.target.value)}/>
                <button disabled={working||!name.trim()}>Save</button><button type="button" onClick={()=>setOperation("")}>Cancel</button></form>:
               operation==="delete"?<><span>Delete {n.name}?</span><button disabled={working} onClick={()=>manage("delete")}>Delete</button><button onClick={()=>setOperation("")}>Cancel</button></>:
               <><button disabled={working||n.default} onClick={()=>manage("default")}>Set as Default</button>
                 {!factory && <><button onClick={()=>setOperation("rename")}>Rename</button><button onClick={()=>setOperation("delete")}>Delete</button></>}</>}
            </div>}
          </div>)}
        </div></section>}
      {view==="save" && <form onSubmit={save}><label>Preset name<input autoFocus maxLength={24} value={name} onChange={e=>setName(e.target.value)}/></label>
        <button type="submit" disabled={!name.trim()||working}>Save</button><button type="button" onClick={close}>Cancel</button></form>}
      {view==="stomp" && <>{block.secondaryFunction && <strong>BYPASS</strong>}<div className="switch-bank">{Array.from("ABCDEFGH",(s,i)=>
        <button key={s} disabled={disabled || block.secondaryStomp===i} aria-pressed={block.stomp===i}
          onClick={()=>action("stomp",{switch:block.stomp===i?-1:i})}>{s}</button>)}</div>
        {block.secondaryFunction && <><strong>{block.secondaryFunction}</strong><div className="switch-bank">
          {Array.from("ABCDEFGH",(letter,i)=><button key={letter} disabled={disabled || block.stomp===i}
            aria-pressed={block.secondaryStomp===i} onClick={()=>action("stomp",{secondary:true,switch:block.secondaryStomp===i?-1:i})}>{letter}</button>)}
        </div></>}
        {["Latching","Momentary"].map((name,i)=><button key={name}
          disabled={disabled || (looper && i===1) || block.stomp==null || blocks.filter(b=>b.stomp===block.stomp).length!==1}
          aria-pressed={block.stomp!=null && !!block.momentary===!!i} onClick={()=>action("momentary",{value:!!i})}>{name}</button>)}</>}

    </div>,document.body)}</>;
}

export function ExpressionPanel({block,action,pedal,setPedal,disabled,close}) {
  const bypass = block.expressionBypass ?? {pedal:0,mode:0,delay:0,invert:false,latch:false};
  const setBypass = changes => action("expression-bypass",changes);
  const media="(max-width:599px), (max-height:500px) and (max-width:1000px) and (pointer:coarse)";
  const [mobile,setMobile]=useState(()=>matchMedia(media).matches);
  const modal=useRef(null);
  useEffect(()=>{
    const query=matchMedia(media), update=()=>setMobile(query.matches);
    query.addEventListener("change",update);
    return ()=>query.removeEventListener("change",update);
  },[]);
  useLayoutEffect(()=>{
    const node=modal.current;
    if(!mobile || !node)return;
    node.showModal();
    return ()=>node.close();
  },[mobile]);
  const content=<><div className="pedal-title"><strong>ASSIGN EXPRESSION PEDAL</strong><button aria-label="Close" onClick={close}>&times;</button></div>
        {[1,2].map(n=><React.Fragment key={n}><button aria-expanded={pedal===n} className="pedal-group" onClick={()=>setPedal(pedal===n?0:n)}><svg aria-hidden="true" width="15" height="21" viewBox="0 0 18 24" fill="none" stroke="currentColor"><path d="m4 2 10 2-2 17H2z M2 22h14 M6 6l5 1 M5 9l6 1 M5 12l5 1"/></svg>Expression Pedal {n} (X{n})</button>
          {pedal===n && <><b>{block.name}</b><label><input type="checkbox" checked={bypass.pedal===n} disabled={disabled}
            onChange={()=>setBypass({pedal:bypass.pedal===n?0:n})}/>BYPASS</label>
            {bypass.pedal===n && <div><label>Switch on…<select value={bypass.mode} disabled={disabled}
              onChange={e=>setBypass({mode:Number(e.target.value)})}>{["Stop","Switch","Heel-Toe"].map((name,i)=>
                <option key={name} value={i}>{name}</option>)}</select></label>
              <label><input type="checkbox" checked={bypass.invert} disabled={disabled} onChange={e=>setBypass({invert:e.target.checked})}/>Invert</label>
              <label>Switch delay<input type="number" key={bypass.delay} defaultValue={bypass.delay} min="0" max="5000" disabled={disabled}
                onBlur={e=>{if(e.target.value!=="" && e.target.validity.valid && e.target.valueAsNumber!==bypass.delay)setBypass({delay:e.target.valueAsNumber})}}/>ms</label>
              <label><input type="checkbox" checked={bypass.latch} disabled={disabled || bypass.mode!==1}
                onChange={e=>setBypass({latch:e.target.checked})}/>Latch Emulation</label></div>}
            {block.params.filter(p=>!p.textOptions && p.type!=="grMeter" && p.expressionAllowed!==false && p.expression===n).map(p=>{
            return <div className="pedal-parameter" key={p.index}><span>{p.name}</span><button aria-label={"Remove "+p.name+" assignment"} disabled={disabled} onClick={()=>action("expression",{index:p.index,pedal:0})}>&times;</button>
              {!!p.expression && <><button className="pedal-id" aria-label={p.name+" pedal X"+p.expression} disabled={disabled}
                onClick={()=>action("expression",{index:p.index,pedal:3-p.expression})}>X{p.expression}</button>
                <PedalRange param={p} disabled={disabled} reverse={()=>action("expression",{index:p.index,pedal:p.expression,expressionMin:p.expressionMax??1,expressionMax:p.expressionMin??0})} write={(field,value)=>action("expression",{index:p.index,pedal:p.expression,[field]:value})}/></>}</div>;
          })}<select aria-label={"Assign parameter to X"+n} value="" disabled={disabled} onChange={e=>action("expression",{index:Number(e.target.value),pedal:n})}><option value="" disabled>Assign parameter&hellip;</option>{block.params.filter(p=>!p.textOptions && p.type!=="grMeter" && p.expressionAllowed!==false && p.expression!==n).map(p=><option key={p.index} value={p.index}>{p.name}</option>)}</select></>}</React.Fragment>)}
<footer className="pedal-footer"><p>{mobile?"Choose a pedal and a parameter to assign.":"Use the checkbox beside a parameter to assign it. Select X1 or X2 to switch pedals."}</p><button className="pedal-done" onClick={close}>DONE</button></footer></>;
  return mobile ? <dialog ref={modal} className="pedal-assign-panel pedal-modal" aria-label="Assign Expression Pedal"
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{
      if(e.target!==e.currentTarget)return;
      const box=e.currentTarget.getBoundingClientRect();
      if(e.clientX<box.left || e.clientX>box.right || e.clientY<box.top || e.clientY>box.bottom)close();
    }}>{content}</dialog> : <aside className="pedal-assign-panel" aria-label="Assign Expression Pedal">{content}</aside>;
}
