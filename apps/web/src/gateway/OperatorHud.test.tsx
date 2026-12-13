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
  expect(within(screen.getByRole('region',{name:'รายละเอียด LIFT 04'})).getByText(/W-04/)).toBeVisible();
});
it('does not assign a reported movement to an unavailable car',async()=>{
  const button=await show({out_of_service:true,alarm_active:true});
  expect(button).toHaveTextContent('งดให้บริการ');
  expect(button).toHaveTextContent('แจ้งเตือน');
  expect(button).not.toHaveTextContent('รายงานล่าสุด · ขึ้น');
});
