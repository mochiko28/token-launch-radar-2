# Launch Radar
[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01)

Launch Radar ranks eligible protocols with no token record in the sealed DefiLlama snapshot.

## Dashboard guide

- Implied ranks, coverage ledger and shipped-row parity.
- Peer caps, capital and break-even waterfall, and eight steps.
- Below-floor vaults and curators by expected net, plus all watchlist ranks.

The 90-day hazard assumes stationarity across listing cohorts.

## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts --input /input/snapshot.json
```

Open `./out/dashboard/index.html` from disk with `data.js` beside the dashboard directory. The URL hash preserves the view, comparison, filters and sort.

The fitted token-record score uses snapshot token fields as labels. Implied value multiplies conditional cap by the score, ridge calibration and any product haircut, then rounds to at least $1. Each split fits log cap-to-value residuals on family, multichain status and clipped 7-day TVL change. The diagnostic cap band uses leave-one-token-out cap residuals. The 80% value band uses grouped five-fold residuals.

**Export shown rows (CSV)** downloads the current table order and plan settings offline, including waterfall components. The score and APR fields are fractions, and 7-day TVL change is in percent. In `board.json`, `cost_usd` is gas and fees including claim, and `round_trip_usd` excludes the claim fee. The legacy `net_apr_if_launched` field annualizes modeled net if rewarded over total plan capital.

See **Model & checks** for the cross-sectional score, conditional market cap and holdout metrics. Walk-forward uses `listed_at`, the first day DefiLlama tracked the protocol, and scores the later half in three expanding windows. The fixed baseline uses 0.25× snapshot TVL. Both methods get their own 80% residual bands.

The waterfall multiplies reward if received by the 90-day launch probability. All-in cost adds gas and fees, the value of hands-on time, and capital opportunity cost. Carry is total capital (including reserve) × days ÷ 365 × 4.23%, pinned to the 13-week T-bill coupon-equivalent rate on November 13, 2026. Expected net deducts all costs from the odds-adjusted reward. Net if rewarded deducts the same costs from the full modeled reward. Expected net per hands-on hour divides expected net by plan hours. The existing modeled stress loss is a separate adverse scenario. [U.S. Treasury Daily Treasury Bill Rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?field_tdr_date_value_month=202611&type=daily_treasury_bill_rates)

Auto chooses the highest cent-rounded expected net across $500, $2,500 multiples, and the cap of $100,000 or 1% of snapshot TVL, whichever is smaller. If the cap is below $500, Auto uses the cap, with a one-cent floor. Ties choose less capital. The main deposit uses 80% of capital and the follow-up or reserve gets the remaining 20%, rounded to cents. Manual capital and the what-if slider let you test other amounts.

Reward if received is conditional market cap × depositor allocation × the plan's share of TVL over time. That share is eligible dollar-days ÷ (carried TVL dollar-days + eligible dollar-days). Eligible dollar-days sum each eligible tranche times its days in the protocol. Carried TVL dollar-days use the snapshot TVL adjusted for clipped 7-day drift, multiplied by tracked days capped at 365 plus the 90-day plan. For SKIP, the waterfall gives the reward that would make expected net zero at the chosen capital and duration.

FARM needs odds-adjusted reward ≥ 2× all-in cost and no caution. MARGINAL meets all-in cost without qualifying for FARM. SKIP falls below all-in cost. SKIP exports research steps and shows the eight execution steps as an if-run estimate. Filtered checklist entries show the current plan verdict on hover.

The snapshot records token ID, symbol or market cap alongside first-tracked dates. The fit uses positive-TVL protocols with dates after product screens. It groups tracked ages by the nearest annual knot from 0 to 5 years. Family-band token prevalence shrinks toward pooled age-band prevalence and a ridge logistic fit on TVL, clipped 7-day growth, age and family. Pooled age bands shrink toward the overall rate. The fitted curve pools reversals in cumulative hazard, interpolates with constant hazard between knots and holds the curve flat beyond five years. Predictions use the median tracked age when a plan lacks a date. The 90-day odds are one minus the ratio of survival at age plus 90 days to survival at current age.

Launch odds check holds out one family at a time and scores current token status with AUC, Brier against the fold’s training base rate, and five predicted/observed calibration groups. The snapshot has no launch dates or 90-day outcome labels. Reward receipt depends on depositor eligibility and allocation. Enter a 0%–100% override in the board or detail assumptions and clear the field to restore fitted odds. The URL and CSV preserve the active scenario.

## Capture and verify

```sh
tools/render.sh /input/snapshot.json
tools/verify.sh /input/snapshot.json
```

Render captures the board, protocol detail and filtered board, then rebuilds the dossier. Verify checks byte parity across two builds and tests the shipped rows, metrics, exports and capture constraints. Set `VERIFY_PROJECTOR` to a local dossier projector to check the projection byte budget and captions.

Set `CHROME` for a Chromium executable outside the Playwright cache. The Firefox fallback uses `FIREFOX`, FFmpeg and `cjpeg`.
