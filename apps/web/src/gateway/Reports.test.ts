import {afterEach,describe,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openArchive} from '../../scripts/viewer-recovery/history';
import {csv,defaultQuery,parseQuery,reportUrl,stamp,sessionReport} from './reports';
import {parseSnapshot} from './observations';

const t=Date.parse('2026-01-01T00:00:02+07:00');
const dt=(time:number)=>new Date(time+7*3600000).toISOString().slice(0,19).replace('T',' ');
const q={...defaultQuery(t),from:'2025-12-31'};
const stop=(secs:number,by=false)=>({at:dt(t-secs*1000),code:3,floor:'2',by});
const row=(lift=1,patch:Record<string,unknown>={})=>({lift,floor:'2',code:3,live:true,hearing:true,
  problems:[],last_heard_age_s:2,running:false,direction:null,stops:[],...patch});
const dirs:string[]=[];
const open:ReturnType<typeof openArchive>[]=[];
function disk(){const dir=mkdtempSync(join(tmpdir(),'hud-test-'));dirs.push(dir);return join(dir,'test.db')}
function archive(file=':memory:',days=90){const db=openArchive(file,days);open.push(db);return db}
function send(store:ReturnType<typeof archive>,ms:number,lifts:unknown[],extra={}){
 const now=t+ms;return store.record(JSON.stringify({now:dt(now),lifts,...extra}),now,ms);
}
afterEach(()=>{for(const a of open.splice(0))a.close();for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})});

