import {useEffect, useState} from 'react';
import {Badge,NumericDisplay} from '@lms-ng/ui-kit';
import {FullscreenButton} from '../features/display/FullscreenButton';
import {channels,describe,linkOf,observeClock,parseSnapshot,receive,snapshotAge,SnapshotError,type Channel,type Feed,type Link,type Observation} from './observations';

const format=(n:number)=>String(n).padStart(2,'0');
const disabledChannel:Channel=4;
const activeChannels=channels.filter(id=>id!==disabledChannel);
const linkLabels={waiting:'กำลังเชื่อมต่อ',connected:'รับข้อมูลอยู่',lost:'การเชื่อมต่อขาด',stale:'ข้อมูลค้าง',clock:'ตรวจสอบเวลาเครื่อง',timeout:'Gateway ตอบสนองช้า',schema:'รูปแบบข้อมูลไม่ถูกต้อง',identity:'ข้อมูลประจำลิฟต์ไม่ถูกต้อง'};
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Bangkok',hour12:false,hour:'2-digit',minute:'2-digit',second:'2-digit'});
const date=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',year:'numeric'});

function useGateway() {
  const [feed,setFeed]=useState<Feed>({snapshot:null,failed:false});
  const [tick,setTick]=useState(()=>performance.now());
  useEffect(()=>{
    let active=true;
    let latest:Feed={snapshot:null,failed:false};
    let timer:number|undefined;
    let request:AbortController|undefined;
    async function poll() {
      const started=performance.now();
      request=new AbortController();
      const timeout=window.setTimeout(()=>request?.abort(),7000);
      try {
        const res=await fetch('/api/now',{cache:'no-store',credentials:'omit',redirect:'error',signal:request.signal});
        if(res.status===504) throw new SnapshotError('timeout');
        const data=await res.json().catch(()=>{throw new SnapshotError(res.ok?'schema':'lost')});
        if(!res.ok) throw new SnapshotError(data?.error==='invalid_snapshot'?'schema':'lost');
        if(!active) return;
        const received=performance.now();
        latest=receive(latest,parseSnapshot(data,received),Date.now());
        setTick(received);
        setFeed(latest);
      } catch(error) {
        const issue=error instanceof SnapshotError?error.kind:request.signal.aborted?'timeout':'lost';
        latest={snapshot:latest.snapshot,failed:true,issue};
        if(active) setFeed(latest);
      } finally {
        window.clearTimeout(timeout);
        if(active) timer=window.setTimeout(poll,Math.max(500,2000-(performance.now()-started)));
      }
    }
    const heartbeat=window.setInterval(()=>{
      const now=performance.now();
      latest=observeClock(latest,now,Date.now());
      setFeed(latest);
      setTick(now);
    },1000);
    void poll();
    return ()=>{active=false;request?.abort();window.clearTimeout(timer);window.clearInterval(heartbeat)};
  },[]);
  return {feed,tick};
}

function Shaft({id,row,link,age,selected,select}:{
  id:Channel; row?:Observation; link:Link; age:number; selected:boolean; select:()=>void
}) {
  if(id===disabledChannel) return <button type="button" className="gw-shaft gw-absent gw-disabled"
    data-testid={'gw-lift-'+id} data-motion="unknown" aria-pressed={selected} onClick={select}>
    <span className="gw-id"><span>LIFT {format(id)}</span><small>PASSENGER</small></span>
    <span className="gw-shaft-body">
      <span className="gw-disabled-label">
        <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="16" cy="16" r="13"/><path d="M7 7l18 18"/>
        </svg>
        ปิดใช้งาน
      </span>
    </span>
    <span className="gw-meta">ไม่รวมในยอดสรุป</span>
  </button>;
  const {reported,heard,action,aging}=describe(row,link,age);
  const limit=id===5?47:46;
  const coordinate=row?.code && row.label ? (row.code-1)/(limit-1) : null;
  return <button type="button" className={'gw-shaft'+(!reported?' gw-held':'')+(row?'':' gw-absent')}
    data-testid={'gw-lift-'+id} data-motion="unknown"
    aria-pressed={selected} onClick={select}>
    <span className="gw-id"><span>LIFT {format(id)}</span><small>{id===5?'SERVICE':'PASSENGER'}</small></span>
    <span className="gw-floor">
      <span>{row?.passing?'ช่วงล่าสุด':row?.label?'ชั้นล่าสุด':row?.code?'ไม่ยืนยันชั้น':'ไม่มีค่าชั้น'}</span>
      <NumericDisplay>{row?.label??'—'}</NumericDisplay></span>
    <span className="gw-action"><Badge tone={reported?'cyan':'amber'} dot>{action}</Badge></span>
    <span className="gw-shaft-body" aria-hidden="true">
      {coordinate!==null && <>
        <span className="gw-lines" />
        <span className="gw-range"><span>{limit}</span><span>01</span></span>
        <span className="gw-rail"><span className="gw-car" style={{bottom:(coordinate*100)+'%'}}>
          <span className="gw-car-display">{row?.label}</span>
        </span></span>
      </>}
      {coordinate===null && <span className="gw-no-signal">{!row?'ไม่มีช่องข้อมูล':row.code?'รหัส '+row.code:'ไม่ทราบตำแหน่ง'}</span>}
    </span>
    <span className="gw-meta"><span>รหัสดิบ</span><b>{row?.code??'—'}</b></span>
    <span className="gw-meta"><span>ได้ยินล่าสุด</span><b className={aging?'tone-amber':''}>{heard===null?'—':heard+' วิ.'}</b></span>
  </button>;
}

