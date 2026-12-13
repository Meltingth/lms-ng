"""Illustrative latest-value sampling with a perfect link and a fixed polling period.
Count changes in (raw position, motion), not repeated rows or raw pin bounces.
All starting phases 0..1999 ms at 1 ms resolution. Retain the final state.
"""
from pathlib import Path
from datetime import datetime
import json
root=Path(__file__).resolve().parent
if not __debug__:
    raise SystemExit('Run without -O so all checks are active.')
s=json.loads((root/'synthetic-only.json').read_text(encoding='utf8'))
assert s['board']==9 and s['origin']=='SIMULATED' and s['fixture_sha256']=='8a1e7fa8cc57c29bf552b184ca6e54e06c3f7c9059594b2d3b075faea8b957c8'
events=[]
for row in s['states']:
    t=round(datetime.fromisoformat(row['observedAt']).timestamp()*1000)
    key=(row['code'],row['running'])
    if not events or key!=events[-1][1]:
        events.append((t,key))
assert all(b[0]>a[0] for a,b in zip(events,events[1:]))
times=[t-events[0][0] for t,k in events]
def stat(period):
    misses=[]
    for phase in range(period):
        lost=0
        for a,b in zip(times,times[1:]):
            first=a+(phase-a)%period
            if first>=b:lost+=1
        misses.append(lost)
    return dict(periodMs=period,phaseCount=period,minimumMissedIntervals=min(misses),maximumMissedIntervals=max(misses),
        meanMissed=round(sum(misses)/period,2),phasesMissingAtLeastOne=sum(m>0 for m in misses))
sample=stat(2000)
assert len(times)==26 and sample['phasesMissingAtLeastOne']==2000
assert (sample['minimumMissedIntervals'],sample['maximumMissedIntervals'])==(4,5)
print(json.dumps(dict(fixture='normal_trip TEST 9',intervalsInclHeldLast=len(times),
       shortestMs=min(b-a for a,b in zip(times,times[1:])),idealSnapshotSampling=sample),indent=2))
