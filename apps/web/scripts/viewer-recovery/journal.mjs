import {Worker} from 'node:worker_threads';

const unavailable=()=>[502,'{}'];
// Run the optional journal away from the transport's event loop. A read never
// acquires the live feed. No user input selects a file, worker or retention.
export function createJournal({entry,file,days}) {
  let worker,disabled=false,seq=0,unwritten=0;
  const waiting=new Map();
  function stop() {
    disabled=true;
    for(const finish of waiting.values()) finish(unavailable());
    waiting.clear();
  }
  function submit(message) {
    if(disabled) return false;
    try {worker.postMessage(message);return true}
    catch {stop();return false}
  }
  try {
    worker=new Worker(entry,{workerData:{file,days},execArgv:[]});
    worker.on('error',stop);
    worker.on('exit',stop);
    worker.on('message',({id,result})=>{
      if(id===0){unwritten--;return}
      const finish=waiting.get(id);
      if(finish) {waiting.delete(id);finish(result??unavailable())}
    });
    worker.unref();
  } catch {stop()}
  function query(request) {
    const id=++seq;
    return new Promise(resolve=>{
      if(!submit({id,...request})){resolve(unavailable());return}
      const limit=setTimeout(()=>{waiting.delete(id);resolve(unavailable())},8000);
      waiting.set(id,value=>{clearTimeout(limit);resolve(value)});
    });
  }
  return {
    observe(response,wall=Date.now(),mono=performance.now()) {
      if(response?.[0]!==200 || typeof response[1]!=='string' || response[1].length>262144) return false;
      if(disabled) return false;
      if(unwritten>=32){stop();return false}
      unwritten++;
      return submit({body:response[1],wall,mono});
    },
    read(path) {
      if(typeof path!=='string' || path.length>256 || !path.startsWith('/api/reports?') || disabled || waiting.size>=4)
        return Promise.resolve(unavailable());
      return query({path});
    },
    notices(method,path) {
      if(!['GET','POST'].includes(method) || typeof path!=='string' || path.length>96 ||
         !path.startsWith('/api/notices') || disabled || waiting.size>=6)
        return Promise.resolve(unavailable());
      return query({method,path});
    },
    async close() {
      stop();
      if(worker) await worker.terminate();
    },
  };
}