export function GatewayHud() {
  const {feed,tick}=useGateway();
  const [selected,setSelected]=useState<Channel>(1);
  const {snapshot}=feed;
  const wall=Date.now();
  const age=snapshot?snapshotAge(snapshot,tick,wall):0;
  const link=linkOf(feed,tick,wall);
  const disabled=selected===disabledChannel;
  const row=disabled?undefined:snapshot?.rows.get(selected);
  const selectedState=describe(row,link,age);
  const activeRows=activeChannels.map(id=>snapshot?.rows.get(id)).filter(row=>row!==undefined);
  const reports=activeRows.filter(row=>describe(row,link,age).reported!==null).length;
  const missingHistory=!row||row.history==='missing'?'ไม่ได้รับประวัติจอด':
    row.history==='invalid'?'ประวัติจอดไม่ถูกต้อง':'ไม่มีจุดจอดที่แสดงได้';
  return <main className="gw">
    <header className="gw-header">
      <div className="brand"><span className="brand-symbol" aria-hidden="true"><i/><i/><i/></span>
        <div><span className="brand-name">The Whizdom</span><span className="brand-subtitle">LMS-NG / OPERATIONS HUD</span></div>
      </div>
      <div className="gw-origin">GATEWAY <span>ค่าจาก Viewer · อ่านอย่างเดียว</span></div>
      <div className="gw-tools"><FullscreenButton/><div className="gw-clock"><NumericDisplay>{clock.format(wall)}</NumericDisplay><small>{date.format(wall)} · ICT</small></div></div>
    </header>
    <div className="gw-heading"><h1>สถานะลิฟต์ <span>Elevator overview</span></h1>
      <div role="status" className="gw-link"><Badge tone={link==='connected'?'green':'amber'} dot>{linkLabels[link]}</Badge>
        <span>ข้อมูลจาก Gateway <b>{snapshot?.stamp.slice(11)??'—'}</b></span>
      </div>
    </div>
    {link!=='connected' && <div className="gw-warning" role="alert">{linkLabels[link]} · {snapshot?'แสดงค่าที่ได้รับล่าสุด รอข้อมูลชุดใหม่':'รอข้อมูลจาก Gateway'}</div>}
    <section className="gw-counts" aria-label="สรุปสถานะจาก Gateway">
      <div><small>ช่องที่มีข้อมูล</small><b>{activeRows.length} / {activeChannels.length}</b></div>
      <div><small>อ่านสถานะล่าสุดได้</small><b className="tone-cyan">{link==='connected'?reports:'—'}</b></div>
      <div><small>อายุข้อมูลชุดนี้</small><b>{snapshot?Math.floor(age/1000)+' วิ.':'—'}</b></div>
      <div><small>อายุสถานะ ST</small><b className="tone-amber gw-unknown">ยังยืนยันไม่ได้</b></div>
    </section>
    {snapshot?.unverifiedChannel && <div role="status" className="gw-warning">พบข้อมูลช่อง 04 ที่ปิดใช้งาน ข้อมูลนี้จะไม่แสดงและไม่นับรวม</div>}
    <div className="gw-grid" aria-label="เลือกลิฟต์เพื่อดูรายละเอียด">
      {channels.map(id=><Shaft key={id} id={id} row={snapshot?.rows.get(id)} link={link} age={age}
        selected={id===selected} select={()=>setSelected(id)}/>)}
    </div>
    <section className="gw-detail" aria-label={'รายละเอียด LIFT '+format(selected)}>
      {disabled?<div className="gw-selected gw-disabled-detail">
        <small>รายละเอียด · LIFT {format(selected)}</small>
        <b>ปิดใช้งาน</b>
        <span>ช่องนี้ไม่แสดงสถานะและประวัติจอด และไม่นับรวมในยอดสรุป</span>
      </div>:<>
      <div className="gw-selected"><small>รายละเอียด · LIFT {format(selected)}</small><b>{selectedState.action}</b>
        <span>{row?.asOf?'Viewer รายงาน ณ '+row.asOf:'ไม่มีเวลายืนยัน'}</span>
        {row && <span>อายุสถานะ ST ยังยืนยันไม่ได้</span>}</div>
      <div className="gw-history"><small>จุดจอดที่ Gateway รายงาน · ล่าสุดก่อน</small>
        <div>{row?.stops.length?row.stops.slice(0,5).map((stop,i)=><span key={i} title={stop.at}>
          <b>{stop.label}</b><small>{stop.by?'≤ ':''}{stop.at.slice(11)}</small>
        </span>):<span>{missingHistory}</span>}</div></div>
      <div className="gw-quality"><small>คุณภาพข้อมูล</small>
        <b>{!row?'ไม่มีรายการใน Gateway':selectedState.reported&&selectedState.aging?'สัญญาณล่าช้า':selectedState.reason}</b>
        <span>{row?.viewerText && !row.label?'Viewer ส่งค่า “'+row.viewerText+'” · LMS ยังไม่ยืนยันชั้น':
          row?'เวลาได้ยินสัญญาณรวมสัญญาณระบุตัวบอร์ด':'ไม่มีข้อมูลสำหรับลิฟต์นี้'}</span>
      </div>
      </>}
    </section>
    <footer><span>แสดงค่าล่าสุดที่รายงาน • ยังยืนยันตำแหน่งและการเคลื่อนที่ปัจจุบันไม่ได้</span>
      <span>ตรวจทุก 2 วินาที · ไม่ใช้ควบคุมลิฟต์หรือยืนยันความปลอดภัย</span></footer>
  </main>;
}
