import {act,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {GatewayHud} from './GatewayHud';
import {describe as describeRow,parseSnapshot,receive} from './observations';

const wall=Date.parse('2026-01-01T17:00:00.500Z');
const iso=(ms:number)=>new Date(ms).toISOString();
const base={lift:1,code:10,floor:'8',hearing:true,live:true,last_heard_age_s:0,
  running:true,direction:'up',problems:[],as_of:'2026-01-02 00:00:00'};
const row=(ageMs:number)=>({...base,last_valid_st_at:iso(wall-ageMs),
  last_valid_st_age_s:ageMs/1000,st_freshness:ageMs>=90000?'STALE':'VALID'});
const sample={now:'2026-01-02 00:00:00',st_sampled_at:iso(wall)};
const parse=(patch:Record<string,unknown>={},stamp:unknown=sample.st_sampled_at)=>
  parseSnapshot({...sample,st_sampled_at:stamp,lifts:[{...row(1000),...patch}]},0).rows.get(1)!;

describe('independent ST observation times',()=>{
  it('uses the source sample clock, ticks through 90 seconds and suppresses stale motion',()=>{
    const entry=parse(row(89999));
    expect(describeRow(entry,'connected',0)).toMatchObject({stAge:89,sourceFreshness:'VALID',reported:'ขึ้น'});
    expect(describeRow(entry,'connected',1)).toMatchObject({stAge:90,sourceFreshness:'STALE',reported:null});
    expect(describeRow(parse(row(90000)),'connected',0)).toMatchObject({stAge:90,sourceFreshness:'STALE'});
    expect(describeRow(parse(row(0)),'connected',0)).toMatchObject({stAge:0,sourceFreshness:'VALID'});
  });
  it('rejects inconsistent, incomplete, future and invalid evidence instead of substituting a beacon',()=>{
    for(const input of [parse({},null),parse({},iso(wall+1000)),parse({},'2026-02-30T17:00:00.500Z'),
      parse({last_valid_st_at:iso(wall+1)}),parse({last_valid_st_age_s:5}),parse({st_freshness:'STALE'}),
      parse({last_valid_st_age_s:-1}),parse({last_valid_st_age_s:'1'}),parse({last_valid_st_at:null}),
      parse({last_valid_st_at:'2026-01-01T16:59:59.500'}),parse({st_freshness:'UNKNOWN'}),
      parse({last_valid_st_age_s:null}),parse({last_valid_st_age_s:1.0001})]){
      expect(describeRow(input,'connected',0)).toMatchObject({sourceFreshness:'UNKNOWN',stAge:null});
    }
    for(const link of ['clock','lost','stale','timeout','identity'] as const)
      expect(describeRow(parse(),link,0)).toMatchObject({sourceFreshness:'UNKNOWN',reported:null});
  });
  it('does not restart a timer on a cached snapshot or use a newly received board beacon',()=>{
    const first=receive({failed:false,snapshot:null},parseSnapshot({...sample,lifts:[row(88000)]},0),wall);
    const duplicate=receive(first,parseSnapshot({...sample,lifts:[row(0)]},2000),wall+2000);
    expect(duplicate).toBe(first);
    expect(describeRow(duplicate.snapshot!.rows.get(1),'connected',2000).sourceFreshness).toBe('STALE');
    const next=receive(first,parseSnapshot({now:'2026-01-02 00:00:02',st_sampled_at:iso(wall+2000),
      lifts:[{...row(88000),last_valid_st_age_s:90,st_freshness:'STALE'}]},2000),wall+2000);
    expect(describeRow(next.snapshot!.rows.get(1),'connected',0).sourceFreshness).toBe('STALE');
  });
  it('holds elapsed time through jitter, rejects older ST per car and resumes on newer ST',()=>{
    const sampleAt=(second:number,arrival:number,age:number)=>parseSnapshot({
      now:'2026-01-02 00:00:0'+second,st_sampled_at:iso(wall+second*1000),
      lifts:[{...row(age),last_valid_st_at:iso(wall+second*1000-age)},
        {...row(0),lift:2,last_valid_st_at:iso(wall+second*1000)}],
    },arrival);
    let feed=receive({failed:false,snapshot:null},sampleAt(0,0,87500),wall);
    feed=receive(feed,sampleAt(2,2700,89500),wall+2700);
    const reading=(id:1|2)=>describeRow(feed.snapshot!.rows.get(id),'connected',0);
    expect(reading(1)).toMatchObject({stAge:90,sourceFreshness:'STALE'});
    for(const second of [4,6]){
      feed=receive(feed,sampleAt(second,second*1000,100000),wall+second*1000);
      expect(reading(1)).toMatchObject({stAge:null,sourceFreshness:'UNKNOWN'});
      expect(reading(2)).toMatchObject({stAge:0,sourceFreshness:'VALID'});
    }
    feed=receive(feed,sampleAt(8,8000,0),wall+8000);
    expect(reading(1)).toMatchObject({stAge:0,sourceFreshness:'VALID'});
  });
  it('preserves alarm and service warnings even if ST has expired',()=>{
    expect(describeRow(parse({...row(90000),alarm_active:true}),'connected',0).reason).toBe('มีสัญญาณแจ้งเตือน');
    expect(describeRow(parse({...row(90000),out_of_service:true}),'connected',0).reason).toBe('งดให้บริการ');
  });
});

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
it('shows the right age per car, even across midnight, clock offset and selection changes',async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(wall+4000);
  const response={...sample,lifts:[{...row(92000),lift:5},{...base,lift:3},
    {...row(89000),lift:2},row(12000),{...row(0),lift:4}]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>response}));
  const ui=render(<GatewayHud/>);
  const advance=async(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)});
  await advance(0);
  const card=(id:number)=>screen.getByTestId('gw-lift-'+id);
  const st=(id:number)=>card(id).querySelector('.gw-st');
  expect(st(1)).toHaveTextContent('12 วินาทีก่อน');
  expect(st(1)).toHaveAttribute('data-st','VALID');
  expect(st(3)).toHaveAttribute('data-st','UNKNOWN');
  expect(st(3)).toHaveTextContent('ยังไม่ทราบเวลา');
  expect(st(4)).toBeNull();
  expect(st(5)).toHaveTextContent('1 นาที 32 วินาทีก่อน');
  expect(st(5)).toHaveAttribute('data-st','STALE');
  expect(card(5)).toHaveAccessibleName(/สถานะลิฟต์ไม่อัปเดต อัปเดตล่าสุด 1 นาที 32 วินาทีก่อน/);
  expect(ui.container).not.toHaveTextContent(/\bST\b|ล้าสมัย/);
  expect(ui.container.querySelector('footer')).toHaveTextContent('ครบ 90 วินาที');
  expect(card(5)).not.toHaveTextContent('ขึ้น');
  fireEvent.click(card(2));
  const detail=screen.getByRole('region',{name:'รายละเอียด T3-PL-02'});
  expect(detail).toHaveTextContent('23:58:31');
  expect(detail).toHaveTextContent('1 นาที 29 วินาทีก่อน');
  await advance(1000);
  expect(st(2)).toHaveAttribute('data-st','STALE');
  expect(detail).toHaveTextContent('1 นาที 30 วินาทีก่อน');
  expect(detail).toHaveTextContent('ยังยืนยันชั้นและทิศทางปัจจุบันไม่ได้');
  expect(detail).toHaveTextContent('ชั้นที่แสดงเป็นชั้นล่าสุดที่ทราบ');
  expect(card(2)).not.toHaveTextContent('ขึ้น');
  await advance(2000);
  expect(st(2)).toHaveTextContent('1 นาที 32 วินาทีก่อน');
  fireEvent.click(card(4));
  expect(ui.container.querySelector('#gw-details [data-st]')).toBeNull();
  ui.unmount();
});

