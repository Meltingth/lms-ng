import {channels,type Channel,type Snapshot} from './observations';
import {indications,stamp} from './reports';

export const noticeLabels={
  alarm:'มีสัญญาณแจ้งเตือนจากลิฟต์',
  service:'ลิฟต์งดให้บริการ',
  safety:'หน้าสัมผัสวงจรความปลอดภัยเปิดอย่างน้อย 2 วินาที',
  signal:'ไม่ได้รับข้อมูลใหม่ของลิฟต์อย่างน้อย 90 วินาที',
  stale:'สถานะลิฟต์ไม่อัปเดตอย่างน้อย 90 วินาที',
  quality:'ข้อมูลลิฟต์ต้องตรวจสอบ',
  stream:'ไม่ได้รับข้อมูลใหม่จาก Gateway อย่างน้อย 30 วินาที',
};
export type NoticeKind=keyof typeof noticeLabels;
export type Notice={
  id:string; lift:Channel|0; kind:NoticeKind; first:string; end:string|null; ack:string|null;
  state:'present'|'unknown'|'normal';
};
export type Inbox={pending:number; items:Notice[]; recent:Notice[]; accepted?:string};
export const inboxPath='/api/notices';
export const pendingLimit=30;
export const recentLimit=6;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function ackPath(id:string){
  if(typeof id!=='string' || !uuid.test(id)) throw new Error('Invalid notice');
  return inboxPath+'/'+id+'/ack';
}
export function noticeId(method:string,path:string) {
  if(method==='GET' && path===inboxPath) return null;
  if(method==='POST' && typeof path==='string' && path.length<96){
    const id=path.split('/')[3];
    if(ackPath(id)===path) return id;
  }
  throw new Error('Invalid notice request');
}
function isNotice(n:Notice){
  const valid=(d:string)=>typeof d==='string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(d);
  return n && typeof n.id==='string' && uuid.test(n.id) && Object.hasOwn(noticeLabels,n.kind) &&
    (n.kind==='stream'?n.lift===0:n.lift!==0 && n.lift!==4 && channels.includes(n.lift)) &&
    ['present','unknown','normal'].includes(n.state) && valid(n.first) &&
    (n.ack===null || valid(n.ack)) && (n.state==='normal'?valid(n.end as string):n.end===null);
}
export function verifiedInbox(box:Inbox,acknowledged?:string) {
  if(!box || !Number.isSafeInteger(box.pending) || box.pending<0 ||
     !Array.isArray(box.items) || box.items.length!==Math.min(box.pending,pendingLimit) ||
     !Array.isArray(box.recent) || box.recent.length>recentLimit ||
     !box.items.every(n=>isNotice(n) && n.ack===null && n.id!==acknowledged) ||
     !box.recent.every(n=>isNotice(n) && n.ack!==null) ||
     new Set([...box.items,...box.recent].map(n=>n.id)).size!==box.items.length+box.recent.length ||
     box.accepted!==acknowledged) throw new Error('Unconfirmed notice response');
  return box;
}

// A condition and its acknowledgement are independent. An observation may
// change the condition, but only an explicit acknowledgement consumes a notice.
export type Signal={lift:Channel|0; kind:NoticeKind; value:boolean|null; count?:number|null};
export type Evidence={at:number; seen:Set<Channel>; since:Map<string,number>; signals:Signal[]};
export function evidence(s:Snapshot,previous?:Evidence):Evidence {
  const seen=new Set(previous?.seen);
  const since=new Map<string,number>();
  const signals:Signal[]=[{lift:0,kind:'stream',value:false}];
  const at=s.sourceTime;
  function held(key:string,minimum:number) {
    const start=previous && at>previous.at && at-previous.at<10_000 ? previous.since.get(key)??at : at;
    since.set(key,start);
    return at-start>=minimum;
  }
  for(const lift of channels){
    if(lift===4) continue;
    const r=s.rows.get(lift);
    if(!r){
      // Require a previously observed channel and continuing valid reports
      // from the other lifts. An outage of the entire feed is one incident.
      if(seen.has(lift) && held('quiet'+lift,90000)) signals.push({kind:'signal',lift,value:true});
      continue;
    }
    seen.add(lift);
    const flags=indications(r);
    if(r.live===true && r.hearing===true && r.heardAge===null) flags.signal=false;
    if(flags.safety){
      const from=r.safetyOpenSince?Date.parse(r.safetyOpenSince.replace(' ','T')+'+07:00'):NaN;
      // A reported opening can contradict an older observation. Prefer its
      // more recent starting point over counting across a re-open.
      const confirmed=held('contact'+lift,2000);
      if(!(Number.isFinite(from)? at-from>=2000 : confirmed)) flags.safety=null;
    }
    if(flags.signal){
      const enough=held('quiet'+lift,90000);
      if(!(r.heardAge!==null ? r.heardAge>=90 : enough)) flags.signal=null;
    }
    for(const kind of Object.keys(flags) as Array<keyof typeof flags>){
      signals.push({lift,kind,value:flags[kind],count:kind==='alarm' ? r.alarmCount : null});
    }
  }
  return {at,seen,since,signals};
}

