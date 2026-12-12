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
- Every card uses the source lift number. Missing channels stay empty. Floor text comes from the Viewer. Service car codes 3–46 retain their raw codes without a confirmed LMS floor. The selection panel can show the original Viewer text for comparison. The shaft illustrates the raw code range only.
- The signal timer includes board identity beacons. It cannot establish the age of the last valid position measurement. The display flags aging at 75 seconds and suppresses motion at 90 seconds, when the board is unheard, when a fresh position is pending, or when data quality is uncertain.
- On request failure the display holds the last known values. Repeated snapshots cannot extend freshness or resume movement. The display flags a frozen snapshot after ten seconds and rejects times over five seconds ahead. Check the Viewer before interpreting a held position.
- Use the display for observation only. It cannot verify physical position, door state or passenger safety. Keep operational readings and evidence out of Git.
