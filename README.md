# token-launch-radar-2

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/mochiko28/token-launch-radar-2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks DeFi protocols for which the snapshot records no token. It compares four ways to combine listing age with a cap curve on TVL and seven-day growth clipped to ±30%. For the headline, each outer walk-forward and family holdout runs both types of inner split on its training data. It picks the shrink weight with the lowest pooled inner miss from 0.125, 0.25, 0.5, 0.75 and 1. It then picks the form with the lowest pooled inner miss among forms that beat the flat ratio on both inner tests, falling back to full token odds if none qualify. The chosen form is fit to the outer training data and scored on the held-out tokens. The flat baseline uses the median training cap-to-TVL ratio. Walk-forward orders snapshot observations by listing date.

Deployment uses the original outer candidate scores to choose the form. On this snapshot, the deployed value multiplies the growth-adjusted cap by `1 − 0.75 × (1 − token odds)` and the issuer factor. The export includes the fitted multiplier in `token_likeness_factor`. Farm plans use the conditional cap with the issuer factor and derive horizon-specific launch chances from the token odds curve. The rankings board shows each term’s median value miss with the term minus the miss without it, for date and family holdouts. TVL, seven-day growth and tokenless days are required inputs. The fitted TVL slope and shrink weight must lower miss on both splits. The two odds covariates must improve AUC and Brier on both. The Weibull shape can qualify through lower value miss on both, or an improvement in AUC or Brier on each split. The Calibration tab shows reference candidate scores and held-out range coverage. Check up to three ranking rows to compare their valuations and farm plans side by side.

## Run it

```sh
node main.ts --input /input/snapshot.json --output /output
```

The program uses the Node 22 standard library only. It writes `board.json`, `data.js`, `dossier.json` and the static dashboard (`dashboard/index.html`, `app.js`, `model.js`, `style.css`) into the output directory. `tools/render.sh <output dir> [snapshot]` builds it and captures the three screenshots.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
