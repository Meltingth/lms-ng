import {useEffect,useRef,useState} from 'react';
import {liftNames} from './reports';
import {noticeLabels,type Notice} from './notices';
import {useNotices} from './useNotices';
import type {Snapshot} from './observations';
import './notice.css';

const marks={
  bell:'M5 10a7 7 0 0 1 14 0v3.5L21 17H3l2-3.5ZM10 20a2.2 2.2 0 0 0 4 0M12 3V1.5',
  sound:'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
  muted:'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
  check:'M4 12l5 5L20 6',
  close:'M6 6l12 12M18 6 6 18',
  active:'M12 4l10 16H2L12 4ZM12 10v4m0 3v.1',
};
function Mark({name}:{name:keyof typeof marks}){
  return <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" fill="none"><path d={marks[name]}/></svg>;
}
const owner=(n:Notice)=>n.lift?liftNames[n.lift]:'Gateway';
function when(time:string){
  const [ymd,hms]=time.split(' ');
  return ymd.split('-').reverse().join('/')+' · '+hms;
}
const labels={present:'ยังพบเหตุ',unknown:'รอตรวจสอบสถานะ',normal:'กลับปกติแล้ว'};

function Center({data,close}:{data:ReturnType<typeof useNotices>;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>{if(el.open) el.close()};
  },[]);
  const {box,local,audio,enable,busy,receiptError,offline,ack}=data;
  const count=box?.pending??0;
  return <dialog ref={dialog} aria-labelledby="nb-title" className="nb-center" onClose={close}
    onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
    <div className="nb-window">
      <div className="nb-head">
        <span className="nb-icon" data-active={count>0}><Mark name="bell"/></span>
        <div><h2 id="nb-title">การแจ้งเตือน</h2>
          <div className="nb-small">อาคาร T3 · เวลาไทย · {local?'เฉพาะหน้าจอนี้':'ทุกหน้าจอบน Dell'}</div>
        </div>
        <button className="nb-close" onClick={()=>dialog.current?.close()} aria-label="ปิดการแจ้งเตือน" type="button"><Mark name="close"/></button>
      </div>
      <div className="nb-bar" data-active={count>0}>
        <h3>รอรับทราบ <strong>{box?count:'—'}</strong></h3>
        {audio!=='ready'?<button className="nb-enable" type="button" onClick={enable}><Mark name="muted"/>เปิดเสียงแจ้งเตือน</button>:
          <span><Mark name="sound"/>{count?'เตือนซ้ำทุก 5 วินาที':'พร้อมเล่นเสียง'}</span>}
      </div>
      {audio!=='ready' && <p className="nb-warn">{audio==='unavailable'?'เล่นเสียงไม่ได้ ตรวจสอบเบราว์เซอร์และอุปกรณ์เสียง':'เบราว์เซอร์ยังไม่อนุญาตให้เล่นเสียง กดเปิดเสียงเพื่อเริ่มใช้งาน'}</p>}
      {offline && <p className="nb-warn" role="status">อ่านรายการล่าสุดไม่ได้ กำลังลองอีกครั้ง{box?' · แสดงรายการครั้งก่อน':''}</p>}
      {receiptError && <p className="nb-warn" role="status">ยังไม่ยืนยันการรับทราบ โปรดตรวจสอบรายการแล้วลองอีกครั้ง</p>}
      <div className="nb-scroll" tabIndex={0} role="region" aria-label="รายการแจ้งเตือน">
        {!box && !offline && <p className="nb-empty">กำลังอ่านรายการ…</p>}
        {box && !count && !offline && <div className="nb-empty"><Mark name="check"/>ไม่มีเหตุรอรับทราบ</div>}
        {box?.items.map(n=><article key={n.id} className="nb-item" data-state={n.state}>
          <div>
            <div className="nb-meta"><b>{owner(n)}</b>
              <span><Mark name={n.state==='normal'?'check':'active'}/>{labels[n.state]}</span>
            </div>
            <h4>{noticeLabels[n.kind]}</h4>
            <div className="nb-small">พบครั้งแรก {when(n.first)}</div>
            {n.end && <div className="nb-small">พบว่ากลับปกติ {when(n.end)}</div>}
          </div>
          <button className="nb-ack" type="button" disabled={!!busy} aria-label={'รับทราบเหตุ '+owner(n)+' '+noticeLabels[n.kind]+' '+when(n.first)}
            onKeyDown={e=>{if(e.repeat)e.preventDefault()}} onClick={e=>{if(e.detail<2) void ack(n.id)}}>
            <Mark name="check"/>{busy===n.id?'กำลังบันทึก':'รับทราบ'}
          </button>
        </article>)}
        {box && count>box.items.length && <p className="nb-small">แสดง {box.items.length} เหตุแรกจาก {count} เหตุ รายการถัดไปจะแสดงเมื่อรับทราบ</p>}
        {!!box?.recent.length && <section className="nb-recent">
          <h3>รับทราบล่าสุด</h3>
          {box.recent.map(n=><div key={n.id}>
            <span><b>{owner(n)}</b> {noticeLabels[n.kind]}</span>
            <span className="nb-small"><span data-state={n.state}>{labels[n.state]}</span> · รับทราบ {when(n.ack!)}</span>
          </div>)}
        </section>}
      </div>
      <div className="nb-note">รับทราบทีละเหตุ เสียงจะหยุดเมื่อรับทราบครบทุกเหตุ การรับทราบไม่มีผลต่อการทำงานของลิฟต์</div>
    </div>
  </dialog>;
}

export function useNoticeCenter(snapshot:Snapshot|null,tick:number){
  const data=useNotices(snapshot,tick);
  const {box,offline,audio}=data;
  const [opened,setOpened]=useState(false);
  const trigger=useRef<HTMLButtonElement|null>(null);
  const count=box?.pending??0;
  const text=offline?'ตรวจการเชื่อมต่อ':!box?'กำลังตรวจสอบ':count?'รอรับทราบ':'แจ้งเตือน';
  const button=<div className="nb-actions">
    {audio!=='ready' && <button className="nb-enable" type="button" onClick={data.enable} aria-label="เปิดเสียงแจ้งเตือน" title="เปิดเสียงแจ้งเตือน">
      <Mark name="muted"/><span>เปิดเสียง</span></button>}
    <button type="button" className="nb-trigger" aria-haspopup="dialog" data-active={count>0} data-offline={offline}
      aria-label={'การแจ้งเตือน · '+text+(box?' '+count+' เหตุ':'')} onClick={e=>{trigger.current=e.currentTarget;setOpened(true)}}>
      <Mark name="bell"/><span>{text}</span><strong aria-live="polite" aria-atomic="true">{box?count>99?'99+':count:'—'}</strong>
    </button>
  </div>;
  return {button,dialog:opened?<Center data={data} close={()=>{setOpened(false);trigger.current?.focus()}}/>:null};
}
