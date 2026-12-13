
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeLink} from './broker.mjs';
import {fakeClient} from './fixtures.mjs';
import {createFeed} from './feed.mjs';
const now=Date.parse('2001-06-15T08:00:00Z')/1000;
test.beforeEach(t=>{t.mock.method(Date,'now',()=>now*1000)});
function exercise(t,events) {
 let ms=0,connects=0;
 t.mock.method(performance,'now',()=>ms);
 const feed=createFeed(()=>makeLink(()=>{connects++;return fakeClient(()=>events.shift())},()=>({})));
 t.after(()=>feed.close());
 return {feed,count:()=>connects,async read(delay=3000){
   ms+=delay;
   const [status,data]=await feed.poll();
   if(status!==200)assert.equal(data,'{"error":"gateway_unavailable"}');
   return status;
 }};
}
test('reconnect only after backoff, including mid-run refusal, no old samples visible',async t=>{
 const x=exercise(t,['forward',now-5,now-4,now-3,'forward',now-2,now-1,now]);
 assert.equal(await x.read(),502);
 assert.equal(await x.read(14999),502);
 assert.equal(x.count(),1);
 assert.equal(await x.read(1),502);
 assert.equal(x.count(),2);
 assert.equal(await x.read(),502);
 assert.equal(await x.read(),200);
 assert.equal(await x.read(),502);
 assert.equal(await x.read(15000),502);
 assert.equal(await x.read(),502);
 assert.equal(await x.read(),200);
 assert.equal(x.count(),3);
});
test('persistent forward refusal stops after three delayed new sessions',async t=>{
 const x=exercise(t,Array(10).fill('forward'));
 for(const delay of [0,15000,45000,120000,600000,600000]){
  assert.equal(await x.read(delay),502);
 }
 assert.equal(x.count(),4);
 assert.equal(x.feed.status().source,'forward-denied');
});
for(const code of ['client-authentication','handshake']){
 test('never retry a '+code+' denial',async t=>{
  const x=exercise(t,[code,now-2,now-1,now]);
  for(let i=0;i<8;i++)assert.equal(await x.read(300000),502);
  assert.equal(x.count(),1);
 });
}
test('a long boot network outage can recover beyond initial startup window',async t=>{
 const x=exercise(t,[...Array(8).fill('client-socket'),now-2,now-1,now]);
 for(let i=0;i<8;i++)assert.equal(await x.read(65000),502);
 assert.equal(await x.read(65000),502);
 assert.equal(await x.read(),502);
 assert.equal(await x.read(),200);
});
test('a disconnected idle SSH session also requires 3 new samples on reconnect',async t=>{
 let current,ms=0;
 t.mock.method(performance,'now',()=>ms);
 const stamps=[now-5,now-4,now-3,now-2,now-1,now];
 const f=createFeed(()=>makeLink(()=>current=fakeClient(()=>stamps.shift()),()=>({})));
 const read=async()=>{ms+=5000;return (await f.poll())[0]};
 assert.deepEqual([await read(),await read(),await read()],[502,502,200]);
 current.emit('close');
 assert.deepEqual([await read(),await read(),await read()],[502,502,200]);
 f.close();
});
test('a reader arriving in the same second as background verification does not lose the connection',async t=>{
 const x=exercise(t,[now-2,now-1,now,now]);
 for(const expected of [502,502,200])assert.equal(await x.read(),expected);
 assert.equal(await x.read(100),200);
});
test('backwards clock and stale data cannot pass the three sample gate',async t=>{
 const x=exercise(t,[now-300,now-200,now-100,now-6,now-5,now-6,now-4,now-5,now-3,now-2,now-1]);
 for(let i=0;i<10;i++)assert.equal(await x.read(),502);
 assert.equal(await x.read(),200);
});
test('repeat at the 2s UI cadence neither advances nor breaks the three distinct sample gate',async t=>{
 const x=exercise(t,[now-6,now-4,now-4,now-2,now-2,now]);
 const results=[];
 for(let i=0;i<6;i++)results.push(await x.read(2000));
 assert.deepEqual(results,[502,502,502,200,200,200]);
});
test('cached repeats during normal service do not show a false disconnection or renew the age',async t=>{
 let ms=0,wall=now*1000;
 t.mock.method(performance,'now',()=>ms);
 t.mock.method(Date,'now',()=>wall);
 const stamps=[now-5,now-3,now-1,now-1,now-1,now-1];
 const f=createFeed(()=>makeLink(()=>fakeClient(()=>stamps.shift()),()=>({})));
 const step=async(interval)=>{ms+=interval;wall+=interval;return f.poll()};
 await step(0);await step(2000);
 const original=await step(2000);
 assert.equal(original[0],200);
 assert.deepEqual(await step(2000),original);
 assert.deepEqual(await step(2000),original);
 assert.equal((await step(1000))[0],502);
 f.close();
});
test('simultaneous readers share the same warmup, invalid car identities reset it',async t=>{
 const valid=n=>[200,JSON.stringify({now:new Date((now+7*3600+n)*1000).toISOString().slice(0,19).replace('T',' '),lifts:[{lift:1}]})];
 const duplicate=JSON.parse(valid(-3)[1]);duplicate.lifts.push({lift:1});
 const snapshots=[valid(-5),valid(-4),[200,JSON.stringify(duplicate)],valid(-2),valid(-1),valid(0)];
 const f=createFeed(()=>({poll:async()=>snapshots.shift(),blocked:()=>false,reason:()=>null,generation:()=>1,close(){}}));
 let ms=0;t.mock.method(performance,'now',()=>ms);
 for(let i=0;i<5;i++){
  ms+=3000;
  const bundle=await Promise.all([f.poll(),f.poll(),f.poll()]);
  assert.deepEqual(bundle.map(item=>item[0]),[502,502,502]);
 }
 ms+=3000;
 assert.deepEqual(await f.poll(),valid(0));
});
