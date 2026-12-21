"""Verify the checked-in board 9 fixture against offline WhizdomLift sources."""
import argparse
import sys, hashlib, re, json
from pathlib import Path
from datetime import datetime, timedelta, timezone
root = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
if not __debug__:
    raise SystemExit('Run without -O so all checks are active.')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('decoder_dir', type=Path, help='Offline WhizdomLift source directory')
parser.add_argument('fixtures_dir', type=Path, help='Offline synthetic capture_log fixture directory')
args = parser.parse_args()
fixture = args.fixtures_dir.resolve(strict=True)
sys.path.insert(0, str(args.decoder_dir.resolve(strict=True)))
import lift_now as ln
from lift_decode import debounce_pins

synthetic_hashes = {
    'normal_trip': '8a1e7fa8cc57c29bf552b184ca6e54e06c3f7c9059594b2d3b075faea8b957c8',
    'identity_change': '50d5650fdebe9388cd6c9f62b398b36d710285b734e78a01d705412c880c4126',
    'malformed_frame': '12c36780cac9dd2c9a7ce0618ab843f833fbd3d869766cde20489da8fdebf081',
}
def test_fixture(name):
    b = (fixture / (name + '.log')).read_bytes()
    expected = json.loads((fixture / 'expected' / (name + '.json')).read_text(encoding='utf-8'))
    assert hashlib.sha256(b).hexdigest() == synthetic_hashes[name] == expected['sha256']
    return b, expected

row_pattern = re.compile(r'(\d\d:\d\d:\d\d\.\d{3})  ([ \d]{10})  ([A-F0-9]{13})  (?:-|D\d+(?:,D\d+)*)')
def strict_rows(data):
    # For an offline replay only, release complete rows between two matching beacons.
    seen = False
    pending, verified = [], []
    for raw in data.splitlines(keepends=True):
        if not raw.endswith(b'\n'):
            break
        s = raw.decode('ascii').rstrip('\r\n')
        if s.startswith('--- FW IODebug '):
            match = re.fullmatch(r'--- FW IODebug \S+ \S+ LIFT=9 \d\d:\d\d:\d\d ---',s)
            if match and seen:
                verified.extend(pending)
            seen = bool(match)
            pending = []
        elif s.startswith(('=====','--- ')) and not s.startswith('--- listening (one-way)'):
            pending, seen = [], False
        elif seen:
            m = row_pattern.fullmatch(s)
            if m and int(m[2]) < 2**32:
                pending.append(s)
    return verified

data, expected = test_fixture('normal_trip')
strict = strict_rows(data)
assert len(strict) == expected['data_rows_in_newest_session'] == 52
wrong, _ = test_fixture('identity_change')
guarded = strict_rows(wrong)
codes = [((~int(s.split()[2],16)) >> 22) & 63 for s in guarded]
assert codes and set(codes)=={2}
noisy, _ = test_fixture('malformed_frame')
assert all(len(s.split()[2])==13 and (s+'\r\n').encode() in noisy for s in strict_rows(noisy))
assert not row_pattern.fullmatch(strict[0].replace(strict[0].split()[2], 'F'*14))
assert strict_rows(data[:data.index(strict[0].encode())]+strict[0].encode())==[]
header, kinds, stamps, fractions, rows, newest = ln.parse(data.decode('ascii').splitlines())
assert len(rows)==len(strict)
states = debounce_pins([(i,r[1],r[2]) for i,r in enumerate(rows)], hold_ms=250, first_pin=ln.FIRST_PIN, npins=ln.NPINS)
seed = (root.parents[3] / 'database' / 'seeds' / 'whz.sql').read_text(encoding='utf-8')
labels = {int(k):None if v=='NULL' else v.strip("'") for k,v in re.findall(r"\('WHZ-PAX',\s*1,\s*(\d+),\s*('(?:B1|\d+)'|NULL),",seed)}
assert labels[1]=='B1' and labels[2]=='1' and labels[12]=='9' and all(labels[k] is None for k in (4,9,11))
frames = []
previous=None
direction='UNKNOWN'
for i, (_, _, pins) in enumerate(states):
    line = states[i][0]
    raw = ln.code_of(pins)
    moving = ln.RUNNING in pins
    exp = expected['states_after_250ms_per_pin_debounce'][i]
    assert (raw,moving,rows[line][1]) == (exp['code'],exp['running'],exp['board_ms'])
    assert strict[line][:12]==exp['from_row_stamp']
    if not moving:
        direction='IDLE'
    elif previous is not None and previous!=raw:
        direction='UP' if raw>previous else 'DOWN'
    elif direction=='IDLE':
        direction='UNKNOWN'
    previous=raw
    at=datetime.strptime('2001-01-01 '+strict[line][:12],'%Y-%m-%d %H:%M:%S.%f').replace(tzinfo=timezone(timedelta(hours=7)))
    frames.append(dict(code=raw,running=moving,direction=direction,label=labels[raw],observedAt=at.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')))
assert len(frames)==len(expected['states_after_250ms_per_pin_debounce'])==32
result=dict(origin='SIMULATED',board=9,rows=len(rows),states=frames,fixture_sha256=expected['sha256'],identityTest='foreign board rows withheld',debounceMs=250)
assert result == json.loads((root/'synthetic-only.json').read_text(encoding='utf8'))
print('PASS | synthetic LIFT=9 only |',len(rows),'rows ->',len(frames),'debounced states matching expected | wrong identity excluded | 13-digit and complete-row guards')
print('Confirmed simulated stops:', [f['label'] for f in frames if not f['running']])
