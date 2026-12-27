// Read-only Gateway Viewer DTOs. These are not LMS-NG platform events.
export const channels = [1, 2, 3, 4, 5] as const;
export type Channel = typeof channels[number];
export type Stop = { at:string; label:string; by:boolean };
type StSample = { at:number; ageMs:number };
type Freshness = 'VALID'|'STALE'|'UNKNOWN';
export type Observation = {
  st:StSample|null;
  channel:Channel; code:number|null; label:string|null; direction:'up'|'down'|null;
  running:boolean|null|undefined; hearing:boolean|null|undefined; live:boolean|null|undefined; heardAge:number|null;
  since:string|null; asOf:string|null; approximate:boolean|null|undefined; issues:number; stops:Stop[];
  alarmKnown:boolean; alarmCount?:number|null; serviceKnown:boolean; issuesKnown:boolean;
  safetyClosed:boolean|null|undefined; safetyOpenSince:string|null; safetyBy:boolean;
  history:'missing'|'invalid'|'reported';
  viewerText:string|null; passing:boolean; alarm:boolean; outOfService:boolean;
};
export type Snapshot = {
  stamp:string; sourceTime:number; received:number; rows:Map<Channel,Observation>;
  unverifiedChannel:boolean; ageAtReceipt:number;
  stHistory?:Map<Channel,StSample & {received:number}>;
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

// Both instants belong to the Gateway. Do not subtract a Gateway timestamp
// from the Dell wall clock or use board beacons as ST measurements.
function utcMillis(value:unknown) {
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return null;
  const ms=Date.parse(value);
  return Number.isFinite(ms)&&new Date(ms).toISOString()===value ? ms : null;
}
const stLimitMs=90_000;
function stSample(item:Record<string,unknown>,sampled:number|null):StSample|null {
  const at=utcMillis(item.last_valid_st_at);
  if(sampled===null || at===null || at>sampled) return null;
  const ageMs=sampled-at;
  if(item.last_valid_st_age_s!==ageMs/1000 ||
     item.st_freshness!==(ageMs>=stLimitMs?'STALE':'VALID')) return null;
  return {at,ageMs};
}

// Preserve omission separately from explicit null/invalid and false.
function flag(value:unknown) {
  return value===undefined ? undefined : typeof value==='boolean' ? value : null;
}

// W-05 only. Validate the supplied Viewer label against the service profile
// in lift_decode.py (LIFT-02 review, 2026-12-13). Never fill a missing label.
const serviceIntervals = new Map([[4,'2-3'],[11,'8-9']]);
const passengerIntervals = new Map<number,string>([...serviceIntervals,[9,'6-8']]);
function intervalAt(channel:Channel,code:number|null) {
  return code===null ? undefined : (channel===5 ? serviceIntervals : passengerIntervals).get(code);
}

// An explicitly named Viewer interval, never interpolated from two snapshots.
export function passageText(row:Observation) {
  if(!row.passing || !row.label) return null;
  const [lower,upper]=row.label.split(/[-–]/);
  return 'อยู่ระหว่างชั้น '+lower+' กับ '+upper;
}
function matchesServiceLabel(code:number, floor:string) {
  const transit=serviceIntervals.get(code);
  if(transit) return floor.replace('–','-')===transit;
  if(code===1) return floor==='B1';
  if(code<=3) return floor===String(code-1);
  return floor===String(code-(code<=10?2:3));
}

// Only show the Gateway's label. Never derive a landing from the draw position.
function position(channel:Channel, item:Record<string,unknown>) {
  const raw=item.code;
  const code=typeof raw==='number' && Number.isInteger(raw) && raw>0 && raw<=(channel===5 ? 47 : 46) ? raw : null;
  const floor=typeof item.floor==='string' ? item.floor : '';
  const interval=/^[1-9][-–][1-9]$/.test(floor);
  const viewerText=code!==null && (interval || /^(B1|[1-9]|[1-3]\d|4[0-4])$/.test(floor)) ? floor : null;
  if(channel===5) {
    const label=code!==null && matchesServiceLabel(code,floor) ? viewerText : null;
    return {code,label,viewerText:interval?label:viewerText,passing:interval && label!==null};
  }
  const expected=intervalAt(channel,code);
  const matches=interval ? floor.replace('–','-')===expected : !expected;
  const label=matches?viewerText:null;
  const passing=!!expected && (label!==null || (item.floor===null && item.running===true && Array.isArray(item.problems) && !item.problems.length));
  return {code,label,viewerText,passing};
}

export function parseSnapshot(data:unknown, received:number):Snapshot {
  if(!record(data) || !Array.isArray(data.lifts) || data.lifts.length>channels.length) throw new SnapshotError('schema');
  const stamp=time(data.now);
  const sourceTime=Date.parse((stamp??'').replace(' ','T')+'+07:00');
  if(!stamp || !Number.isFinite(sourceTime)) throw new SnapshotError('clock');
  const sampled=utcMillis(data.st_sampled_at);
  const reference=sampled!==null && Math.floor(sampled/1000)*1000===sourceTime ? sampled : null;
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
        if(intervalAt(channel,code)) continue;
        if(at && at<=stamp && code!==null) stops.push({at,label:label??'รหัส '+code,by:stop.by===true});
      }
      stops.sort((a,b)=>b.at.localeCompare(a.at));
    }
    const openSince=time(item.safety_open_since);
    const alarmCount=item.activeAlarmCount;
    rows.set(channel,{
      channel,...position(channel,item),st:stSample(item,reference),
      alarmCount:typeof alarmCount==='number' && Number.isSafeInteger(alarmCount) && alarmCount>=0 ? alarmCount : null,
      alarmKnown:typeof item.alarm_active==='boolean' ||
        (typeof alarmCount==='number' && Number.isSafeInteger(alarmCount) && alarmCount>=0),
      serviceKnown:typeof item.out_of_service==='boolean' || item.serviceStatus==='OUT_OF_SERVICE' || item.serviceStatus==='IN_SERVICE',
      issuesKnown:Array.isArray(item.problems),
      safetyClosed:flag(item.safety_closed),safetyOpenSince:openSince && openSince<=stamp ? openSince : null,
      safetyBy:item.safety_since_at_least!==false,
      alarm:item.alarm_active===true || (typeof item.activeAlarmCount==='number' &&
        Number.isSafeInteger(item.activeAlarmCount) && item.activeAlarmCount>0),
      outOfService:item.out_of_service===true || item.serviceStatus==='OUT_OF_SERVICE',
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
  // Keep one high-water mark per car across missing or out-of-order reports.
  // An unchanged ST must not turn green again because network latency varied.
  const stHistory=new Map(feed.snapshot?.stHistory);
  const rows=new Map(snapshot.rows);
  for(const [id,row] of rows) {
    if(!row.st) continue;
    const prior=stHistory.get(id);
    if(prior && row.st.at<prior.at) {
      rows.set(id,{...row,st:null});
      continue;
    }
    const elapsed=prior && row.st.at===prior.at
      ? prior.ageMs+Math.max(0,snapshot.received-prior.received) : 0;
    const st={at:row.st.at,ageMs:Math.max(row.st.ageMs,elapsed)};
    rows.set(id,{...row,st});
    stHistory.set(id,{...st,received:snapshot.received});
  }
  return {snapshot:{...snapshot,rows,stHistory,ageAtReceipt:Math.max(0,wallNow-incoming.sourceTime)},failed:false};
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

export function describe(row:Observation|undefined,link:Link,elapsed:number,sinceReceipt=elapsed) {
  const heard=row?.heardAge!=null ? Math.floor(row.heardAge+Math.max(0,elapsed)/1000) : null;
  const st=link==='connected' ? row?.st : null;
  const stMs=st ? st.ageMs+Math.max(0,sinceReceipt) : null;
  const stAge=stMs===null ? null : Math.floor(stMs/1000);
  const sourceFreshness:Freshness=stMs===null?'UNKNOWN':stMs>=stLimitMs?'STALE':'VALID';
  const reason=!row?'ไม่มีข้อมูล':row.outOfService?'งดให้บริการ':row.alarm?'มีสัญญาณแจ้งเตือน':link!=='connected'?'ค่าล่าสุด':
    sourceFreshness==='STALE'?'สถานะลิฟต์ไม่อัปเดต':
    row.hearing==null?'ไม่ทราบสัญญาณ':!row.hearing?'ขาดสัญญาณ':
    heard===null?'ไม่ทราบอายุ':heard>=90?'ขาดสัญญาณ':row.live!==true?'รอยืนยันตำแหน่ง':
    row.issues>0||(row.passing && row.running===false)?'ตรวจสอบข้อมูล':row.running==null?'ไม่ทราบสถานะ':row.code===null?'ไม่ทราบตำแหน่ง':null;
  // Even a recent frame only establishes the age of a report, never physical motion.
  const reported=reason||!row?null:!row.running?'จอด':row.direction==='up'?'ขึ้น':row.direction==='down'?'ลง':'วิ่ง';
  return {heard,reported,moving:false,sourceFreshness,stAge,stAt:st?.at??null,
    action:reason??'รายงานล่าสุด · '+reported,reason:reason??(st?'รายงานล่าสุด':'ยังไม่ทราบเวลาอัปเดต'),
    aging:heard!==null && heard>=75 && heard<90};
}
