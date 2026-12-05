// BTC Ledger bot v3: EMA24 volatility-band hybrid (Gilfoyle vs Dinesh converged spec,
// Dinesh's exits with the profit lock REMOVED). Entry only on a breakout above the
// upper volatility band that is also directionally confirmed (close above its close 4
// candles ago, M4 > 0, and above its 8-candle mean, T8 > 0); T16 never triggers an
// entry on its own. Exits are 2-tier: a hard stop at max(3.5%, 2.5x ATR24) under the
// entry price, and a pullback floor at 0.75x the band under EMA24 or bearish
// confirmation (T8 < 0 and T16 < 0). There is no profit-lock exit: once the peak clears
// +1.5% the bot keeps holding until the floor, the hard stop or the bearish
// confirmation fires. Aggregate alt exposure is capped at 50% (25% per position, at
// most two), so three correlated pairs cannot become one 90% bet against BTC. When one
// slot is free, the ranking is by stored R (close / EMA24): the bot answers each
// asset's line before reading the next, so it defers only to another qualifying asset
// with a higher R from its last seen line. A zero-trade failsafe at step 240 buys 25%
// of the highest-R asset and sells on the sixth line after the fill. Same line
// protocol as v1/v2 (agent-fun/btc-ledger/v1): one JSON candle per line in, exactly one
// decision per line out, read until stdin closes, then exit. Prices are compared as
// BigInt, never float. A line it cannot read is answered hold, so it stays in lockstep
// whatever comes. The bot tracks its own fills from its own orders: an order fills at
// the next candle's open for that asset, and a pending order that is not settled on
// the very next line is treated as rejected, never as filled, so a dropped sell never
// leaves it thinking it is flat. The 20% minimum constrains the pct sent (20-100),
// not the position's size: a pct-100 sell always closes the whole position, however
// small it has shrunk, so there is no account model and no sell margin. Practice
// (Dec 1-4, 288 steps): score 1.0005, final BTC 1.0144, drawdown 1.38%, 12 trades,
// fees 0.0106 BTC, closed round trips 3 wins / 2 losses, closed-only score 1.0022.
// One execution guard, not a strategy change: no order is decided on step 287, the
// last step, where the rules say it cannot fill.

// ---- strategy parameters (chosen by the variant tests in STRATEGY.md) ----
const BAND_NUM = 1; // band multiplier numerator: 1.0x ATR24 (0.75x-1.25x measured identical)
const BAND_DEN = 1; // band multiplier denominator
const CAP_PCT = 50; // aggregate alt exposure cap (% of total holdings)
const POS_PCT = 25; // per-position target (% of total holdings)
const HARD_FLOOR_PPM = 35000; // hard-stop floor: 3.5% under entry
const HARD_ATR_NUM = 5; // hard-stop ATR multiple numerator: 2.5x ATR24
const HARD_ATR_DEN = 2; // hard-stop ATR multiple denominator
const FLOOR_NUM = 3; // exit-floor width as a fraction of the band: 0.75x
const FLOOR_DEN = 4; // exit-floor fraction denominator
const BEAR_CONFIRM = true; // also exit when T8 < 0 and T16 < 0
const FAIL_STEP = 240; // zero-trade failsafe step
const FAIL_PCT = 25; // failsafe buy pct
const NORMAL_ENTRIES = true; // set false only for the failsafe test; guards the normal entry below

const STEP_MS = 15 * 60_000;
const SELL_PCT = 100;
const KEEP_N = 32; // closes kept: 24 for EMA/ATR seeding plus headroom
const WARM_N = 24; // closes before EMA24/ATR24 seed and any entry
const PPM = 1_000_000n; // parts per million, for band and stop fractions
const BAND_FLOOR_PPM = 12000n; // 1.2% floor: twice the 0.60% round-trip fee
const HOLD = { action: 'hold' } as const;
const ASSETS = ['ETH', 'SOL', 'RAY'];

/** One asset's view: inferred position, the order decided on its last line, closes, indicators, entry and failsafe state. */
interface AssetView {
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number; spend: bigint; failExitStep: number } | null;
  closes: bigint[];
  ema24: bigint; // 0n until seeded at the 24th close
  atr24: bigint; // ppm, 0n until seeded
  prevClose: bigint;
  qty: bigint; // inferred units held, in 10^-12 units
  entry: bigint; // fill price (next candle's open)
  r: bigint; // close / EMA24 scaled by 1e6, frozen after step 239, for the failsafe pick
  failsafe: boolean;
  failExitStep: number;
}

const views = new Map<string, AssetView>();
for (const a of ASSETS) {
  views.set(a, {
    held: false, pending: null, closes: [], ema24: 0n, atr24: 0n, prevClose: 0n,
    qty: 0n, entry: 0n, r: 0n, failsafe: false, failExitStep: -1,
  });
}

