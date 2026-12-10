# token-launch-radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks DeFi protocols that record no token by what their token would be worth if their record stayed as it is, and gives each one a farm plan with a dollar cost and a time for every step.

- **Coverage**. The sealed snapshot contributes 235 ranked protocols, including all 40 watchlist entries. The value model page accounts for all 758 records.
- **Value model** (`dashboard/model.js`). Implied value multiplies estimated market cap at launch by the token-record score. The size curve uses trading peers and TVL carried forward at its 7-day change. The score uses TVL, growth, family, and time tracked.
- **Farm plans**. The cover shows the allocator's top picks by net EV and a costed walkthrough of its first pick. Every row gives the net payout if rewarded, the reward needed to break even, the loss with no reward, and a stop threshold based on that protocol's TVL and modeled fees. Detail views include the deposit, costs and time for each step.
- **Capital allocator**. Enter available capital and your hourly rate. The allocator maximizes estimated net EV across the 12 farms with the highest EV at the largest available ticket. It considers one ticket per farm, in $250 increments through $25,000 including fees. The token-record score stands in for the chance of a drop.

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
