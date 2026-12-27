import {act,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {GatewayHud} from './GatewayHud';
import {describe as explain,parseSnapshot} from './observations';

const now='2026-01-02 10:30:00';
const sample={lift:2,code:4,floor:'2–3',live:true,running:true,direction:'up',
  hearing:true,last_heard_age_s:1,as_of:now,problems:[]};
const read=(patch:Record<string,unknown>)=>parseSnapshot({now,lifts:[{...sample,...patch}]},0);
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
async function show(row:Record<string,unknown>) {
  vi.useFakeTimers();vi.setSystemTime(Date.parse('2026-01-02T10:30:00+07:00'));
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({now,lifts:[row]})}));
  render(<GatewayHud/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
  const card=screen.getByTestId('gw-lift-'+row.lift);
  fireEvent.click(card);
  return card;
}
const pairs=[[4,'2','3'],[9,'6','8'],[11,'8','9']] as const;
for(const lift of [1,2,3,5] as const){
  for(const [code,lo,hi] of pairs){
    if(lift===5&&code===9)continue;
    for(const [direction,glyph,word] of [['up','–','ขึ้น'],['down','-','ลง']] as const){
      it('names the supplied interval on card and details for '+lift+' / '+code+' / '+direction,async()=>{
        const floor=lo+glyph+hi, label='อยู่ระหว่างชั้น '+lo+' กับ '+hi;
        const card=await show({...sample,lift,code,floor,direction});
        expect(card).toHaveTextContent(label);
        expect(card).toHaveAccessibleName(expect.stringContaining(label));
        expect(card.querySelector('.gw-action b')).toHaveTextContent(word);
        expect(card.querySelector('.gw-action [data-direction]')).toHaveAttribute('data-direction',direction);
        expect(card.querySelector('.gw-action svg')).toBeInTheDocument();
        expect(document.querySelector('#gw-details')).toHaveTextContent(label+' · '+word);
        expect(document.querySelector('#gw-details [data-direction]')).toHaveAttribute('data-direction',direction);
      });
    }
    it('excludes pass-throughs from stop history for '+lift+' / '+code,()=>{
      const stops=[lo+'–'+hi,null,lo].map(floor=>({at:now,code,floor,by:false}));
      expect(read({lift,code,floor:lo+'–'+hi,stops}).rows.get(lift)?.stops).toEqual([]);
    });
  }
}
it('never invents a direction or a stop at an interval',async()=>{
  const card=await show({...sample,direction:null});
  expect(card).toHaveTextContent('อยู่ระหว่างชั้น 2 กับ 3');
  expect(card).toHaveTextContent('ไม่ทราบทิศ');
  expect(card.querySelector('[data-direction]')).toBeNull();
  const stopped=read({running:false,direction:null}).rows.get(2);
  expect(explain(stopped,'connected',0).reported).toBeNull();
});
it.each([[4,'8-9'],[9,'8–6'],[10,'8–9'],[11,'9-8'],[9,'7'],[4,'2'],[22,'18–20']])(
  'rejects conflicting passenger transit %s %s',(code,floor)=>{
    expect(read({code,floor}).rows.get(2)?.label).toBeNull();
  });
it('does not label a held position as current or show an arrow when data fails',async()=>{
  const card=await show({...sample,hearing:false});
  expect(card).not.toHaveTextContent('อยู่ระหว่างชั้น');
  expect(card.querySelector('[data-direction]')).toBeNull();
  expect(card).toHaveTextContent('ช่วงชั้นล่าสุด');
});
it('keeps the lift 5 landing and the disabled lift, and labels the stop time',async()=>{
  const card=await show({...sample,lift:5,code:9,floor:'7',running:false,direction:null});
  expect(card).not.toHaveTextContent('อยู่ระหว่างชั้น');
  expect(card).toHaveTextContent('หยุด');
  expect(screen.getByText('เวลาลิฟต์จอด')).toBeInTheDocument();
  expect(screen.queryByText('ใหม่ไปเก่า')).toBeNull();
  expect(screen.getByTestId('gw-lift-4')).toHaveTextContent('ปิดใช้งาน');
});
