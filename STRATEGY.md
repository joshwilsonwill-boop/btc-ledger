# BTC Ledger bot: strategy

## Version 2 (current): multi-timescale trend confirmation

Trade only ETH, SOL and RAY against BTC, and only when short, medium and long trend
agree. An entry needs all three: the close above its close 4 candles ago (short
momentum M4), the close above its 8-candle mean (medium trend T8), and the 8-candle
mean above its 24-candle mean (longer trend T16), plus the last two candles both
closed up. A dip under the 8-candle mean no longer sells on its own: while the longer
trend holds (8-mean above 24-mean) it is a pullback and the position is kept. The mean
exit fires only once the longer trend has failed, or the 6% trailing stop under the
peak since entry hits. Allocation is unchanged from v1 (30% of total holdings per
entry, sell everything on exit): this version is the signal change only, no allocation
or exit redesign. That discipline comes from ChatGPT's critique of v1 (Idea 1 first,
Ideas 2 and 3 held for v3 and v4).

Why it works: v1 confused short-term strength with a genuine trend, so it bought
relief bounces and paid 0.109 BTC in fees over 125 trades. Requiring agreement across
three horizons cuts false entries, and holding through pullbacks stops the mean exit
from whipsawing healthy trends. Practice: 25 trades, 0.025 BTC fees, final BTC 1.039,
worst drawdown 3.34%, score 1.0045.

## Version 1 (superseded)

Confirmed-trend follower on ETH, SOL and RAY. Bought 30% of total holdings when the
last two candles both closed up and the close sat above the 8-candle mean. Sold the
whole position when the close fell below the 8-candle mean (trend reversed) or 6%
under the highest close since entry (trailing stop). Practice: final BTC 0.921,
drawdown 9.6%, 125 trades, fees 0.109 BTC, score 0.8318. It lost less rather than won,
and its round trips were 10 wins against 51 losses, so the entry test was the problem,
not the sizing.

## How the variants were measured

A local replay harness (not part of the entry) ports the kit's LedgerEngine and
scoreOf exactly and replays the frozen practice window (Dec 1-4, 288 steps). It
reproduced v1's grade-local numbers exactly (score 0.8318, final 0.9206, drawdown
9.64%, 125 trades) and v2's (score 1.0045, final 1.0392, drawdown 3.34%, 25 trades)
before any pick was made. Every variant below was also run split-half (steps 0-143
and 144-287, fresh 1 BTC each) so a win on one stretch of the window cannot pass as
a robust pick. Score is final BTC times (1 minus worst drawdown), in BTC.

## Variant table (practice window, full 288 steps)

| Variant | Score | Final BTC | Drawdown | Trades | Fees (BTC) |
|---|---|---|---|---|---|
| v1, 8-candle mean | 0.8318 | 0.9206 | 9.64% | 125 | 0.109 |
| v1, 16-candle mean | 0.8617 | 0.9442 | 8.73% | 97 | 0.086 |
| v1, 24-candle mean | 0.8744 | 0.9624 | 9.14% | 85 | 0.076 |
| v1, 32-candle mean | 0.9123 | 0.9818 | 7.07% | 65 | 0.059 |
| v1, 48-candle mean | 0.9377 | 1.0013 | 6.36% | 55 | 0.051 |
| v1, 64-candle mean | 0.9706 | 1.0209 | 4.93% | 41 | 0.039 |
| v1 8-mean, buy 20% | 0.8847 | 0.9465 | 6.53% | 125 | 0.074 |
| v1 16-mean, buy 20% | 0.9059 | 0.9628 | 5.90% | 97 | 0.058 |
| MTS entry-only, L16 | 0.8506 | 0.9241 | 7.96% | 114 | 0.100 |
| MTS entry-only, L16 + 2-up | 0.9114 | 0.9572 | 4.78% | 71 | 0.063 |
| MTS entry-only, L24 + 2-up | 0.9153 | 0.9604 | 4.70% | 67 | 0.060 |
| MTS full Idea 1, L16 | 0.9806 | 1.0216 | 4.01% | 44 | 0.041 |
| MTS full Idea 1, L16 + 2-up | 0.9652 | 1.0113 | 4.56% | 39 | 0.035 |
| MTS full Idea 1, L20 | 0.9796 | 1.0255 | 4.48% | 38 | 0.035 |
| MTS full Idea 1, L20 + 2-up | 0.9801 | 1.0258 | 4.45% | 32 | 0.030 |
| MTS full Idea 1, L24 | 0.9940 | 1.0338 | 3.84% | 33 | 0.032 |
| **MTS full Idea 1, L24 + 2-up (v2)** | **1.0045** | **1.0392** | **3.34%** | **25** | **0.025** |
| v1 16-mean, chop filter 2% | 0.9959 | 1.0248 | 2.82% | 26 | 0.026 |
| v1 16-mean, entry margin 2% | 1.0093 | 1.0268 | 1.71% | 8 | 0.007 |
| v1 16-mean, trail-only exit | 1.0571 | 1.0814 | 2.25% | 3 | 0.006 |

## Why v2 is the pick, and what was rejected

The whole multi-timescale family scores 0.965 to 1.005 across L16, L20 and L24, with
and without the 2-up requirement, and every one of them wins both split halves
(L24 + 2-up: half1 0.9762, half2 1.0395; L16: 0.9585 and 1.0276). That is a plateau,
not a sharp peak, so L24 + 2-up is not tuned to one number. It also beats the best
plain-window variant (v1 64-mean, 0.9706) on the full window and on half1, ties it on
half2, and does it with fewer trades (25 vs 41) and lower fees (0.025 vs 0.039 BTC).
The trailing stop percentage was inert in every test (identical results for 4% to
10%): the mean exit always fires first, so it was left at 6% rather than tuned.

Rejected on purpose: the trail-only exit (1.0571) and the 2% entry margin (1.0093)
score higher on practice but trade 3 and 4 times respectively, which is buying and
holding into the end of a rising window, not a strategy, and would give it all back
if the final window falls. The chop filter (0.9959) is a fitted threshold with no
mechanism behind it. The buy-20% variants (up to 0.9059) change allocation, which is
v3 territory, not this version.

## What it does not do

- No balance tracking: the bot infers whether it holds an asset from its own orders and the
  next candle's timing, the same way the kit's momentum baseline does. A rejected buy is rare
  (at most three 30% positions) and only costs a logged rejection.
- No prediction of the final window: the parameters are the critique's own range (16 to 24
  closes) and the family scores well across it, so the bot is not tuned to one window.
- No randomness, so both runs of the entry give identical decisions.

## Verification (v2)

- Smoke: empty stdin exits 0; bad JSON and empty lines answered hold.
- grade-local --driver process --worktree: status finished, score 1004529441032 pBTC,
  final BTC 1039224213127 pBTC, worst drawdown 33385 millionths (3.34%), 25 trades
  (ETH 11, SOL 5, RAY 9), 0 of 864 decisions rejected, fees 24967934084 pBTC,
  L1 regrade reproduced byte for byte. Matches the local replay exactly.
- Note: grade-local without --worktree grades the committed v1 (score 0.8318); the
  uncommitted v2 files need --worktree until they are committed.
