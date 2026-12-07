# Launch Radar
[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar ranks protocols without a token record in the sealed DefiLlama snapshot.

## Dashboard guide

- Board by implied value, with ledger and board.json parity.
- Detail with traded peers, range and costed steps.
- Below-floor DEX FARM plans by rewarded net, with the full watchlist.

FARM requires drop ≥ 2× all-in cost and no caution. MARGINAL covers cost without qualifying for FARM. SKIP falls below cost.

## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts --input /input/snapshot.json
```

Open `./out/dashboard/index.html` from disk with `data.js` beside the dashboard directory. The URL hash preserves the view, comparison, filters and sort.

The token-record score fits snapshot token status. The diagnostic cap band applies to conditional cap, and the implied-value range applies to the rank value.

**Export shown rows (CSV)** downloads the current table order and plan settings offline. The score and APR fields are fractions, and 7-day TVL change is in percent. Plan dollar amounts round to cents after calculation. In `board.json`, `cost_usd` is fees including claim, `round_trip_usd` excludes the claim fee, and `all_in_cost_usd` includes time. The legacy `net_apr_if_launched` field assumes a reward.

See **Model & checks** for the cross-sectional token score, conditional valuation and holdout results.

## Capture and verify

```sh
tools/render.sh /input/snapshot.json
tools/verify.sh /input/snapshot.json
```

Render captures the board, protocol detail and filtered board, then rebuilds the dossier. Verify checks two independent builds for byte parity and validates the output. Set `VERIFY_PROJECTOR` to a local dossier projector to check the projection byte budget and captions.

Set `CHROME` for a Chromium executable outside the Playwright cache. The Firefox fallback uses `FIREFOX`, FFmpeg and `cjpeg`.
