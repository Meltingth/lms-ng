import {act,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {GatewayHud} from './GatewayHud';
import {ackPath,inboxPath,verifiedInbox,type Inbox,type Notice} from './notices';

const t=Date.parse('2026-02-10T14:30:00+07:00');
const source={now:'2026-02-10 14:30:00',lifts:[{lift:2,code:3,floor:'2',hearing:true,live:true,running:false,problems:[]}]};
const one:Notice={id:crypto.randomUUID(),kind:'alarm',lift:2,first:source.now,end:null,state:'present',ack:null};
const two:Notice={...one,id:crypto.randomUUID(),kind:'service',lift:5};
const full:Inbox={items:[one,two],pending:2,recent:[]};
const empty:Inbox={items:[],pending:0,recent:[]};
const created=vi.fn(),stop=vi.fn(),close=vi.fn(),play=vi.fn();
let suspended=false;
class TestAudio{
  state=suspended?'suspended':'running';
  sampleRate=8000;
  onstatechange?:()=>void;
  constructor(){created()}
  resume(){if(!suspended){this.state='running';this.onstatechange?.()}return Promise.resolve()}
  createBuffer(_:number,length:number){
    const data=new Float32Array(length);
    return {getChannelData:()=>data};
  }
  createBufferSource(){
    return {loop:false,connect(){},stop,disconnect(){},start(){play(this.loop)}};
  }
  close(){close();return Promise.resolve()}
}
const ok=(data:unknown)=>({ok:true,json:async()=>data});
function api(list:()=>Inbox,post?:(url:string)=>unknown){
  const handler=vi.fn(async(url:string,options?:RequestInit)=>{
    if(url==='/api/now') return ok(source);
    if(url===inboxPath) return ok(list());
    if(options?.method==='POST' && post) return ok(await post(url));
    throw Error('unexpected request');
  });
  vi.stubGlobal('fetch',handler);
  return handler;
}
const flush=async(ms=0)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)});
const open=()=>{
  fireEvent.click(screen.getByRole('button',{name:/^การแจ้งเตือน/}));
  return within(screen.getByRole('dialog',{name:'การแจ้งเตือน'}));
};
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(t);
  Object.assign(HTMLDialogElement.prototype,{
    showModal(this:HTMLDialogElement){this.open=true},
    close(this:HTMLDialogElement){this.open=false;this.dispatchEvent(new Event('close'))},
  });
  vi.stubGlobal('AudioContext',TestAudio);
  document.documentElement.dataset.notices='shared';
});
afterEach(()=>{
  vi.useRealTimers();vi.unstubAllGlobals();vi.clearAllMocks();
  delete document.documentElement.dataset.notices;
  suspended=false;
});

