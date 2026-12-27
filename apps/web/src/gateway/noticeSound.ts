// One mono buffer, including the quiet interval. Browser throttling of JS
// timers cannot change its repeat rate or stack up overdue chimes.
export function bellTone(context:BaseAudioContext){
  const rate=context.sampleRate;
  const sound=context.createBuffer(1,Math.round(rate*5),rate);
  const samples=sound.getChannelData(0);
  for(const [start,pitch] of [[0,740],[0.32,988]]){
    for(let i=0;i<rate*0.62;i++){
      const t=i/rate;
      const attack=Math.min(1,t/0.014);
      const fade=Math.min(1,(0.62-t)/0.035);
      const phase=t*pitch*2*Math.PI;
      samples[Math.round(start*rate)+i]+=0.18*attack*fade*Math.exp(-5*t)*
        (Math.sin(phase)+0.17*Math.sin(2*phase));
    }
  }
  return sound;
}
export type AudioState='ready'|'locked'|'unavailable';
export function ringer(update:(status:AudioState)=>void){
  let context:AudioContext|undefined;
  let playing:AudioBufferSourceNode|undefined;
  let wanted=false;
  let disposed=false;
  function silence(){
    const previous=playing;
    playing=undefined;
    if(previous){previous.stop();previous.disconnect()}
  }
  function sync(){
    if(disposed || !context) return;
    if(context.state!=='running'){update('locked');return}
    if(wanted && !playing){
      try{
        const source=context.createBufferSource();
        source.buffer=bellTone(context);
        source.loop=true;
        source.connect(context.destination);
        source.start();
        playing=source;
      }catch{update('unavailable');return}
    }
    update('ready');
  }
  function enable(){
    if(disposed) return;
    try{
      if(!context || context.state==='closed'){
        playing=undefined;
        context=new AudioContext();
        context.onstatechange=sync;
      }
      sync();
      if(context.state!=='running') void context.resume().then(sync,sync);
    }catch{update('unavailable')}
  }
  return {
    enable,
    pending(value:boolean){
      wanted=value;
      if(!value) silence();
      sync();
    },
    dispose(){
      disposed=true;
      silence();
      if(context){
        context.onstatechange=null;
        void context.close().catch(()=>{});
      }
    },
  };
}
