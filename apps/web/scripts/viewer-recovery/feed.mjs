
const unavailable=[502,'{"error":"gateway_unavailable"}'];
const backoff=[15000,45000,120000];
const forwardCooldown=5*60*1000;
function stamp(body){
 const value=JSON.parse(body);
 if(typeof value?.now!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value.now)||
    !Array.isArray(value.lifts)||value.lifts.length<1||value.lifts.length>5||
    value.lifts.some(x=>![1,2,3,4,5].includes(x?.lift))||
    new Set(value.lifts.map(x=>x.lift)).size!==value.lifts.length)throw Error('schema');
 const time=Date.parse(value.now.replace(' ','T')+'+07:00'),age=Date.now()-time;
 if(!Number.isFinite(age)||age < -5000||age>=10000)throw Error('clock');
 return time;
}
// One SSH session per attempt. An SSH handshake or authentication denial
// stays terminal. Only a refused channel AFTER authentication is eligible
// for slow retries after the initial delays, using the same pinned profile.
export function createFeed(makeLink){
 let link,flight,stopped=false,retries=0,next=0,source='waiting';
 let previous=-Infinity,count=0,generation,expiresAt=-Infinity;
 function reset(reason){
  source=reason;count=0;return unavailable;
 }
 async function read(){
  if(stopped||performance.now()<next)return unavailable;
  link??=makeLink();
  const response=await link.poll();
  if(stopped)return unavailable;
  if(link.blocked()){
   const why=link.reason();
   link.close();link=undefined;
   if(why==='forward-denied'){
    const cooling=retries>=backoff.length;
    next=performance.now()+(cooling?forwardCooldown:backoff[retries]);
    retries++;
    return reset(cooling?'forward-cooldown':'retry-forward');
   }
   stopped=true;return reset(why);
  }
  if(response[0]!==200){
   reset('unavailable');
   return response;
  }
  if(generation!==link.generation()){
   generation=link.generation();count=0;
  }
  let time;
  try{time=stamp(response[1])}catch{return reset('invalid-snapshot')}
  // The Viewer cache can straddle two polls. A repeated timestamp is
  // neither a failure nor a new sample and cannot move the age limit.
  if(time===previous){
   if(performance.now()>=expiresAt)return reset('clock');
   return count===3?response:unavailable;
  }
  if(time<previous)return reset('clock');
  previous=time;
  expiresAt=performance.now()+10000-Math.max(0,Date.now()-time);
  if(count<3)count++;
  if(count<3){
   next=performance.now()+1500;
   source='checking';return unavailable;
  }
  retries=0;source='verified';return response;
 }
 return {
  poll(){return flight??=read().finally(()=>{flight=undefined})},
  status(){return {source,retries,stopped}},
  close(){stopped=true;link?.close()}
 };
}
