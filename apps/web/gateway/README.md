# Local Gateway HUD

Use this optional read-only display to compare the Gateway Viewer with the HUD on one workstation. The default TEST app on port 4173 still uses its simulated source. Both builds use the LMS-NG UI kit.

## Run from the repository root

Use the repository Node version and lockfile. The operator must have an approved SSH local forward listening only on 127.0.0.1:8765 and pointing to the Gateway's loopback Viewer. Verify the forward's owner and the Viewer first. Reserve port 4174 for the HUD. Keep both ports private. Other users and processes on the workstation can reach loopback.

```sh
npm ci
npm test
npm run build
npm run build:gateway --workspace @lms-ng/web
npm run preview:gateway --workspace @lms-ng/web
```

Open <http://127.0.0.1:4174/> and compare its Gateway timestamp, car IDs, direction, raw code and labels to the Viewer at <http://127.0.0.1:8765/>. Select a car for the latest reported stops. The server loads the build into memory at startup. Restart the local preview after rebuilding. End the preview and the dedicated forward when finished. Neither command configures automatic startup.

## Interpreting the display

- The preview reads only `GET /api/now` via the local forward. It has no controls for equipment, Capture, database writes, publishing or alarms. The Viewer response is a separate diagnostic format. It does not enter LMS-NG platform state or authorize deployment.
- The browser polls about every two seconds. The Viewer also caches snapshots. Network delays, log processing and browser throttling can increase latency or skip intermediate positions. The Gateway clock is interpreted in Bangkok time. Keep clocks synchronized.
- Five lift positions remain visible. W-04 is intentionally disabled. Its selectable card and details show ปิดใช้งาน even when disconnected. Only channels 1, 2, 3 and 5 contribute to the four-channel totals. If a W-04 row arrives, the HUD warns the operator and discards its readings and history. This display policy does not change Gateway configuration or commission a lift.
- Every monitored card uses the source lift number. Missing channels stay empty. Floor text comes from the Viewer. For W-05 only exact pairs 1/B1, 2/1 and 47/44 are eligible for a label. Codes 3–46 remain unconfirmed in both current observations and stop history. The selection panel can show the original Viewer text for comparison. The shaft illustrates the raw code range only.
- The signal timer includes board identity beacons. It cannot establish the age of the last valid position measurement. At 75 seconds the signal ages. At 90 seconds the last direction / stop report is suppressed. A recent beacon and a fresh HTTP timestamp can coexist with stale lift state. The R02 interface supplies no independently validated ST timestamp. Treat source freshness as UNKNOWN, keep the last reported values clearly marked and never animate or count them as verified motion.
- On request failure the display holds the last known values. Repeated snapshots cannot extend freshness or resume movement. The display flags a frozen snapshot after ten seconds and rejects times over five seconds ahead. A timestamp regression or invalid clock, identity error, malformed snapshot, timeout and connection failure have separate display states. A newer valid response is required for recovery. Check the Viewer before interpreting a held position.
- Use the display for observation only. It cannot verify physical position, door state or passenger safety. Keep operational readings and evidence out of Git.

## Local distribution

Serve the built index and its two hashed bundles with the loopback viewer. Exclude source maps, source trees, QA files, configuration, credentials and Git metadata from the web root. The proxy copies only the reviewed Viewer fields and redacts diagnostic text. Browser assets are readable by anyone who can open the page. Protect source checkouts and the server installation with operating-system permissions and use a separate standard account for display.

The TEST HUD and its runtime remain separate. Verify the dedicated Gateway build with synthetic fixtures and an isolated HTTP mock. Do not point browser tests at the operational Viewer.
