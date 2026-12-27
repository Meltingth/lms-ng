import type {DatabaseSync} from 'node:sqlite';
import type {Snapshot} from '../../src/gateway/observations';
import {stamp} from '../../src/gateway/reports';
import {ackPath,evidence,pendingLimit,recentLimit,transitions,type Episode,type Evidence,type Inbox,type Notice} from '../../src/gateway/notices';

// The inbox is a local HUD work list. It never modifies reported events or
// sends an acknowledgement back to a controller, Viewer or building system.
export function openInbox(db:DatabaseSync,started=performance.now()){
  db.exec(
    'CREATE TABLE IF NOT EXISTS notices ('+
      'id TEXT PRIMARY KEY, lift INTEGER NOT NULL, kind TEXT NOT NULL, first TEXT NOT NULL, '+
      'end TEXT, ack TEXT, state TEXT NOT NULL, level INTEGER, current INTEGER NOT NULL);'+
    'CREATE UNIQUE INDEX IF NOT EXISTS ongoing ON notices(kind,lift) WHERE current=1;'+
    'CREATE INDEX IF NOT EXISTS acknowledged ON notices(ack);'+
    "UPDATE notices SET state='unknown' WHERE current=1;"
  );
  const current=db.prepare('SELECT * FROM notices WHERE current=1');
  const update=db.prepare('INSERT INTO notices VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET '+
    'end=excluded.end,state=excluded.state,level=excluded.level,current=excluded.current');
  const total=db.prepare('SELECT count(*) AS n FROM notices WHERE ack IS NULL');
  const fields='SELECT id,lift,kind,first,end,ack,state FROM notices ';
  const pending=db.prepare(fields+'WHERE ack IS NULL ORDER BY rowid LIMIT ?');
  const recent=db.prepare(fields+'WHERE ack IS NOT NULL ORDER BY ack DESC,rowid DESC LIMIT ?');
  const confirm=db.prepare('UPDATE notices SET ack=COALESCE(ack,?) WHERE id=? RETURNING id');
  const purge=db.prepare('DELETE FROM notices WHERE current=0 AND ack IS NOT NULL AND ack<? AND COALESCE(end,first)<?');
  let last=started;
  let prior:Evidence|undefined;
  let quiet=false;
  function apply(signals:Evidence['signals'],at:number,wall=at){
    const rows=current.all() as unknown as Episode[];
    for(const e of transitions(rows,signals,at,wall)){
      update.run(e.id,e.lift,e.kind,e.first,e.end,e.ack,e.state,e.level,e.current);
    }
  }
  function read():Inbox {
    return {pending:Number(total.get()!.n),items:pending.all(pendingLimit) as unknown as Notice[],
      recent:recent.all(recentLimit) as unknown as Notice[]};
  }
  return {
    read,
    ack(id:string,wall:number):Inbox{
      ackPath(id);
      if(!confirm.get(stamp(wall),id)) throw new Error('Unknown incident');
      return {...read(),accepted:id};
    },
    // Compose with the report transaction. Only advance clocks after commit.
    observe(s:Snapshot,mono:number,wall:number){
      const next=evidence(s,prior);
      apply(next.signals,next.at,wall);
      return ()=>{prior=next;last=mono;quiet=false;};
    },
    tick(wall:number,mono:number){
      if(quiet || !Number.isFinite(mono) || mono-last<30000) return;
      db.exec('BEGIN IMMEDIATE');
      try{
        apply([{kind:'stream',lift:0,value:true}],wall);
        db.exec('COMMIT');
      }catch(error){
        db.exec('ROLLBACK');
        throw error;
      }
      quiet=true;
      prior=undefined;
    },
    prune(since:string){
      // Outstanding work and current conditions must outlive report rotation.
      purge.run(since,since);
    },
  };
}