it('rings in a loop without stacking, retains recovered events and requires a successful receipt per incident',async()=>{
  let list=full;
  const handler=api(()=>list,url=>{
    const id=url.split('/')[3];
    const item=list.items.find(e=>e.id===id)!;
    list={items:list.items.filter(e=>e.id!==id),pending:list.pending-1,
      recent:[{...item,ack:source.now},...list.recent]};
    return {...list,accepted:id};
  });
  render(<GatewayHud/>);await flush();
  expect(play).toHaveBeenCalledWith(true);
  list={...full,items:[{...one,state:'normal',end:source.now},two]};
  await flush(6200);
  expect(play).toHaveBeenCalledTimes(1);
  const panel=open();
  expect(panel.getByText('T3-PL-02')).toBeInTheDocument();
  expect(panel.getByText('T3-FL-01')).toBeInTheDocument();
  expect(panel.getByText('กลับปกติแล้ว')).toBeInTheDocument();
  fireEvent.click(panel.getByRole('button',{name:'ปิดการแจ้งเตือน'}));
  expect(stop).not.toHaveBeenCalled();
  expect(handler.mock.calls.filter(([,options])=>options?.method==='POST')).toHaveLength(0);
  const again=open();
  fireEvent.click(again.getByRole('button',{name:/รับทราบเหตุ T3-PL-02/}));await flush();
  expect(handler).toHaveBeenCalledWith(ackPath(one.id),expect.objectContaining({method:'POST'}));
  expect(stop).not.toHaveBeenCalled();
  await flush(1000);
  fireEvent.click(again.getByRole('button',{name:/รับทราบเหตุ T3-FL-01/}));await flush();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(again.getByText('ไม่มีเหตุรอรับทราบ')).toBeInTheDocument();
  list={...empty,items:[{...one,id:crypto.randomUUID()}],pending:1};
  await flush(2200);
  expect(play).toHaveBeenCalledTimes(2);
});
it('does not silence on failed storage, a false receipt, malformed data or a stale pending read',async()=>{
  let bad=false;
  let pending:((v:Inbox)=>void)|undefined;
  const handler=api(()=>{if(bad) throw Error('offline'); return full},()=>({...empty,accepted:two.id}));
  render(<GatewayHud/>);await flush();
  const panel=open();
  bad=true;
  fireEvent.click(panel.getByRole('button',{name:/รับทราบเหตุ T3-PL-02/}));await flush(4100);
  expect(panel.getByText(/ยังไม่ยืนยันการรับทราบ/)).toBeInTheDocument();
  expect(stop).not.toHaveBeenCalled();
  bad=false;
  const original=handler.getMockImplementation()!;
  handler.mockImplementation(async(url,options)=>{
    if(url===inboxPath) return ok(await new Promise<Inbox>(resolve=>{pending=resolve}));
    if(url===ackPath(one.id)) return ok({pending:1,items:[two],recent:[],accepted:one.id});
    return original(url,options);
  });
  await flush(2100);
  expect(pending).toBeDefined();
  fireEvent.click(panel.getByRole('button',{name:/รับทราบเหตุ T3-PL-02/}));await flush();
  pending!(empty);await flush();
  expect(stop).not.toHaveBeenCalled();
  expect(panel.queryByRole('button',{name:/รับทราบเหตุ T3-PL-02/})).toBeNull();
  expect(panel.getByRole('button',{name:/รับทราบเหตุ T3-FL-01/})).toBeInTheDocument();
  expect(()=>verifiedInbox({...empty,items:[two]})).toThrow();
  expect(()=>verifiedInbox({...full,items:[one,one]})).toThrow();
  expect(()=>verifiedInbox({...empty,accepted:one.id})).toThrow();
});
it('shows the sound permission action and follows receipt from another display',async()=>{
  suspended=true;
  let list=full;
  api(()=>list);
  const ui=render(<GatewayHud/>);await flush();
  const enable=screen.getByRole('button',{name:'เปิดเสียงแจ้งเตือน'});
  suspended=false;
  fireEvent.click(enable);await flush();
  expect(screen.queryByRole('button',{name:'เปิดเสียงแจ้งเตือน'})).toBeNull();
  expect(play).toHaveBeenCalledWith(true);
  list=empty;
  await flush(2200);
  expect(stop).toHaveBeenCalledTimes(1);
  ui.unmount();
  expect(close).toHaveBeenCalled();
});
it('keeps a direct preview separate and permits local acknowledgement without issuing posts',async()=>{
  delete document.documentElement.dataset.notices;
  const fetch=vi.fn(async()=>ok({...source,lifts:[{...source.lifts[0],alarm_active:true}]}));
  vi.stubGlobal('fetch',fetch);
  render(<GatewayHud/>);await flush();
  const panel=open();
  expect(panel.getByText(/เฉพาะหน้าจอนี้/)).toBeInTheDocument();
  fireEvent.click(panel.getByRole('button',{name:/รับทราบเหตุ T3-PL-02/}));await flush(4200);
  expect(panel.getByText('ไม่มีเหตุรอรับทราบ')).toBeInTheDocument();
  expect(fetch.mock.calls.every(args=>(args as unknown[])[0]==='/api/now')).toBe(true);
});
