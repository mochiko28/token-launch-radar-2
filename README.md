# Launch Radar
[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar ranks eligible protocols with no token record in the sealed DefiLlama snapshot.

## Dashboard guide

- Implied ranks, ledger and parity with shipped rows.
- Peer caps, residual band and costed steps.
- Below-floor DEX/markets FARM plans by net if rewarded and all watchlist ranks.

## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts --input /input/snapshot.json
```

Open `./out/dashboard/index.html` from disk with `data.js` beside the dashboard directory. The URL hash preserves the view, comparison, filters and sort.

The fitted token-record score uses snapshot token fields as labels. Implied value multiplies conditional cap by the score, ridge calibration and any product haircut, then rounds to at least $1. Each split fits log cap-to-value residuals on family, multichain status and clipped 7-day TVL change. The diagnostic cap band uses leave-one-token-out cap residuals. The 80% value band uses grouped five-fold residuals.

**Export shown rows (CSV)** downloads the current table order and plan settings offline. The score and APR fields are fractions, and 7-day TVL change is in percent. Plan dollar amounts round to cents after calculation. In `board.json`, `cost_usd` is fees including claim, `round_trip_usd` excludes the claim fee, and `all_in_cost_usd` includes time. The legacy `net_apr_if_launched` field annualizes modeled net if rewarded over total plan capital.

See **Model & checks** for the cross-sectional score, conditional market cap and holdout metrics. Walk-forward uses `listed_at`, the first day DefiLlama tracked the protocol, and scores the later half in three expanding windows. The fixed baseline uses 0.25× snapshot TVL. Both methods get their own 80% residual bands.

FARM needs modeled drop ≥ 2× all-in cost and no caution. MARGINAL meets cost and misses FARM. SKIP falls below cost.

## Capture and verify

```sh
tools/render.sh /input/snapshot.json
tools/verify.sh /input/snapshot.json
```

Render captures the board, protocol detail and filtered board, then rebuilds the dossier. Verify checks byte parity across two builds and tests the shipped rows, metrics, exports and capture constraints. Set `VERIFY_PROJECTOR` to a local dossier projector to check the projection byte budget and captions.

Set `CHROME` for a Chromium executable outside the Playwright cache. The Firefox fallback uses `FIREFOX`, FFmpeg and `cjpeg`.
