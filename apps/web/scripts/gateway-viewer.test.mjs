import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { createViewer } from './gateway-viewer.mjs';
import * as viewerModule from './gateway-viewer.mjs';
import { Duplex } from 'node:stream';

const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
const HOST = '127.0.0.1';
const sample = JSON.stringify({ lifts: [{ lift: 9, code: 2 }], now: '2001-01-01 12:00:00' });
const html = '<title>Fixture</title><script type="module" src="/assets/index-test1234.js"></script>' +
  '<link rel="stylesheet" href="/assets/index-abc123_-.css">';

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
    const files = new Map([
      ['/index.html', html], ['/assets/index-test1234.js', 'export {}'], ['/assets/index-abc123_-.css', 'body{}'],
      ['/assets/index-test1234.js.map', 'source'], ['/assets/debug.js', 'debug'],
      ['/assets/index-unused12.js', 'stale build'], ['/src/main.tsx', 'source'],
    ]);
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

test('allows only bounded ST evidence per enabled car without leaking arbitrary diagnostics', async () => {
  const st_sampled_at='2026-01-01T00:00:00.000Z';
  const row={lift:1,last_valid_st_at:st_sampled_at,last_valid_st_age_s:0,st_freshness:'VALID'};
  const now='2026-01-01 07:00:00';
  await withServers((req,res)=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({now,st_sampled_at,lifts:[{...row,raw_st:'private'},{...row,lift:4},
      {lift:3,last_valid_st_at:'private',last_valid_st_age_s:'private',st_freshness:'private'}]}));
  },async port=>{
    const result=await call(port,'/api/now');
    assert.equal(result.status,200);
    assert.deepEqual(JSON.parse(result.body),{now,st_sampled_at,lifts:[row,{lift:4},
      {lift:3,last_valid_st_at:null,last_valid_st_age_s:null,st_freshness:null}]});
  });
});

test('serves the built HUD and accepts only the exact same-origin snapshot request', async () => {
  const seen = [];
  await withServers((req, res) => {
    seen.push({ method: req.method, path: req.url, cookie: req.headers.cookie, custom: req.headers['x-private'] });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Private': 'discard' });
    res.end(sample);
  }, async port => {
    const home = await call(port, '/');
    assert.equal(home.body, html);
    assert.match(home.headers['content-security-policy'], /connect-src 'self'/);
    assert.equal((await call(port, '/assets/index-test1234.js')).body, 'export {}');
    assert.equal((await call(port, '/assets/index-abc123_-.css')).body, 'body{}');
    for (const path of ['/api/now?', '/api/now?x=y', '/api/now/', '/assets/../index.html', '/.env', '//api/now',
                        '/assets/debug.js', '/assets/index-unused12.js', '/assets/index-test1234.js.map', '/src/main.tsx']) {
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
    assert.deepEqual(JSON.parse(ok.body), JSON.parse(sample)); // channel/domain checks belong to the HUD
    assert.equal(ok.headers['cache-control'], 'no-store');
    assert.equal(ok.headers['access-control-allow-origin'], undefined);
    assert.equal(ok.headers['x-private'], undefined);
    assert.deepEqual(seen, [{ method: 'GET', path: '/api/now', cookie: undefined, custom: undefined }]);
  });
});

test('drops disabled W-04 details before they reach the display', async () => {
  const now = '2001-01-01 12:00:00';
  await withServers((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ now, lifts: [{ lift: 4, code: 22, floor: '20', running: true,
      stops: [{ code: 4 }], problems: ['ignored'] }, { lift: 5, code: 2 }] }));
  }, async port => {
    const result = await call(port, '/api/now');
    assert.deepEqual(JSON.parse(result.body), { now, lifts: [{ lift: 4 }, { lift: 5, code: 2 }] });
  });
});

test('admits explicit service and alarm fields without forwarding event bodies or inferring a fault', async () => {
  const flags = { lift: 5, out_of_service: true, alarm_active: false, serviceStatus: 'OUT_OF_SERVICE', activeAlarmCount: 2 };
  await withServers((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ now:'2001-01-01 12:00:00', lifts:[{ ...flags, alarm_details:'private' }] }));
  }, async port => {
    const result = await call(port, '/api/now');
    assert.deepEqual(JSON.parse(result.body).lifts, [flags]);
  });
});