it('explains unavailable timestamps without suggesting a service or connection failure',async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(wall);
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({now:sample.now,lifts:[base]})}));
  const ui=render(<GatewayHud/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
  const card=screen.getByTestId('gw-lift-1');
  expect(card).toHaveAccessibleName(/รับข้อมูลอยู่ ยังไม่ทราบเวลาอัปเดต/);
  expect(card).not.toHaveTextContent(/ไม่อัปเดต|งดให้บริการ|ล้าสมัย/);
  expect(ui.container.querySelector('.gw-st-detail')).toHaveTextContent('ยังไม่ทราบเวลาอัปเดต');
  expect(ui.container.querySelector('footer')).toHaveTextContent('ยังไม่ทราบเวลาอัปเดตของลิฟต์แต่ละคัน');
  expect(ui.container.querySelector('footer')).not.toHaveTextContent('90 วินาที');
  ui.unmount();
});

it('formats long ages and preserves alarm, service and invalid floor messages',async()=>{
  vi.useFakeTimers();
  vi.setSystemTime(wall);
  const response={...sample,lifts:[{...row(174000),alarm_active:true},
    {...row(3600000),lift:2,out_of_service:true},{...row(0),lift:3},
    {...row(86400000),lift:5,floor:'9'}]};
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>response}));
  const ui=render(<GatewayHud/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
  const card=(id:number)=>screen.getByTestId('gw-lift-'+id);
  expect(card(1)).toHaveTextContent('2 นาที 54 วินาทีก่อน');
  expect(card(1)).toHaveTextContent('มีสัญญาณแจ้งเตือน');
  expect(card(2)).toHaveTextContent('1 ชั่วโมงก่อน');
  expect(card(2)).toHaveTextContent('งดให้บริการ');
  expect(card(3)).toHaveTextContent('เมื่อสักครู่');
  expect(card(5)).toHaveTextContent('1 วันก่อน');
  fireEvent.click(card(5));
  expect(ui.container.querySelector('.gw-quality')).toHaveTextContent('ป้ายชั้นไม่ตรงกับรหัส');
  ui.unmount();
});
