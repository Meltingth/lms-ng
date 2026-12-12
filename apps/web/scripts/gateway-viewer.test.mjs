import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { createViewer } from './gateway-viewer.mjs';

const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
const HOST = '127.0.0.1';
const sample = JSON.stringify({ lifts: [{ lift: 9, code: 2 }], now: '2001-01-01 12:00:00' });

function call(port, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({ host: HOST, port, method, path, headers, agent: false }, async response => {
      let body = '';
      for await (const chunk of response) body += chunk;
      resolve({ status: response.statusCode, headers: response.headers, body });
    });
    req.on('error', reject);
    req.end();
  });
}

async function withServers(handle, run, timeoutMs = 2000) {
  const upstream = createServer(handle);
  let viewer;
  try {
    upstream.listen(0, HOST);
    await once(upstream, 'listening');
    const files = new Map([['/index.html', '<title>Fixture</title>'], ['/assets/app-X1234.js', 'export {}']]);
    viewer = createViewer({ files, gatewayPort: upstream.address().port, timeoutMs });
    viewer.listen(0, HOST);
    await once(viewer, 'listening');
    await run(viewer.address().port);
  } finally {
    for (const server of [viewer, upstream]) {
      if (!server?.listening) continue;
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
}

test('serves the built HUD and accepts only the exact same-origin snapshot request', async () => {
  const seen = [];
  await withServers((req, res) => {
    seen.push({ method: req.method, path: req.url, cookie: req.headers.cookie, custom: req.headers['x-private'] });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Private': 'discard' });
    res.end(sample);
  }, async port => {
    const home = await call(port, '/');
    assert.equal(home.body, '<title>Fixture</title>');
    assert.match(home.headers['content-security-policy'], /connect-src 'self'/);
    assert.equal((await call(port, '/assets/app-X1234.js')).body, 'export {}');
    for (const path of ['/api/now?', '/api/now?x=y', '/api/now/', '/assets/../index.html', '/.env', '//api/now']) {
      assert.equal((await call(port, path)).status, 404);
    }
    for (const headers of [{ Host: 'localhost:' + port }, { Origin: 'null' }, { Origin: 'http://127.0.0.1:1' },
                           { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
      assert.equal((await call(port, '/api/now', headers)).status, 403);
    }
    assert.equal((await call(port, '/api/now', {}, 'POST')).status, 405);
    assert.equal((await call(port, '/api/now', { 'Content-Length': '1' })).status, 400);
    const ok = await call(port, '/api/now', {
      Origin: 'http://' + HOST + ':' + port, 'Sec-Fetch-Site': 'same-origin', Cookie: 'fixture', 'X-Private': 'discard',
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body, sample);
    assert.equal(ok.headers['cache-control'], 'no-store');
    assert.equal(ok.headers['access-control-allow-origin'], undefined);
    assert.equal(ok.headers['x-private'], undefined);
    assert.deepEqual(seen, [{ method: 'GET', path: '/api/now', cookie: undefined, custom: undefined }]);
  });
});

test('rejects redirects, upstream errors, broken JSON, unexpected shape and oversized bodies', async () => {
  let count = 0;
  const cases = [
    [302, 'application/json', sample], [503, 'application/json', sample], [200, 'text/plain', sample],
    [200, 'application/json', '{oops'], [200, 'application/json', '{"lifts":{}}'],
    [200, 'application/json', sample + ' '.repeat(256 * 1024)],
  ];
  await withServers((req, res) => {
    const [status, type, data] = cases[count++] ?? [500, 'text/plain', ''];
    res.writeHead(status, { 'Content-Type': type, Location: '/ignored' });
    res.write(data);
    res.end();
  }, async port => {
    for (const _ of cases) {
      const result = await call(port, '/api/now');
      assert.equal(result.status, 502);
      assert.deepEqual(JSON.parse(result.body), { error: 'gateway_unavailable' });
    }
    assert.equal(count, cases.length);
  });
});

test('bounds upstream reads, coalesces overlapping polls and recovers without replaying stale data', async () => {
  let calls = 0;
  await withServers((req, res) => {
    calls++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (calls === 1) res.write('{');
    else res.end(sample);
  }, async port => {
    const polls = await Promise.all([call(port, '/api/now'), call(port, '/api/now')]);
    assert.deepEqual(polls.map(p => p.status), [504, 504]);
    assert.equal(calls, 1);
    assert.equal((await call(port, '/api/now')).status, 200);
    assert.equal(calls, 2);
  }, 250);
});
