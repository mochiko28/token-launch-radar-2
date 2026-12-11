# token-launch-radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks DeFi protocols that record no token by what their token would be worth if their record stayed as it is, and gives each one a farm plan with a dollar cost and a time for every step.

- **Value model**. `dashboard/calibrate.js` fits a size curve on the snapshot's trading tokens, one point per token, and a logistic score for whether peers record a token today. The detail receipt shows spot TVL value, one week of growth, the tracked-age adjustment and the median-age score haircut. The cover shows pairwise ranking and median cap miss when each record is left out in turn, plus band misses on newer listings held out by date.
- **Trading peers**. The five nearest trading peers are picked by family, then log TVL. The sealed input contains only current TVL and market cap, so peer FDV estimates assume 20% float. Detail controls select a peer multiple quartile and adjust float, with drop and net at the selected deposit and hourly rate.
- **Accounting**. The board ranks pre-token protocols and sets aside trading siblings inferred from shared name or slug roots. Each of the snapshot's records appears in the accounting, including trading protocols and records with a token but no positive market cap.
- **Farm plans**. Plans use the cheapest of the protocol's main chains. Auto capital targets twice the gas, fees and hands-on time at the assumed depositor share, up to $25K. Each row gives the break-even capital and stress loss. The cover shows every step of the farm with the best net per dollar if rewarded.
- **Page**: sortable and filterable board (search, family, scope, plan verdict, chain), a detail view per protocol, a radar chart of days without a token against airdrop yield. State lives in the URL hash.

The build and browser each fit the snapshot with `calibrate.js` and rank and plan the rows with `model.js`. The page compares each default row with its fingerprint from `board.json`.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
SNAPSHOT=path/to/snapshot.json node --test tools/model.test.cjs
tools/render.sh out path/to/snapshot.json
```

Open `out/dashboard/index.html` offline. The capture script uses Chromium by default and also accepts `FIREFOX=/path/to/firefox` with FFmpeg and `cjpeg`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
