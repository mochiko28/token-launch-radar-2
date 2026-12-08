# Launch Radar
[![token-radar-01][competition-badge]][competition] [![rank][rank-badge]][competition] [![reward][reward-badge]][competition]

[competition]: https://make.fun/bounty/token-radar-01
[competition-badge]: https://make.fun/badge/token-radar-01.svg
[rank-badge]: https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg
[reward-badge]: https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg

Launch Radar uses the sealed DefiLlama snapshot to rank eligible protocols without token records. The cap holdouts use screened trading groups with token records.
## Dashboard guide ##
- Ranks.
- Farm plans.
- Schedule.

Shortlist by implied value, then compare expected reward with all-in cost.
## Build

Use Node 22.18 or later in the Node 22 series. The entrypoint defaults to `/input/snapshot.json` and `/output`.

```sh
MAKEFUN_OUTPUT_DIR=./out \
  node main.ts --input /input/snapshot.json
```

To use the dashboard offline, open `./out/dashboard/index.html` with `data.js` in `./out`. The URL hash stores the current view, comparison, filters and sort.

The base implied value multiplies conditional cap by the fitted token-record score, ridge calibration and any product haircut. A convex log blend shrinks toward a regularized estimate anchored to 0.25× TVL. The board rounds to at least $1. The diagnostic cap band uses leave-one-token-out residuals. The displayed 80% value band centers on the median grouped five-fold log residual and uses a finite-sample distance quantile for its radius.
<!-- CSV and board exports -->
**Export shown rows (CSV)** downloads the current table order and plan settings offline, including waterfall components. The score and APR fields are fractions, and 7-day TVL change is in percent. In `board.json`, `cost_usd` is gas and fees including claim, and `round_trip_usd` excludes the claim fee. The legacy `net_apr_if_launched` field annualizes modeled net if rewarded over total plan capital.
<!-- Model and plan notes -->
**Model & checks** reports median miss, band hits and Spearman for grouped holdout and first-tracked-date walk-forward. It compares the model with fixed 0.25× TVL and shows changes in miss and Spearman when each term is omitted and the fit repeated. Inner validation minimizes median absolute log miss over blend weights from 0 to 1 in eighths. Grouped test bands use inner holdouts. Walk-forward uses strictly earlier dates for fitting, blend selection and band calibration. The dates, cap and TVL come from a single snapshot.

The waterfall multiplies reward if received by the 90-day launch probability. All-in cost adds gas and fees, the value of hands-on time, and capital opportunity cost. Carry is total capital (including reserve) × days ÷ 365 × 4.23%, pinned to the 13-week T-bill coupon-equivalent rate on November 13, 2026. Expected net deducts all costs from the odds-adjusted reward. Net if rewarded deducts the same costs from the full modeled reward. Expected net per hands-on hour divides expected net by plan hours. The existing modeled stress loss is a separate adverse scenario. [U.S. Treasury Daily Treasury Bill Rates](https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?field_tdr_date_value_month=202611&type=daily_treasury_bill_rates)

Auto chooses the highest cent-rounded expected net at the selected odds, chain and hourly rate. It checks $500, $2,500 multiples below the cap, and the cap itself. The cap is the lower of $100,000 and 1% of snapshot TVL, rounded down to cents with a one-cent floor. At a cap of $500 or less, that cap is the only candidate. Ties choose less capital. The follow-up or reserve gets 20% of total capital, rounded to cents, and the main deposit gets the rest. Manual capital and the what-if slider let you test other amounts.

Break-even odds, FARM odds and the 25%, 50% and 75% expected-net scenarios hold the displayed plan capital fixed. This is the Auto capital at the selected launch scenario or the manual amount. Break-even odds divide all-in cost by the reward if received. FARM odds use the same cent-rounded verdict rule as the plan. Displayed thresholds round up to 0.01 percentage points. Unreachable thresholds display as “never.”

The farm sensitivity table holds half, full and twice Auto's total capital, including reserve, across 25%, 50% and 75% launch odds. The same plan rules apply across the grid, with capital rounded to cents and a one-cent floor. The grid marks amounts above the Auto cap, where expected net can be higher. The summary counts FARM, MARGINAL and SKIP changes between adjacent scenarios along each input.

Reward if received is conditional market cap × depositor allocation × the plan's share of TVL over time. That share is eligible dollar-days ÷ (carried TVL dollar-days + eligible dollar-days). Eligible dollar-days sum each eligible tranche times its days in the protocol. Carried TVL dollar-days use the snapshot TVL adjusted for clipped 7-day drift, multiplied by tracked days capped at 365 plus the 90-day plan. For SKIP, the waterfall gives the reward that would make expected net zero at the chosen capital and duration.