export type Episode=Notice & {level:number|null; current:number};
export function transitions(active:Episode[],signals:Signal[],at:number,received=at):Episode[] {
  const changes:Episode[]=[];
  const remaining=new Map(active.map(e=>[e.kind+e.lift,e]));
  const source=stamp(at);
  for(const {kind,lift,value,count} of signals){
    if(value===null) continue;
    // The feed timer measures time at the receiver. Its start and end
    // must not mix the two clocks when the source runs a few seconds behind.
    const first=kind==='stream'?stamp(received):source;
    const key=kind+lift;
    const old=remaining.get(key);
    remaining.delete(key);
    if(!value){
      if(old) changes.push({...old,state:'normal',end:first,current:0});
      continue;
    }
    if(old){
      if(count==null || old.level===null || count<=old.level){
        const level=count??old.level;
        if(old.state!=='present' || old.level!==level) changes.push({...old,state:'present',level});
        continue;
      }
      // The source reports totals, not stable event IDs. A rise is new
      // evidence. We cannot give the old episode a false resolution time.
      changes.push({...old,state:'unknown',current:0});
    }
    changes.push({id:crypto.randomUUID(),lift,kind,first,end:null,ack:null,state:'present',level:count??null,current:1});
  }
  for(const e of remaining.values()) if(e.state!=='unknown') changes.push({...e,state:'unknown'});
  return changes;
}

// Direct browser preview only. Private displays always use the shared journal,
// including on errors, to avoid confirming an incident only on one screen.
export function sessionInbox(start:number){
  let last=start;
  let quiet=false;
  let previous:Evidence|undefined;
  const byId=new Map<string,Episode>();
  function add(signals:Signal[],time:number){
    const current=[...byId.values()].filter(n=>n.current);
    for(const item of transitions(current,signals,time,Date.now())) byId.set(item.id,item);
    const done=[...byId.values()].filter(n=>n.ack!==null && !n.current);
    for(const item of done.slice(0,-recentLimit)) byId.delete(item.id);
  }
  const read=():Inbox=>{
    const all=[...byId.values()];
    const items=all.filter(n=>n.ack===null);
    return {items:items.slice(0,pendingLimit),pending:items.length,
      recent:all.filter(n=>n.ack!==null).sort((a,b)=>b.ack!.localeCompare(a.ack!)).slice(0,recentLimit)};
  };
  return {
    update(snapshot:Snapshot|null,tick:number){
      const overdue=!quiet && tick-last>=30000;
      if(overdue){
        quiet=true;
        add([{lift:0,kind:'stream',value:true}],Date.now());
      }
      if(snapshot && (!previous || snapshot.sourceTime>previous.at)){
        previous=evidence(snapshot,previous);
        last=tick;
        quiet=false;
        add(previous.signals,previous.at);
      }else if(!overdue) return;
      return read();
    },
    ack(id:string){
      const item=byId.get(id);
      if(!item) throw new Error('Unknown notice');
      byId.set(id,{...item,ack:item.ack??stamp(Date.now())});
      return {...read(),accepted:id};
    },
  };
}
