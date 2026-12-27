import {parentPort,workerData} from 'node:worker_threads';
import {openArchive} from './history';
import {parseQuery} from '../../src/gateway/reports';

if(!parentPort) throw new Error('Receiver worker required');
const db=openArchive(workerData.file,workerData.days);
const port=parentPort;
port.on('message',message=>{
  if(message.body!==undefined) {
    // A storage error must make reports unavailable, never present an empty
    // or apparently successful report while observation writes are failing.
    db.record(message.body,message.wall,message.mono);
    port.postMessage({id:0});
    return;
  }
  const {id,path}=message;
  try {
    const rows=db.read(parseQuery(path));
    port.postMessage({id,result:[200,JSON.stringify(rows)]});
  } catch {
    port.postMessage({id,result:[502,'{}']});
  }
});
port.on('close',()=>db.close());
