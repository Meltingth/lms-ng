import {act, cleanup, render, screen} from '@testing-library/react';
import {expect, it} from 'vitest';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {OperationsHud} from '../../src/features/hud/OperationsHud';
import {createRealtimeStore} from '../../src/realtime/store';
import {createFixtureSnapshot, fixtureFrame} from '../../src/fixtures/scenarios';
import trip from './synthetic-only.json';

const {WebSocketServer, WebSocket} = createRequire(import.meta.url)('ws');
const session = 'fixture-test-session';
const dto = (n:number) => {
  const event = trip.states[n];
  const revision = String(n+1);
  const lift = {...createFixtureSnapshot().elevators[0],elevatorCode:'S-01',
    motion:event.running?'RUNNING':'STOPPED',direction:event.direction,
    floorRaw:String(event.code),floorDisplay:event.label ?? 'TRANSIT',
    floorKind:event.label===null?'TRANSIT':'LANDING',floorProfileVersion:'synthetic-pax-test',
    displayAnchor:null,sourceObservedAt:event.observedAt,serverReceivedAt:event.observedAt,serverStateRevision:revision};
  return fixtureFrame('elevator.state',lift as any,{revision,sentAt:event.observedAt});
};
const snapshot = (n:number)=>{
  const frame=dto(n);
  const snap=createFixtureSnapshot();
  snap.elevators=snap.elevators.map((e,k)=>({...e,elevatorCode:'S-0'+(k+1),sourceObservedAt:null,serverReceivedAt:null,
    freshnessSec:null,floorDisplay:null,floorRaw:null,displayAnchor:null,floorKind:null,motion:'UNKNOWN' as const,
    direction:'UNKNOWN' as const,connectionState:'UNKNOWN' as const}));
  snap.elevators[0]=frame.data;
  snap.gateways[0].lastHeartbeatAt=frame.sentAt;
  snap.watermark=String(n+1);
  return fixtureFrame('snapshot',snap,{sentAt:frame.sentAt});
};
it('replays only the synthetic board through loopback WS into the unchanged OperationsHud store and DOM', async()=>{
  expect(trip.fixture_sha256).toBe('8a1e7fa8cc57c29bf552b184ca6e54e06c3f7c9059594b2d3b075faea8b957c8');
  expect([trip.origin,trip.board,trip.rows,trip.states.length]).toEqual(['SIMULATED',9,52,32]);
  const server=new WebSocketServer({host:'127.0.0.1',port:0,perMessageDeflate:false,maxPayload:65536});
  let socket:any, peer:any;
  let clock=0;
  const store=createRealtimeStore({now:()=>clock});
  try{
    await once(server,'listening');
    const address=server.address();
    expect(address.address).toBe('127.0.0.1');
    const connected=once(server,'connection');
    socket=new WebSocket('ws://127.0.0.1:'+address.port+'/synthetic-only',{perMessageDeflate:false,maxPayload:65536});
    const opening=once(socket,'open');
    [peer]=await connected; await opening;
    const ready={origin:'SIMULATED' as const,store,adapter:{start:()=>store.beginSession('live',session),dispose:()=>store.disconnect()}};
    render(<OperationsHud createRuntime={()=>ready}/>);
    const send=async (frame:any,result='accepted')=>{
      const incoming=once(socket,'message');
      peer.send(JSON.stringify(frame));
      const [message]=await incoming;
      let actual;
      act(()=>{actual=store.receive(JSON.parse(message.toString()))});
      expect(actual,store.getSnapshot().lastError??'receive').toBe(result);
    };
    const stops:string[]=[];
    const card=()=>screen.getByTestId('shaft-S-01');
    for(const [n,event] of trip.states.entries()){
      await send(n===0?snapshot(0):dto(n));
      const state=store.getSnapshot().elevators[0];
      expect(state.floorRaw).toBe(String(event.code));
      expect(state.sourceObservedAt).toBe(event.observedAt);
      expect(card().querySelector('.floor-readout')?.textContent).toContain(event.label??'TRANSIT');
      expect(card().querySelector('.direction small')?.textContent).toBe(event.direction);
      expect(card().querySelector('.shaft-bottom span')?.textContent).toBe(event.running?'RUNNING':'STOPPED');
      if(!event.running && event.label && event.label!==stops.at(-1))stops.push(event.label);
    }
    expect(stops).toEqual(['1','9','B1']);
    expect(screen.getByTestId('mode-indicator')).toHaveAccessibleName('TEST / SIMULATED — ข้อมูลจำลองเท่านั้น');
    expect(screen.getAllByRole('button',{name:/เลือกลิฟต์ S-/})).toHaveLength(5);
    expect(screen.queryByTestId('car-S-04')).toBeNull();
    expect(screen.getByTestId('shaft-S-04')).toHaveTextContent('OUT_OF_SERVICE');
    await send(dto(31),'ignored');
    await send(dto(1),'ignored');
    const gap=structuredClone(dto(31));
    gap.data.serverStateRevision='34';gap.revision='34';
    await send(gap,'resync');
    expect(store.getSnapshot().transport).toBe('resyncing');
    await send(snapshot(31));
    expect(store.getSnapshot().transport).toBe('connected');
    clock=31000;act(()=>store.tick());
    expect(card().getAttribute('data-source-freshness')).toBe('STALE');
    await send(snapshot(31));
    expect(card().getAttribute('data-source-freshness')).toBe('STALE');
    const realLabel=structuredClone(snapshot(31));
    realLabel.data.elevators[0].origin='LIVE';realLabel.data.elevators[0].viewMode='LIVE';
    await send(realLabel,'rejected');
    const wrongSite=structuredClone(snapshot(31));wrongSite.siteId='c0de0000-0000-4000-8000-000000000099';
    await send(wrongSite,'rejected');
    const closed=once(socket,'close');
    socket.once('close',()=>store.disconnect());
    await act(async()=>{peer.close();await closed});
    expect(card().getAttribute('data-server-connection')).toBe('SERVER_DISCONNECTED');
  }finally{
    cleanup();socket?.terminate();peer?.terminate();
    await new Promise<void>(done=>server.close(()=>done()));
  }
},12000);
