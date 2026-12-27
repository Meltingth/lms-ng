# Viewer recovery for the desktop HUD

This is the portable part of the desktop host. The existing browser preview and its commands are unchanged. The modules do not start a service on import.

## Integration

Call `startDesktop({ base, port, makeLink, makeServer, publish })` in the private desktop entry point. Use a directory URL for `base` with an existing protected `display/` subdirectory. The function returns a cleanup callback. Treat startup rejection as an error in the host.

- Supply a factory that calls `makeLink(newClient, options)` from `broker.mjs`. The host owns the approved source binding, fixed destination, public-key-only authentication, timeouts and pinned server key verification. Keep this configuration outside Git. Never accept connection settings from a browser.
- Supply an authenticated loopback `makeServer({key, port, poll})` and a matching `publish(displayDirectory, key, port)` that writes the protected page atomically. The same local session survives upstream reconnections. Restrict the page to authorized display users.
- The transport only asks for the Viewer's loopback channel and passes its stream to `readViewerStream`. The feed coalesces polls. Failed polls do not replay old data.
- The launcher may open the display at `ready`. A recent `reading` with `source` equal to `verified` indicates an authenticated read. Check that the displayed time continues to advance. The source timestamp describes the Viewer report and does not establish the age of a lift signal.

## Recovery

A fresh connection needs three advancing, valid snapshots. Repeated cached timestamps cannot renew the original age limit. The browser stays offline while waiting and resumes in the same display session. Ordinary transport failures back off for up to 60 seconds between attempts.

If the server refuses the forwarding channel after authentication, the host retires that connection and uses the same pinned profile for each new attempt. It waits 15, 45 and 120 seconds before the first three retries (`retry-forward`). After a fourth refusal, it waits at least five minutes between attempts (`forward-cooldown`). Browser polls cannot shorten this delay. Three verified snapshots reset the retry count. A handshake or authentication failure stops retries immediately, including during recovery.

## Optional private observation journal

Use Node 24 and bundle `worker.ts` as a server-side ESM entry with the project's esbuild toolchain. Pass its absolute entry path, a private database file and the authorized number of days (30 or 90) to `createJournal({entry,file,days})`. Pass the result as `journal` to `startDesktop`. Retain the database outside all published directories. Only the receiver account and authorized administrators should be able to access that directory, including SQLite side files. A verified feed continues to supply the journal when no browser is open. History reads make no upstream requests.

The private host must protect the report route with the same authenticated session and replay checks as the live route. Bind the entire request path and canonical query to both request and response. Pass only this path to the injected `reports` callback. Set `data-report-store="local"` on the root HTML element only in that host. There is no public history endpoint. The plain preview remains session-only.

The journal accepts projected, verified Viewer responses. It stores event fields and minimal coverage metadata. Drop replayed or invalid snapshots and preserve the source high-water mark on disk. Writes and queries run on a separate worker. If the worker fails, history becomes unavailable while live polling continues. Fix the storage problem and restart only the local receiver to resume. Retention is applied on the next accepted snapshot on startup or at a day boundary.

## HUD notifications

Use the same journal and protected display session for all screens on one receiver. Pass `notices(method,path)` from the journal to the loopback host. Set `data-notices="shared"` on the document element only when that handler and its authenticated requester are both present. Direct previews without the handler show an in-memory queue limited to the current page.

- Accept `GET /api/notices` and the empty-body `POST /api/notices/<uuid>/ack` only. Bind both the method and exact path to request and response authentication. Keep nonce, origin and replay checks. Each POST identifies a single locally generated episode. Acknowledging an existing receipt again preserves the first timestamp.
- Read the oldest 30 pending episodes and six recent receipts. New observations update the condition. A return to normal, loss of evidence, a page reload or a restart never counts as a receipt. A missing value leaves the condition unknown. Unresolved episodes and pending receipts survive rotation. Remove acknowledged, inactive items after both their observation and receipt fall outside retention.
- Use reported alerts, increases in active alert count, out-of-service state, a safety contact open for at least two seconds, signal age or validated status age of at least 90 seconds and explicit diagnostic problems. A previously observed car missing from otherwise advancing reports for 90 continuous seconds triggers a data warning. A 30-second interruption of all accepted reports triggers one receiver warning. These indications cannot establish an unreported equipment fault, its code or the hardware event time. Ordinary stops and excluded channels never trigger the bell.
- A pending episode loops a short two-note chime every five seconds. A browser that requires user activation displays a sound action. Test audio permission on the dedicated display after restarting it. Inspect local mute state and speakers separately. A receipt never changes equipment, suppresses a later episode or writes to an upstream service.

## Tests

Run from the repository root with the project's Node.js version.

```sh
node --test "apps/web/scripts/viewer-recovery/*.node.mjs" apps/web/scripts/gateway-viewer.test.mjs
npm test
npm run build
npm run build:gateway --workspace @lms-ng/web
```

The Node tests exercise synthetic streams, a controlled clock and an isolated directory. They need no site profile, equipment or external connection. The desktop host, credentials, generated session page, captured data, and host-specific verification remain outside the public repository.
