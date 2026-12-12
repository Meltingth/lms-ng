import {useEffect, useState} from 'react';
import {Badge,NumericDisplay} from '@lms-ng/ui-kit';
import {FullscreenButton} from '../features/display/FullscreenButton';
import {channels,describe,linkOf,parseSnapshot,receive,type Channel,type Feed,type Link,type Observation} from './observations';

const format=(n:number)=>String(n).padStart(2,'0');
const linkLabels={waiting:'กำลังเชื่อมต่อ',connected:'รับข้อมูลอยู่',lost:'การเชื่อมต่อขาด',stale:'ข้อมูลค้าง',clock:'ตรวจสอบเวลาเครื่อง'};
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
        if(!res.ok) throw Error('No Gateway response');
        const data:unknown=await res.json();
        if(!active) return;
        latest=receive(latest,parseSnapshot(data,performance.now()),Date.now());
        setFeed(latest);
      } catch {
        latest={snapshot:latest.snapshot,failed:true};
        if(active) setFeed(latest);
      } finally {
        window.clearTimeout(timeout);
        if(active) timer=window.setTimeout(poll,Math.max(500,2000-(performance.now()-started)));
      }
    }
    const heartbeat=window.setInterval(()=>setTick(performance.now()),1000);
    void poll();
    return ()=>{active=false;request?.abort();window.clearTimeout(timer);window.clearInterval(heartbeat)};
  },[]);
  return {feed,tick};
}

