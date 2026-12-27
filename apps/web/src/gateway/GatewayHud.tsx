import {useEffect, useState, useRef} from 'react';
import {liftNames,sessionReport} from './reports';
import {useNoticeCenter} from './NoticeBell';
import {ReportDialog} from './ReportDialog';
import {NumericDisplay} from '@lms-ng/ui-kit';
import {FullscreenButton} from '../features/display/FullscreenButton';
import {channels,describe,linkOf,observeClock,parseSnapshot,passageText,receive,snapshotAge,SnapshotError,type Channel,type Feed,type Link,type Observation} from './observations';

const format=(n:number)=>String(n).padStart(2,'0');
const typeOfLift=(id:Channel)=>id===5?'ลิฟต์บริการ':'ลิฟต์โดยสาร';
const disabledChannel:Channel=4;
const activeChannels=channels.filter(id=>id!==disabledChannel);
const linkLabels={waiting:'กำลังเชื่อมต่อ',connected:'รับข้อมูลอยู่',lost:'ขาดการเชื่อมต่อ',stale:'ข้อมูลค้าง',clock:'ตรวจสอบเวลาเครื่อง',timeout:'Gateway ตอบสนองช้า',schema:'รูปแบบข้อมูลไม่ถูกต้อง',identity:'ข้อมูลประจำลิฟต์ไม่ถูกต้อง'};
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

const shapes = {
  up:'M12 20V4m-8 8 8-8 8 8',
  down:'M12 4v16m-8-8 8 8 8-8',
  passengers:'M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM2 20v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1M16 4a3.5 3.5 0 0 1 0 6.6M18.5 13.5A5.5 5.5 0 0 1 22 19v1',
  service:'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4',
  stopped:'M6 6h12v12H6z',
  unknown:'M8.5 8a3.5 3.5 0 1 1 5.6 2.8Q12 12 12 14m0 4v.1',
  red:'M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0m3.1-6.2 12.1 12.1',
  alarm:'M10.3 4a2 2 0 0 1 3.4 0l8.1 14a2 2 0 0 1-1.7 3H3.9a2 2 0 0 1-1.7-3zM12 9v4m0 4v.1',
  signal:'M4 19v-3m5 3v-7m5 7V8m5 11V4',
  info:'M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0M12 11v5m0-9v.1',
  history:'M3 4v5h5M3.6 9A9 9 0 1 1 4 16m8-9v5l3 2',
  cabin:'M5 21V6h14v15M12 6v15M3 21h18M10 2h4',
  report:'M4 3h11l5 5v13H4zM14 3v6h6M8 13h8M8 17h5',
  clock:'M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0M12 7v5l3 2',
};
function Icon({name}:{name:keyof typeof shapes}){
  return <svg className="gw-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={shapes[name]}/></svg>;
}

function updateAge(seconds:number|null) {
  if(seconds===null) return 'ยังไม่ทราบเวลา';
  if(seconds===0) return 'เมื่อสักครู่';
  if(seconds<60) return seconds+' วินาทีก่อน';
  if(seconds<3600) return Math.floor(seconds/60)+' นาที'+(seconds%60?' '+seconds%60+' วินาที':'')+'ก่อน';
  if(seconds<86400) return Math.floor(seconds/3600)+' ชั่วโมงก่อน';
  return Math.floor(seconds/86400)+' วันก่อน';
}

function presentation(id:Channel,row:Observation|undefined,link:Link,age:number,sinceReceipt:number) {
  const state=describe(row,link,age,sinceReceipt);
  const disabled=id===disabledChannel;
  const blocked=disabled||row?.outOfService===true;
  const alert=row?.alarm===true;
  const report=row?.label?state.reported:null;
  const passage=report && row ? passageText(row) : null;
  const arrow=report==='ขึ้น'?'up':report==='ลง'?'down':null;
  const stale=state.sourceFreshness==='STALE';
  const tone=blocked||alert||stale?'red':report==='ขึ้น'?'up':report==='ลง'?'down':report==='จอด'?'stopped':'unknown';
  const status=disabled?'ปิดใช้งาน':blocked?(alert?'งดให้บริการ · แจ้งเตือน':'งดให้บริการ'):
    alert?'มีสัญญาณแจ้งเตือน':link!=='connected'?'รอยืนยันตำแหน่ง':
    !row?'ไม่มีข้อมูล':stale?state.reason:!row.label?'ยังไม่ยืนยันชั้น':!report?state.reason:
    state.aging?'สัญญาณล่าช้า':passage??(report==='วิ่ง'?'ไม่ทราบทิศทาง':'รับข้อมูลอยู่');
  const warn=tone==='unknown'||stale||state.aging||!row?.label;
  const receiving=link==='connected' && !blocked && !alert && !warn && report!==null;
  const stText=updateAge(state.stAge);
  const updateText=state.stAge===null?'ยังไม่ทราบเวลาอัปเดต':'อัปเดตล่าสุด '+stText;
  return {...state,stText,updateText,passage,arrow,reported:report,tone,disabled,blocked,alert,status,warn,receiving,
    direction:blocked?'งดบริการ':alert?'แจ้งเตือน':report==='จอด'?'หยุด':report==='วิ่ง'?'ไม่ทราบทิศ':report??'ไม่ทราบ'} as const;
}
type Presentation=ReturnType<typeof presentation>;

