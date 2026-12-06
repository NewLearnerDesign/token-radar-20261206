# Token Launch Radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/NewLearnerDesign/token-radar-20261206/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/NewLearnerDesign/token-radar-20261206/reward.svg)](https://make.fun/bounty/token-radar-01)

make.fun bounty: https://make.fun/bounty/token-radar-01 — deadline Monday 14 December 2026, 10:00 UTC (17:00 WIB).

Prize: $1,325 total, 10 places paid (1st $1,000).

## What it is

A radar that ranks 198 pre-token protocols by implied value, fitted from the snapshot itself — DefiLlama protocols as of 2026-11-14, frozen by the house. 758 protocols accounted for: 198 ranked, 144 pre-token excluded with a stated reason each, 416 already tokened.

## How the program works

`main.ts` (Node 22, stdlib only, no network) reads `/input/snapshot.json` and writes `/output/board.json`, `/output/data.js`, copies `dashboard/` and `screenshots/`, and builds `/output/dossier.json` with the house `vendor/makefun-board.ts`.

The model, all fitted at run time from the snapshot:

- **Implied value** — log-log comps curve, `log(mcap) = 5.614 + 0.583 · log(TVL)`, fitted on 121 tokened protocols with a recorded market cap, trimmed at mcap/TVL ≤ 10 (7 dropped for absurd ratios, 16 with mcap ≤ 0 — 15 zero, 1 negative). R² 0.297; 5-fold CV median |log error| 1.17; leave-one-category-out 1.11.
- **Launch odds** — 50/50 blend of the age-cohort token rate (26% under 180 days → 79% over 3 years) and the category token rate (Lending 79%, Risk Curators 13%), small categories shrunk to the global rate. Protocols with no listed date get the global rate, not the unknown-cohort rate — missing data is not a signal of old age.
- **Expected value** = implied × odds. Board rank is by implied value; the farm verdict is driven by expected value.
- **Growth is NOT a value multiplier.** Its correlation with the log multiple is −0.15, so `change_7d` is only a momentum flag.
- **Farm verdicts** (farm / thin / skip) are computed at P10, the low end of the 80% conformal interval, assuming a 5% airdrop pool shared pro-rata by TVL. Yield, points, gas history, tokenomics and sybil rules are not in the snapshot and are listed as unknown, not invented.
- **Validation reported, not claimed:** 5-fold CV, leave-one-category-out, split-half odds calibration, and a sensitivity check (implied top 3 stable under slope ±0.05; EV top 3 swaps #3 under raw vs shrunk odds — reported in the integrity strip).

The dashboard (`dashboard/index.html`, no network) shows the board with sort/filter/search, a per-protocol detail view with farm plan and a sensitivity table, an integrity strip that recomputes the checks in the browser, a head-to-head comparison of any two protocols, a portfolio planner (expected value per hour), and the full audit of all 758 protocols.

Run locally:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input-snapshot.json
```

Run it twice and both runs write identical bytes.

## Entry

- Owner: NewLearnerDesign
- Repo: token-radar-20261206
- Run: `node main.ts`
- Licence: MIT
