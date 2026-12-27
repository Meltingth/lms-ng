import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { makeLink } from './broker.mjs';
import { fakeClient } from './fixtures.mjs';
import { startDesktop } from './desktop.mjs';

// Exercise the same polling and readiness logic without opening a listener,
// publishing a credential or contacting any network service.
test('one display stays open through a refused channel and recovers in place', t =>
  exerciseDisplay(t, [0], 15000));
test('one display recovers after five refusals and two cooldowns without republishing', t =>
  exerciseDisplay(t, [0, 15000, 60000, 180000, 480000], 780000));

test('a report read uses the private host journal, never a new live poll',async t=>{
  let closed=0,recorded=0,reads=0;
  const journal={
    close(){closed++},
    observe([code]){assert.equal(code,200);recorded++},
    read(){reads++;return [200,'{}']},
  };
  await exerciseDisplay(t,[0],15000,journal);
  assert.equal(recorded,2);
  assert.equal(closed,1);
  assert.equal(reads,1);
});

async function exerciseDisplay(t, refusals, resume, journal) {
  const root = mkdtempSync(join(tmpdir(), 'hud-test-'));
  mkdirSync(join(root, 'display'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const status = () => JSON.parse(readFileSync(join(root, 'display', 'ready.json')));
  let clientPoll, published = 0, ms = 0;
  const now = Date.parse('2001-06-15T08:00:00Z') / 1000;
  t.mock.method(Date, 'now', () => now * 1000);
  t.mock.method(performance, 'now', () => ms);
  const samples = [...refusals.map(() => 'forward'), now - 3, now - 2, now - 1, now];
  const server = new EventEmitter();
  server.listen = (port, address) => {
    assert.equal(address, '127.0.0.1');
    server.listening = true;
    queueMicrotask(() => server.emit('listening'));
  };
  server.closeAllConnections = () => {};
  server.close = () => { server.listening = false; };
  const stop = await startDesktop({
    base: pathToFileURL(root + '/'), port: 43884,
    journal,
    makeServer({ poll, reports }) { clientPoll = poll; server.reports=reports; return server; },
    publish() { published++; },
    makeLink: () => makeLink(() => fakeClient(() => samples.shift()), () => ({})),
  });
  try {
    for (const [index, time] of refusals.entries()) {
      if (index > 0) {
        ms = time;
        assert.equal((await clientPoll())[0], 502);
      }
      assert.equal(status().state, 'ready');
      assert.equal(status().source, index < 3 ? 'retry-forward' : 'forward-cooldown');
      assert.equal(status().retries, index + 1);
    }
    for (const [offset, expected] of [[-1, 502], [0, 502], [2000, 502], [4000, 200], [6000, 200]]) {
      ms = resume + offset;
      assert.equal((await clientPoll())[0], expected);
    }
    assert.equal(status().state, 'reading');
    assert.equal(status().source, 'verified');
    assert.equal(status().retries, 0);
    if(journal) assert.deepEqual(await server.reports('/api/reports?test'),[200,'{}']);
    else assert.equal(server.reports,undefined);
    assert.equal(published, 1);
    assert.equal(server.listening, true);
  } finally {
    stop();
  }
}