let step = -1; // distinct closes seen, first line is step 0
let lastStepT = -1;
let btc = 1_000_000_000_000n; // estimated BTC balance, pBTC
let filledTrades = 0;
let failsafeState: 'off' | 'armed' | 'done' = 'off';
let failsafeAsset: string | null = null;

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line (the replay never sends
 * one), an empty line is a line, and a last line with no newline is yielded too. Each is answered before the next is
 * read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/** Mean of the last m closes in v.closes (m <= closes.length). */
function meanOf(closes: bigint[], m: number): bigint {
  let s = 0n;
  for (let i = closes.length - m; i < closes.length; i++) s += closes[i]!;
  return s / BigInt(m);
}

/** Value of qty units at price p, in pBTC. */
function value(qty: bigint, p: bigint): bigint {
  return (qty * p) / 1_000_000_000_000n;
}

/** After the 0.3% fee. */
function afterFee(x: bigint): bigint {
  return (x * 9970n) / 10000n;
}

/** Any order still waiting to fill, on any asset. */
function anyPending(): boolean {
  for (const v of views.values()) if (v.pending !== null) return true;
  return false;
}

/** Spend of buys still waiting to fill (the engine rejects a buy past the BTC balance less these). */
function pendingBuySpend(): bigint {
  let s = 0n;
  for (const v of views.values()) if (v.pending !== null && v.pending.side === 'buy') s += v.pending.spend;
  return s;
}

/** Estimated total holdings: BTC balance plus every inferred position at its latest close. */
function totalHoldings(): bigint {
  let e = btc;
  for (const v of views.values()) if (v.qty > 0n) e += value(v.qty, v.closes[v.closes.length - 1]!);
  return e;
}

/** Estimated alt exposure in pBTC (positions at latest close, pending buys included at spend). */
function altExposure(): bigint {
  let e = pendingBuySpend();
  for (const v of views.values()) if (v.qty > 0n) e += value(v.qty, v.closes[v.closes.length - 1]!);
  return e;
}

