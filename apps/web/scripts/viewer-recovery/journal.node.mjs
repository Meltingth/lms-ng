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
