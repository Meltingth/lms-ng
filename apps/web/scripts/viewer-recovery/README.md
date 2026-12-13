# Viewer recovery for the desktop HUD

This is the portable part of the desktop host. The existing browser preview and its commands are unchanged. The modules do not start a service on import.

## Integration

Call `startDesktop({ base, port, makeLink, makeServer, publish })` in the private desktop entry point. Use a directory URL for `base` with an existing protected `display/` subdirectory. The function returns a cleanup callback. Treat startup rejection as an error in the host.

- Supply a factory that calls `makeLink(newClient, options)` from `broker.mjs`. The host owns the approved source binding, fixed destination, public-key-only authentication, timeouts and pinned server key verification. Keep this configuration outside Git. Never accept connection settings from a browser.
- Supply an authenticated loopback `makeServer({key, port, poll})` and a matching `publish(displayDirectory, key, port)` that writes the protected page atomically. The same local session survives upstream reconnections. Restrict the page to authorized display users.
- The transport only asks for the Viewer's loopback channel and passes its stream to `readViewerStream`. The feed coalesces polls. Failed polls do not replay old data.
- The launcher may open the display at `ready`. A recent `reading` with `source` equal to `verified` indicates an authenticated read. Check that the displayed time continues to advance. The source timestamp describes the Viewer report and does not establish the age of a lift signal.

## Recovery

A fresh connection needs three advancing, valid snapshots. Repeated cached timestamps cannot renew the original age limit. The browser stays offline while waiting. Ordinary transport failures back off for up to 60 seconds between attempts. A refused forwarding channel retires the authenticated session. The host can establish at most three replacements after delays of 15, 45 and 120 seconds. Stable verification resets the budget. A handshake or authentication failure stops retries immediately.

## Tests

Run from the repository root with the project's Node.js version.

```sh
node --test "apps/web/scripts/viewer-recovery/*.node.mjs" apps/web/scripts/gateway-viewer.test.mjs
npm test
npm run build
npm run build:gateway --workspace @lms-ng/web
```

The Node tests exercise synthetic streams, a controlled clock and an isolated directory. They need no site profile, equipment or external connection. The desktop host, credentials, generated session page, captured data, and host-specific verification remain outside the public repository.
