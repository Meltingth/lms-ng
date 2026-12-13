import { readViewerStream } from '../gateway-viewer.mjs';

const unavailable = [502, '{"error":"gateway_unavailable"}'];
const timeout = [504, '{"error":"gateway_timeout"}'];

// The host supplies the SSH client and its pinned, public-key-only profile.
// One link represents one authorized session. Only the feed can replace it.
export function makeLink(newClient,options){
  let current,hold=0,failures=0,denial=null,generation=0;
  function drop(c){
    if(!c || c!==current) return;
    current=undefined;
    failures=Math.min(failures+1,5);
    hold=performance.now()+Math.min(60000,2000*2**failures);
    try{c.destroy()}catch{}
  }
  function connected(){
    if(current) return Promise.resolve(current);
    return new Promise((resolve,reject)=>{
      const client=current=newClient();
      const fail=err=>{
        if(current!==client)return reject(Error('retired connection'));
        if(err?.level==='client-authentication')denial='authentication-denied';
        if(err?.level==='handshake')denial='handshake-denied';
        drop(client);reject(Error('connection unavailable'));
      };
      client.once('ready',()=>{if(client===current)generation++;resolve(client)});
      client.on('error',fail).once('close',fail);
      client.connect(options());
    });
  }
  async function poll(){
    if(denial||performance.now()<hold) return unavailable;
    let timer,stream,expired=false;
    const deadline=performance.now()+4550;
    const work=async()=>{
      const client=await connected();
      if(expired || client!==current) return unavailable;
      stream=await new Promise((resolve,reject)=>client.forwardOut('127.0.0.1',0,'127.0.0.1',8765,(err,ch)=>{
        if(expired||client!==current){ch?.destroy();return reject(Error('retired channel'))}
        if(err){if(err.reason===1)denial='forward-denied';return reject(err)}
        ch.on('error',()=>{});
        for(const name of ['setNoDelay','setKeepAlive','setTimeout','ref','unref']){
          if(!ch[name]) ch[name]=()=>ch;
        }
        ch.destroySoon=ch.destroy;
        resolve(ch);
      }));
      const result=await readViewerStream(stream,Math.max(100,deadline-performance.now()));
      if(result[0]===200){failures=0;hold=0}
      return result;
    };
    try{
      return await Promise.race([work(),new Promise(resolve=>{
        timer=setTimeout(()=>{expired=true;stream?.destroy();drop(current);resolve(timeout)},4650);
      })]);
    }catch{
      drop(current);return unavailable;
    }finally{clearTimeout(timer)}
  }
  return {poll,close(){drop(current)},blocked:()=>denial!==null,reason:()=>denial,generation:()=>generation};
}
