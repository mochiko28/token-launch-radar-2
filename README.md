# Launch Radar

Launch Radar ranks protocols that record no token in the sealed DefiLlama snapshot. The board links each protocol to its valuation inputs, trading peers and a farm plan. The model view shows calibration results and recomputes ten checks in the browser.

## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=/work/.tmp/radar node main.ts --input /work/kit/input/snapshot.json
```

Open `/work/.tmp/radar/dashboard/index.html` directly from disk. The page loads the generated `../data.js` as a classic script. Keeping this payload beside the dashboard directory leaves the dossier's source budget for the page and model. The URL hash stores the selected view, protocol, comparison, filters and sort.

The token-record score comes from cross-sectional snapshot labels. The drop estimate and net APR are conditional on a launch and depositor eligibility. The 50% value band uses held-out trading residuals. The rank range comes from seeded refits.

## Capture and verify

```sh
tools/render.sh /work/kit/input/snapshot.json
tools/verify.sh /work/kit/input/snapshot.json
```

Set `CHROME` to the Chromium executable if it is outside the Playwright cache. Render captures the four dashboard views and rebuilds the dossier. Verify compares two independent builds and checks the board, dashboard, images and dossier against the output contract.

For local rendering on a host without Chromium, set `FIREFOX` to a Firefox executable and install FFmpeg. Chromium uses the DevTools pipe and the Node standard library for capture.
