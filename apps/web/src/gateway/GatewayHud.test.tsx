import {act, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {GatewayHud} from './GatewayHud';
import {describe as display, linkOf, parseSnapshot, receive} from './observations';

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
      expect(display(entry,'connected',0).action).toBe('กำลังขึ้น');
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
    expect(display(car,'connected',0).action).toBe('กำลังขึ้น');
    for(const link of ['lost','stale','clock','waiting'] as const) expect(display(car,link,0).moving).toBe(false);
    for(const patch of [{issues:1},{hearing:false},{live:false},{heardAge:null},{code:null},{running:null}]) {
      expect(display({...car,...patch},'connected',0).moving).toBe(false);
    }
    expect(display({...car,live:false},'connected',0).action).toBe('รอยืนยันตำแหน่ง');
    expect(display(car,'connected',73999).aging).toBe(false);
    expect(display(car,'connected',74000).aging).toBe(true);
    expect(display(car,'connected',88999).moving).toBe(true);
    expect(display(car,'connected',89000).moving).toBe(false);
  });
});

describe('Gateway HUD polling',()=>{
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()});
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
    expect(car).toHaveTextContent('กำลังขึ้น');
    expect(screen.getByTestId('gw-lift-4')).toHaveTextContent('ไม่มีข้อมูล');
    fireEvent.click(car);
    expect(car).toHaveAttribute('aria-pressed','true');
    for(const _ of [1,2]) {
      await advance(2000);
      expect(screen.getByRole('alert')).toHaveTextContent('การเชื่อมต่อขาด');
      expect(car).toHaveAttribute('data-motion','unknown');
      expect(car).toHaveTextContent('ชั้นล่าสุด');
      expect(car).not.toHaveTextContent('กำลังขึ้น');
    }
    await advance(2000);
    expect(car).toHaveTextContent('กำลังลง');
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