// A schematic coordinate only. Labels have already passed Viewer validation.
function railCoordinate(label:string|null|undefined) {
  if(!label) return null;
  if(label==='B1') return 0;
  const [from,to=from]=label.split(/[-–]/).map(Number);
  return (from+to)/2/44;
}

function Diagram({row,view}:{row?:Observation;view:Presentation}) {
  const coordinate=railCoordinate(row?.label);
  return <span className="gw-shaft-body" aria-hidden="true">
    <span className="gw-track">
      <span className="gw-rail">
        {!view.blocked && row && coordinate!==null &&
          <span className="gw-car" style={{bottom:'calc((100% - var(--car-h)) * '+coordinate+')'}}>
            <span className="gw-doors"/><span className="gw-car-display">{liftNames[row.channel]}</span>
          </span>}
      </span>
    </span>
    {view.blocked?<span className="gw-no-signal"><Icon name="red"/>งดให้บริการ</span>:
      coordinate===null?<span className="gw-no-signal"><Icon name="unknown"/>ยังไม่ยืนยันตำแหน่ง</span>:null}
  </span>;
}

function Kind({id}:{id:Channel}) {
  return <span className="gw-kind" data-service={id===5}>
    <Icon name={id===5?'service':'passengers'}/>{typeOfLift(id)}
  </span>;
}

function Shaft({id,row,view,selected,select}:{
  id:Channel;row?:Observation;view:Presentation;selected:boolean;select:()=>void
}) {
  const {disabled,tone,blocked,alert,heard,warn,status,direction}=view;
  const name=liftNames[id];
  const level=blocked?'—':row?.label??'—';
  return <button type="button" className={'gw-shaft'+(disabled?' gw-disabled':'')}
    data-testid={'gw-lift-'+id} data-motion="unknown" data-tone={tone} data-interval={row?.passing||undefined}
    aria-label={name+' '+typeOfLift(id)+' '+(disabled?'ปิดใช้งาน':(row?.passing?'ช่วงชั้น ':'ชั้นล่าสุด ')+level+' รายงานล่าสุด '+direction+' '+status+' '+view.updateText)}
    aria-pressed={selected} aria-controls="gw-details" onClick={select}>
    <span className="gw-id"><strong>{name}</strong><span className="gw-index" aria-hidden="true">{format(id)}</span></span>
    <Kind id={id}/>
    <span className="gw-service" data-warn={warn} data-ok={view.receiving}>
      <Icon name={alert?'alarm':blocked?'red':view.receiving?'signal':'info'}/>{status}
    </span>
    <Diagram row={row} view={view}/>
    <span className="gw-reading">
      <span className="gw-floor"><span>{blocked?'ชั้น':row?.passing?'ช่วงชั้นล่าสุด':'ชั้นล่าสุด'}</span>
        <NumericDisplay>{level}</NumericDisplay></span>
      <span className="gw-action">
        <span>{blocked||alert?'สถานะ':'รายงานล่าสุด'}<span className="gw-sr"> · </span></span>
        <b data-direction={view.arrow??undefined}>{!blocked&&<Icon name={alert?'alarm':tone}/>}{direction}</b>
      </span>
    </span>
    <span className="gw-meta">
      {disabled?<span>ไม่นับรวมใน 4 ช่องที่ติดตาม</span>:<>
        <span className="gw-st" data-st={view.sourceFreshness}>
          <span><Icon name="clock"/>อัปเดตล่าสุด</span><strong>{view.stText}</strong>
        </span>
        <span>รหัส <b>{row?.code??'—'}</b></span>
        <span>สัญญาณ <b>{heard===null?'—':heard+' วิ.'}</b></span>
      </>}
    </span>
  </button>;
}

