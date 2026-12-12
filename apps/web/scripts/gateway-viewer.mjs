// Local read-only viewer. The SSH tunnel is managed separately.
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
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

// Map only known build files at startup. Incoming URLs never reach filesystem APIs.
function loadBuild() {
  const dir = resolve(import.meta.dirname, '../dist-gateway');
  const assets = join(dir, 'assets');
  const index = join(dir, 'index.html');
  if (!lstatSync(dir).isDirectory() || !lstatSync(assets).isDirectory() || !lstatSync(index).isFile()) {
    throw new Error('Invalid gateway build');
  }
  const files = new Map([['/index.html', readFileSync(index)]]);
  for (const entry of readdirSync(assets, { withFileTypes: true })) {
    if (entry.isFile() && /^[a-zA-Z0-9_.-]+\.(js|css)$/.test(entry.name)) {
      files.set('/assets/' + entry.name, readFileSync(join(assets, entry.name)));
    }
  }
  return files;
}

function snapshot(port, timeoutMs) {
  return new Promise(resolveResult => {
    const fail = () => resolveResult([502, '{"error":"gateway_unavailable"}']);
    // No redirects, inherited cookies, credentials, or caller-controlled request options.
    const request = get({ hostname: HOST, port, path: '/api/now', agent: false, headers: { Accept: 'application/json' } }, async response => {
      try {
        if (response.statusCode !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers['content-type'] ?? '') ||
            Number(response.headers['content-length']) > MAX_BYTES) return fail();
        const chunks = [];
        let length = 0;
        for await (const chunk of response) {
          length += chunk.length;
          if (length > MAX_BYTES) return fail();
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
        if (!Array.isArray(data?.lifts)) return fail();
        resolveResult([200, body]);
      } catch {
        fail();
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
export function createViewer({ files = loadBuild(), gatewayPort = 8765, timeoutMs = 6000 } = {}) {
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
