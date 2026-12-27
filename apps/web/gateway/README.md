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
- Every monitored card uses the source lift number. Missing channels stay empty. The shaft uses the supplied floor label as a schematic coordinate.
- Passenger lifts 1–3 can report 2–3 (code 4), 6–8 (9) and 8–9 (11). The service lift reports only 2–3 and 8–9. An explicit matching interval reads “อยู่ระหว่างชั้น 2 กับ 3” for the first pair. Both views follow the reported direction, even on a downward trip. A missing direction cannot produce an arrow. A stopped reading at an interval requires review. The display excludes transit codes from the stop list and never fills a missing floor from the code.
- W-05 uses the service-car table from the 2026-12-13 LIFT-02 review of the Gateway decoder. The supplied floor must match its code in both the latest observation and history. Codes 1, 2 and 3 correspond to B1, 1 and 2. Codes 5–10 correspond to floors 3–8, including code 9 at floor 7. Codes 12–47 correspond to floors 9–44, including code 22 at floor 19. Codes 4 and 11 are transit intervals 2–3 and 8–9 only. Both hyphen and en dash are accepted for these intervals, and neither transit code appears in stop history. Missing or contradictory labels remain unconfirmed. The details panel may show the original Viewer value separately. This Viewer rule leaves the Platform registry and passenger profile unchanged.
- The signal timer includes board identity beacons. At 75 seconds the signal ages. At 90 seconds the last direction / stop report is suppressed. A recent beacon and a fresh HTTP timestamp can coexist with stale lift state. The separate ST timer measures the age of each car's last valid status frame. When the Viewer lacks this evidence, the HUD displays “ยังไม่ทราบเวลาอัปเดต” in the details. A confirmed status age of at least 90 seconds triggers “สถานะลิฟต์ไม่อัปเดต”. Keep the last reported values clearly marked and never animate or count them as verified motion.
- On request failure the display holds the last known values. Repeated snapshots cannot extend freshness or resume movement. The display flags a frozen snapshot after ten seconds and rejects times over five seconds ahead. A timestamp regression or invalid clock, identity error, malformed snapshot, timeout and connection failure have separate display states. A newer valid response is required for recovery. Check the Viewer before interpreting a held position.
- Use the display for observation only. It cannot verify physical position, door state or passenger safety. Keep operational readings and evidence out of Git.

## Optional ST evidence from the Viewer

The original snapshot includes `now` in Bangkok time, to whole seconds. To enable per-car ages, the Viewer must also supply the following fields together.

| Field | Required meaning |
| --- | --- |
| `st_sampled_at` | Original snapshot time, in the same second as `now`. Preserve the original value when serving a cached copy. |
| `lifts[].last_valid_st_at` | Gateway receipt time of the latest verified complete ST frame for this car in the current session. |
| `lifts[].last_valid_st_age_s` | JSON number equal to the difference of those two instants in integer milliseconds divided by 1000. |
| `lifts[].st_freshness` | `VALID` below 90 seconds, `STALE` from 90 seconds. Use `UNKNOWN` with null receipt and age when unavailable. |

Both instants use UTC `YYYY-MM-DDTHH:mm:ss.sssZ`. The HUD checks calendar validity, ordering, elapsed time and the threshold before displaying a number. Missing, inconsistent or regressing evidence gives an unknown age for that car. An unavailable or expired snapshot hides all ages. W-04 never shows an age.

The display adds monotonic time since receipt to the Gateway age, flooring only the displayed seconds. It cannot measure initial transport or cache delay. A repeated ST keeps counting across reports even if request latency changes. Only a later ST can reset that timer. Board beacons, file times, floor changes and the workstation wall clock cannot establish an ST time. A stale ST suppresses the last motion label. Service and alarm warnings retain priority.

## Thai history reports

Open **ออกรายงาน** to search by inclusive ICT dates, car, floor and event type. Presets use Bangkok calendar days. The initial view includes all monitored cars for today. Results stay on the selected page while the HUD continues polling. CSV exports the complete filtered result in UTF-8, including time provenance and the first and last observations. A change in the result count during export cancels the download. Keep exported operating data in authorized storage.

The standalone browser preview is limited to this page's observations (up to 2,000 rows). Only the authorized desktop receiver may opt in to a separate, local SQLite journal. Its retention is 30 or 90 ICT calendar days. A disabled recorder or a lost connection can leave gaps. No historical download is made from a controller. Only the last six stops supplied with each Viewer report can be backfilled. The first available readings can include earlier stops. Counts represent received events, never a guaranteed daily trip count.

| Report entry | Time and meaning |
| --- | --- |
| Stop | The Viewer supplied a landing and local stop time. A true `by` flag means the stop had happened by that time. Travel intervals and unknown positions are excluded. The Viewer has no event ID. Reports for the same car and stop second are deduplicated. |
| Alarm | An explicit flag or active count was observed. Counts above one do not identify separate faults. A missing source field gives no alarm coverage for that sample. |
| Out of service | An explicit service indication was observed. Disabled channel 4 supplies no operating history. |
| SAFETY contact | The input was open. If present, the reported contact timestamp is shown with its lower-bound qualifier. A contact by itself supplies no fault diagnosis. |
| Signal, status age, data quality | These are observations about the feed. Missing hearing, validated ST age of at least 90 seconds, and reported data issues are separate from alarms. |

The first observation of an abnormal condition is a detection time. A return to normal requires a new explicit normal indication. An absent flag, a receiver restart or a ten-second gap ends continuous observation with an unknown end time. No fault ID, door or fire status, acknowledgement or physical completion time can be inferred. During a history outage an unavailable message replaces the results. No fallback to the current six stops is presented as stored history.

## Local distribution

The five cards use the TEST shell background, Thai text and a selectable detail panel. The arrows describe the last report only. Green indicates up, blue down, lilac stopped and amber an unknown state. Red highlights disabled service, an explicit alarm or expired ST data. The ST timer has a separate label and uses green for recent, red for stale and amber for unknown. No freshness state triggers an alarm.

The read-only display recognizes the optional boolean flags `alarm_active` and `out_of_service`, a positive integer `activeAlarmCount`, or `serviceStatus` equal to `OUT_OF_SERVICE`. These are display inputs only. The audited Viewer does not guarantee those fields. The display never creates an alarm event or sends commands.

Serve the built index and its two hashed bundles with the loopback viewer. Exclude source maps, source trees, QA files, configuration, credentials and Git metadata from the web root. The proxy copies only the reviewed Viewer fields and redacts diagnostic text. Browser assets are readable by anyone who can open the page. Protect source checkouts and the server installation with operating-system permissions and use a separate standard account for display.

The TEST HUD and its runtime remain separate. Verify the dedicated Gateway build with synthetic fixtures and an isolated HTTP mock. Do not point browser tests at the operational Viewer.
