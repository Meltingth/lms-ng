// Local read-only viewer. The SSH tunnel is managed separately.
import { readFileSync, lstatSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const HOST = '127.0.0.1';
const PORT = 4174;
const MAX_BYTES = 256 * 1024;
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
]);
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};

// Serve only Vite's hashed JS/CSS referenced by this build. No directory listing,
// stale assets, source maps, or paths taken from HTTP requests.
function loadBuild(injected) {
  const dir = resolve(import.meta.dirname, '../dist-gateway');
  if (!injected && (!lstatSync(dir).isDirectory() || !lstatSync(join(dir, 'assets')).isDirectory())) {
    throw new Error('Invalid gateway build');
  }
  const files = new Map();
  function include(path) {
    const file = join(dir, path);
    if (!injected && !lstatSync(file).isFile()) throw new Error('Invalid gateway build');
    const bytes = injected ? injected.get(path) : readFileSync(file);
    if (!bytes || /sourceMappingURL\s*=/.test(String(bytes))) throw new Error('Invalid gateway build');
    files.set(path, bytes);
  }
  include('/index.html');
  const html = String(files.get('/index.html'));
  for (const [, path] of html.matchAll(/(?:src|href)=["'](\/assets\/index-[\w-]{8}\.(?:js|css))["']/g)) {
    include(path);
  }
  return files;
}

// A Viewer response also contains local diagnostics. Copy only the R02 fields.
// Keep absent/null distinct; the HUD decides channel identity, time and floor policy.
const liftFields = {
  out_of_service: 'boolean', alarm_active: 'boolean', serviceStatus: 'string', activeAlarmCount: 'number',
  lift: 'number', code: 'number', floor: 'string', running: 'boolean', direction: 'string',
  hearing: 'boolean', live: 'boolean', last_heard_age_s: 'number', as_of: 'string',
  since: 'string', since_at_least: 'boolean',
};
const stopFields = { at: 'string', code: 'number', floor: 'string', by: 'boolean' };

function project(record, fields) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Invalid record');
  const result = {};
  for (const [key, type] of Object.entries(fields)) {
    if (!Object.hasOwn(record, key)) continue;
    const value = record[key];
    if (value !== null && (typeof value !== type || (type === 'number' && !Number.isFinite(value)))) {
      throw new Error('Invalid field');
    }
    result[key] = value;
  }
  return result;
}

// Optional Viewer extension. Never forward free-form diagnostics or reject
// an entire fleet because a single car's ST evidence is malformed.
function stTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ? value : null;
}
function publicSnapshot(data) {
  if (typeof data?.now !== 'string' || !Array.isArray(data.lifts)) throw new Error('Invalid snapshot');
  const lifts = data.lifts.map(item => {
    // Keep only the identifier so that a disabled channel can trigger a warning.
    if (item?.lift === 4) return { lift: 4 };
    const row = project(item, liftFields);
    // A contact is independent of a manufacturer alarm. Keep diagnostics private.
    for (const name of ['safety_closed','safety_since_at_least']) {
      if (Object.hasOwn(item,name)) row[name] = typeof item[name] === 'boolean' ? item[name] : null;
    }
    if (Object.hasOwn(item,'safety_open_since')) {
      const when = item.safety_open_since;
      row.safety_open_since = typeof when === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(when) ? when : null;
    }
    if (Object.hasOwn(item, 'last_valid_st_at')) row.last_valid_st_at = stTimestamp(item.last_valid_st_at);
    if (Object.hasOwn(item, 'last_valid_st_age_s')) {
      const age = item.last_valid_st_age_s;
      row.last_valid_st_age_s = Number.isFinite(age) && age >= 0 ? age : null;
    }
    if (Object.hasOwn(item, 'st_freshness')) {
      row.st_freshness = ['VALID', 'STALE', 'UNKNOWN'].includes(item.st_freshness) ? item.st_freshness : null;
    }
    if (item.problems != null) {
      if (!Array.isArray(item.problems) || item.problems.some(value => typeof value !== 'string')) {
        throw new Error('Invalid problems');
      }
      row.problems = item.problems.map(() => 'issue');
    } else if (item.problems === null) row.problems = null;
    if (item.stops != null) {
      if (!Array.isArray(item.stops)) throw new Error('Invalid stops');
      row.stops = item.stops.map(stop => project(stop, stopFields));
    } else if (item.stops === null) row.stops = null;
    return row;
  });
  const snapshot = { now: data.now, lifts };
  if (Object.hasOwn(data, 'st_sampled_at')) snapshot.st_sampled_at = stTimestamp(data.st_sampled_at);
  return snapshot;
}

