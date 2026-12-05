# BTC Ledger bot: strategy

## Version 3 (current, shipped): EMA24 volatility-band hybrid, no profit lock

Trade only ETH, SOL and RAY against BTC. Per asset, keep an EMA24 baseline and a
24-candle ATR. Entry needs all of: the close above EMA24 x (1 + band), where band is
max(1.2%, 1.0x ATR24); short momentum M4 > 0 (close above its close 4 candles ago);
medium trend T8 > 0 (close above its 8-candle mean). T16 never triggers an entry on
its own. The first qualifying line wins the slot: the bot answers each asset's line
before reading the next, so it never holds a slot open for a later asset. Position
25% of total holdings, at most two positions, aggregate alt exposure capped at 50%,
so three correlated pairs cannot become one 90% bet against BTC. Exits are 2-tier,
first trigger wins, sell 100%: hard stop at max(3.5%, 2.5x ATR24) under the entry
price; pullback floor at 0.75x the band under EMA24, or bearish confirmation (T8 < 0
and T16 < 0). There is no profit-lock exit: a position that has risen keeps holding
until the floor, the hard stop or the bearish confirmation fires. A zero-trade
failsafe at step 240 buys 25% of the highest-R asset (R = close / EMA24, frozen at
step 239; ties go ETH, then SOL, then RAY) and sells on the sixth line after the
fill; after that sale it makes no more buys, and no normal entries happen once the
failsafe has activated. No order is decided on step 287, the last step, where the
rules say it cannot fill.

Order rules, verified against RULES.txt and the engine (ledger.ts): the 20% minimum
constrains the pct sent (20-100), not the size of a position. A sell asking for more
than the position holds sells the whole position, so sell 100 always closes it,
however small it has shrunk; a sell is rejected only as no_position or zero_qty.
A buy spends floor(E x pct / 100) and is rejected when that exceeds the BTC balance
less pending buys; a buy's spend never comes from the proceeds of a sell still
waiting to fill. There is no account model and no sell margin: the bot infers fills
from timing alone (an order fills at the next candle's open for that asset, and a
pending order not settled on the very next line is treated as rejected, never as
filled, so a dropped sell never leaves it thinking it is flat), and every sell is
sell 100.

Measured results (practice window Dec 1-4, 288 steps, fresh 1 BTC each run):

| Run | Score | Final BTC | Drawdown | Trades | Fees (BTC) | Closed RT | Closed-only | Rejected |
|---|---|---|---|---|---|---|---|---|
| Full | 1.0005 | 1.0144 | 1.38% | 12 | 0.0106 | 3W/2L | 1.0022 | 0 |
| Half 1 (steps 0-143) | 0.9893 | 0.9956 | 0.63% | 4 | 0.0030 | 1W/1L | 0.9893 | 0 |
| Half 2 (steps 144-287) | 1.0097 | 1.0238 | 1.38% | 6 | 0.0062 | 2W/0L | 1.0115 | 0 |

