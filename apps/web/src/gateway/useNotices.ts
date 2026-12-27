import {useEffect,useRef,useState} from 'react';
import {ackPath,inboxPath,sessionInbox,verifiedInbox,type Inbox} from './notices';
import {ringer,type AudioState} from './noticeSound';
import type {Snapshot} from './observations';

async function request(cancel:AbortController,id?:string){
  const timeout=window.setTimeout(()=>cancel.abort(),6000);
  try{
    const response=await fetch(id?ackPath(id):inboxPath,{method:id?'POST':'GET',cache:'no-store',
      credentials:'omit',redirect:'error',signal:cancel.signal});
    if(!response.ok) throw new Error('Inbox unavailable');
    return verifiedInbox(await response.json(),id);
  }finally{window.clearTimeout(timeout)}
}

export function useNotices(snapshot:Snapshot|null,tick:number){
  const [local]=useState(()=>document.documentElement.dataset.notices==='shared'?null:sessionInbox(tick));
  const [box,setBox]=useState<Inbox|null>(()=>local?{pending:0,items:[],recent:[]}:null);
  const [offline,setOffline]=useState(false);
  const [receiptError,setReceiptError]=useState(false);
  const [busy,setBusy]=useState<string|null>(null);
  const [audio,setAudio]=useState<AudioState>('locked');
  const sound=useRef<ReturnType<typeof ringer>|null>(null);
  const inFlight=useRef<AbortController|null>(null);
  const sending=useRef(false);
  const cooldown=useRef<number|undefined>(undefined);

  useEffect(()=>{
    const player=ringer(setAudio);
    sound.current=player;
    player.enable();
    const wake=()=>player.enable();
    window.addEventListener('click',wake,true);
    window.addEventListener('keydown',wake,true);
    window.addEventListener('pageshow',wake);
    return ()=>{
      sound.current=null;
      player.dispose();
      window.removeEventListener('click',wake,true);
      window.removeEventListener('keydown',wake,true);
      window.removeEventListener('pageshow',wake);
    };
  },[]);
  const ringing=!!box?.pending;
  useEffect(()=>sound.current?.pending(ringing),[ringing]);
  useEffect(()=>{
    const updated=local?.update(snapshot,tick);
    if(updated) setBox(updated);
  },[snapshot,tick,local]);

  useEffect(()=>{
    async function refresh(){
      if(local || sending.current || inFlight.current) return;
      const read=new AbortController();
      inFlight.current=read;
      try{
        const next=await request(read);
        if(inFlight.current===read){setBox(next);setOffline(false)}
      }catch{
        // Loss of storage or an invalid response can never clear an alarm.
        if(inFlight.current===read) setOffline(true);
      }finally{
        if(inFlight.current===read) inFlight.current=null;
      }
    }
    void refresh();
    const timer=local?undefined:window.setInterval(refresh,2000);
    return ()=>{
      window.clearInterval(timer);
      window.clearTimeout(cooldown.current);
      inFlight.current?.abort();
      inFlight.current=null;
    };
  },[local]);

  async function ack(id:string){
    if(sending.current || !box?.items.some(item=>item.id===id)) return;
    sending.current=true;
    setBusy(id);
    setReceiptError(false);
    inFlight.current?.abort();
    const write=new AbortController();
    inFlight.current=write;
    try{
      const next=local?local.ack(id):await request(write,id);
      if(inFlight.current===write){
        setBox(next);
        setOffline(false);
      }
    }catch{
      if(inFlight.current===write) setReceiptError(true);
    }finally{
      if(inFlight.current===write){
        inFlight.current=null;
        // A fast second click must not hit the next incident as cards shift.
        cooldown.current=window.setTimeout(()=>{sending.current=false;setBusy(null)},650);
      }
    }
  }
  return {box,local:!!local,busy,ack,receiptError,offline,audio,enable:()=>sound.current?.enable()};
}