// A dedicated client can supply one SSH direct-tcpip stream. Never fall back to TCP.
export function readViewerStream(stream, timeoutMs = 4000) {
  if (!stream?.readable || !stream.writable || typeof stream.destroy !== 'function') {
    throw new TypeError('Expected a connected private stream');
  }
  return snapshot(8765, timeoutMs, stream).finally(() => stream.destroy());
}

function snapshot(port, timeoutMs, stream) {
  return new Promise(resolveResult => {
    const fail = () => resolveResult([502, '{"error":"gateway_unavailable"}']);
    const invalid = () => resolveResult([502, '{"error":"invalid_snapshot"}']);
    // No redirects, inherited cookies, credentials, or caller-controlled request options.
    const transport = stream ? { createConnection: () => stream } : { agent: false };
    const request = get({ hostname: HOST, port, path: '/api/now', ...transport, headers: { Accept: 'application/json' } }, async response => {
      try {
        if (response.statusCode !== 200) return fail();
        if (!/^application\/json(?:\s*;|$)/i.test(response.headers['content-type'] ?? '') ||
            Number(response.headers['content-length']) > MAX_BYTES) return invalid();
        const chunks = [];
        let length = 0;
        for await (const chunk of response) {
          length += chunk.length;
          if (length > MAX_BYTES) return invalid();
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
        resolveResult([200, JSON.stringify(publicSnapshot(data))]);
      } catch {
        if (response.complete) invalid();
        else fail();
      } finally {
        response.destroy();
      }
    });
    const timer = setTimeout(() => {
      resolveResult([504, '{"error":"gateway_timeout"}']);
      request.destroy();
    }, timeoutMs);
    request.on('error', fail);
    request.once('close', () => clearTimeout(timer));
  });
}

// Injection is only for isolated local tests. The CLI fixes the ports and build directory.
export function createViewer({ files: injected, gatewayPort = 8765, timeoutMs = 6000 } = {}) {
  const files = loadBuild(injected);
  let pending;
  return createServer({ headersTimeout: 5000, requestTimeout: 10000 }, async (req, res) => {
    function send(status, body, type = 'text/plain; charset=utf-8') {
      res.writeHead(status, { ...headers, 'Content-Type': type });
      res.end(body);
    }
    const host = HOST + ':' + req.socket.localPort;
    const { origin, 'sec-fetch-site': site } = req.headers;
    if (req.headers.host !== host || (origin !== undefined && origin !== 'http://' + host) ||
        (site !== undefined && site !== 'same-origin' && site !== 'none')) return send(403, 'Forbidden');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return send(405, 'Method not allowed');
    }
    if (req.headers['transfer-encoding'] !== undefined || (req.headers['content-length'] ?? '0') !== '0') {
      return send(400, 'Unexpected body');
    }
    if (req.url === '/api/now') {
      pending ??= snapshot(gatewayPort, timeoutMs).finally(() => { pending = undefined; });
      const [status, body] = await pending;
      return send(status, body, 'application/json; charset=utf-8');
    }
    const path = req.url === '/' ? '/index.html' : req.url;
    if (!files.has(path)) return send(404, 'Not found');
    send(200, files.get(path), contentTypes.get(extname(path)));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const server = createViewer();
    server.once('error', () => {
      console.error('Could not bind local viewer. Check port ownership.');
      process.exitCode = 1;
    });
    server.listen(PORT, HOST, () => console.log('Gateway HUD http://' + HOST + ':' + PORT + '/'));
  } catch {
    console.error('Cannot read dist-gateway. Build the gateway HUD before starting the viewer.');
    process.exitCode = 1;
  }
}