Release gate (Claude's rev2 brief, applied once, no tuning): G1 full >= 0.997
(1.0005 pass); G2 closed-only >= 0.997 (1.0022 pass); G3 full minus closed-only
<= 0.010 (-0.0017 pass); G4 at least 5 closed round trips (5 pass); G5 halves each
>= 0.975 (0.9893 / 1.0097 pass); G6 0 rejected on all runs and two identical full
runs (0 rejected, two full replays byte-identical, grade-local L1 regrade reproduced
byte for byte: pass). All six pass, so this version ships.

Why it works: v1 bought relief bounces and bled 0.109 BTC in fees; v2 fixed the
entry but its score rested on positions still open at the end of a rising window
(closed round trips 1 win / 10 losses, closed-only score 0.9342). The band entry
refuses trades that cannot clear twice the round-trip fee, the exits take small
losses instead of riding them back through the channel, and the 50% cap cuts the
synchronous BTC-spike drawdown. The score is earned by closed trades, not by where
the clock stops: closed-only 1.0022 against a headline 1.0005, with nothing material
open at the window end (open unrealized -0.0018 BTC).

## Why this pick, and what was rejected

Revision (Claude's builder brief rev2, Dec 5): the with-lock pick below (0.9944)
was superseded before submission. Claude conceded its Branch A sell-minimum model
was wrong (the 20% minimum limits the pct sent, not the position's size, so sell
100 always closes it; no account model), disqualified its own lower-band spec
(1.0137 headline but 0W/2L closed, closed-only 0.9768), and called the no-profit-
lock variant the ship candidate under a new six-part gate. The revision removed
the lock, conformed the code to the brief's order-of-work, failsafe and edge-case
sections, and passed all six gate checks (see the table above), so the no-lock
version ships and the with-lock pick stays superseded. The revision also settled
two brief-vs-code differences in the code's favour, as the brief itself directs:
EMA24 seeds as the mean of the first 24 closes (the brief's first-line seed would
have moved the numbers), and the failsafe ranking was switched from M4+T8 to
highest stored R with R frozen at step 239 (the failsafe never fires in the real
runs, so the headline numbers are unchanged either way). The normal-entry deferral
to a higher-R qualifying asset was removed per the brief (first qualifying line
wins); the numbers are identical with and without it on practice, so it never
fired in this window.

The 32-variant debate factorial collapsed: band multiplier 1.0x vs 1.5x, extra gates
on/off, failsafe step 230 vs 240 all gave identical results on practice. Only the cap
(50/60) and the exit tier (Gilfoyle 2-tier / Dinesh 3-tier) moved anything. The ATR
multiplier never matters because the 1.2% floor dominates it; the extra gates never
bind once price is already 1.2% above EMA24; the failsafe never fires because trades
happen long before step 230.

Claude's cut-down spec (flat 1.2% band, M4 only, lower-band-only exits, same cap and
failsafe) scored 1.0137 full, 0.9831 / 1.0251 halves, 0 rejected, which passes its own
release gate (full >= 0.997, halves >= 0.975). It was NOT picked: its closed round
trips are 0 wins / 2 losses, closed-only score 0.9768, open unrealized 0.0375 BTC.
Its edge is positions still open at the window end, the same disease as v2, and the
Gilfoyle-exit debate variant is the same bot by another name (1.0113, 0W/2L,
closed-only 0.9766). A headline above 1.0 built on unclosed positions is not a win.

The v2 signal with the exposure cut (v2c: pct 25, two-position cap, same failsafe)
scored 0.9857 full, 0.9797 / 1.0178 halves, closed round trips 1 win / 10 losses,
closed-only 0.9436. Cutting exposure cost headline score on this rising window but
kept the same losing closed-trade record, so the v2 signal itself is the problem, not
the sizing.

No-profit-lock (the 3-tier exits with the lock never arming) scored 1.0005 with 12
trades and closed-only 1.0022, better than the pick on practice. It was not picked:
the advantage is monotone in how late the lock arms (arm +1.0% 0.9933, +1.5% 0.9944,
+3.0% 0.9982, never 1.0005), which is a rising window rewarding holding, not a
plateau, and it removes the one exit that protects accumulated gains if the final
window falls. Both debate parties and Claude's synthetic tests agree the 3-tier exits
protect better in falls (Claude: 0.960 vs 0.953). The lock costs 0.006 of practice
score as insurance for the unseen window; the pick keeps it at Dinesh's settings.

## How the variants were measured

A local replay harness (not part of the entry) ports the kit's LedgerEngine and
scoreOf exactly and replays the frozen practice window (Dec 1-4, 288 steps). It
reproduced v1's grade-local numbers exactly (score 0.8318, final 0.9206, drawdown
9.64%, 125 trades) and v2's (score 1.0045, final 1.0392, drawdown 3.34%, 25 trades)
before any pick was made. Every variant below was also run split-half (steps 0-143
and 144-287, fresh 1 BTC each) so a win on one stretch of the window cannot pass as
a robust pick. The harness also reports closed round-trip win/loss and a closed-only
score (positions liquidated at cost), so a score built on open positions cannot pass
as an edge. Score is final BTC times (1 minus worst drawdown), in BTC.

## Variant table (practice window, full 288 steps)