function Shaft({id,row,link,age,selected,select}:{
  id:Channel; row?:Observation; link:Link; age:number; selected:boolean; select:()=>void
}) {
  const {reason,moving,heard,action,aging}=describe(row,link,age);
  const limit=id===5?47:46;
  const coordinate=row?.code && row.label ? (row.code-1)/(limit-1) : null;
  const badge=reason?'amber':moving?'cyan':'green';
  const arrow=!moving?'':row?.direction==='up'?'↑ ':row?.direction==='down'?'↓ ':'';
  return <button type="button" className={'gw-shaft'+(reason?' gw-held':'')+(row?'':' gw-absent')}
    data-testid={'gw-lift-'+id} data-motion={reason?'unknown':moving?'moving':'stopped'}
    aria-pressed={selected} onClick={select}>
    <span className="gw-id"><span>LIFT {format(id)}</span><small>{id===5?'SERVICE':'PASSENGER'}</small></span>
    <span className="gw-floor">
      <span>{row?.passing?(reason?'ช่วงล่าสุด':'ระหว่างชั้น'):row?.label?(reason?'ชั้นล่าสุด':'ชั้น'):row?.code?'ไม่ยืนยันชั้น':'ไม่มีค่าชั้น'}</span>
      <NumericDisplay>{row?.label??'—'}</NumericDisplay></span>
    <span className="gw-action"><Badge tone={badge} dot>{arrow}{action}</Badge></span>
    <span className="gw-shaft-body" aria-hidden="true">
      {coordinate!==null && <>
        <span className="gw-lines" />
        <span className="gw-range"><span>{limit}</span><span>01</span></span>
        <span className="gw-rail"><span className="gw-car" style={{bottom:(coordinate*100)+'%'}}>
          <span className="gw-car-display">{reason?'—':moving?(arrow||'↕'):'•'}</span>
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
  const age=snapshot?Math.max(0,tick-snapshot.received,wall-snapshot.sourceTime):0;
  const link=linkOf(feed,tick,wall);
  const row=snapshot?.rows.get(selected);
  const selectedState=describe(row,link,age);
  const views=channels.map(id=>describe(snapshot?.rows.get(id),link,age));
  const moving=views.filter(v=>v.moving).length;
  const stopped=views.filter(v=>!v.reason&&!v.moving).length;
  return <main className="gw">
    <header className="gw-header">
      <div className="brand"><span className="brand-symbol" aria-hidden="true"><i/><i/><i/></span>
        <div><span className="brand-name">The Whizdom</span><span className="brand-subtitle">LMS-NG / OPERATIONS HUD</span></div>
      </div>
      <div className="gw-origin">GATEWAY <span>ข้อมูลจริง · อ่านอย่างเดียว</span></div>
      <div className="gw-tools"><FullscreenButton/><div className="gw-clock"><NumericDisplay>{clock.format(wall)}</NumericDisplay><small>{date.format(wall)} · ICT</small></div></div>
    </header>
    <div className="gw-heading"><h1>สถานะลิฟต์ <span>Elevator overview</span></h1>
      <div role="status" className="gw-link"><Badge tone={link==='connected'?'green':'amber'} dot>{linkLabels[link]}</Badge>
        <span>ข้อมูลจาก Gateway <b>{snapshot?.stamp.slice(11)??'—'}</b></span>
      </div>
    </div>
    {link!=='connected' && <div className="gw-warning" role="alert">{linkLabels[link]} · {snapshot?'แสดงค่าที่ได้รับล่าสุด หยุดแสดงการเคลื่อนที่จนกว่าจะได้รับข้อมูลใหม่':'รอข้อมูลจาก Gateway'}</div>}
    <section className="gw-counts" aria-label="สรุปสถานะจาก Gateway">
      <div><small>ช่องที่มีข้อมูล</small><b>{snapshot?.rows.size??0} / 5</b></div>
      <div><small>กำลังวิ่ง</small><b className="tone-cyan">{link==='connected'?moving:'—'}</b></div>
      <div><small>จอด</small><b className="tone-green">{link==='connected'?stopped:'—'}</b></div>
      <div><small>ไม่ทราบสถานะ</small><b className="tone-amber">{5-moving-stopped}</b></div>
    </section>
    <div className="gw-grid" aria-label="เลือกลิฟต์เพื่อดูรายละเอียด">
      {channels.map(id=><Shaft key={id} id={id} row={snapshot?.rows.get(id)} link={link} age={age}
        selected={id===selected} select={()=>setSelected(id)}/>)}
    </div>
    <section className="gw-detail">
      <div className="gw-selected"><small>รายละเอียด · LIFT {format(selected)}</small><b>{selectedState.action}</b>
        <span>{selectedState.reason ? (row?.asOf?'ค่าล่าสุด ณ '+row.asOf:'ไม่มีเวลายืนยัน') :
          row?.since ? (row.running?'วิ่ง':'จอด')+(row.approximate?'อย่างน้อยตั้งแต่ ':'ตั้งแต่ ')+row.since:'ไม่มีเวลายืนยัน'}</span></div>
      <div className="gw-history"><small>จุดจอดที่ Gateway รายงาน · ล่าสุดก่อน</small>
        <div>{row?.stops.length?row.stops.slice(0,5).map((stop,i)=><span key={i} title={stop.at}>
          <b>{stop.label}</b><small>{stop.by?'≤ ':''}{stop.at.slice(11)}</small>
        </span>):<span>ไม่มีประวัติจุดจอด</span>}</div></div>
      <div className="gw-quality"><small>คุณภาพข้อมูล</small>
        <b>{!row?'ไม่มีรายการใน Gateway':row.issues?'มีข้อสังเกตจาก Gateway':selectedState.reason??(selectedState.aging?'สัญญาณล่าช้า':'ได้รับข้อมูลจาก Viewer')}</b>
        <span>{row?.viewerText && !row.label?'Viewer ส่งค่า “'+row.viewerText+'” · LMS ยังไม่ยืนยันชั้น':
          row?'เวลาได้ยินสัญญาณรวมสัญญาณระบุตัวบอร์ด':'ไม่มีข้อมูลสำหรับลิฟต์นี้'}</span>
      </div>
    </section>
    <footer><span>ตำแหน่งตามรหัสดิบ · ภาพประกอบ ไม่มีข้อมูลเซนเซอร์ประตู</span>
      <span>ตรวจทุก 2 วินาที · ไม่ใช้ควบคุมลิฟต์หรือยืนยันความปลอดภัย</span></footer>
  </main>;
}
