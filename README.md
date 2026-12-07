# Launch Radar
[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar ranks protocols without a token record in the sealed DefiLlama snapshot. Open any row for its valuation, trading peers and costed farm plan. The dashboard accounts for the snapshot and checks the recomputed board against `board.json`.

## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts --input /input/snapshot.json
```

Open `./out/dashboard/index.html` from disk with `data.js` beside the dashboard directory. The URL hash preserves the view, comparison, filters and sort.

**Export shown rows (CSV)** downloads the current table order and plan settings offline. Net if rewarded is exported to the cent.

See **Model & checks** for the cross-sectional token score, conditional valuation and holdout results. **Value/TVL** divides the displayed implied value by the displayed TVL and rounds to two decimals.

## Capture and verify

```sh
tools/render.sh /input/snapshot.json
tools/verify.sh /input/snapshot.json
```

Render captures the board, protocol detail and filtered board, then rebuilds the dossier. Verify checks two independent builds for byte parity and validates the output.

Set `CHROME` for a Chromium executable outside the Playwright cache. The Firefox fallback uses `FIREFOX`, FFmpeg and `cjpeg`.