| Variant | Score | Final BTC | Drawdown | Trades | Fees (BTC) | Closed RT | Closed-only |
|---|---|---|---|---|---|---|---|
| v1, 8-candle mean | 0.8318 | 0.9206 | 9.64% | 125 | 0.109 | 10W/51L | 0.8318 |
| v2, MTS L24 + 2-up | 1.0045 | 1.0392 | 3.34% | 25 | 0.025 | 1W/10L | 0.9342 |
| v2c: v2 signal, pct 25, 2-pos cap, failsafe | 0.9857 | 1.0150 | 2.89% | 24 | 0.019 | 1W/10L | 0.9436 |
| Debate, Gilfoyle 2-tier exits, cap 50 | 1.0113 | 1.0226 | 1.11% | 6 | 0.006 | 0W/2L | 0.9766 |
| Debate, Gilfoyle 2-tier exits, cap 60 | 1.0134 | 1.0271 | 1.33% | 6 | 0.007 | 0W/2L | 0.9720 |
| Debate, Dinesh 3-tier exits, cap 60 | 0.9933 | 1.0076 | 1.42% | 17 | 0.016 | 5W/3L | 0.9938 |
| **Debate, Dinesh 3-tier exits, cap 50 (v3)** | **0.9944** | **1.0064** | **1.19%** | **17** | **0.014** | **5W/3L** | **0.9949** |
| Claude spec (flat band, M4 only, band exits) | 1.0137 | 1.0249 | 1.09% | 6 | 0.006 | 0W/2L | 0.9768 |

One knob at a time around the v3 pick (all else held):

| Change | Score | Trades | Closed RT | Closed-only |
|---|---|---|---|---|
| lock arm +1.0% | 0.9933 | 21 | 5W/5L | 0.9937 |
| lock arm +3.0% | 0.9982 | 15 | 5W/2L | 0.9987 |
| no profit lock (never arms) | 1.0005 | 12 | 3W/2L | 1.0022 |
| profit-lock giveback 0.4% | 0.9911 | 19 | 5W/4L | 0.9916 |
| profit-lock giveback 1.0% | 0.9944 | 17 | 5W/3L | 0.9949 |
| profit-lock giveback 1.2% | 0.9954 | 17 | 4W/4L | 0.9958 |
| profit-lock giveback 1.4% | 0.9956 | 15 | 5W/2L | 0.9961 |
| profit-lock giveback 1.6% | 0.9967 | 11 | 3W/2L | 0.9972 |
| profit-lock giveback 2.5% (= no lock) | 1.0005 | 12 | 3W/2L | 1.0022 |
| no bear confirmation | 0.9905 | 16 | 5W/2L | 0.9914 |
| exit floor 0.5x band | 0.9934 | 17 | 5W/3L | 0.9939 |
| exit floor 1.0x band | 0.9944 | 17 | 5W/3L | 0.9949 |
| hard-stop floor 2.5% | 0.9944 | 17 | 5W/3L | 0.9949 |
| band 0.75x / 1.25x ATR | 0.9944 | 17 | 5W/3L | 0.9949 |

The hard stop never fires on practice at any setting from 2.5% to 4.5% (it is
catastrophe insurance, not a tuned parameter), and the band multiplier is inert
because the 1.2% floor dominates it. The profit lock is the only exit knob that
moves the score, and it moves it monotonically toward never locking on this rising
window, which is why the pick keeps Dinesh's settings rather than chasing the slope.

## Two checks Claude's critique forced

- Ranking: the debate's ranking assumed all three assets could be compared at once,
  but the bot answers each asset's line before reading the next. The shipped ranking
  is per-asset bookkeeping only: stored R (close / EMA24) from each asset's last seen
  line, and a deferral only to another qualifying asset with a higher R when one slot
  is free. The first version of this (defer to any asset with a higher R, qualifying
  or not) cost 0.0126 of score (0.9944 to 0.9818) by holding slots for assets that
  never qualified; the corrected version restores 0.9944 exactly.
- Sells and the 20% minimum: RULES.txt says a sell asking for more than the position
  holds sells the whole position, and a position that has shrunk under 20% of holdings
  can always be closed, so the 20% minimum constrains the pct value (20-100), not the
  position's size, and a pct-100 sell always closes. The pending-state handling was
  still fixed to the strict rule: a sell changes held/qty only when the next line for
  that asset arrives on the very next step (a confirmed fill); a dropped pending order
  leaves the bot still holding, and it retries the exit on the next line.

## Failsafe test

