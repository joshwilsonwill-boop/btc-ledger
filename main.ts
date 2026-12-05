// BTC Ledger bot v2: multi-timescale trend confirmation (ChatGPT Idea 1).
// Entry only on strong bullish: short momentum, medium trend and longer trend all agree
// (close above its close 4 candles ago, above its 8-candle mean, and the 8-candle mean above
// the 24-candle mean), plus the last two candles both closed up. A dip under the 8-candle
// mean no longer sells on its own: while the longer trend holds (8-mean above 24-mean) it is
// a pullback and the position is kept; the mean exit fires only once the longer trend has
// failed, or the 6% trailing stop under the peak since entry hits. Allocation unchanged
// (30% of total holdings per entry, sell everything on exit), so this version is the signal
// change only: no allocation or exit redesign. Fewer, better entries than v1, so the 0.3%
// fee bites less often: practice 25 trades and 0.025 BTC fees against v1's 125 and 0.109.
//
// Same line protocol as the baseline (agent-fun/btc-ledger/v1): one JSON candle per line in,
// exactly one decision per line out, read until stdin closes, then exit. Prices are compared
// as BigInt, never float. A line it cannot read is answered hold, so it stays in lockstep
// whatever comes.

const STEP_MS = 15 * 60_000;
const BUY_PCT = 30;
const SELL_PCT = 100;
const KEEP_N = 24; // closes kept: the long leg of the trend check
const MEAN_S = 8; // medium leg
const TRAIL_NUM = 94n; // sell when close * 100 < peak * 94, i.e. 6% under the peak since entry
const HOLD = { action: 'hold' } as const;

/** One asset's view: whether it holds some, the order decided on its last line, recent closes, and peak while held. */
interface AssetView {
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number } | null;
  closes: bigint[]; // last KEEP_N closes, oldest first
  ups: number; // consecutive candles that closed up, including this one
  peak: bigint; // highest close while held, 0n when not held
}

const views = new Map<string, AssetView>();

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
  let v = views.get(asset);
  if (v === undefined) views.set(asset, (v = { held: false, pending: null, closes: [], ups: 0, peak: 0n }));
  // Settle the previous order: it filled at this candle's open only on the very next step.
  if (v.pending !== null && (t as number) === v.pending.t + STEP_MS) {
    v.held = v.pending.side === 'buy';
    if (v.held) v.peak = BigInt(close);
  }
  v.pending = null;
  const o = BigInt(open);
  const k = BigInt(close);
  const up = k > o;
  v.closes.push(k);
  if (v.closes.length > KEEP_N) v.closes.shift();
  v.ups = up ? v.ups + 1 : 0;
  if (v.held) {
    if (k > v.peak) v.peak = k;
    const sma8 = meanOf(v.closes, MEAN_S);
    // Trailing stop, or the medium trend failed: close under SMA8 while SMA8 no longer sits above SMA24.
    // A close under SMA8 with SMA8 still above SMA24 is a pullback: hold.
    const meanHit = v.closes.length >= KEEP_N ? k < sma8 && sma8 <= meanOf(v.closes, KEEP_N) : k < sma8;
    if (k * 100n < v.peak * TRAIL_NUM || meanHit) {
      v.pending = { side: 'sell', t: t as number };
      return { action: 'sell', pct: SELL_PCT };
    }
  } else if (v.closes.length >= KEEP_N) {
    // Strong bullish: short momentum (close above its close 4 candles ago), medium trend (close above SMA8)
    // and longer trend (SMA8 above SMA24) all agree, plus the last two candles both closed up.
    const sma8 = meanOf(v.closes, MEAN_S);
    const sma24 = meanOf(v.closes, KEEP_N);
    if (k > v.closes[v.closes.length - 5]! && k > sma8 && sma8 > sma24 && v.ups >= 2) {
      v.pending = { side: 'buy', t: t as number };
      return { action: 'buy', pct: BUY_PCT };
    }
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
