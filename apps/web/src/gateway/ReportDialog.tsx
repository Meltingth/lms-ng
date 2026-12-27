import {useEffect,useRef,useState} from 'react';
import {channels} from './observations';
import {
  batchSize,csv,day,defaultQuery,eventNames,floors,kindNames,liftNames,pageSize,reportUrl,stateNames,timingNames,
  type EventRow,type Query,type Results,type sessionReport,
} from './reports';
import './report.css';

const paths={
  close:'M6 6l12 12M18 6 6 18',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  prev:'m15 5-7 7 7 7',next:'m9 5 7 7-7 7',
  file:'M5 3h10l4 4v14H5zM14 3v6h5M9 13h6M9 17h4',
  stop:'M5 4h14v16H5zM12 4v16M10 2h4',
  warning:'m12 3 10 17H2zM12 9v4m0 3v.1',
};
function Mark({name}:{name:keyof typeof paths}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
const months='ม.ค. ก.พ. มี.ค. เม.ย. พ.ค. มิ.ย. ก.ค. ส.ค. ก.ย. ต.ค. พ.ย. ธ.ค.'.split(' ');
const date=(s:string)=>Number(s.slice(8,10))+' '+months[Number(s.slice(5,7))-1]+' '+s.slice(0,4);
const label=(s:string)=>date(s)+' '+s.slice(11);
const clock=(v:string,ref:string)=>v.slice(0,10)===ref.slice(0,10)?v.slice(11):label(v);
const num=(n:number)=>n.toLocaleString('en-US');
type History=ReturnType<typeof sessionReport>|null;
async function read(history:History,q:Query,signal:AbortSignal) {
  if(history) return history.read(q);
  const res=await fetch(reportUrl(q),{cache:'no-store',credentials:'omit',redirect:'error',signal});
  if(!res.ok) throw new Error('Report unavailable');
  const data:Results=await res.json();
  if(!data || ![30,90].includes(data.days??0) || !Array.isArray(data.rows) || !Array.isArray(data.counts) ||
    !Number.isSafeInteger(data.total) || data.total<0 || !Number.isSafeInteger(data.through) ||
    (q.through && q.through!==data.through) || data.rows.length>(q.batch?batchSize:pageSize)) throw new Error('Invalid result');
  return data;
}
function RecordLine({r}:{r:EventRow}){
  const observed=r.kind!=='stop';
  return <tr data-kind={r.kind}>
    <td><time dateTime={r.at.replace(' ','T')+'+07:00'}>{r.at.slice(11)}</time><small>{date(r.at)}</small></td>
    <td><b>{liftNames[r.lift]}</b></td>
    <td><span className="r-tag"><Mark name={observed?'warning':'stop'}/>{eventNames[r.kind]}</span></td>
    <td><b>{r.floor??'—'}</b></td>
    <td>{timingNames[r.timing]}{observed && r.first!==r.at && <small>พบครั้งแรก {clock(r.first,r.at)}</small>}</td>
    <td>{observed?<>{stateNames[r.state]}<small>{r.end?'เมื่อ '+clock(r.end,r.at):'พบล่าสุด '+clock(r.last,r.at)}</small></>:
      <span className="r-muted">{r.timing==='by'?'อาจจอดก่อนเวลาที่ระบุ':'ตามเวลาที่ได้รับ'}</span>}</td>
  </tr>;
}
function Overview({data}:{data:Results}){
  return <div className="r-overview">
    <div><strong>{num(data.total)}</strong>รายการ</div>
    <div><strong>{num(data.stops)}</strong>จุดจอด</div>
    <div><strong>{num(data.total-data.stops)}</strong>ต้องตรวจสอบ</div>
    <div className="r-cars" aria-label="จำนวนรายการแยกลิฟต์">{channels.map(id=>
      <span key={id} aria-label={liftNames[id]+' '+(id===4?'ปิด':num(data.counts[id]))}>
        {liftNames[id].slice(3)} <b>{id===4?'ปิด':num(data.counts[id])}</b></span>)}</div>
  </div>;
}

export function ReportDialog({history,close,notices}:{history:History;close:()=>void;notices?:React.ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const table=useRef<HTMLDivElement>(null);
  const download=useRef<AbortController|null>(null);
  const [draft,setDraft]=useState(()=>defaultQuery(Date.now()));
  const [query,setQuery]=useState(draft);
  const [data,setData]=useState<Results|null>(null);
  const [error,setError]=useState('');
  const [exporting,setExporting]=useState(false);
  const [savedRows,setSavedRows]=useState(0);
  const [exportError,setExportError]=useState(false);
  const valid=draft.from && draft.to && draft.from<=draft.to;
  const changed=(Object.keys(draft) as (keyof Query)[]).some(k=>k!=='page' && k!=='through' && draft[k]!==query[k]);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{download.current?.abort();if(el.open) el.close()};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    let active=true;
    const timer=window.setTimeout(()=>controller.abort(),10000);
    setData(null);setError('');setExportError(false);
    read(history,query,controller.signal).then(result=>{
      if(active){setData(result);if(table.current)table.current.scrollTop=0}
    }).catch(()=>{if(active)setError('อ่านประวัติไม่ได้ โปรดค้นหาอีกครั้ง')}).finally(()=>window.clearTimeout(timer));
    return ()=>{active=false;controller.abort();window.clearTimeout(timer)};
  },[history,query]);
  function search(next:Query) {
    if(!next.from || !next.to || next.from>next.to) {
      setError('กรุณาเลือกวันที่เริ่มต้นและวันที่สิ้นสุดตามลำดับ');return;
    }
    const q={...next,page:1,through:0};
    setDraft(q);setQuery(q);
  }
  function period(n:number) {
    const now=Date.now();
    search({...draft,from:day(now,n===0?-1:1-n),to:day(now,n===0?-1:0)});
  }
  function move(step:number) {
    if(data) setQuery({...query,through:data.through,page:query.page+step});
  }
  async function save() {
    if(!data?.total || changed || exporting) return;
    setExportError(false);setSavedRows(0);setExporting(true);
    const c=new AbortController(); download.current=c;
    const parts:string[]=[];
    try {
      for(let page=1,count=0;count<data.total;page++) {
        const timer=window.setTimeout(()=>c.abort(),15000);
        const result=await read(history,{...query,page,batch:true,through:data.through},c.signal)
          .finally(()=>window.clearTimeout(timer));
        if(c.signal.aborted || result.total!==data.total || result.rows.length!==Math.min(batchSize,data.total-count))
          throw new Error('Search changed');
        const content=csv(result.rows);
        parts.push(page===1?content:content.slice(content.indexOf('\r\n')));
        count+=result.rows.length;
        setSavedRows(count);
        // Leave capacity for the live display on the shared local session.
        if(count<data.total && !history) await new Promise<void>(done=>window.setTimeout(done,400));
        if(c.signal.aborted) return;
      }
      const a=document.createElement('a');
      const url=URL.createObjectURL(new Blob(parts,{type:'text/csv;charset=utf-8;'}));
      a.href=url;
      a.download='T3-'+(query.lift?liftNames[query.lift].slice(3):'all')+'-'+query.kind+'-'+query.from+'_'+query.to+'.csv';
      a.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    } catch { setExportError(true) }
    finally {download.current=null;setExporting(false)}
  }
  const pageCount=data?Math.ceil(data.total/pageSize):0;
  const disabled=!!error || changed || exporting;
  const noAlarm=query.kind==='alarm' && !data?.alarmAvailable;
  const noData=query.lift===4?'ลิฟต์ T3-PL-04 ปิดการติดตาม':noAlarm?'ไม่มีข้อมูลสัญญาณแจ้งเตือนจากต้นทางในช่วงนี้':
    data?.first?'ไม่พบเหตุการณ์ตามตัวกรอง':'ยังไม่มีประวัติของลิฟต์ที่เลือก';
  return <dialog className="gw-report" ref={dialog} aria-labelledby="r-title" onClose={close}
    onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
    <div className="r-shell">
      <div className="r-heading">
        <span className="r-emblem"><Mark name="file"/></span>
        <div><h2 id="r-title">รายงานย้อนหลัง</h2>
          <div className="r-caption">อาคาร T3 · เวลาไทย · {history?'เฉพาะรอบที่เปิดหน้านี้':
            data?.days?'เก็บประวัติบน Dell '+data.days+' วัน':'ประวัติบน Dell'}</div></div>
        {notices}
        <button type="button" className="r-save" onClick={save} disabled={disabled || !data?.total}>
          <Mark name="download"/>{exporting?'สร้างไฟล์ '+num(savedRows)+' / '+num(data?.total??0):'ดาวน์โหลด CSV'}</button>
        <button type="button" className="r-square" aria-label="ปิดรายงาน" onClick={()=>dialog.current?.close()}><Mark name="close"/></button>
      </div>
      <form noValidate onSubmit={e=>{e.preventDefault();search(draft)}}>
        <fieldset disabled={exporting}>
          <div className="r-filters">
            <label>ตั้งแต่วันที่<input type="date" value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
            <label>ถึงวันที่<input type="date" value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
            <label>ลิฟต์<select value={draft.lift} onChange={e=>setDraft({...draft,lift:Number(e.target.value) as Query['lift']})}>
              <option value="0">ทุกคัน</option>{channels.map(id=><option key={id} value={id}>{liftNames[id]}{id===4?' · ปิด':''}</option>)}</select></label>
            <label>เหตุการณ์<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value as Query['kind']})}>
              {Object.entries(kindNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
            <label>ชั้น<select value={draft.floor} onChange={e=>setDraft({...draft,floor:e.target.value})}>
              <option value="">ทุกชั้น</option>{floors.map(f=><option key={f}>{f}</option>)}</select></label>
            <button type="submit" className="r-search"><Mark name="search"/>ค้นหา</button>
          </div>
          <div className="r-period">
            {([[1,'วันนี้'],[0,'เมื่อวาน'],[7,'7 วันล่าสุด'],[30,'30 วันล่าสุด']] as const).map(([n,v])=>
              <button type="button" key={n} onClick={()=>period(n)}
                aria-pressed={query.from===day(Date.now(),n===0?-1:1-n) && query.to===day(Date.now(),n===0?-1:0)}>{v}</button>)}
            <button type="button" className="r-reset" onClick={()=>search(defaultQuery(Date.now()))}>ล้างตัวกรอง</button>
            {changed && valid?<small>กดค้นหาเพื่อใช้ตัวกรองใหม่</small>:
              <span className="r-dates">{date(query.from)}{query.to!==query.from?' – '+date(query.to):''}</span>}
          </div>
        </fieldset>
      </form>
      {error?<div className="r-empty" role="alert">{error}</div>:!data?<div className="r-empty" role="status">กำลังอ่านประวัติ…</div>:<>
        <Overview data={data}/>
        {data.total?<div className="r-grid" tabIndex={0} ref={table} role="region" aria-label="ผลการค้นหา">
          <table aria-label="รายการย้อนหลัง"><thead><tr>
            <th>วันเวลา</th><th>ลิฟต์</th><th>เหตุการณ์</th><th>ชั้น</th><th>ที่มาของเวลา</th><th>ผลที่สังเกต</th>
          </tr></thead>
          <tbody>{data.rows.map(r=><RecordLine key={[r.first,r.lift,r.kind,r.at].join('/')} r={r}/>)}</tbody></table>
        </div>:<div className="r-empty" role="status"><Mark name="search"/>{noData}</div>}
        <div className="r-bottom">
          <div className="r-notes">
            {exportError && <span role="alert">สร้างไฟล์ไม่สำเร็จ โปรดค้นหาอีกครั้ง</span>}
            {data.truncated && <span>แสดงไม่เกิน 2,000 เหตุการณ์ล่าสุด</span>}
            {data.first && <span>เริ่มรับ {label(data.first)}{data.last?' · ข้อมูลถึง '+label(data.last):''}</span>}
            {!data.alarmAvailable && !noAlarm && query.lift!==4 && <span>ไม่มีข้อมูลสัญญาณแจ้งเตือนจากต้นทางในช่วงนี้</span>}
            {data.total>0 && <span>นับเฉพาะรายการที่ได้รับ อาจขาดช่วงได้ · เวลา “พบครั้งแรก” เป็นเวลาตรวจพบ</span>}
          </div>
          {!!pageCount && <div className="r-pages">
            <button className="r-square" type="button" disabled={disabled || query.page<=1} aria-label="หน้าก่อน" onClick={()=>move(-1)}><Mark name="prev"/></button>
            <span role="status">หน้า {num(query.page)} / {num(pageCount)}</span>
            <button className="r-square" type="button" disabled={disabled || query.page>=pageCount} aria-label="หน้าถัดไป" onClick={()=>move(1)}><Mark name="next"/></button>
          </div>}
        </div>
      </>}
    </div>
  </dialog>;
}