With normal entries forced off (`NORMAL_ENTRIES = false`), the bot makes exactly 2
trades on practice: one failsafe buy (RAY, highest stored R at step 239) at step
240 and one sell at step 246, 1 win / 0 losses, score 1.0047, drawdown 0.05%, fees
0.0012 BTC, 0 rejected. The failsafe path (arm, pick, buy, fill, timed exit, no
more buys) works end to end. The previous build's 1.0038 for this test was measured
with FAIL_PCT 20 (the template default); the shipped pct 25 scores 1.0047, and
with pct 20 the current code reproduces 1.0038 exactly. It never fires in the real
runs because fills happen long before step 240, so the step (230 vs 240) and pct
(20 vs 22 vs 25) are untestable on practice; the shipped values are step 240,
pct 25, Claude's call (a 20% buy is worth under 20% after the fee, and 25% leaves
room either way). All 43 fixtures in the replay harness pass, covering the entry
and exit boundaries, EMA recomputed independently, slots and pending-order
expiry, gap handling after buys and sells, the failsafe lifecycle (retry, R
ranking, step-239 pending block, exit during the hold), the sub-20% sell-100
close, the absence of a profit lock, and bad input lines with a clean exit.

## Version 2 (superseded): multi-timescale trend confirmation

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

## How the variants were measured (v2 history)

A local replay harness (not part of the entry) ports the kit's LedgerEngine and
scoreOf exactly and replays the frozen practice window (Dec 1-4, 288 steps). It
reproduced v1's grade-local numbers exactly (score 0.8318, final 0.9206, drawdown
9.64%, 125 trades) and v2's (score 1.0045, final 1.0392, drawdown 3.34%, 25 trades)
before any pick was made. Every variant below was also run split-half (steps 0-143
and 144-287, fresh 1 BTC each) so a win on one stretch of the window cannot pass as
a robust pick. Score is final BTC times (1 minus worst drawdown), in BTC.

## Variant table (v2 history, practice window, full 288 steps)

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

## Why v2 is the pick, and what was rejected (v2 history)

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

## Verification (v3 revision: no profit lock, shipped)

- Smoke: empty stdin exits 0; bad JSON and empty lines answered hold.
- Local replay (kit LedgerEngine, exact port): score 1.0005, final BTC 1.0144, worst
  drawdown 1.38%, 12 trades, fees 0.0106 BTC, closed round trips 3 wins / 2 losses,
  open unrealized -0.0018 BTC, closed-only score 1.0022, 0 rejected on the full
  window. Halves 0.9893 / 1.0097. Two full replays byte-identical.
- Fixtures: 43 pass, 0 fail (replay harness fixtures.mjs), including the
  full-window failsafe test (exactly 2 trades, buy RAY at step 240, sell at 246,
  0 rejected).
- grade-local --driver process --worktree: status finished, score 1000456834722
  pBTC, final BTC 1014432635524 pBTC, worst drawdown 13776 millionths (1.38%),
  12 trades (ETH 2, SOL 3, RAY 7), 0 of 864 decisions rejected, fees 10570031587
  pBTC, L1 regrade reproduced byte for byte. Matches the local replay exactly.

## Verification (v3 with profit lock, superseded)

- Smoke: empty stdin exits 0; bad JSON and empty lines answered hold.
- Local replay (kit LedgerEngine, exact port): score 0.9944, final BTC 1.0064, worst
  drawdown 1.19%, 17 trades, fees 0.0135 BTC, closed round trips 5 wins / 3 losses,
  open unrealized -0.0005 BTC, 0 rejected on the full window. Halves 0.9900 / 1.0028.
- Failsafe forced test (normal entries off): exactly 2 trades, 1 win / 0 losses,
  score 1.0038, drawdown 0.05%, 0 rejected.
- grade-local --driver process (commit c40dbab): status finished, score 994409295259
  pBTC, final BTC 1006367545855 pBTC, worst drawdown 11882 millionths (1.19%),
  17 trades (ETH 6, SOL 5, RAY 6), 0 of 864 decisions rejected, fees 13537656299
  pBTC, L1 regrade reproduced byte for byte. Matches the local replay exactly. For
  comparison: v1 grade-local 0.8318 (125 trades), v2 grade-local 1.0045 (25 trades).
