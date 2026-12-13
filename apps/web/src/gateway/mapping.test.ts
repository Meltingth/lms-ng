import {describe, expect, it} from 'vitest';
import {parseSnapshot} from './observations';

// Synthetic service profile from the reviewed Gateway decoder. Do not use
// the implementation arithmetic to derive the expected result in tests.
const expected = [
  'B1','1','2','2–3','3','4','5','6','7','8',
  '8–9','9','10','11','12','13','14','15','16','17',
  '18','19','20','21','22','23','24','25','26','27',
  '28','29','30','31','32','33','34','35','36','37',
  '38','39','40','41','42','43','44',
];
const now='2001-02-03 07:00:00';
function observation(code:unknown,floor?:unknown) {
  const location=floor===undefined?{code}:{code,floor};
  const item={lift:5,...location,running:true,problems:[],stops:[{...location,at:now,by:true}]};
  return parseSnapshot({now,lifts:[item]},0).rows.get(5)!;
}

describe('W-05 Viewer profile',()=>{
  it.each(expected.map((floor,i)=>[i+1,floor] as const))('checks code %i with supplied label %s in both views',(code,floor)=>{
    const transit=floor.includes('–');
    const reading=observation(code,floor);
    expect(reading).toMatchObject({code,label:floor,passing:transit});
    expect(reading.stops).toEqual(transit?[]:[{at:now,label:floor,by:true}]);
    for(const wrong of [undefined,null,floor==='1'?'2':'1','3–4',false,code]){
      const bad=observation(code,wrong);
      expect(bad).toMatchObject({code,label:null,passing:false});
      expect(bad.stops).toEqual(transit?[]:[{at:now,label:'รหัส '+code,by:true}]);
    }
  });
  it.each([[4,'2-3'],[11,'8-9']] as const)('accepts the ASCII interval for %i only in snapshots',(code,floor)=>{
    expect(observation(code,floor)).toMatchObject({code,label:floor,passing:true,stops:[]});
  });
  it('rejects transposed, malformed or misplaced intervals',()=>{
    for(const [code,floor] of [[4,'8–9'],[11,'2-3'],[11,'9-8'],[4,'2 - 3'],[9,'6–8'],[9,'2-3']]){
      expect(observation(code,floor)).toMatchObject({label:null,passing:false});
    }
  });
  it('requires an in-range integer even when a plausible service label is supplied',()=>{
    for(const code of [undefined,null,'22',22.5,0,-1,48,63]){
      expect(observation(code,'19')).toMatchObject({code:null,label:null,passing:false,stops:[]});
    }
  });
  it('keeps passenger transit code 9 separate from the W-05 landing at 7',()=>{
    const rows=parseSnapshot({now,lifts:[{lift:1,code:9,floor:'6–8'},{lift:5,code:9,floor:'7'}]},0).rows;
    expect(rows.get(1)).toMatchObject({label:'6–8',passing:true});
    expect(rows.get(5)).toMatchObject({label:'7',passing:false});
  });
});
