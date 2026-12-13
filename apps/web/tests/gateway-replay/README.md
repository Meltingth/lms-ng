# Synthetic Gateway replay

This test uses the fictitious board 9 in the WhizdomLift handoff. Its timestamps are fixed to a synthetic date. The input contains only derived test states. The test opens an ephemeral WebSocket on loopback and applies one snapshot and 31 deltas to the simulated Operations HUD. No Gateway service, capture files, database or SSH tunnel are required for the web test.

Run these checks from the repository root after `npm ci`.

```sh
npm run test --workspace @lms-ng/web -- tests/gateway-replay/fixture-path.test.tsx
python -B apps/web/tests/gateway-replay/poll_simulation.py
```

The sampling experiment collapses adjacent identical (code, running) states and holds the last one. It checks all 2,000 start offsets at 1 ms intervals. Polling every two seconds skips four or five of 26 intervals on this specific trip. The result describes this synthetic input only.

## Optional offline fixture verification

Use two reviewed, offline source snapshots from [WhizdomLift](https://github.com/Meltingth/WhizdomLift). Use the decoder directory from commit `2278d3c4dac62594496f4c6afd7a391ea2d07e1c` and the `tests/fixtures/capture_log` directory from commit `183eeb2a0900522c5e85d1f699951da68c46595a`. Preserve the original fixture bytes. Use these paths in place of the example paths below.

```sh
python -B apps/web/tests/gateway-replay/decode_synthetic.py /path/to/decoder /path/to/tests/fixtures/capture_log
```

The verifier imports the offline Python decoder, checks the three synthetic input hashes, checks identity and complete lines, and compares 32 debounced states with the checked-in fixture. It reads the passenger labels from the seed as text. It never executes SQL or writes new fixtures. Keep operator evidence and capture logs outside the repository.
