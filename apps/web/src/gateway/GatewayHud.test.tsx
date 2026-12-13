import {act, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {GatewayHud} from './GatewayHud';
import {describe as display, linkOf, observeClock, parseSnapshot, receive} from './observations';

// Synthetic snapshots only. Tests never contact a viewer or an SSH endpoint.
const time='2001-02-03 07:00:00';
const wall=Date.parse('2001-02-03T00:00:00Z');
const row={lift:2,code:6,floor:'4',live:true,hearing:true,last_heard_age_s:1,
  direction:'up',running:true,problems:[],since:time,as_of:time};
const source={now:time,lifts:[row]};
const initial=parseSnapshot(source,100);
const feed={snapshot:initial,failed:false};

describe('Gateway snapshots',()=>{
  it('keeps the Gateway identity even with missing and unordered channels',()=>{
    const snapshot=parseSnapshot({now:time,lifts:[{...row,lift:5,code:22,floor:'19',
      stops:[{at:time,code:22,floor:'19'}]},row]},100);
    expect(snapshot.sourceTime).toBe(wall);
    expect(snapshot.rows.get(4)).toBeUndefined();
    expect(snapshot.rows.get(2)?.label).toBe('4');
    expect(snapshot.rows.get(5)).toMatchObject({code:22,label:null,viewerText:'19'});
    expect(snapshot.rows.get(5)?.stops[0].label).toBe('รหัส 22');
    expect(display(undefined,'connected',0).action).toBe('ไม่มีข้อมูล');
  });

  it('never guesses a label from a raw position or a pass-through',()=>{
    const snapshot=parseSnapshot({now:time,lifts:[
      {...row,code:4,floor:null},{...row,lift:5,code:47,floor:'44'},
      {...row,lift:1,code:63,floor:'1'},{...row,lift:3,code:5,floor:'<bad>'},
    ]},100);
    expect(snapshot.rows.get(2)).toMatchObject({passing:true,label:null});
    expect(snapshot.rows.get(5)?.label).toBe('44');
    expect(snapshot.rows.get(1)).toMatchObject({code:null,label:null});
    expect(snapshot.rows.get(3)?.label).toBeNull();
  });

  it('shows a range only when explicitly supplied by the Viewer',()=>{
    for(const floor of ['2-3','2–3']) {
      const entry=parseSnapshot({now:time,lifts:[{...row,code:4,floor}]},100).rows.get(2);
      expect(entry).toMatchObject({passing:true,label:floor});
      expect(display(entry,'connected',0).action).toBe('รายงานล่าสุด · ขึ้น');
    }
  });

  it('rejects ambiguous identity, invalid clocks and regressive samples',()=>{
    for(const data of [null,{...source,lifts:[row,row]},{...source,lifts:[{...row,lift:6}]},
      {...source,now:'2001-02-30 07:00:00'},{...source,now:'07:00:00'}]) {
      expect(()=>parseSnapshot(data,100)).toThrow();
    }
    expect(()=>receive(feed,parseSnapshot({...source,now:'2001-02-03 06:59:59'},200),wall)).toThrow();
  });

  it('expires on either clock and does not refresh stale data on cache hits',()=>{
    const duplicate=receive(feed,parseSnapshot(source,9500),wall+9000);
    expect(duplicate).toBe(feed);
    expect(linkOf(duplicate,10099,wall+9999)).toBe('connected');
    expect(linkOf(duplicate,10100,wall)).toBe('stale');
    expect(linkOf(duplicate,500,wall+10000)).toBe('stale');
    expect(linkOf(duplicate,500,wall-5001)).toBe('clock');
  });

  it('quarantines a bad future clock without blocking recovery',()=>{
    const future=receive(feed,parseSnapshot({...source,now:'2001-02-04 07:00:00'},200),wall);
    expect(linkOf(future,200,wall)).toBe('clock');
    expect(future.snapshot).toBe(initial);
    const next=receive(future,parseSnapshot({...source,now:'2001-02-03 07:00:02'},2100),wall+2000);
    expect(linkOf(next,2100,wall+2000)).toBe('connected');
  });

  it('suppresses motion on loss, invalid state, missing restatement and old board signals',()=>{
    const car=initial.rows.get(2)!;
    expect(display(car,'connected',0).action).toBe('รายงานล่าสุด · ขึ้น');
    for(const link of ['lost','stale','clock','waiting'] as const) expect(display(car,link,0).moving).toBe(false);
    for(const patch of [{issues:1},{hearing:false},{live:false},{heardAge:null},{code:null},{running:null}]) {
      expect(display({...car,...patch},'connected',0).moving).toBe(false);
    }
    expect(display({...car,live:false},'connected',0).action).toBe('รอยืนยันตำแหน่ง');
    expect(display(car,'connected',73999).aging).toBe(false);
    expect(display(car,'connected',74000).aging).toBe(true);
    expect(display(car,'connected',88999).reported).toBe('ขึ้น');
    expect(display(car,'connected',88999).moving).toBe(false);
    expect(display(car,'connected',89000).reported).toBeNull();
    expect(display(car,'connected',89000).moving).toBe(false);
  });
});

describe('Gateway HUD polling',()=>{
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
  it('keeps W-04 selectable and explicitly disabled while offline',async()=>{
    vi.useFakeTimers();
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(Error('offline')));
    const view=render(<GatewayHud/>);
    await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
    expect(screen.getByRole('alert')).toHaveTextContent('การเชื่อมต่อขาด');
    expect(screen.getAllByTestId(/^gw-lift-/)).toHaveLength(5);
    const fourth=screen.getByRole('button',{name:/LIFT 04.*ปิดใช้งาน/});
    expect(fourth).not.toHaveTextContent(/ขาดสัญญาณ|ไม่มีข้อมูล|รหัสดิบ|ได้ยินล่าสุด/);
    expect(screen.getByText('0 / 4')).toBeInTheDocument();
    fireEvent.click(fourth);
    expect(fourth).toHaveAttribute('aria-pressed','true');
    const detail=screen.getByRole('region',{name:'รายละเอียด LIFT 04'});
    expect(detail).toHaveTextContent('ปิดใช้งาน');
    expect(detail).not.toHaveTextContent(/ไม่มีรายการ|ไม่มีเวลา|ไม่ได้รับประวัติ|ไม่มีข้อมูล/);
    view.unmount();
  });
  it('keeps an unexpected disabled row out of the active count, details and history',async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(wall);
    const disabled={...row,lift:4,code:36,floor:'34',stops:[{at:time,code:36,floor:'34'}]};
    const lifts=[...[1,2,3,5].map(lift=>({...row,lift})),disabled];
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>({now:time,lifts})}));
    const view=render(<GatewayHud/>);
    await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
    expect(screen.getByText('4 / 4')).toBeInTheDocument();
    expect(screen.getByText(/พบ.*04.*ปิดใช้งาน/)).toBeInTheDocument();
    const fourth=screen.getByRole('button',{name:/LIFT 04.*ปิดใช้งาน/});
    fireEvent.click(fourth);
    const detail=screen.getByRole('region',{name:'รายละเอียด LIFT 04'});
    for(const part of [fourth,detail]){
      expect(part).toHaveTextContent('ปิดใช้งาน');
      expect(part).not.toHaveTextContent(/34|36|07:00:00|รายงานล่าสุด/);
    }
    fireEvent.click(screen.getByTestId('gw-lift-1'));
    expect(screen.getByRole('region',{name:'รายละเอียด LIFT 01'})).toHaveTextContent(/อายุ.*ST.*ยืนยันไม่ได้/);
    view.unmount();
  });
  it('waits for a new snapshot after loss and never fills missing cars with simulated values',async()=>{
    vi.useFakeTimers();
    vi.setSystemTime(wall);
    const response=(data:unknown)=>({ok:true,json:async()=>data});
    const fetcher=vi.fn().mockResolvedValueOnce(response(source)).mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(response(source)).mockResolvedValueOnce(response({
        now:'2001-02-03 07:00:06',lifts:[{...row,direction:'down',floor:'3',code:5}],
      }));
    vi.stubGlobal('fetch',fetcher);
    const advance=async(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)});
    const {unmount}=render(<GatewayHud/>);
    await advance(0);
    const car=screen.getByTestId('gw-lift-2');
    expect(car).toHaveTextContent('รายงานล่าสุด · ขึ้น');
    expect(screen.getByTestId('gw-lift-4')).toHaveTextContent('ปิดใช้งาน');
    fireEvent.click(car);
    expect(car).toHaveAttribute('aria-pressed','true');
    for(const _ of [1,2]) {
      await advance(2000);
      expect(screen.getByRole('alert')).toHaveTextContent('การเชื่อมต่อขาด');
      expect(car).toHaveAttribute('data-motion','unknown');
      expect(car).toHaveTextContent('ชั้นล่าสุด');
      expect(car).not.toHaveTextContent('รายงานล่าสุด · ขึ้น');
    }
    await advance(2000);
    expect(car).toHaveTextContent('รายงานล่าสุด · ลง');
    expect(screen.queryByRole('alert')).toBeNull();
    unmount();
    await advance(4000);
    expect(fetcher).toHaveBeenCalledTimes(4);
    for(const [path,options] of fetcher.mock.calls) {
      expect(path).toBe('/api/now');
      expect(options).toMatchObject({credentials:'omit',cache:'no-store',redirect:'error'});
    }
  });
});

