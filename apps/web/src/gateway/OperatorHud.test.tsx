import {act,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {GatewayHud} from './GatewayHud';

const wall='2026-12-13T08:08:08+07:00';
const example={lift:1,code:10,floor:'8',hearing:true,live:true,last_heard_age_s:1,
  direction:'up',running:true,problems:[],stops:[]};
async function show(extra:Record<string,unknown>={}){
  vi.useFakeTimers();
  vi.setSystemTime(new Date(wall));
  const data={now:'2026-12-13 08:08:08',lifts:[{...example,...extra}]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>data}));
  render(<GatewayHud/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
  return screen.getByTestId('gw-lift-1');
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
it.each([
  [{},'up','ขึ้น'],
  [{direction:'down'},'down','ลง'],
  [{running:false,direction:null},'stopped','หยุด'],
  [{live:false},'unknown','ยืนยันตำแหน่ง'],
  [{alarm_active:true},'red','แจ้งเตือน'],
  [{activeAlarmCount:2},'red','แจ้งเตือน'],
  [{out_of_service:true},'red','งดให้บริการ'],
  [{serviceStatus:'OUT_OF_SERVICE'},'red','งดให้บริการ'],
  [{alarm_active:'true',out_of_service:'false',activeAlarmCount:-1},'up','ขึ้น'],
] as const)('shows the correct priority for %o',async(patch,tone,text)=>{
  const button=await show(patch);
  expect(button).toHaveAttribute('data-tone',tone);
  expect(button).toHaveTextContent(text);
  expect(button).toHaveAttribute('data-motion','unknown');
});
it('keeps faults distinct from alarms and suppressed channels',async()=>{
  const button=await show({problems:['signal'],code:0,floor:null});
  expect(button).toHaveAttribute('data-tone','unknown');
  expect(button).not.toHaveTextContent('แจ้งเตือน');
  const disabled=screen.getByTestId('gw-lift-4');
  expect(disabled).toHaveAttribute('data-tone','red');
  fireEvent.click(disabled);
  expect(within(screen.getByRole('region',{name:'รายละเอียด T3-PL-04'})).getByText(/T3-PL-04/)).toBeVisible();
});
it('does not assign a reported movement to an unavailable car',async()=>{
  const button=await show({out_of_service:true,alarm_active:true});
  expect(button).toHaveTextContent('งดให้บริการ');
  expect(button).toHaveTextContent('แจ้งเตือน');
  expect(button).not.toHaveTextContent('รายงานล่าสุด · ขึ้น');
});

it('shows building identifiers and icon badges on every selectable channel',async()=>{
  await show();
  for(const id of [1,2,3,4,5]){
    const name=id===5?'T3-FL-01':'T3-PL-0'+id;
    const kind=id===5?'ลิฟต์บริการ':'ลิฟต์โดยสาร';
    const card=screen.getByTestId('gw-lift-'+id);
    expect(card).toHaveAccessibleName(new RegExp(name+'.*'+kind));
    expect(card.querySelector('.gw-kind')).toHaveTextContent(kind);
    expect(card.querySelector('.gw-kind svg')).toHaveAttribute('aria-hidden','true');
    fireEvent.click(card);
    expect(screen.getByRole('region',{name:'รายละเอียด '+name})).toHaveTextContent(name);
  }
});
it.each([
  [{},true],[{live:false},false],[{hearing:false},false],[{last_heard_age_s:75},false],
  [{alarm_active:true},false],[{out_of_service:true},false],[{problems:['signal']},false],
  [{running:null},false],[{last_heard_age_s:90},false],[{floor:null},false],
] as const)('only highlights valid reception for %o',async(patch,ok)=>{
  const card=await show(patch);
  expect(card.querySelector('.gw-service')).toHaveAttribute('data-ok',String(ok));
  expect(screen.getByTestId('gw-lift-4').querySelector('.gw-service')).toHaveAttribute('data-ok','false');
  expect(screen.getByTestId('gw-lift-5').querySelector('.gw-service')).toHaveAttribute('data-ok','false');
});
it('withdraws the green indicator when the Viewer repeats a snapshot',async()=>{
  const card=await show();
  await act(async()=>{await vi.advanceTimersByTimeAsync(11000)});
  expect(card.querySelector('.gw-service')).toHaveAttribute('data-ok','false');
  expect(card).not.toHaveTextContent('รับข้อมูลอยู่');
});
it('withholds direction when the service label conflicts with code',async()=>{
  await show({lift:5,code:22,floor:'20'});
  const service=screen.getByTestId('gw-lift-5');
  expect(service).toHaveAttribute('data-tone','unknown');
  expect(service).not.toHaveTextContent('ขึ้น');
  expect(service.querySelector('.gw-service')).toHaveAttribute('data-ok','false');
});

it('aligns the same landing on passenger and service rails despite different raw codes',async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date(wall));
  const data={now:'2026-12-13 08:08:08',lifts:[
    {...example,lift:1,code:21,floor:'19'},
    {...example,lift:5,code:22,floor:'19'},
  ]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>data}));
  render(<GatewayHud/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
  const position=(id:number)=>screen.getByTestId('gw-lift-'+id).querySelector<HTMLElement>('.gw-car')!.style.bottom;
  expect(position(1)).toBeTruthy();
  expect(position(1)).toEqual(position(5));
});

it('keeps the decorative HUD frame out of the controls while switching T3 lifts',async()=>{
  const car=await show();
  const main=screen.getByRole('main');
  const frame=main.querySelector('.gw-frame');
  expect(frame).toHaveAttribute('aria-hidden','true');
  expect(frame).toHaveAttribute('focusable','false');
  expect(frame?.querySelector('text,script,image,foreignObject,[tabindex]')).toBeNull();
  fireEvent.click(screen.getByTestId('gw-lift-5'));
  expect(main.querySelector('.gw-frame')).toBe(frame);
  expect(screen.getByRole('region',{name:'รายละเอียด T3-FL-01'})).toBeVisible();
  fireEvent.click(car);
  expect(car).toHaveAttribute('aria-pressed','true');
});
