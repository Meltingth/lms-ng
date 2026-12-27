import {openInbox} from './inbox';
import {DatabaseSync} from 'node:sqlite';
import {parseSnapshot,receive,linkOf,type Feed} from '../../src/gateway/observations';
import {batchSize,changes,day,keyOf,pageSize,stamp,summary,validate,type EventRow,type Query,type Results} from '../../src/gateway/reports';

// Private receiver worker only. Never store a raw reply, credentials or free text.
// All dates come from the approved ICT Viewer clock. Cuts are calendar days.
export function openArchive(file:string,days:number) {
  if(days!==30 && days!==90) throw new Error('Invalid retention');
  const db=new DatabaseSync(file,{enableDoubleQuotedStringLiterals:false});
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=500;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS events ('+
      'id TEXT PRIMARY KEY, lift INTEGER, kind TEXT, at TEXT, floor TEXT, timing TEXT,'+
      'first TEXT, last TEXT, end TEXT, state TEXT, checked TEXT);'+
    'CREATE INDEX IF NOT EXISTS byDate ON events(at DESC,lift,kind,first DESC);'+
    'CREATE INDEX IF NOT EXISTS byCar ON events(lift,at DESC);'+
    "CREATE INDEX IF NOT EXISTS tracking ON events(state) WHERE state='seen';"+
    'CREATE TABLE IF NOT EXISTS coverage ('+
      'lift INTEGER, date TEXT, first TEXT, last TEXT, alarm TEXT, PRIMARY KEY (date,lift));'+
    'CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK(id=1), ms INTEGER);'
  );
  const bell=openInbox(db);
  let latest=Number(db.prepare('SELECT ms FROM cursor').get()?.ms??0);
  let feed:Feed={snapshot:null,failed:false};
  const cursor=db.prepare('INSERT OR REPLACE INTO cursor VALUES(1,?)');
  const observing=db.prepare("SELECT * FROM events WHERE state='seen'");
  const upsert=db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?) '+
    'ON CONFLICT(id) DO UPDATE SET last=excluded.last,end=excluded.end,state=excluded.state,checked=excluded.checked '+
    "WHERE events.kind!='stop'");
  const cover=db.prepare('INSERT INTO coverage VALUES(?,?,?,?,?) ON CONFLICT(date,lift) DO UPDATE SET '+
    'last=excluded.last,alarm=COALESCE(coverage.alarm,excluded.alarm)');
  function record(body:string,wall:number,mono:number):boolean {
    if(!Number.isFinite(wall) || !Number.isFinite(mono)) return false;
    // A reply can win the event-loop race against the periodic watchdog.
    bell.tick(wall,mono);
    let accepted:Feed;
    try {
      const snapshot=parseSnapshot(JSON.parse(body),mono);
      if(!snapshot.rows.size || snapshot.sourceTime<=latest) return false;
      accepted=receive(feed,snapshot,wall);
    } catch { return false; }
    const s=accepted.snapshot;
    if(!s || linkOf(accepted,mono,wall)!=='connected') return false;
    const since=day(s.sourceTime,1-days);
    const today=day(s.sourceTime);
    db.exec('BEGIN IMMEDIATE');
    try {
      if(!feed.snapshot || day(latest)!==today) {
        bell.prune(since);
        db.prepare('DELETE FROM events WHERE at<?').run(since);
        db.prepare('DELETE FROM coverage WHERE date<?').run(since);
      }
      // A receiver restart breaks continuity even for adjacent timestamps.
      const active=observing.all() as unknown as EventRow[];
      for(const e of changes(s,feed.snapshot?latest:0,active,since)){
        upsert.run(keyOf(e),e.lift,e.kind,e.at,e.floor,e.timing,e.first,e.last,e.end,e.state,s.stamp);
      }
      for(const [id,r] of s.rows) cover.run(id,today,s.stamp,s.stamp,r.alarmKnown?s.stamp:null);
      const observed=bell.observe(s,mono,wall);
      cursor.run(s.sourceTime);
      db.exec('COMMIT');
      observed();
      feed=accepted;
      latest=s.sourceTime;
      return true;
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function read(query:Query):Results {
    const q=validate(query);
    const through=q.through||latest;
    const at=stamp(through);
    const clauses=['at >= ?','at <= ?','first <= ?'];
    const params:(string|number)[]=[q.from,q.to+' 23:59:59',at];
    if(q.lift){ clauses.push('lift=?'); params.push(q.lift); }
    if(q.floor){ clauses.push('floor=?'); params.push(q.floor); }
    if(q.kind==='attention') clauses.push("kind!='stop'");
    else if(q.kind!=='all'){ clauses.push('kind=?'); params.push(q.kind); }
    const where=' FROM events WHERE '+clauses.join(' AND ');
    const totals=summary();
    for(const group of db.prepare('SELECT lift,kind,COUNT(*) AS n'+where+' GROUP BY lift,kind').all(...params)){
      const n=Number(group.n);
      totals.counts[Number(group.lift)]+=n;
      totals.total+=n;
      if(group.kind==='stop') totals.stops+=n;
      if(group.kind==='alarm') totals.alarms+=n;
    }
    const size=q.batch?batchSize:pageSize;
    // Do not expose a later resolution when paging through a frozen result.
    const rows=db.prepare('SELECT lift,kind,at,floor,timing,first,min(last,?) AS last,'+
      "CASE WHEN checked>? THEN NULL ELSE end END AS end, CASE WHEN checked>? AND kind!='stop' THEN 'seen' ELSE state END AS state"+
      where+' ORDER BY at DESC,lift,kind,first DESC LIMIT ? OFFSET ?')
      .all(at,at,at,...params,size,(q.page-1)*size) as unknown as EventRow[];
    const range=db.prepare('SELECT min(first) AS first,max(last) AS last FROM coverage WHERE (?=0 OR lift=?)')
      .get(q.lift,q.lift)!;
    const alarmAvailable=!!db.prepare('SELECT 1 FROM coverage WHERE date BETWEEN ? AND ? AND alarm<=? AND (?=0 OR lift=?) LIMIT 1')
      .get(q.from,q.to,at,q.lift,q.lift);
    return {...totals,rows,days,through,alarmAvailable,truncated:false,
      first:range.first as string|null,last:range.last as string|null};
  }
  return {record,read,bell,close(){if(db.isOpen) db.close();}};
}
