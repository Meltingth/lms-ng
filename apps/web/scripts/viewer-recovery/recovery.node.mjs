
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeLink} from './broker.mjs';
import {fakeClient} from './fixtures.mjs';
test('late errors from a retired connection cannot disable its replacement',async t=>{
 let ms=0;t.mock.method(performance,'now',()=>ms);
 const old=fakeClient(()=>'client-socket');
 let index=0;
 const link=makeLink(()=>index++===0?old:fakeClient(()=>0),()=>({}));
 assert.equal((await link.poll())[0],502);
 ms+=7000;
 assert.equal((await link.poll())[0],200);
 old.emit('error',Object.assign(Error(),{level:'handshake'}));
 assert.equal((await link.poll())[0],200);
 link.close();
});
for(const [outcome,want] of [['handshake','handshake-denied'],['client-authentication','authentication-denied'],['forward','forward-denied'],['client-timeout',null],['unreachable',null]]){
 test('sanitized session classification for '+outcome,async()=>{
  const link=makeLink(()=>fakeClient(()=>outcome),()=>({}));
  assert.deepEqual(await link.poll(),[502,'{"error":"gateway_unavailable"}']);
  assert.equal(link.blocked(),want!==null);
  assert.equal(link.reason?.(),want);
  link.close();
 });
}
