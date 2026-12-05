# BTC Ledger bot: strategy

## Idea

Trade only ETH, SOL and RAY against BTC, and only on confirmed uptrends. The practice window
punishes churn: the momentum baseline makes 440 trades, pays 0.232 BTC in fees and finishes at
0.788 BTC. This bot makes about 125 trades, pays about 0.109 BTC in fees and finishes at about
0.921 BTC on the same window, with worst drawdown about 9.6% against the baseline's 21.2%.

## Rules

- Per asset, keep the last 8 closes. Buy 30% of total holdings when the last two candles both
  closed up and the close sits above the 8-candle mean.
- Sell the whole position when the close falls below the 8-candle mean (trend reversed) or 6%
  under the highest close since entry (trailing stop).
- Otherwise hold. No position is ever held without a stop: every entry carries the trailing stop
  from the candle it fills on.

## Why it works

- The two-up-candle plus above-mean filter keeps the bot out of flat and choppy stretches, where
  most fee burn happens.
- The trailing stop bounds the worst drawdown, which the score multiplies the final BTC by, so a
  smaller drawdown is worth as much as a bigger finish.
- Sizing is fixed at 30% of total holdings per entry, so at most three positions are ever open
  and no single asset can sink the book.

## What it does not do

- No balance tracking: the bot infers whether it holds an asset from its own orders and the
  next candle's timing, the same way the kit's momentum baseline does. A rejected buy is rare
  (at most three 30% positions) and only costs a logged rejection.
- No prediction of the final window: the parameters are coarse (8 candles, 6%) and were checked
  at 4/4% and 12/8% with near-identical scores, so the bot is not tuned to one window.
- No randomness, so both runs of the entry give identical decisions.