function Details({id,row,view}:{id:Channel;row?:Observation;view:Presentation}) {
  const {disabled,reported,status,direction}=view;
  const stale=view.sourceFreshness==='STALE';
  const lastKnown=stale || (view.sourceFreshness==='UNKNOWN' && view.receiving);
  const quality=view.alert||view.blocked?status:row?.viewerText&&!row.label?'ป้ายชั้นไม่ตรงกับรหัส':
    !row?'ไม่มีรายการใน Gateway':lastKnown&&row.label?'ชั้นที่แสดงเป็นชั้นล่าสุดที่ทราบ':view.passage&&view.receiving?'รับข้อมูลอยู่':status;
  const missing=!row||row.history==='missing'?'ไม่ได้รับประวัติจอด':
    row.history==='invalid'?'ประวัติจอดไม่ถูกต้อง':'ไม่มีจุดจอดที่แสดงได้';
  return <section id="gw-details" className="gw-detail" aria-label={'รายละเอียด '+liftNames[id]} data-tone={view.tone}>
    <div className="gw-selected">
      <h2><Icon name="cabin"/>รายละเอียด {liftNames[id]}</h2>
      <div className="gw-side-kind"><Kind id={id}/></div>
      <b className="gw-location">{disabled?'ปิดใช้งาน':!reported?status:<>
        {view.passage??('ชั้น '+row?.label)} · <span data-direction={view.arrow??undefined}>{view.arrow&&<Icon name={view.arrow}/>}{direction}</span>
      </>}</b>
      <span>{disabled?'ไม่นับรวมในยอดลิฟต์ที่ติดตาม':stale?'ยังยืนยันชั้นและทิศทางปัจจุบันไม่ได้':
        row?.asOf?'รายงานเมื่อ '+row.asOf.slice(11)+' น.':'ยังไม่มีเวลารายงาน'}</span>
    </div>
    {disabled?<div className="gw-disabled-detail"><Icon name="red"/>งดให้บริการ จึงไม่แสดงตำแหน่งและประวัติจอด</div>:<>
      <div className="gw-history">
        <h2><Icon name="history"/>จุดจอดล่าสุด <small>เวลาลิฟต์จอด</small></h2>
        {row?.stops.length?<ol>{row.stops.slice(0,5).map((stop,i)=>
          <li key={i} title={stop.at}><b>{stop.label}</b><time>{stop.by?'≤ ':''}{stop.at.slice(11)}</time></li>
        )}</ol>:<span>{missing}</span>}
      </div>
      <div className="gw-quality" data-ok={view.receiving}>
        <h2><Icon name="signal"/>คุณภาพข้อมูล</h2>
        <b>{quality}</b>
        <span className="gw-st-detail" data-st={view.sourceFreshness}>{view.updateText}</span>
        {view.stAt!==null && <span>รับสถานะเมื่อ <time dateTime={new Date(view.stAt).toISOString()}>{clock.format(view.stAt)}</time> น.</span>}
      </div>
    </>}
  </section>;
}

// Keep the instrument frame independent of the polling cycle. The four edges
// meet at the centre marks, even in Edge kiosk mode without the Fullscreen API.
const frame=(
  <svg className="gw-frame" aria-hidden="true" focusable="false" viewBox="0 0 1280 720"
    preserveAspectRatio="none" fill="none" strokeLinecap="square" strokeLinejoin="round">
    <g id="gw-frame-corner">
      <path className="gw-frame-spine" d="M7 360V273l3.5-5V176L7 171V24L24 7H272l7 4h205l7-4h149"/>
      <path className="gw-frame-etch" d="M11 94V26L26 11h96l4 3h34 M14 44V28l14-14h9
        M164 7h17m75 0h10 M304 7h16m7 0h8m6 0h3 M526 10h4l7 7h40
        M7 295h6m-6 8h3m-3 8h3m-3 8h3m-3 8h6m-6 8h3m-3 8h3"/>
      <path className="gw-frame-trace" d="M42 11h80l4 3h26M534 7l7 7h59m15-4h13M10.5 179v38M7 280v6"/>
      <path className="gw-frame-lamp" d="M7 70V24L24 7h132 M190 7h55M7 100v55"/>
      <path className="gw-frame-highlight" d="M7 44V24L24 7h48M55 11h43M7 110v32"/>
      <path className="gw-frame-marks" d="M9 31V25L25 9h6L26 10 10 26Z M613 6h5l-3 2h-5Z"/>
    </g>
    <use href="#gw-frame-corner" transform="translate(1280 0) scale(-1 1)"/>
    <use href="#gw-frame-corner" transform="translate(0 720) scale(1 -1)"/>
    <use href="#gw-frame-corner" transform="translate(1280 720) scale(-1 -1)"/>
    <path className="gw-frame-marks" d="M640 7l3 3-3 3-3-3ZM640 707l3 3-3 3-3-3Z
      M10 357l3 3-3 3-3-3ZM1270 357l3 3-3 3-3-3Z"/>
  </svg>
);

