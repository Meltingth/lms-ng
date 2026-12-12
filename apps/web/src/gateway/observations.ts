// Read-only Gateway Viewer DTOs. These are not LMS-NG platform events.
export const channels = [1, 2, 3, 4, 5] as const;
export type Channel = typeof channels[number];
export type Stop = { at:string; label:string; by:boolean };
export type Observation = {
  channel:Channel; code:number|null; label:string|null; direction:'up'|'down'|null;
  running:boolean|null; hearing:boolean; live:boolean; heardAge:number|null;
  since:string|null; asOf:string|null; approximate:boolean; issues:number; stops:Stop[];
  viewerText:string|null; passing:boolean;
};
export type Snapshot = {
  stamp:string; sourceTime:number; received:number; rows:Map<Channel,Observation>;
};
export type Feed = { snapshot:Snapshot|null; failed:boolean; clockSkew?:boolean };
export type Link = 'waiting'|'connected'|'lost'|'stale'|'clock';

const record = (v:unknown):v is Record<string,unknown> => typeof v==='object' && v!==null && !Array.isArray(v);
function time(v:unknown) {
  if(typeof v!=='string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v)) return null;
  const iso=v.replace(' ','T');
  const millis=Date.parse(iso+'Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0,19)===iso ? v : null;
}
const seconds = (v:unknown) => typeof v==='number' && Number.isFinite(v) && v>=0 ? v : null;

// Only show the Gateway's label. Never derive a landing from the draw position.
function position(channel:Channel, item:Record<string,unknown>) {
  const raw=item.code;
  const code=typeof raw==='number' && Number.isInteger(raw) && raw>0 && raw<=(channel===5 ? 47 : 46) ? raw : null;
  const allowed=code!==null && (channel!==5 || [1,2,47].includes(code));
  const floor=typeof item.floor==='string' ? item.floor : '';
  const interval=/^[1-9][-–][1-9]$/.test(floor);
  const viewerText=code!==null && (interval || /^(B1|[1-9]|[1-3]\d|4[0-4])$/.test(floor)) ? floor : null;
  const passing=code!==null && (interval || (item.floor===null && item.running===true && Array.isArray(item.problems) && !item.problems.length));
  return {code,label:allowed?viewerText:null,viewerText,passing};
}

export function parseSnapshot(data:unknown, received:number):Snapshot {
  if(!record(data) || !Array.isArray(data.lifts) || data.lifts.length>channels.length) throw Error('Invalid response');
  const stamp=time(data.now);
  const sourceTime=Date.parse((stamp??'').replace(' ','T')+'+07:00');
  if(!stamp || !Number.isFinite(sourceTime)) throw Error('Missing Gateway clock');
  const rows=new Map<Channel,Observation>();
  for(const item of data.lifts) {
    if(!record(item)) throw Error('Malformed entry');
    const channel=channels.find(id=>id===item.lift);
    if(!channel || rows.has(channel)) throw Error('Ambiguous lift identity');
    const stops:Stop[]=[];
    if(Array.isArray(item.stops)) {
      for(const stop of item.stops.slice(-6)) {
        if(!record(stop)) continue;
        const at=time(stop.at);
        const {code,label}=position(channel,stop);
        if(at && code!==null) stops.push({at,label:label??'รหัส '+code,by:stop.by===true});
      }
      stops.sort((a,b)=>b.at.localeCompare(a.at));
    }
    rows.set(channel,{
      channel,...position(channel,item),
      direction:item.direction==='up'||item.direction==='down' ? item.direction : null,
      running:typeof item.running==='boolean' ? item.running : null,
      hearing:item.hearing===true,live:item.live===true,heardAge:seconds(item.last_heard_age_s),
      since:time(item.since),asOf:time(item.as_of),approximate:item.since_at_least===true,
      issues:Array.isArray(item.problems)?item.problems.length:1,stops,
    });
  }
  return {stamp,sourceTime,received,rows};
}

// A repeat from the viewer cache cannot renew age. Use the first receipt
// and a monotonic clock even when the workstation's time is adjusted.
export function accept(previous:Snapshot|null, incoming:Snapshot) {
  if(!previous || incoming.sourceTime>previous.sourceTime) return incoming;
  if(incoming.sourceTime<previous.sourceTime) throw Error('Regressive snapshot');
  return previous;
}
export function receive(feed:Feed, incoming:Snapshot, wallNow:number):Feed {
  // A faulty future timestamp must never poison the high-water mark.
  if(incoming.sourceTime-wallNow>5000) return {snapshot:feed.snapshot,failed:false,clockSkew:true};
  const snapshot=accept(feed.snapshot,incoming);
  return snapshot===feed.snapshot ? feed : {snapshot,failed:false};
}
export function linkOf(feed:Feed, now:number, wallNow:number):Link {
  if(feed.failed) return 'lost';
  if(feed.clockSkew) return 'clock';
  if(!feed.snapshot) return 'waiting';
  const age=wallNow-feed.snapshot.sourceTime;
  if(age < -5000) return 'clock';
  if(age>=10000 || now-feed.snapshot.received>=10000) return 'stale';
  return 'connected';
}
export function describe(row:Observation|undefined,link:Link,elapsed:number) {
  const heard=row?.heardAge!=null ? Math.floor(row.heardAge+Math.max(0,elapsed)/1000) : null;
  const reason=!row?'ไม่มีข้อมูล':link!=='connected'?'ค่าล่าสุด':!row.hearing?'ขาดสัญญาณ':
    heard===null?'ไม่ทราบอายุ':heard>=90?'ขาดสัญญาณ':!row.live?'รอยืนยันตำแหน่ง':row.issues>0?'ตรวจสอบข้อมูล':
    row.running===null?'ไม่ทราบสถานะ':row.code===null?'ไม่ทราบตำแหน่ง':null;
  const moving=!reason && row?.running===true;
  const action=reason??(!moving?'จอด':row?.direction==='up'?'กำลังขึ้น':row?.direction==='down'?'กำลังลง':'กำลังวิ่ง');
  return {heard,moving,action,reason,aging:heard!==null && heard>=75 && heard<90};
}
