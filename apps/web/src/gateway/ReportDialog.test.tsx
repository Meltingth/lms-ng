import {act,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {GatewayHud} from './GatewayHud';
import {defaultQuery,parseQuery,sessionReport} from './reports';
import {parseSnapshot} from './observations';

const time=Date.parse('2026-02-10T14:30:00+07:00');
const source={now:'2026-02-10 14:30:00',lifts:[
 {lift:1,code:3,floor:'2',running:false,live:true,hearing:true,last_heard_age_s:1,problems:[],
  stops:[{code:3,at:'2026-02-10 14:29:52',floor:'2',by:true},{code:2,at:'2026-02-09 12:00:00',floor:'1',by:false}]},
 {lift:2,code:4,floor:'2–3',running:true,direction:'down',live:true,hearing:true,last_heard_age_s:2,problems:[],alarm_active:true},
 {lift:4,alarm_active:true},
 {lift:5,code:9,floor:'7',running:false,live:true,hearing:true,last_heard_age_s:2,problems:[],
   safety_closed:false,safety_open_since:'2026-02-10 14:29:53',safety_since_at_least:false},
]};
const answer=(body:unknown)=>({ok:true,status:200,json:async()=>body});
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(time);
  Object.assign(HTMLDialogElement.prototype,{
    showModal(this:HTMLDialogElement){this.open=true},
    close(this:HTMLDialogElement){this.open=false;this.dispatchEvent(new Event('close'))},
  });
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();delete document.documentElement.dataset.reportStore});
const flush=async(ms=0)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)});
async function show(){
  render(<GatewayHud/>);
  await flush();
  fireEvent.click(screen.getByTestId('gw-lift-5'));
  const trigger=screen.getByRole('button',{name:'ออกรายงาน'});
  expect(screen.queryByText('อ่านอย่างเดียว')).toBeNull();
  fireEvent.click(trigger);await flush();
  return within(screen.getByRole('dialog',{name:'รายงานย้อนหลัง'}));
}
it('reports active session history, filters the fleet and keeps polling and the selected car',async()=>{
  const poll=vi.fn(async()=>answer(source));vi.stubGlobal('fetch',poll);
  const dialog=await show();
  expect(dialog.getByText(/เฉพาะรอบที่เปิด/)).toBeInTheDocument();
  expect(dialog.getByText('10 ก.พ. 2026',{selector:'.r-dates'})).toBeInTheDocument();
  expect(dialog.getAllByRole('row')).toHaveLength(4);
  expect(dialog.getByText('14:29:52')).toBeInTheDocument();
  expect(dialog.getByText(/เกิดขึ้นแล้ว ณ เวลานี้/)).toBeInTheDocument();
  expect(dialog.getByText('14:29:53')).toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText('ลิฟต์'),{target:{value:'2'}});
  fireEvent.change(dialog.getByLabelText('เหตุการณ์'),{target:{value:'alarm'}});
  fireEvent.click(dialog.getByRole('button',{name:'ค้นหา'}));await flush();
  expect(dialog.getAllByRole('row')).toHaveLength(2);
  expect(dialog.getAllByRole('row')[1]).toHaveTextContent('T3-PL-02');
  expect(dialog.getAllByRole('row')[1]).toHaveTextContent('สัญญาณแจ้งเตือน');
  expect(dialog.getAllByRole('row')[1]).toHaveTextContent('พบครั้งแรก');
  fireEvent.change(dialog.getByLabelText('ลิฟต์'),{target:{value:'4'}});
  fireEvent.click(dialog.getByRole('button',{name:'ค้นหา'}));await flush();
  expect(dialog.getByText(/ปิดการติดตาม/)).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button',{name:'ล้างตัวกรอง'}));await flush();
  fireEvent.click(dialog.getByRole('button',{name:'เมื่อวาน'}));await flush();
  expect(dialog.getAllByRole('row')).toHaveLength(2);
  expect(dialog.getByText('12:00:00')).toBeInTheDocument();
  await flush(2100);expect(poll.mock.calls.length).toBeGreaterThan(1);
  fireEvent.click(dialog.getByRole('button',{name:'ปิดรายงาน'}));await flush();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByTestId('gw-lift-5')).toHaveAttribute('aria-pressed','true');
  expect(screen.getByRole('button',{name:'ออกรายงาน'})).toHaveFocus();
});
it('shows explicit missing alarm data and a validation error rather than misleading empty results',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>answer({...source,lifts:[source.lifts[0]]})));
  const dialog=await show();
  fireEvent.change(dialog.getByLabelText('เหตุการณ์'),{target:{value:'alarm'}});
  fireEvent.click(dialog.getByRole('button',{name:'ค้นหา'}));await flush();
  expect(dialog.getAllByText(/ไม่มีข้อมูลสัญญาณแจ้งเตือนจากต้นทาง/).length).toBeGreaterThan(0);
  expect(dialog.getByRole('button',{name:/ดาวน์โหลด CSV/})).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('ถึงวันที่'),{target:{value:'2026-02-09'}});
  fireEvent.click(dialog.getByRole('button',{name:'ค้นหา'}));await flush();
  expect(dialog.getByRole('alert')).toHaveTextContent('วันที่เริ่มต้น');
});
it('uses the protected history endpoint only on demand and never silently falls back on failure',async()=>{
  document.documentElement.dataset.reportStore='local';
  const history=sessionReport(); history.add(parseSnapshot(source,0));
  const local={...history.read(defaultQuery(time)),days:30};
  const requests:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
    if(url==='/api/now')return answer(source);
    requests.push(url);
    if(requests.length>1)throw Error('unavailable');
    return answer(local);
  }));
  const dialog=await show();
  expect(requests.map(parseQuery)).toEqual([defaultQuery(time)]);
  expect(dialog.getByText(/เก็บประวัติบน Dell 30 วัน/)).toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText('ชั้น'),{target:{value:'7'}});
  fireEvent.click(dialog.getByRole('button',{name:'ค้นหา'}));await flush();
  expect(parseQuery(requests[1]).floor).toBe('7');
  expect(dialog.getByRole('alert')).toHaveTextContent('อ่านประวัติ');
  expect(dialog.queryByText(/เฉพาะรอบที่เปิด/)).toBeNull();
  expect(dialog.queryByRole('row')).toBeNull();
});
