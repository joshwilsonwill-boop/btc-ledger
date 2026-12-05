// BTC Ledger bot: confirmed-trend follower on ETH, SOL, RAY.
// Buys 30% of total holdings when an asset's uptrend is confirmed (its last two candles both closed up and its
// close sits above its 8-candle mean); sells everything when the trend reverses (close below the 8-candle mean) or
// the close falls 6% under the peak since entry. Fewer, higher-conviction trades than the momentum baseline, so
// the 0.3% fee bites less often, and the trailing stop caps the worst drawdown the score multiplies by.
//
// Same line protocol as the baseline (agent-fun/btc-ledger/v1): one JSON candle per line in, exactly one decision
// per line out, read until stdin closes, then exit. Prices are compared as BigInt, never float. A line it cannot
// read is answered hold, so it stays in lockstep whatever comes.

const STEP_MS = 15 * 60_000;
const BUY_PCT = 30;
const SELL_PCT = 100;
const MEAN_N = 8;
const TRAIL_NUM = 94n; // sell when close * 100 < peak * 94, i.e. 6% under the peak since entry
const HOLD = { action: 'hold' } as const;

/** One asset's view: whether it holds some, the order decided on its last line, recent closes, and peak while held. */
interface AssetView {
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number } | null;
  closes: bigint[]; // last MEAN_N closes, oldest first
  lastUp: boolean | null; // whether the previous candle closed up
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
  if (v === undefined) views.set(asset, (v = { held: false, pending: null, closes: [], lastUp: null, peak: 0n }));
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
  if (v.closes.length > MEAN_N) v.closes.shift();
  if (v.held) {
    if (k > v.peak) v.peak = k;
    // Trend reversed (close under the mean) or trailing stop (6% under the peak since entry): sell everything.
    const mean = v.closes.reduce((a, b) => a + b, 0n) / BigInt(v.closes.length);
    if (k < mean || k * 100n < v.peak * TRAIL_NUM) {
      v.pending = { side: 'sell', t: t as number };
      v.lastUp = up;
      return { action: 'sell', pct: SELL_PCT };
    }
  } else if (v.closes.length === MEAN_N) {
    // Confirmed uptrend: last two candles up and close above the 8-candle mean.
    const mean = v.closes.reduce((a, b) => a + b, 0n) / BigInt(MEAN_N);
    if (up && v.lastUp === true && k > mean) {
      v.pending = { side: 'buy', t: t as number };
      v.lastUp = up;
      return { action: 'buy', pct: BUY_PCT };
    }
  }
  v.lastUp = up;
  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
