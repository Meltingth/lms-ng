// Read-only Gateway Viewer DTOs. These are not LMS-NG platform events.
export const channels = [1, 2, 3, 4, 5] as const;
export type Channel = typeof channels[number];
export type Stop = { at:string; label:string; by:boolean };
export type Observation = {
  channel:Channel; code:number|null; label:string|null; direction:'up'|'down'|null;
  running:boolean|null|undefined; hearing:boolean|null|undefined; live:boolean|null|undefined; heardAge:number|null;
  since:string|null; asOf:string|null; approximate:boolean|null|undefined; issues:number; stops:Stop[];
  history:'missing'|'invalid'|'reported';
  viewerText:string|null; passing:boolean;
};
export type Snapshot = {
  stamp:string; sourceTime:number; received:number; rows:Map<Channel,Observation>;
  unverifiedChannel:boolean; ageAtReceipt:number;
};
export type Failure = 'lost'|'timeout'|'schema'|'identity'|'clock';
export class SnapshotError extends Error {
  constructor(readonly kind:Failure) { super(kind); }
}
export type Feed = { snapshot:Snapshot|null; failed:boolean; issue?:Failure };
export type Link = 'waiting'|'connected'|'stale'|Failure;

const record = (v:unknown):v is Record<string,unknown> => typeof v==='object' && v!==null && !Array.isArray(v);
function time(v:unknown) {
  if(typeof v!=='string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v)) return null;
  const iso=v.replace(' ','T');
  const millis=Date.parse(iso+'Z');
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0,19)===iso ? v : null;
}
const seconds = (v:unknown) => typeof v==='number' && Number.isFinite(v) && v>=0 ? v : null;

// Preserve omission separately from explicit null/invalid and false.
function flag(value:unknown) {
  return value===undefined ? undefined : typeof value==='boolean' ? value : null;
}
const anchors = new Map([[1,'B1'],[2,'1'],[47,'44']]);

// Only show the Gateway's label. Never derive a landing from the draw position.
function position(channel:Channel, item:Record<string,unknown>) {
  const raw=item.code;
  const code=typeof raw==='number' && Number.isInteger(raw) && raw>0 && raw<=(channel===5 ? 47 : 46) ? raw : null;
  const allowed=code!==null && (channel!==5 || anchors.get(code)===item.floor);
  const floor=typeof item.floor==='string' ? item.floor : '';
  const interval=/^[1-9][-–][1-9]$/.test(floor);
  const viewerText=code!==null && (interval || /^(B1|[1-9]|[1-3]\d|4[0-4])$/.test(floor)) ? floor : null;
  const passing=channel!==5 && code!==null && (interval || (item.floor===null && item.running===true && Array.isArray(item.problems) && !item.problems.length));
  return {code,label:allowed?viewerText:null,viewerText,passing};
}

export function parseSnapshot(data:unknown, received:number):Snapshot {
  if(!record(data) || !Array.isArray(data.lifts) || data.lifts.length>channels.length) throw new SnapshotError('schema');
  const stamp=time(data.now);
  const sourceTime=Date.parse((stamp??'').replace(' ','T')+'+07:00');
  if(!stamp || !Number.isFinite(sourceTime)) throw new SnapshotError('clock');
  const rows=new Map<Channel,Observation>();
  const seen=new Set<Channel>();
  for(const item of data.lifts) {
    if(!record(item)) throw new SnapshotError('schema');
    const channel=channels.find(id=>id===item.lift);
    if(!channel || seen.has(channel)) throw new SnapshotError('identity');
    seen.add(channel);
    // There is no approved registry binding or monitoring permission for W-04.
    if(channel===4) continue;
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
      running:flag(item.running),
      hearing:flag(item.hearing),live:flag(item.live),heardAge:seconds(item.last_heard_age_s),
      since:time(item.since),asOf:time(item.as_of),approximate:flag(item.since_at_least),
      history:item.stops===undefined?'missing':Array.isArray(item.stops)?'reported':'invalid',
      issues:Array.isArray(item.problems)?item.problems.length:1,stops,
    });
  }
  return {stamp,sourceTime,received,rows,ageAtReceipt:0,unverifiedChannel:seen.has(4)};
}

// A repeat from the viewer cache cannot renew age. Use the first receipt
// and a monotonic clock even when the workstation's time is adjusted.
export function accept(previous:Snapshot|null, incoming:Snapshot) {
  if(!previous || incoming.sourceTime>previous.sourceTime) return incoming;
  if(incoming.sourceTime<previous.sourceTime) throw new SnapshotError('clock');
  return previous;
}
export function receive(feed:Feed, incoming:Snapshot, wallNow:number):Feed {
  if(incoming.sourceTime-wallNow>5000) return {snapshot:feed.snapshot,failed:true,issue:'clock'};
  const snapshot=accept(feed.snapshot,incoming);
  if(snapshot===feed.snapshot) return feed;
  return {snapshot:{...snapshot,ageAtReceipt:Math.max(0,wallNow-incoming.sourceTime)},failed:false};
}

// A clock correction cannot erase time already spent in transit or in the browser.
export function snapshotAge(snapshot:Snapshot,now:number,wallNow:number) {
  return Math.max(snapshot.ageAtReceipt+Math.max(0,now-snapshot.received),wallNow-snapshot.sourceTime);
}
export function linkOf(feed:Feed,now:number,wallNow:number):Link {
  if(feed.failed) return feed.issue??'lost';
  if(!feed.snapshot) return 'waiting';
  if(feed.snapshot.sourceTime-wallNow>5000) return 'clock';
  if(snapshotAge(feed.snapshot,now,wallNow)>=10000) return 'stale';
  return 'connected';
}

// A timed-out reading stays held until a newer snapshot arrives, including after a wall-clock jump.
export function observeClock(feed:Feed,now:number,wallNow:number):Feed {
  if(!feed.snapshot || feed.failed) return feed;
  if(feed.snapshot.sourceTime-wallNow>5000) return {...feed,failed:true,issue:'clock'};
  const ageAtReceipt=wallNow-feed.snapshot.sourceTime-Math.max(0,now-feed.snapshot.received);
  return ageAtReceipt>feed.snapshot.ageAtReceipt ? {...feed,snapshot:{...feed.snapshot,ageAtReceipt}} : feed;
}

export function describe(row:Observation|undefined,link:Link,elapsed:number) {
  const heard=row?.heardAge!=null ? Math.floor(row.heardAge+Math.max(0,elapsed)/1000) : null;
  const reason=!row?'ไม่มีข้อมูล':link!=='connected'?'ค่าล่าสุด':
    row.hearing==null?'ไม่ทราบสัญญาณ':!row.hearing?'ขาดสัญญาณ':
    heard===null?'ไม่ทราบอายุ':heard>=90?'ขาดสัญญาณ':row.live!==true?'รอยืนยันตำแหน่ง':
    row.issues>0?'ตรวจสอบข้อมูล':row.running==null?'ไม่ทราบสถานะ':row.code===null?'ไม่ทราบตำแหน่ง':null;
  // R02 reports a last observation. Neither a beacon, live, as_of nor a new HTTP receipt proves valid ST.
  const reported=reason||!row?null:!row.running?'จอด':row.direction==='up'?'ขึ้น':row.direction==='down'?'ลง':'วิ่ง';
  return {heard,reported,moving:false,sourceFreshness:'UNKNOWN' as const,
    action:reason??'รายงานล่าสุด · '+reported,reason:reason??'ยังไม่ยืนยันอายุ ST',
    aging:heard!==null && heard>=75 && heard<90};
}
