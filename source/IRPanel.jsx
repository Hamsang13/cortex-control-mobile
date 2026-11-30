import React,{useEffect,useState} from "react";

export default function IRPanel({block,scene,Parameter,menu,power,readOnly,write,assign,select,load}){
  const [page,setPage]=useState(0),[slot,setSlot]=useState(0),[browser,setBrowser]=useState(false);
  const [group,setGroup]=useState("library"),[query,setQuery]=useState(""),[choice,setChoice]=useState(null);
  const [entries,setEntries]=useState(null),[error,setError]=useState("");
  const [sort,setSort]=useState("name"),[ascending,setAscending]=useState(true);
  const slots=block.irSlots,params=new Map(block.params.map(p=>[p.index,p]));
  useEffect(()=>{
    if(!browser)return;
    let current=true;
    setEntries(null);setError("");
    load(group).then(result=>{if(current)setEntries(result.entries);})
      .catch(err=>{if(current)setError(String(err.message||err));});
    return ()=>{current=false;};
  },[browser,group,load]);
  function picker(i){
    setSlot(i);setChoice(slots[i]);setQuery("");setBrowser(true);
  }
  const [stepping,setStepping]=useState(false);
  async function step(i,delta){
    if(stepping || readOnly)return;
    setSlot(i);
    setStepping(true);setError("");
    try{
      const result=await load("library");
      const files=result.entries.slice().sort((a,b)=>a.name.localeCompare(b.name));
      if(!files.length)return;
      const current=files.findIndex(e=>e.key===slots[i].key);
      const next=current<0?(delta>0?0:files.length-1):Math.max(0,Math.min(files.length-1,current+delta));
      if(current!==next)await select(i,files[next]);
    }catch(err){setError(String(err.message||err));}
    finally{setStepping(false);}
  }
  function field(index){
    const p=params.get(index);
    return p && <Parameter key={index} p={p} scene={scene} readOnly={readOnly}
      commit={n=>write(p,n)} assign={()=>assign(p)}/>;
  }
  function toggle(i,index,label,symbol){
    const p=params.get(index);if(!p)return null;
    const on=p.values[p.assigned?scene:0]>=.5;
    return <button aria-label={label+" IR "+(i+1)} aria-pressed={on} disabled={readOnly||!slots[i].key}
      onClick={()=>{setSlot(i);write(p,on?0:1);}}>{symbol}</button>;
  }
  return <section className="panel ir-panel"><div className="panelhead">{menu}<span>IR Loader</span><b className="grow">{block.name}</b>
    {params.has(16)||params.has(21)?[0,1].map(i=><button key={i} aria-pressed={page===i} onClick={()=>{setPage(i);setBrowser(false);}}>{i+1}</button>):null}{power}</div>
    {browser&&<div className="ir-browser" onKeyDown={e=>{if(e.key==="Escape")setBrowser(false);}}><div className="ir-search"><input aria-label="Search IRs" placeholder="Search" value={query} onChange={e=>setQuery(e.target.value)}/>
      <button onClick={()=>setBrowser(false)}>Cancel</button><button disabled={readOnly||!choice?.key||!entries} onClick={()=>{select(slot,choice);setBrowser(false);}}>Done</button></div>
      <nav className="ir-folders">{Object.entries({favorites:"Favorites",recent:"Recent",library:"IRs Library",user:"My IRs"}).map(([id,label])=><button key={id} aria-pressed={group===id} onClick={()=>{setGroup(id);setChoice(null);}}>{label}</button>)}</nav>
      <div className="ir-sort"><select aria-label="Sort by" value={sort} onChange={e=>setSort(e.target.value)}><option value="name">Name</option><option value="date">Date</option></select>
        <button aria-label="Reverse sort order" onClick={()=>setAscending(!ascending)}>{ascending?"\u2191":"\u2193"}</button></div>
      <div className="ir-files">{error||(!entries?"Loading…":entries.filter(e=>e.name.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>(ascending?1:-1)*(sort==="name"?a.name.localeCompare(b.name):a.timestamp-b.timestamp)).map(e=><button key={e.key} aria-pressed={choice?.key===e.key} onClick={()=>setChoice(e)}>{e.name}<time aria-hidden="true">{e.timestamp?new Date(e.timestamp).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"}):e.date}</time></button>))}</div></div>}
    {!browser&&error&&<output role="alert">{error}</output>}<div className={block.bypass[scene]?"ir-body bypassed":"ir-body"}>{page===0?<><div className="ir-slots">{slots.map((s,i)=><div key={i} className={slot===i?"focused":""}>
      <header><button aria-pressed={slot===i} onClick={()=>setSlot(i)}>IMPULSE RESPONSE {i+1}</button>
        {s.key&&<button disabled={readOnly} onClick={()=>select(i,{key:"",name:""})}>CLEAR</button>}
        {toggle(i,8*i+1,"Invert polarity","Ø")}{toggle(i,8*i,"Mute","⏻")}</header>
      <div className="ir-file-row"><button className="ir-file" disabled={readOnly||(i===1&&!slots[0].key&&!s.key)} onClick={()=>picker(i)}>{s.name||"Choose IR file"}</button><div>{[-1,1].map(delta=><button key={delta} aria-label={(delta<0?"Previous":"Next")+" IR "+(i+1)}
        disabled={stepping||readOnly||(i===1&&!slots[0].key&&!s.key)} onClick={()=>step(i,delta)}>{delta<0?"\u2303":"\u2304"}</button>)}</div></div></div>)}</div>
      <div className="ir-fields">{[3,4,5,6,7].map(i=>field(8*slot+i))}</div></>:<div className="ir-fields">{[16,17,18,19,20,21].map(field)}</div>}</div></section>;
}
