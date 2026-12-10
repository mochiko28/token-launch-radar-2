# token-launch-radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks DeFi protocols that record no token by what their token would be worth if their record stayed as it is, and gives each one a farm plan with a dollar cost and a time for every step.

- **Coverage**. The sealed snapshot contributes 235 ranked protocols, including all 40 watchlist entries. The value model page accounts for all 758 records.
- **Value model** (`dashboard/model.js`). Implied value multiplies estimated market cap at launch by the token-record score. The size curve uses trading peers and TVL carried forward at its 7-day change. The score uses TVL, growth, family, and time tracked.
- **Farm plans**. Auto sizing finds the first $500 capital increment where the modeled drop pays twice the plan's costs, including time. The cover ranks five eligible plans by their net payout if rewarded and shows a costed walkthrough of the leader. To qualify for the cover, capital must fit within $25,000, the drop must fit within invested capital, and the score-weighted drop must cover cash fees. Every row gives the net payout if rewarded, break-even reward, loss with no reward, and protocol-specific stop thresholds.
- **Capital allocator**. The starting budget is the total capital of the five featured plans, with time valued at the model's $25/h. Enter your own budget and rate to split it across those farms by estimated net EV. The allocator considers one ticket per farm in $250 increments through $25,000 including fees. The token-record score stands in for the chance of a drop.

`main.ts` writes the ranked board to `board.json` and embeds the same rows as a script for offline use. The board supports search, sorting, filters, protocol comparisons and CSV export.

## Run it

```sh
node main.ts --input path/to/snapshot.json --output out
node --test --test-isolation=none
bash tools/render.sh out path/to/snapshot.json
```

Open `out/dashboard/index.html` directly in a browser. The screenshot pipeline uses Chromium or Firefox, FFmpeg and cjpeg.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