test('projects only typed contact evidence, never diagnostics or disabled car telemetry',async()=>{
  const contact={lift:1,safety_closed:false,safety_open_since:'2026-01-01 01:02:03',safety_since_at_least:true};
  await withServers((req,res)=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({now:'2026-01-01 01:02:05',lifts:[
      {...contact,pins:'private'}, {...contact,lift:4},
      {lift:2,safety_closed:1,safety_since_at_least:'private',safety_open_since:'private'}
    ]}));
  },async port=>{
    const r=await call(port,'/api/now');
    assert.equal(r.status,200);
    assert.deepEqual(JSON.parse(r.body).lifts,[contact,{lift:4},{lift:2,safety_closed:null,safety_since_at_least:null,safety_open_since:null}]);
  });
});

test('reads an already connected private stream without requiring a local HTTP listener', async () => {
  assert.equal(typeof viewerModule.readViewerStream, 'function');
  let sent = '';
  const stream = new Duplex({
    read() {},
    write(chunk, encoding, done) {
      sent += chunk.toString();
      this.push('HTTP/1.0 200 OK\r\nContent-Type: application/json\r\nContent-Length: ' +
        Buffer.byteLength(sample) + '\r\n\r\n' + sample);
      this.push(null);
      done();
    },
  });
  const [status, body] = await viewerModule.readViewerStream(stream, 1000);
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(body), JSON.parse(sample));
  assert.match(sent, /^GET \/api\/now HTTP\/1\.1\r\n/);
  assert.throws(() => viewerModule.readViewerStream(undefined), /private stream/);
});

test('will not serve embedded source maps even inside the current hashed bundle', () => {
  const files = new Map([['/index.html', html], ['/assets/index-abc123_-.css', 'body{}'],
    ['/assets/index-test1234.js', '//# sourceMappingURL=data:application/json;base64,e30=']]);
  assert.throws(() => createViewer({ files }), /Invalid gateway build/);
});

test('limits JSON to viewer fields, hides diagnostics and keeps missing, null, false and empty distinct', async () => {
  const now = '2001-01-01 12:00:00';
  const stop = { at: now, floor: null, code: 5, by: false };
  const row = { lift: 1, code: 5, floor: null, running: false, direction: null, hearing: true, live: false,
    last_heard_age_s: 0, as_of: now, since: now, since_at_least: false };
  const other = { lift: 2, running: null, live: false, problems: [], stops: [] };
  const absent = { lift: 3, live: false };
  const body = { now, internal: 'private', lifts: [
    { ...row, diagnostics: { one: 'private' }, problems: ['private', 'private'],
      stops: [{ ...stop, extra: 'private' }] }, other, absent,
  ] };
  await withServers((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }, async port => {
    const result = await call(port, '/api/now');
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { now, lifts: [
      { ...row, problems: ['issue', 'issue'], stops: [stop] }, other, absent,
    ] });
  });
});

test('distinguishes transport failures from invalid JSON, schema, encoding and oversized bodies', async () => {
  let count = 0;
  const cases = [
    [302, 'application/json', sample], [503, 'application/json', sample], [200, 'text/plain', sample],
    [200, 'application/json', '{oops'], [200, 'application/json', '{"lifts":{}}'],
    [200, 'application/json', sample + ' '.repeat(256 * 1024)],
    [200, 'application/json', Buffer.from([0xff, 0xfe])],
    ...[null, { lift: 1, floor: { extra: 'private' } }, { lift: 2, running: [] },
        { lift: 3, problems: [{ error: 'private' }] }, { lift: 3, stops: {} },
        { lift: 5, stops: [{ floor: ['private'] }] }].map(entry =>
      [200, 'application/json', JSON.stringify({ now: '2001-01-01 12:00:00', lifts: [entry] })]),
  ];
  await withServers((req, res) => {
    const [status, type, data] = cases[count++] ?? [500, 'text/plain', ''];
    res.writeHead(status, { 'Content-Type': type, Location: '/ignored' });
    res.write(data);
    res.end();
  }, async port => {
    for (const [status] of cases) {
      const result = await call(port, '/api/now');
      assert.equal(result.status, 502);
      assert.deepEqual(JSON.parse(result.body), { error: status === 200 ? 'invalid_snapshot' : 'gateway_unavailable' });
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
    assert.deepEqual(JSON.parse(polls[0].body), { error: 'gateway_timeout' });
    assert.equal(calls, 1);
    assert.equal((await call(port, '/api/now')).status, 200);
    assert.equal(calls, 2);
  }, 250);
});