describe('Unverified Viewer observations',()=>{
  const parse=(patch:Record<string,unknown>)=>parseSnapshot({now:time,lifts:[{...row,...patch}]},0).rows.get(2)!;

  it('never certifies ST from a current snapshot, beacon or as_of, including the 171s fixture',()=>{
    for(const patch of [{since:'2001-02-03 06:57:09'}, {as_of:'2001-02-03 06:57:09'}, {running:false}]) {
      const state=display(parse(patch),'connected',0);
      expect(state.moving).toBe(false);
      expect(state.sourceFreshness).toBe('UNKNOWN');
      expect(state.reason).toBeTruthy();
    }
  });
  it('keeps missing, null, false and empty arrays separate',()=>{
    const missing=parse({running:undefined,hearing:undefined,since_at_least:undefined});
    const invalid=parse({running:null,hearing:null,stops:null});
    const quiet=parse({running:false,hearing:false,since_at_least:false,stops:[]});
    expect(missing.running).toBeUndefined();
    expect(invalid.running).toBeNull();
    expect(quiet.running).toBe(false);
    expect(missing.hearing).toBeUndefined();
    expect(invalid.hearing).toBeNull();
    expect(quiet.hearing).toBe(false);
    expect(missing.approximate).toBeUndefined();
    expect(quiet.approximate).toBe(false);
    expect(missing.history).toBe('missing');
    expect(invalid.history).toBe('invalid');
    expect(quiet.history).toBe('reported');
    expect(parse({problems:undefined}).issues).not.toBe(0);
    expect(parse({problems:[]}).issues).toBe(0);
  });
  it('quarantines unexpected channel 4 even if its values look healthy',()=>{
    const snapshot=parseSnapshot({now:time,lifts:[{...row,lift:4},row]},0);
    expect(snapshot.rows.has(4)).toBe(false);
    expect(snapshot.unverifiedChannel).toBe(true);
    expect(snapshot.rows.size).toBe(1);
    expect(()=>parseSnapshot({now:time,lifts:[{...row,lift:4},{...row,lift:4}]},0)).toThrow();
  });
  it('checks exact anchor pairs for the service car in current status and history',()=>{
    for(const [code,floor] of [[1,'B1'],[2,'1'],[47,'44']] as const) {
      const valid={...row,lift:5,code,floor,stops:[{at:time,code,floor,by:true}]};
      const entry=parseSnapshot({now:time,lifts:[valid]},0).rows.get(5)!;
      expect(entry.label).toBe(floor);
      expect(entry.stops[0]).toEqual({at:time,label:floor,by:true});
      const bad={...valid,floor:'2',stops:[{at:time,code,floor:'2',by:false}]};
      const mismatch=parseSnapshot({now:time,lifts:[bad]},0).rows.get(5)!;
      expect(mismatch.label).toBeNull();
      expect(mismatch.stops[0].label).toBe('รหัส '+code);
    }
    for(let code=3;code<=46;code++) {
      expect(parseSnapshot({now:time,lifts:[{...row,lift:5,code,floor:'19'}]},0).rows.get(5)?.label).toBeNull();
    }
  });
  it('filters passenger code 47, invalid times and unrecognised stop values',()=>{
    const result=parse({code:47,stops:[{code:47,at:time},{code:2,at:'bad'},{code:2,at:time,floor:'1',by:false}]});
    expect(result.code).toBeNull();
    expect(result.stops).toEqual([{at:time,label:'1',by:false}]);
  });
  it('does not renew expired snapshots after a wall clock correction or duplicate content change',()=>{
    const expired=observeClock(feed,1000,wall+11000);
    expect(linkOf(expired,1100,wall+2000)).toBe('stale');
    const late=receive({snapshot:null,failed:false},initial,wall+9900);
    expect(linkOf(late,201,wall+100)).toBe('stale');
    const altered=parseSnapshot({now:time,lifts:[{...row,code:9}]},200);
    expect(receive(late,altered,wall+100).snapshot?.rows.get(2)?.code).toBe(6);
    expect(linkOf(receive(feed,initial,wall-5000),100,wall-5000)).toBe('connected');
    expect(linkOf(receive(feed,initial,wall-5001),100,wall-5001)).toBe('clock');
  });
});

describe('Gateway error diagnosis',()=>{
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
  it.each([
    [200,{now:time,lifts:[{lift:9}]},'ข้อมูลประจำลิฟต์ไม่ถูกต้อง'],
    [200,{now:time,lifts:{}},'รูปแบบข้อมูลไม่ถูกต้อง'],
    [200,{now:'bad date',lifts:[]},'ตรวจสอบเวลาเครื่อง'],
    [502,{error:'invalid_snapshot'},'รูปแบบข้อมูลไม่ถูกต้อง'],
    [502,{error:'gateway_unavailable'},'การเชื่อมต่อขาด'],
    [504,{error:'gateway_timeout'},'Gateway ตอบสนองช้า'],
  ] as const)('classifies %i and %j without creating observations',async(status,body,label)=>{
    vi.useFakeTimers();
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:status===200,status,json:async()=>body}));
    const view=render(<GatewayHud/>);
    await act(async()=>{await vi.advanceTimersByTimeAsync(0)});
    expect(screen.getByRole('alert')).toHaveTextContent(label);
    expect(view.container.querySelector('[data-motion=moving]')).toBeNull();
    view.unmount();
  });
});
