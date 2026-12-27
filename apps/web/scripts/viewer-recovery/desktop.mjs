import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync, statSync } from 'node:fs';
import { createFeed } from './feed.mjs';

// The private host supplies the authenticated loopback server, protected
// display publisher and pinned transport. Importing this module does no I/O.
export async function startDesktop({ base, port, makeLink, makeServer, publish, journal }) {
  const out = new URL('display/', base);
  if (process.env.NODE_OPTIONS || process.env.NODE_PATH || !statSync(out).isDirectory()) {
    throw Error('Unexpected environment');
  }
  const key = randomBytes(64);
  const feed = createFeed(makeLink);
  const status = new URL('status.json', base);
  const marker = new URL('ready.json', out);
  let written = '', lastWrite = -Infinity, lastRead = -Infinity;
  function report(state) {
    const { source, retries } = feed.status();
    const tag = [state, source, retries].join('.');
    if (written === tag && performance.now() - lastWrite < 25000) return;
    const text = JSON.stringify({ pid: process.pid, state, source, retries, at: new Date().toISOString() });
    writeFileSync(status, text);
    writeFileSync(marker, text);
    written = tag;
    lastWrite = performance.now();
  }
  function heartbeat() {
    if (feed.status().source !== 'verified') lastRead = -Infinity;
    report(performance.now() - lastRead < 30000 ? 'reading' : 'ready');
  }
  async function poll() {
    const response = await feed.poll();
    if (response[0] === 200) {
      lastRead = performance.now();
      journal?.observe(response);
    }
    heartbeat();
    return response;
  }
  const server = makeServer({ key, port, poll, reports:journal?.read, notices:journal?.notices });
  async function warmup() {
    const { stopped, source } = feed.status();
    if (!stopped && (source !== 'verified' || (journal && performance.now() - lastRead > 3200))) {
      const response = await feed.poll();
      if (response[0] === 200) journal?.observe(response);
    }
    heartbeat();
  }
  let interval;
  function stop() {
    clearInterval(interval);
    server.closeAllConnections();
    server.close();
    feed.close();
    void journal?.close();
  }
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    report('starting');
    // Keep the same authorized display session through upstream outages.
    publish(out, key, port);
    report('ready');
    await warmup();
    interval = setInterval(() => {
      warmup().catch(() => { /* Retry a transient marker write on the next heartbeat. */ });
    }, 2200);
    return stop;
  } catch (error) {
    try {
      if (server.listening) report('not-ready');
    } finally {
      stop();
    }
    throw error;
  }
}
