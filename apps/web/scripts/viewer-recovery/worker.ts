import {parentPort,workerData} from 'node:worker_threads';
import {openArchive} from './history';
import {noticeId} from '../../src/gateway/notices';
import {parseQuery} from '../../src/gateway/reports';

if(!parentPort) throw new Error('Receiver worker required');
const db=openArchive(workerData.file,workerData.days);
const port=parentPort;
const heartbeat=setInterval(()=>db.bell.tick(Date.now(),performance.now()),1000);
heartbeat.unref();
port.on('message',message=>{
  if(message.body!==undefined) {
    // A storage error must make reports unavailable, never present an empty
    // or apparently successful report while observation writes are failing.
    db.record(message.body,message.wall,message.mono);
    port.postMessage({id:0});
    return;
  }
  const {id,path,method}=message;
  try {
    let rows;
    if(method===undefined) rows=db.read(parseQuery(path));
    else {
      const incident=noticeId(method,path);
      rows=incident===null ? db.bell.read() : db.bell.ack(incident,Date.now());
    }
    port.postMessage({id,result:[200,JSON.stringify(rows)]});
  } catch {
    port.postMessage({id,result:[502,'{}']});
  }
});
port.on('close',()=>{clearInterval(heartbeat);db.close()});
