import {afterEach,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openArchive} from '../../scripts/viewer-recovery/history';
import {defaultQuery,stamp} from './reports';

const start=Date.parse('2026-02-10T14:30:00+07:00');
const row=(lift=1,extra:Record<string,unknown>={})=>({lift,live:true,hearing:true,code:3,floor:'2',
  last_heard_age_s:1,running:false,problems:[],safety_closed:true,alarm_active:false,...extra});
const database:ReturnType<typeof openArchive>[]=[];
const dirs:string[]=[];
const open=(file=':memory:')=>{
  const db=openArchive(file,90);
  database.push(db);
  return db;
};
afterEach(()=>{
  for(const db of database.splice(0))db.close();
  for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});
});
const sample=(db:ReturnType<typeof open>,sec:number,lifts:unknown[],extra={})=>{
  const t=start+1000*sec;
  return db.record(JSON.stringify({now:stamp(t),lifts,...extra}),t,sec*1000);
};

it('keeps the first incident pending even after return to normal, gaps, duplicate samples and a restart',()=>{
  const dir=mkdtempSync(join(tmpdir(),'hud-notice-'));dirs.push(dir);
  const file=join(dir,'archive.db');
  const db=open(file);
  const alarm=row(2,{alarm_active:true});
  expect(sample(db,0,[alarm])).toBe(true);
  expect(sample(db,0,[row(2)])).toBe(false);
  sample(db,2,[alarm]);
  const first=db.bell.read();
  expect(first.pending).toBe(1);
  expect(first.items[0]).toMatchObject({lift:2,kind:'alarm',state:'present',first:stamp(start),ack:null});
  sample(db,4,[row(2,{alarm_active:null})]);
  expect(db.bell.read().items[0].state).toBe('unknown');
  sample(db,6,[alarm]);
  expect(db.bell.read().pending).toBe(1);
  sample(db,8,[row(2)]);
  db.close();
  const again=open(file);
  expect(again.bell.read().items[0]).toMatchObject({id:first.items[0].id,state:'normal',end:stamp(start+8000),ack:null});
  sample(again,10,[alarm]);
  expect(again.bell.read().pending).toBe(2);
  const result=again.bell.ack(first.items[0].id,start+11000);
  expect(result.accepted).toBe(first.items[0].id);
  expect(result.pending).toBe(1);
  expect(result.recent[0].ack).toBe(stamp(start+11000));
  expect(again.bell.ack(first.items[0].id,start+12000).recent[0].ack).toBe(stamp(start+11000));
  expect(again.bell.read().items[0].id).not.toBe(first.items[0].id);
  // The report preserves both stretches either side of the gap separately.
  expect(again.read(defaultQuery(start)).alarms).toBe(3);
});
it('acknowledgment is per incident and never clears the actual condition or silences another car',()=>{
  const db=open();
  const r=[row(1,{out_of_service:true}),row(5,{alarm_active:true}),row(4,{alarm_active:true})];
  sample(db,0,r);
  const pending=db.bell.read();
  expect(pending.pending).toBe(2);
  const service=pending.items.find(e=>e.kind==='service')!;
  expect(service.lift).toBe(1);
  expect(()=>db.bell.ack('forged',start)).toThrow();
  expect(()=>db.bell.ack(crypto.randomUUID(),start)).toThrow();
  db.bell.ack(service.id,start+200);
  sample(db,2,r);
  const still=db.bell.read();
  expect(still.pending).toBe(1);
  expect(still.items[0].lift).toBe(5);
  expect(still.recent[0]).toMatchObject({state:'present',end:null});
  expect(db.read(defaultQuery(start)).rows.find(r=>r.kind==='service')?.state).toBe('seen');
});
it('preserves an acknowledged active episode across restart and rings again on an increased count',()=>{
  const dir=mkdtempSync(join(tmpdir(),'hud-notice-'));dirs.push(dir);
  const file=join(dir,'archive.db');
  const one=open(file);
  const alarm=(count:number)=>[row(1,{activeAlarmCount:count})];
  sample(one,0,alarm(1));
  const first=one.bell.read().items[0];
  one.bell.ack(first.id,start);
  one.close();
  const next=open(file);
  sample(next,2,alarm(1));
  expect(next.bell.read().pending).toBe(0);
  sample(next,4,alarm(2));
  sample(next,6,alarm(2));
  expect(next.bell.read().pending).toBe(1);
  expect(next.bell.read().items[0].id).not.toBe(first.id);
  sample(next,8,alarm(0));sample(next,10,alarm(1));
  expect(next.bell.read().pending).toBe(2);
});
it('ignores normal stops, unreported ST and the disabled lift, and requires two seconds of SAFETY evidence',()=>{
  const db=open();
  const contact=row(2,{safety_closed:false});
  sample(db,0,[row(1,{stops:[{at:stamp(start),code:3,floor:'2',by:false}]}),contact,row(4,{alarm_active:true})]);
  sample(db,1,[contact]);
  expect(db.bell.read().pending).toBe(0);
  sample(db,2,[contact]);
  expect(db.bell.read().items.map(e=>e.kind)).toEqual(['safety']);
  sample(db,4,[row(2),row(5,{safety_closed:false,safety_open_since:stamp(start+1000)})]);
  expect(db.bell.read().pending).toBe(2);
  sample(db,5,[row(1,{safety_closed:false})]);
  sample(db,19,[row(1,{safety_closed:false})]);
  expect(db.bell.read().pending).toBe(2);
});
it('respects 90 seconds and never translates stale telemetry or diagnostic problems into a hardware alarm',()=>{
  const db=open();
  function send(second:number,age:number){
    const t=start+1000*second;
    sample(db,second,[row(1,{hearing:false,last_heard_age_s:age,live:false}),row(5,{
      last_valid_st_at:new Date(t-age*1000).toISOString(),last_valid_st_age_s:age,st_freshness:age<90?'VALID':'STALE'}),
      row(3,{problems:second?['diagnostic']:[]})],{st_sampled_at:new Date(t).toISOString()});
  }
  send(0,89.999);
  expect(db.bell.read().pending).toBe(0);
  send(1,90);
  expect(db.bell.read().items.map(e=>e.kind).sort()).toEqual(['quality','signal','stale']);
  expect(db.bell.read().items.some(e=>e.kind==='alarm')).toBe(false);
});
it('detects a missing feed at 30 seconds on a monotonic clock, independent of scheduled reads and wall time',()=>{
  const db=open();
  sample(db,0,[row()]);
  db.bell.tick(start+60000,29999);
  expect(db.bell.read().pending).toBe(0);
  sample(db,0,[row()]);
  db.bell.tick(start+30000,30000);
  db.bell.tick(start+31000,31000);
  expect(db.bell.read()).toMatchObject({pending:1,items:[{lift:0,kind:'stream',state:'present'}]});
  sample(db,33,[row()]);
  expect(db.bell.read()).toMatchObject({pending:1,items:[{state:'normal'}]});
});
it('records a thirty-second gap even when the next valid reply is processed before the timer',()=>{
  const db=open();
  sample(db,0,[row()]);
  const receipt=start+30000;
  const behind=stamp(receipt-4000);
  expect(db.record(JSON.stringify({now:behind,lifts:[row()]}),receipt,30000)).toBe(true);
  expect(db.bell.read()).toMatchObject({pending:1,items:[{
    kind:'stream',state:'normal',first:stamp(receipt),end:stamp(receipt),
  }]});
});
it('distinguishes a missing single monitored channel from a receiver outage',()=>{
  const db=open();
  sample(db,0,[row(),row(2),row(3),row(5)]);
  for(let i=1;i<=90;i++)sample(db,i,[row(),row(3),row(5)]);
  expect(db.bell.read().pending).toBe(0);
  sample(db,91,[row(),row(3),row(5)]);
  const list=db.bell.read();
  expect(list.pending).toBe(1);
  expect(list.items[0]).toMatchObject({kind:'signal',lift:2,state:'present'});
  sample(db,92,[row(),row(2),row(3),row(5)]);
  expect(db.bell.read().items[0]).toMatchObject({state:'normal',end:stamp(start+92000)});
});
it('keeps pending work while deleting acknowledged closed episodes at the 90-day ICT boundary',()=>{
  const db=open();
  sample(db,0,[row(1,{alarm_active:true}),row(2,{alarm_active:true})]);
  const first=db.bell.read().items[0];
  db.bell.ack(first.id,start);
  sample(db,1,[row(1),row(2)]);
  sample(db,89*86400,[row(1),row(2)]);
  expect(db.bell.read().recent).toHaveLength(1);
  sample(db,90*86400,[row(1),row(2)]);
  expect(db.bell.read().recent).toHaveLength(0);
  expect(db.bell.read().items.some(n=>n.lift===2 && n.ack===null)).toBe(true);
});
it('never silently removes overflow, drops a pending incident on retention or recreates events from old stops',()=>{
  const db=open();
  for(let i=0;i<112;i++)sample(db,i,[row(1,{alarm_active:i%2===0})]);
  const page=db.bell.read();
  expect(page.pending).toBe(56);
  expect(page.items.length).toBeLessThan(56);
  for(const item of page.items)db.bell.ack(item.id,start+113000);
  expect(db.bell.read().pending).toBe(56-page.items.length);
  sample(db,91*86400,[row()]);
  expect(db.bell.read().items.some(e=>e.kind==='alarm')).toBe(true);
  expect(db.bell.read().recent).toHaveLength(0);
});
