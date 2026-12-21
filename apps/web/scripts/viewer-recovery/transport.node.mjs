import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Duplex } from 'node:stream';
import {makeLink} from './broker.mjs';
test('same SSH connection, one fixed read-only channel for each poll, disabled details removed',async()=>{
 let connections=0, requests=0;
 class Fake extends EventEmitter {
  connect(){connections++;queueMicrotask(()=>this.emit('ready'))}
  forwardOut(src,sport,dst,port,cb){
   assert.equal(dst,'127.0.0.1');assert.equal(port,8765);
   const s=new Duplex({read(){},write(buf,enc,next){
    assert.match(buf.toString(),/^GET \/api\/now HTTP\/1\.1/);
    const json=JSON.stringify({now:'2000-01-01 14:44:55',lifts:[{lift:4,code:19},{lift:2,running:false,diagnostics:'ignored'}]});
    requests++;
    this.push('HTTP/1.0 200 OK\r\nContent-Type: application/json\r\nContent-Length: '+Buffer.byteLength(json)+'\r\n\r\n'+json);
    this.push(null);
    next();
   }});
   cb(null,s);
  }
  destroy(){}
 }
 const link=makeLink(()=>new Fake(),()=>({}));
 for(let i=0;i<2;i++){
  const [code,body]=await link.poll();assert.equal(code,200);
  assert.deepEqual(JSON.parse(body).lifts,[{lift:4},{lift:2,running:false}]);
 }
 assert.equal(connections,1);assert.equal(requests,2);link.close();
});
test('transport error is redacted and subject to backoff',async()=>{
 let attempts=0;
 class Broken extends EventEmitter{
  connect(){attempts++;queueMicrotask(()=>this.emit('error',new Error('private failure')))}
  destroy(){}
 }
 const link=makeLink(()=>new Broken(),()=>({}));
 for(let i=0;i<2;i++)assert.deepEqual(await link.poll(),[502,'{"error":"gateway_unavailable"}']);
 assert.equal(attempts,1); link.close();
});
test('administrative denial stops the session instead of retrying',async()=>{
 let tries=0;
 class Denied extends EventEmitter {
  connect(){tries++;queueMicrotask(()=>this.emit('ready'))}
  forwardOut(a,b,c,d,callback){callback(Object.assign(Error(),{reason:1}))}
  destroy(){}
 }
 const link=makeLink(()=>new Denied(),()=>({}));
 const result=await link.poll();assert.equal(result[0],502);
 assert.equal(link.blocked(),true);
 await link.poll();assert.equal(tries,1);
});