FARM needs odds-adjusted reward ≥ 2× all-in cost and no caution. MARGINAL meets all-in cost without qualifying for FARM. SKIP falls below all-in cost. SKIP exports research steps and shows the eight execution steps as an if-run estimate. Filtered checklist entries show the current plan verdict on hover.

Radar alerts scan all ranked protocols. The filtered board controls the FARM window (default 5 percentage points), minimum absolute reported 7-day TVL move (default 0%, flat excluded), watchlist scenario launch odds (blank follows plan odds) and watchlist scenario depositor share (default 10%). The watchlist rule evaluates all-in break-even at the selected capital or re-optimizes Auto at the scenario odds and share. The ranked strip and protocol detail share the same rules and settings, which the URL preserves and the CSV exports.

The radar takes up to two alerts per rule, ordered by nearest reachable FARM threshold on either side, largest positive watchlist odds gap, largest absolute TVL move or shortest known tracked age. Ties use slug order. The filtered capture uses a 3 pp FARM window, a 200% TVL minimum, 70% watchlist odds and a 20% watchlist depositor share.

**Biggest movers** compares clipped 7-day growth with zero growth using the same fit and plan settings, and optimizes Auto in each scenario. The panel shows the four largest absolute USD differences, breaks ties by slug, and expresses changes relative to the zero-growth value. It counts all measured rows that switch between Farm, Watch, and Skip. The board CSV includes each measured row's change and zero-growth decision.

**Portfolio plan** appears below the filtered board’s alerts with its own CSV. It includes every ranked Farm decision and separately shows Watch decisions that would become Farm at the Watch launch odds, with a 75% portfolio scenario when that field is blank. The portfolio keeps the active time value, chain preference and model depositor share. Auto maximizes expected net at each group’s decision odds within the per-protocol cap. Manual capital is clamped to that cap for the portfolio totals. Both groups report expected net at base odds using their allocated capital. Base odds are the fitted probability when available or the default 50% scenario. No-airdrop loss is total all-in cost and assumes principal comes back.

**Capital budget** starts at $100,000. Within each group, it ranks positions by expected net per dollar at base odds, using the per-protocol cap or a lower manual capital amount. It funds Farm first and then Watch → Farm, rechecking expected net and the Farm threshold at the funded amount. The budget and Portfolio CSV update on input. The CSV includes every funded protocol and the budget totals.

**Funded schedule** starts on Day 0. Week 1 covers Days 0–6. Recurring steps land at each week's end or at the plan's exit day. The monitoring step includes a fixed-capital break-even review. Schedule CSV includes all actions, weekly step costs and hours, and conditional claim totals. Step costs cover gas and fees. The schedule updates with the capital budget.

The sealed snapshot supplies token record fields for a single date. The 50% default is a scenario (no dated history in snapshot). Edit launch odds from 0% to 100% in the board’s assumptions or the detail’s Plan assumptions. The URL preserves the scenario and the CSV uses it. Launch odds check is unavailable: 0 dated observations.

The dashboard can fit launch odds offline when the input includes a `history` array of dated snapshots with `as_of` and `protocols` in the same schema. Training starts from observations without token records and requires a snapshot exactly 90 days later. A record observed on any follow-up within that window is positive. An absent protocol with no observed record is censored. Ridge logistic regression uses baseline TVL, clipped growth, age and family. Five-fold holdout groups protocols by first name word, keeping each slug together. Walk-forward uses labels resolved by the prediction date and excludes the test groups. Each split compares Brier error with its training-rate forecast and reports AUC and five equal-count calibration groups. The target is a newly observed token record. Reward receipt still depends on depositor eligibility and allocation.

## Capture and verify

```sh
bash tools/render.sh /input/snapshot.json
bash tools/verify.sh /input/snapshot.json
```

Render captures the board, protocol detail and filtered board, then rebuilds the dossier. Verify checks byte parity across two builds and tests the shipped rows, metrics, exports and capture constraints. Set `VERIFY_PROJECTOR` to the local kit projector script if it is outside `/work/.tmp/judge/project.mjs`. Verify uses its reported token figures to check the escaped text budget and checks which source is visible.

Set `CHROME` to select Chromium outside the Playwright cache. For the Firefox fallback, set `FIREFOX` as needed and install FFmpeg and `cjpeg`.
