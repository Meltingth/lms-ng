
import {EventEmitter} from 'node:events';
import {Duplex} from 'node:stream';
export function fakeClient(next){
 const client=new EventEmitter();
 let step;
 client.connect=()=>{
  step=next();
  queueMicrotask(()=>{
   if(['client-authentication','handshake','client-socket','client-timeout'].includes(step))
    client.emit('error',Object.assign(Error('sensitive detail'),{level:step}));
   else client.emit('ready');
  })
 };
 client.destroy=()=>{};
 client.forwardOut=(a,b,c,d,cb)=>{
  const value=step??next();step=undefined;
  if(value==='forward'||value==='unreachable')return cb(Object.assign(Error('sensitive detail'),{reason:value==='forward'?1:2}));
  const body=JSON.stringify({now:new Date(Number(value)*1000+7*3600000).toISOString().slice(0,19).replace('T',' '),lifts:[{lift:1,code:12}]});
  cb(null,new Duplex({read(){},write(chunk,encoding,done){
   this.push('HTTP/1.0 200 OK\r\nContent-Type: application/json\r\nContent-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body);
   this.push(null); done();
  }}))
 };
 return client;
}
