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
test('one display stays open through a refused channel and recovers in place', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hud-test-'));
  mkdirSync(join(root, 'display'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const status = () => JSON.parse(readFileSync(join(root, 'display', 'ready.json')));
  let clientPoll, published = 0, ms = 0;
  const now = Date.parse('2001-06-15T08:00:00Z') / 1000;
  t.mock.method(Date, 'now', () => now * 1000);
  t.mock.method(performance, 'now', () => ms);
  const samples = ['forward', now - 3, now - 2, now - 1, now];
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
    makeServer({ poll }) { clientPoll = poll; return server; },
    publish() { published++; },
    makeLink: () => makeLink(() => fakeClient(() => samples.shift()), () => ({})),
  });
  try {
    assert.equal(status().state, 'ready');
    assert.equal(status().source, 'retry-forward');
    for (const [time, expected] of [[5000, 502], [15000, 502], [17000, 502], [19000, 200], [21000, 200]]) {
      ms = time;
      assert.equal((await clientPoll())[0], expected);
    }
    assert.equal(status().state, 'reading');
    assert.equal(status().source, 'verified');
    assert.equal(published, 1);
    assert.equal(server.listening, true);
  } finally {
    stop();
  }
});