describe('private report journal',()=>{
 it('uses only observed stops across days, preserves bounds and deduplicates after reopening',()=>{
   const file=disk(),db=archive(file);
   const stops=[stop(8,true),stop(1),stop(-1),{...stop(0),at:'2025-02-30 12:00:00'},
     {...stop(2),floor:null,code:4},{...stop(2),code:9,floor:'6–8'}];
   const list=[row(1,{stops}),row(5,{stops:[{...stop(0),code:9,floor:'7'}]}),row(4,{alarm_active:true,stops})];
   send(db,0,list);send(db,0,list);
   db.close();const reopened=archive(file);
   send(reopened,2000,list.map(x=>({...x,stops:x.lift===1?stops.slice(0,2):x.stops})));
   const data=reopened.read(q);
   expect(data.total).toBe(3);
   expect(data.rows.map(r=>[r.lift,r.floor,r.timing])).toEqual([[5,'7','stop'],[1,'2','stop'],[1,'2','by']]);
   expect(data.alarmAvailable).toBe(false);
   expect(reopened.read({...q,from:'2026-01-01'}).total).toBe(2);
   expect(reopened.read({...q,to:'2025-12-31',lift:1}).total).toBe(1);
   expect(reopened.read({...q,floor:'7'}).total).toBe(1);
   expect(reopened.read({...q,lift:4}).total).toBe(0);
   expect(reopened.read({...q,kind:'alarm'}).total).toBe(0);
   expect(reopened.read({...q,floor:'3'}).total).toBe(0);
 });
 it('keeps observations distinct from alarms and gives times without making up clear transitions',()=>{
   const db=archive();
   const data={alarm_active:true,activeAlarmCount:2,safety_closed:false,safety_open_since:dt(t-2000),
     safety_since_at_least:true,serviceStatus:'OUT_OF_SERVICE',problems:['internal'],hearing:false};
   send(db,0,[row(2,data)]);send(db,2000,[row(2,data)]);
   const all=db.read(q);
   expect(all.alarmAvailable).toBe(true);
   expect(all.total).toBe(5);
   expect(all.rows.map(r=>r.kind).sort()).toEqual(['alarm','quality','safety','service','signal']);
   expect(all.rows.find(r=>r.kind==='safety')).toMatchObject({at:dt(t-2000),timing:'by',first:dt(t)});
   expect(all.rows.find(r=>r.kind==='alarm')).toMatchObject({timing:'observed',at:dt(t),last:dt(t+2000),end:null});
   expect(JSON.stringify(all)).not.toContain('internal');
   send(db,4000,[row(2,{alarm_active:false,safety_closed:true})]);
   expect(db.read({...q,kind:'service'}).rows[0]).toMatchObject({state:'uncertain',end:null});
   expect(db.read({...q,kind:'alarm'}).rows[0]).toMatchObject({state:'closed',end:dt(t+4000)});
   send(db,6000,[row(2,{activeAlarmCount:1})]);
   expect(db.read({...q,kind:'alarm'}).total).toBe(2);
   expect(db.read({...q,kind:'attention'}).total).toBe(6);
   expect(db.read({...q,lift:3}).alarmAvailable).toBe(false);
 });
 it('never equates old data or a stale ST to an equipment alarm',()=>{
   const db=archive();
   const st=(ms:number,age:number)=>({last_valid_st_at:new Date(t+ms-age).toISOString(),
     last_valid_st_age_s:age/1000,st_freshness:age>=90000?'STALE':'VALID'});
   send(db,0,[row(3,st(0,89999))],{st_sampled_at:new Date(t).toISOString()});
   expect(db.read(q).total).toBe(0);
   send(db,1000,[row(3,st(1000,90000))],{st_sampled_at:new Date(t+1000).toISOString()});
   expect(db.read(q).rows[0]).toMatchObject({kind:'stale',at:dt(t+1000)});
   send(db,2000,[row(3)]);
   expect(db.read(q).rows[0]).toMatchObject({state:'uncertain',end:null});
   expect(db.read({...q,kind:'alarm'}).alarmAvailable).toBe(false);
   send(db,3000,[row(3,{safety_closed:false,live:false,problems:['bad']})]);
   expect(db.read({...q,kind:'safety'}).total).toBe(0);
 });
 it('rejects invalid, repeated, retrograde and expired snapshots without changing past records',()=>{
   const file=disk(),db=archive(file);
   send(db,0,[row(1,{stops:[stop(1)]})]);
   send(db,0,[row(1,{alarm_active:true})]);send(db,-2000,[row(2,{alarm_active:true})]);
   const bad=JSON.stringify({now:dt(t+4000),lifts:[row(1,{alarm_active:true})]});
   expect(db.record(bad,t+14000,14000)).toBe(false);
   expect(db.record(bad,t-10000,10)).toBe(false);
   expect(db.record('{}',t,1)).toBe(false);
   expect(send(db,2000,[row(2),row(2)])).toBe(false);
   db.close();const other=archive(file);
   send(other,-1000,[row(2,{activeAlarmCount:2})]);
   expect(other.read(q).total).toBe(1);
 });
 it('ends uncertain episodes on gaps and maintains a limited calendar window without erasing recent stops',()=>{
   const db=archive(':memory:',30);
   send(db,0,[row(5,{alarm_active:true,stops:[stop(10)]})]);
   send(db,10000,[row(5,{alarm_active:false})]);
   expect(db.read({...q,kind:'alarm'}).rows[0]).toMatchObject({state:'uncertain',end:null});
   const tomorrow=30*86400000;
   send(db,tomorrow,[row(5,{stops:[stop(10),{...stop(0),at:dt(t+tomorrow)}]})]);
   expect(db.read(q).total).toBe(0);
   expect(db.read(defaultQuery(t+tomorrow))).toMatchObject({total:1,days:30});
 });
 it('holds a stable paged result when newer reports arrive and returns the complete matching export',()=>{
   const db=archive();
   for(let i=0;i<45;i++)send(db,i*1000,[row(1,{stops:[{...stop(1),at:dt(t+i*1000)}]})]);
   const first=db.read(q);
   expect(first.total).toBe(45);expect(first.rows.length).toBeLessThan(first.total);
   send(db,46000,[row(1,{stops:[{...stop(0),at:dt(t+44000+2000)}]})]);
   const frozen={...q,through:first.through};
   const second=db.read({...frozen,page:2});
   expect(second.total).toBe(45);expect(second.rows[0].at<first.rows.at(-1)!.at).toBe(true);
   const exported=db.read({...frozen,batch:true});
   expect(exported.rows).toHaveLength(45);
   expect(db.read(q).total).toBe(46);
   expect(csv(exported.rows).split('\r\n')).toHaveLength(46);
 });
});
it('records only observed transitions in session preview and never claims to persist them',()=>{
 const session=sessionReport();
 for(const s of [0,2000,4000]){
   session.add(parseSnapshot({now:dt(t+s),lifts:[row(1,{stops:[stop(1)],alarm_active:s<4000})]},s));
 }
 expect(session.read(q)).toMatchObject({total:2,days:null});
 expect(session.read({...q,kind:'alarm'}).rows[0].state).toBe('closed');
});
it('does not resume an alarm as active across a receiver restart or clear it after a missing reading',()=>{
 const file=disk();const db=archive(file,30);
 send(db,0,[row(1,{alarm_active:true})]);db.close();
 const restored=archive(file,30);
 send(restored,1000,[row(1,{alarm_active:true})]);
 send(restored,2000,[row(1,{alarm_active:false})]);
 expect(restored.read(q).rows.map(e=>e.state)).toEqual(['closed','uncertain']);
 expect(restored.record('{"now":"2026-01-01 00:00:06","lifts":[]}',t+4000,4000)).toBe(false);
});
it('holds ambiguous positions out of floor filters and neutralizes spreadsheet expressions',()=>{
 const db=archive();
 send(db,0,[row(1,{running:true,code:4,floor:'2–3',alarm_active:true})]);
 const e=db.read(q).rows[0];
 expect(e.floor).toBe(null);
 expect(csv([{...e,floor:'=1+1'}])).toContain("\"'=1+1\"");
 expect(()=>archive(':memory:',180)).toThrow();
});
it('only exports rows matching a stable cut and masks future resolution across pages',()=>{
 const db=archive(); send(db,0,[row(1,{out_of_service:true})]);
 const top=db.read(q);
 send(db,2000,[row(1,{out_of_service:false})]);
 expect(db.read({...q,through:top.through}).rows).toEqual(top.rows);
 expect(db.read(q).rows[0].state).toBe('closed');
});
it('uses ICT dates, validates report windows and only accepts supported search criteria',()=>{
 expect(stamp(t)).toBe('2026-01-01 00:00:02');
 expect(defaultQuery(t).from).toBe('2026-01-01');
 expect(parseQuery(reportUrl(q))).toEqual(q);
 for(const bad of [{from:'2026-02-30'},{from:'2026-01-02'},{floor:'=cmd()'},{lift:6},{kind:'any'},{page:-1},{page:1.5}]){
   expect(()=>parseQuery(reportUrl({...q,...bad} as typeof q))).toThrow();
 }
 for(const tail of ['&lift=2','&unknown=1','&from=NaN','#bad'])expect(()=>parseQuery(reportUrl(q)+tail)).toThrow();
});