export function GatewayHud() {
  const {feed,tick}=useGateway();
  const [selected,setSelected]=useState<Channel>(1);
  const [history]=useState(()=>document.documentElement.dataset.reportStore==='local'?null:sessionReport());
  const [reportOpen,setReportOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const {snapshot}=feed;
  const wall=Date.now();
  const age=snapshot?snapshotAge(snapshot,tick,wall):0;
  const sinceReceipt=snapshot?Math.max(0,tick-snapshot.received):0;
  const link=linkOf(feed,tick,wall);
  useEffect(()=>{
    if(history && snapshot && link==='connected') history.add(snapshot);
  },[history,snapshot,link]);
  const notices=useNoticeCenter(link==='connected'?snapshot:null,tick);
  const count=activeChannels.filter(id=>snapshot?.rows.has(id)).length;
  const items=channels.map(id=>{
    const reading=snapshot?.rows.get(id);
    return {id,reading,view:presentation(id,reading,link,age,sinceReceipt)};
  });
  const selectedItem=items.find(item=>item.id===selected)!;
  const unavailable=items.filter(item=>item.view.blocked).length;
  return <main className="gw">
    {frame}
    <header className="gw-header">
      <div className="brand">
        <span className="brand-symbol" aria-hidden="true"><i/><i/><i/></span>
        <div><span className="brand-name">The Whizdom</span><span className="brand-subtitle">LMS-NG / MONITORING</span></div>
      </div>
      <div className="gw-origin"><span>อาคาร</span><b>T3</b></div>
      <div className="gw-tools">
        {notices.button}
        <button type="button" className="gw-mode" ref={trigger} aria-haspopup="dialog" onClick={()=>setReportOpen(true)}>
          <Icon name="report"/>ออกรายงาน
        </button>
        <FullscreenButton thai/>
        <div className="gw-clock"><NumericDisplay>{clock.format(wall)}</NumericDisplay><span>{date.format(wall)} · ICT</span></div>
      </div>
    </header>
    <div className="gw-heading">
      <h1>Operations HUD <span>ภาพรวมระบบลิฟต์</span></h1>
      <div className="gw-link" data-ok={link==='connected'}>
        <b>Gateway</b><span role="status"><Icon name="signal"/>{linkLabels[link]}</span>
        <time>{snapshot?.stamp.slice(11)??'—'}</time>
      </div>
    </div>
    <div className="gw-counts">
      <span><b>{format(channels.length)}</b>ลิฟต์ทั้งหมด</span>
      <span><b>{count} / {activeChannels.length}</b>ช่องที่มีข้อมูล</span>
      <span><b>{snapshot?Math.floor(age/1000)+' วิ.':'—'}</b>อายุข้อมูลชุดนี้</span>
      <span><b className="gw-out">{format(unavailable)}</b>งดให้บริการ</span>
    </div>
    {link!=='connected' && <div className="gw-warning" role="alert"><Icon name="info"/>{linkLabels[link]} · {snapshot?'แสดงค่าที่ได้รับล่าสุด รอข้อมูลชุดใหม่':'รอข้อมูลจาก Gateway'}</div>}
    {snapshot?.unverifiedChannel && <div role="status" className="gw-warning">พบข้อมูล {liftNames[disabledChannel]} ที่ปิดใช้งาน จึงไม่นำมารวม</div>}
    <div className="gw-workspace">
      <div className="gw-fleet">
        <h2 className="gw-section"><span>01</span> สถานะลิฟต์ <i aria-hidden="true"/><small>ผังตำแหน่งตามรายงานล่าสุด</small></h2>
        <div className="gw-grid" aria-label="เลือกลิฟต์เพื่อดูรายละเอียด">
          {items.map(({id,reading,view})=>
            <Shaft key={id} id={id} row={reading} view={view}
              selected={id===selected} select={()=>setSelected(id)}/>)}
        </div>
      </div>
      <Details id={selected} row={selectedItem.reading} view={selectedItem.view}/>
    </div>
    <footer><span><Icon name="info"/>แสดงรายงานล่าสุด ยังยืนยันตำแหน่งและการเคลื่อนที่ปัจจุบันไม่ได้</span>
      {link==='connected' && count>0 && <span>{items.some(item=>item.view.stAge!==null)
        ?'หากไม่ได้รับสถานะใหม่ครบ 90 วินาที ระบบจะแจ้งเตือนที่การ์ดลิฟต์'
        :'ยังไม่ทราบเวลาอัปเดตของลิฟต์แต่ละคัน'}</span>}
      <span><Icon name="clock"/>ตรวจทุก 2 วินาที · เวลาไทย</span></footer>
    {notices.dialog}
    {reportOpen && <ReportDialog notices={notices.button} history={history} close={()=>{setReportOpen(false);trigger.current?.focus()}}/>}
  </main>;
}