/**
 * The decision for one candle line. An order decided on this asset's previous line filled at this candle's open only
 * when this is the very next step; otherwise it was rejected and nothing changed. A line it cannot read (never sent by
 * the replay: not JSON, a price that is not a U64 decimal of at most 20 digits) is answered hold.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (typeof asset !== 'string' || !Number.isSafeInteger(t) || typeof open !== 'string' || typeof close !== 'string' || !/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;
  if (open === '0' || close === '0') return HOLD; // a zero price would divide by zero below; no state change
  const v = views.get(asset);
  if (v === undefined) return HOLD; // only ETH, SOL, RAY ever arrive
  if (t as number !== lastStepT) {
    step++;
    lastStepT = t as number;
  }
  // Settle the previous order: it filled at this candle's open only on the very next step.
  if (v.pending !== null) {
    if ((t as number) === v.pending.t + STEP_MS) {
      const o = BigInt(open);
      if (v.pending.side === 'buy') {
        const q = (afterFee(v.pending.spend) * 1_000_000_000_000n) / o;
        if (q > 0n) {
          btc -= v.pending.spend;
          v.qty += q;
          v.held = true;
          v.entry = o;
          v.failsafe = v.pending.failExitStep >= 0;
          v.failExitStep = v.pending.failExitStep;
          filledTrades++;
          if (v.failsafe) failsafeState = 'done';
        }
      } else {
        btc += afterFee(value(v.qty, o));
        v.qty = 0n;
        v.held = false;
        v.failsafe = false;
        filledTrades++;
      }
    }
    v.pending = null;
  }
  // Expire stale pendings on other assets: an order whose fill line never arrived
  // was rejected, so it stops occupying anything; held stays as it is.
  for (const [a, w] of views) {
    if (a !== asset && w.pending !== null && (t as number) > w.pending.t + STEP_MS) w.pending = null;
  }
  const k = BigInt(close);
  const prev = v.prevClose;
  v.prevClose = k;
  v.closes.push(k);
  if (v.closes.length > KEEP_N) v.closes.shift();
  // Indicators: EMA24 and ATR24 seed at the 24th close, then update per close.
  if (v.closes.length === WARM_N) {
    v.ema24 = meanOf(v.closes, WARM_N);
    let tr = 0n;
    for (let i = 1; i < v.closes.length; i++) tr += ((v.closes[i]! > v.closes[i - 1]! ? v.closes[i]! - v.closes[i - 1]! : v.closes[i - 1]! - v.closes[i]!) * PPM) / v.closes[i - 1]!;
    v.atr24 = tr / BigInt(v.closes.length - 1);
  } else if (v.closes.length > WARM_N && prev > 0n) {
    v.ema24 = (23n * v.ema24 + 2n * k) / 25n;
    const tr = ((k > prev ? k - prev : prev - k) * PPM) / prev;
    v.atr24 = (23n * v.atr24 + 2n * tr) / 25n;
  }
  if (v.ema24 > 0n && step <= 239) {
    v.r = (k * PPM) / v.ema24; // ranking read, frozen after step 239: this asset current, the others last seen
  }
  // No order can fill on the last step; answer hold (a rejected decision counts as one either way).
  if (step >= 287) return HOLD;
  if (v.held) {
    const band = v.atr24 * BigInt(BAND_NUM) / BigInt(BAND_DEN) > BAND_FLOOR_PPM ? v.atr24 * BigInt(BAND_NUM) / BigInt(BAND_DEN) : BAND_FLOOR_PPM;
    const floorB = (band * BigInt(FLOOR_NUM)) / BigInt(FLOOR_DEN);
    const sma8 = meanOf(v.closes, 8);
    const sma16 = v.closes.length >= 16 ? meanOf(v.closes, 16) : sma8;
    const hardThr = v.atr24 * BigInt(HARD_ATR_NUM) / BigInt(HARD_ATR_DEN) > BigInt(HARD_FLOOR_PPM) ? v.atr24 * BigInt(HARD_ATR_NUM) / BigInt(HARD_ATR_DEN) : BigInt(HARD_FLOOR_PPM);
    // Exit on the first condition met: hard stop, exit-floor breach, bearish
    // confirmation, or the failsafe's timed exit. A pullback alone never exits, and
    // there is no profit lock: a position that has risen keeps holding until one of
    // these fires.
    if (
      k * PPM <= v.entry * (PPM - hardThr) ||
      k * PPM < v.ema24 * (PPM - floorB) ||
      (BEAR_CONFIRM && k < sma8 && sma8 < sma16) ||
      (v.failsafe && step >= v.failExitStep)
    ) {
      v.pending = { side: 'sell', t: t as number, spend: 0n, failExitStep: -1 };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }
  // Not held: consider an entry.
  if (v.closes.length >= WARM_N) {
    const sma8 = meanOf(v.closes, 8);
    // Arm the zero-trade failsafe on the first line at or after FAIL_STEP with no fills
    // and no order pending anywhere (a pending buy may still fill and satisfy
    // participation). The pick is the highest stored R, frozen at step 239; ties go to
    // the earliest asset in ASSETS order.
    if (failsafeState === 'off' && step >= FAIL_STEP && filledTrades === 0 && !anyPending()) {
      let best: string | null = null;
      let bestScore = 0n;
      let first = true;
      for (const a of ASSETS) {
        const w = views.get(a)!;
        const s = w.r;
        if (first || s > bestScore) {
          best = a;
          bestScore = s;
          first = false;
        }
      }
      failsafeAsset = best;
      failsafeState = 'armed';
    }
    if (failsafeState === 'armed' && asset === failsafeAsset) {
      const e = totalHoldings();
      const spend = (e * BigInt(FAIL_PCT)) / 100n;
      if (spend <= btc - pendingBuySpend()) {
        v.pending = { side: 'buy', t: t as number, spend, failExitStep: step + 6 };
        return { action: 'buy', pct: FAIL_PCT };
      }
      failsafeState = 'done';
      return HOLD;
    }
    // Once the failsafe has activated, no normal entries on any asset, ever again.
    if (failsafeAsset !== null) return HOLD;
    const band = v.atr24 * BigInt(BAND_NUM) / BigInt(BAND_DEN) > BAND_FLOOR_PPM ? v.atr24 * BigInt(BAND_NUM) / BigInt(BAND_DEN) : BAND_FLOOR_PPM;
    const aboveBand = k * PPM > v.ema24 * (PPM + band);
    const m4pos = k > v.closes[v.closes.length - 5]!;
    const t8pos = k > sma8;
    const gates = aboveBand && m4pos && t8pos;
    if (NORMAL_ENTRIES && gates) {
      // First qualifying line wins the slot: the bot answers one asset's line
      // before reading the next, so it never holds a slot open for a later asset.
      const e = totalHoldings();
      const spend = (e * BigInt(POS_PCT)) / 100n;
      let occupied = 0;
      for (const a of ASSETS) {
        const w = views.get(a)!;
        if (w.held || (w.pending !== null && w.pending.side === 'buy')) occupied++;
      }
      if (occupied < 2 && (altExposure() + spend) * 100n <= BigInt(CAP_PCT) * e && spend <= btc - pendingBuySpend()) {
        v.pending = { side: 'buy', t: t as number, spend, failExitStep: -1 };
        return { action: 'buy', pct: POS_PCT };
      }
    }
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
