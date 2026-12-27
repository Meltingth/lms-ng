import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {buildSync} from 'esbuild';
import {createJournal} from './journal.mjs';

const time=Date.parse('2026-02-12T12:00:00+07:00');
const path='/api/reports?from=2026-02-12&to=2026-02-12&lift=0&kind=all&floor=&page=1&through=0&batch=0';
const sample=JSON.stringify({now:'2026-02-12 12:00:00',lifts:[{lift:1,code:3,live:true,problems:[],floor:'2',
  stops:[{at:'2026-02-12 11:58:00',by:false,floor:'2',code:3}]}]});

function fixture(t) {
  const tmp=mkdtempSync(join(tmpdir(),'hud-worker-'));
  const entry=join(tmp,'worker.mjs');
  buildSync({entryPoints:[fileURLToPath(new URL('./worker.ts',import.meta.url))],
    bundle:true,platform:'node',format:'esm',target:'node24',outfile:entry});
  t.after(()=>rmSync(tmp,{recursive:true,force:true}));
  return {entry,file:join(tmp,'events.db'),days:30};
}
test('one worker records privately and services only validated historical reads',async t=>{
  const options=fixture(t);
  const j=createJournal(options);
  try {
    assert.equal(j.observe([502,'{}'],time,0),false);
    assert.equal(j.observe([200,sample],time,0),true);
    assert.equal(j.observe([200,sample],time+2000,2000),true);
    const [status,body]=await j.read(path);
    assert.equal(status,200);assert.equal(JSON.parse(body).total,1);
    assert.equal(JSON.parse(body).rows[0].floor,'2');
    for(const bad of ['/api/now',path+'&other=7',path.replace('page=1','page=0'),path.replace('lift=0','lift=8')]){
      assert.equal((await j.read(bad))[0],502);
    }
    assert.equal((await j.read(path))[0],200);
  } finally { await j.close(); }
  const reopened=createJournal(options);
  try {
    const [status,body]=await reopened.read(path);
    assert.equal(status,200);assert.equal(JSON.parse(body).total,1);
  } finally { await reopened.close(); }
  assert.equal((await reopened.read(path))[0],502);
});
test('accepts an explicit notice receipt once locally and shares it across HUD clients',async t=>{
  const settings=fixture(t);
  const j=createJournal(settings);
  try {
    const alarm=JSON.parse(sample);
    alarm.lifts[0].alarm_active=true;
    assert(j.observe([200,JSON.stringify(alarm)],time,performance.now()));
    const [status,body]=await j.notices('GET','/api/notices');
    const list=JSON.parse(body);
    assert.equal(status,200);
    assert.equal(list.pending,1);
    const ack='/api/notices/'+list.items[0].id+'/ack';
    for(const args of [['GET',ack],['POST','/api/notices'],['PUT',ack],['POST',ack+'?all=1'],
      ['POST','/api/notices/'+crypto.randomUUID()+'/ack'],['POST',ack.toUpperCase()],['GET',path]]){
      assert.equal((await j.notices(...args))[0],502);
    }
    assert.equal((await j.read(ack))[0],502);
    assert.equal(JSON.parse((await j.notices('GET','/api/notices'))[1]).pending,1);
    const receipts=await Promise.all([j.notices('POST',ack),j.notices('POST',ack)]);
    for(const [status,result] of receipts){
      assert.equal(status,200);
      assert.equal(JSON.parse(result).pending,0);
      assert.equal(JSON.parse(result).accepted,list.items[0].id);
    }
    assert.deepEqual(receipts[0],receipts[1]);
    assert.equal(JSON.parse((await j.read(path))[1]).alarms,1);
  }finally{await j.close()}
  const next=createJournal(settings);
  try {
    const again=JSON.parse((await next.notices('GET','/api/notices'))[1]);
    assert.equal(again.pending,0);
    assert.equal(again.recent.length,1);
  }finally{await next.close()}
});

test('bounds the unacknowledged snapshot queue and fails closed if storage falls behind',async t=>{
  const j=createJournal(fixture(t));
  try {
    for(let n=0;n<32;n++) assert.equal(j.observe([200,sample],time+n,n),true);
    assert.equal(j.observe([200,sample],time+32,32),false);
    assert.deepEqual(await j.read(path),[502,'{}']);
  } finally { await j.close(); }
});

test('journal failure cannot block the current snapshot or invent a successful report',async t=>{
  const options=fixture(t);
  const j=createJournal({...options,file:join(options.file,'missing','not-present.db')});
  try {
    const live=[200,sample];
    assert.doesNotThrow(()=>j.observe(live,time,0));
    assert.deepEqual(live,[200,sample]);
    assert.deepEqual(await j.read(path),[502,'{}']);
    assert.equal(j.observe(live,time+1000,1000),false);
  } finally {await j.close()}
});
