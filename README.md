# Launch Radar
[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar ranks protocols that record no token in the sealed DefiLlama snapshot. The board accounts for every snapshot protocol and links each ranked protocol to its valuation inputs, trading peers and costed farm plan. The browser recomputes the ranks and compares them with the exact board payload shipped beside the dashboard.

## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts --input /input/snapshot.json
```

Open `./out/dashboard/index.html` directly from disk. The page loads the generated `../data.js` as a classic script. Keeping this payload beside the dashboard directory leaves the dossier's source budget for the page and model. The URL hash stores the selected view, protocol, comparison, filters and sort.

Use **Export shown rows (CSV)** beside the filters to download the rows in table order, with plan values calculated for the selected capital, chain and hourly time cost. The CSV includes each plan's chain, hourly time cost and net if rewarded to the cent. The download works offline.

The token-record score comes from cross-sectional snapshot labels. The drop estimate and net APR are conditional on a launch and depositor eligibility. The rank range comes from seeded refits.

The build evaluates miss factors against a flat median cap/TVL baseline with leave-one-out, expanding listing-date and whole-family folds. The listing-date test compares cohorts within one snapshot. Inner training-fold residuals set both the 50% and 80% intervals used in the coverage audit. A nested leave-one-out search tunes the family intercepts. A held-out family receives zero adjustment.

The case studies are generated from the same records for the page and dossier. The prior-week replay selects the highest observed market cap among TVL gainers in the first-year tracking cohort, then tests where its reconstructed score ranked. It infers earlier TVL from the reported weekly change, zeros momentum and trains on older protocols’ snapshot labels. The snapshot does not give historical scores or launch dates. The farm case uses the default costed plan for the largest rejected protocol by TVL. The snapshot does not report trading volume.

## Capture and verify

```sh
tools/render.sh /input/snapshot.json
tools/verify.sh /input/snapshot.json
```

Set `CHROME` to the Chromium executable if it is outside the Playwright cache. Render captures the square board and two portrait views, then rebuilds the dossier. Verify compares two independent builds and checks the board, dashboard, images and dossier against the output contract.

For local rendering on a host without Chromium, set `FIREFOX` to a Firefox executable and install FFmpeg and `cjpeg`. Chromium uses the DevTools pipe and the Node standard library for capture.
