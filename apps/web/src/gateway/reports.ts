import {channels,type Channel,type Observation,type Snapshot} from './observations';

export const liftNames:Record<Channel,string>={1:'T3-PL-01',2:'T3-PL-02',3:'T3-PL-03',4:'T3-PL-04',5:'T3-FL-01'};
export const eventNames={
  stop:'จอดที่ชั้น',alarm:'สัญญาณแจ้งเตือน',service:'งดให้บริการ',safety:'หน้าสัมผัส SAFETY เปิด',
  signal:'ขาดสัญญาณ',stale:'สถานะลิฟต์ไม่อัปเดต',quality:'ตรวจสอบข้อมูล',
};
export const kindNames={all:'ทุกเหตุการณ์',attention:'ทุกเรื่องที่ต้องตรวจสอบ',...eventNames};
export const floors=['B1',...Array.from({length:44},(_,i)=>String(i+1))];
export const timingNames={stop:'เวลาลิฟต์จอด',by:'เกิดขึ้นแล้ว ณ เวลานี้',observed:'พบครั้งแรก',contact:'เวลาเปิดที่รายงาน'};
export const stateNames={recorded:'บันทึกจอด',seen:'พบในข้อมูลล่าสุด',closed:'พบว่ากลับปกติ',uncertain:'ไม่ทราบเวลาสิ้นสุด'};
export type Kind=keyof typeof eventNames;
export type EventRow={
  lift:Channel; kind:Kind; at:string; floor:string|null; timing:keyof typeof timingNames;
  first:string; last:string; end:string|null; state:keyof typeof stateNames;
};
export type Query={
  from:string; to:string; lift:0|Channel; kind:keyof typeof kindNames; floor:string;
  page:number; through:number; batch:boolean;
};
export type Results={
  total:number; rows:EventRow[]; days:number|null; through:number; stops:number; alarms:number;
  alarmAvailable:boolean; counts:number[]; first:string|null; last:string|null; truncated:boolean;
};
export const pageSize=20, batchSize=250;
export const stamp=(time:number)=>new Date(time+7*3600000).toISOString().slice(0,19).replace('T',' ');
export const day=(time:number,offset=0)=>stamp(time+offset*86_400_000).slice(0,10);
export function defaultQuery(time:number):Query {
  return {from:day(time),to:day(time),lift:0,kind:'all',floor:'',page:1,through:0,batch:false};
}
function validDate(s:string) {
  const ms=Date.parse(s+'T00:00:00Z');
  return /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===s;
}
export function validate(q:Query) {
  if(!validDate(q.from) || !validDate(q.to) || q.from>q.to ||
     !(q.lift===0 || channels.includes(q.lift)) || !Object.hasOwn(kindNames,q.kind) ||
     !(q.floor==='' || floors.includes(q.floor)) ||
     !Number.isSafeInteger(q.page) || q.page<1 || q.page>1_000_000 ||
     !Number.isSafeInteger(q.through) || q.through<0 || q.through>253402275599000 ||
     typeof q.batch!=='boolean') throw new Error('Invalid report request');
  return q;
}
export function reportUrl(q:Query) {
  validate(q);
  const {from,to,lift,kind,floor,page,through,batch}=q;
  return '/api/reports?'+new URLSearchParams({from,to,lift:String(lift),kind,floor,page:String(page),
    through:String(through),batch:batch?'1':'0'}).toString();
}
export function parseQuery(path:string):Query {
  if(typeof path!=='string' || path.length>256 || !path.startsWith('/api/reports?')) throw new Error('Invalid report path');
  const params=new URLSearchParams(path.slice('/api/reports?'.length));
  const q:Query={from:params.get('from')!,to:params.get('to')!,lift:Number(params.get('lift')) as Query['lift'],
    kind:params.get('kind') as Query['kind'],floor:params.get('floor')!,page:Number(params.get('page')),
    through:Number(params.get('through')),batch:params.get('batch')==='1'};
  if(reportUrl(q)!==path) throw new Error('Invalid report parameters');
  return q;
}
export function csv(rows:EventRow[]) {
  const line=(fields:(string|null)[])=>fields.map(value=>{
    const s=(value??'').replace(/"/g,'""');
    return '"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s+'"';
  }).join(',');
  return ['\uFEFF'+line(['วันเวลา (ไทย)','ที่มาของเวลา','ลิฟต์','เหตุการณ์','ชั้นที่รายงาน','พบครั้งแรก','พบล่าสุด','พบว่ากลับปกติ','ผล']),
    ...rows.map(r=>line([r.at,timingNames[r.timing],liftNames[r.lift],eventNames[r.kind],r.floor,
      r.kind==='stop'?null:r.first,r.kind==='stop'?null:r.last,r.end,stateNames[r.state]]))].join('\r\n');
}

// A missing reading ends our ability to follow an episode. Only an explicit
// normal indication in a continuous stream can supply a recovery time.
type Indications=Record<Exclude<Kind,'stop'>,boolean|null>;
export function indications(r:Observation):Indications {
  const live=r.live===true;
  const quiet=r.hearing===false || (r.heardAge!==null && r.heardAge>=90);
  return {
    alarm:live && r.alarmKnown ? r.alarm : null,
    service:live && r.serviceKnown ? r.outOfService : null,
    safety:live && r.safetyClosed!=null ? !r.safetyClosed : null,
    signal:quiet ? true : r.hearing===true && r.heardAge!==null ? false : null,
    stale:r.st ? r.st.ageMs>=90000 : null,
    quality:live && r.issuesKnown ? r.issues>0 || (r.passing && r.running===false) : null,
  };
}
export function changes(s:Snapshot,previous:number,active:EventRow[],since:string) {
  const next:EventRow[]=[];
  const positions=new Map<string,EventRow>();
  const continuous=s.sourceTime-previous<10_000;
  const flags=new Map([...s.rows].map(([id,r])=>[id,indications(r)]));
  for(const e of active) {
    if(e.kind==='stop' || e.at<since) continue;
    const value=continuous?flags.get(e.lift)?.[e.kind]:null;
    if(value===true) {
      positions.set(e.lift+e.kind,e);
      next.push({...e,last:s.stamp});
    } else {
      next.push({...e,state:value===false?'closed':'uncertain',end:value===false?s.stamp:null});
    }
  }
  for(const [lift,r] of s.rows) {
    const base={lift,first:s.stamp,last:s.stamp,end:null};
    for(const stop of r.stops) {
      if(stop.at<since || !floors.includes(stop.label)) continue;
      next.push({...base,kind:'stop',at:stop.at,timing:stop.by?'by':'stop',floor:stop.label,state:'recorded'});
    }
    const current=flags.get(lift)!;
    for(const kind of Object.keys(current) as (keyof Indications)[]) {
      if(!current[kind] || positions.has(lift+kind)) continue;
      const opened=kind==='safety' && r.safetyOpenSince && r.safetyOpenSince>=since ? r.safetyOpenSince : null;
      const floor=!r.passing && r.live===true && r.label && floors.includes(r.label) ? r.label : null;
      next.push({...base,kind,at:opened??s.stamp,floor,state:'seen',
        timing:opened?(r.safetyBy?'by':'contact'):'observed'});
    }
  }
  return next;
}
export const keyOf=(r:EventRow)=>r.lift+':'+r.kind+':'+(r.kind==='stop'?r.at:r.first);
export function summary():Pick<Results,'total'|'stops'|'alarms'|'counts'> {
  return {total:0,stops:0,alarms:0,counts:[0,0,0,0,0,0]};
}
export function sessionReport() {
  // Development and direct browser preview have no access to the private journal.
  const events=new Map<string,EventRow>();
  const known=new Map<Channel,string>();
  let first:string|null=null, latest=0, truncated=false;
  let active:EventRow[]=[];
  return {
    add(s:Snapshot) {
      if(s.sourceTime<=latest) return;
      const updates=changes(s,latest,active,'');
      active=updates.filter(e=>e.state==='seen');
      for(const e of updates){
        const key=keyOf(e);
        if(e.kind!=='stop'||!events.has(key)) events.set(key,e);
      }
      for(const [id,r] of s.rows) if(r.alarmKnown) known.set(id,s.stamp);
      latest=s.sourceTime;
      first??=s.stamp;
      while(events.size>2000) {
        const key=[...events].find(([,row])=>row.state!=='seen')?.[0];
        if(!key) break;
        events.delete(key);truncated=true;
      }
    },
    read(query:Query):Results {
      const q=validate(query);
      const through=q.through || latest;
      const size=q.batch?batchSize:pageSize;
      const offset=(q.page-1)*size;
      const list=[...events.values()].filter(r=>r.at>=q.from && r.at.slice(0,10)<=q.to && r.first<=stamp(through) &&
        (!q.lift || q.lift===r.lift) && (!q.floor || r.floor===q.floor) &&
        (q.kind==='all'||q.kind===r.kind||(q.kind==='attention' && r.kind!=='stop')));
      list.sort((a,b)=>b.at.localeCompare(a.at)||a.lift-b.lift||a.kind.localeCompare(b.kind)||b.first.localeCompare(a.first));
      const totals=summary();
      for(const e of list) {
        totals.total++;totals.counts[e.lift]++;
        if(e.kind==='stop') totals.stops++;
        if(e.kind==='alarm') totals.alarms++;
      }
      return {...totals,through,days:null,truncated,rows:list.slice(offset,offset+size),
        first,last:latest?stamp(latest):null,alarmAvailable:[...known].some(([id,at])=>
          (!q.lift || q.lift===id) && at>=q.from && at.slice(0,10)<=q.to)};
    },
  };
}
