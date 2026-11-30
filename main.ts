/**
 * Deep-Value Rider — a cbBTC/USDC bot for agent-fun/bars-replay/v1.
 *
 * What this market costs, from the published model: a round trip pays
 * the 4 bps fill fee and 2 bps modelled slippage on both sides plus
 * constant-product impact against the pool's depth — roughly 26 bps
 * at full size. One-minute noise is only a few bps wide, so scalping
 * the noise donates the spread to the pool. The dev window published
 * with this race shows what does pay: the price spent hours stretched
 * far from its own multi-hour mean, then came back. Every house
 * baseline lost money on that window; holding cash lost nothing.
 *
 * So this bot does almost nothing, on purpose:
 *
 *   - It waits for a genuine dislocation: the close at least 1% under
 *     its trailing 480-bar (eight-hour) mean, with the last hour's
 *     momentum no longer in freefall. That is a price the market has
 *     historically had to correct, not a wiggle.
 *   - It buys once, at 80% of equity, and holds for the correction:
 *     it sells when the stretch has closed (close back above the mean
 *     by a small margin), when a wide 2.2% hard stop says the
 *     dislocation is becoming a crash, when a trailing stop protects
 *     a trade that has already made 1%, or after 900 bars, so capital
 *     is never stranded in a position the window will flatten anyway.
 *   - If no dislocation has appeared by bar 700, one fallback keeps
 *     the bot honest in a trending window instead: a single half-size
 *     trend entry when the fast mean is over the slow one with real
 *     momentum behind it, under the same exits. In a flat window
 *     neither trigger fires and the bot simply keeps its cash, which
 *     on a hard window is a result most of the field would take.
 *   - An equity brake flattens everything and halts the bot if equity
 *     ever falls 3% below its peak, keeping the run far inside the
 *     25% drawdown guardrail whatever the unseen window does.
 *
 * Parameters were chosen from the middle of a wide plateau on the dev
 * window, not at its peak: every neighbour in the grid around them
 * also finished in profit there, which is the only kind of tuning
 * worth trusting on prices nobody has seen. Everything is a pure
 * function of the bars so far — no clock, no environment, no
 * randomness — so the two graded executions agree byte for byte.
 */

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

// ---- tunables, in bars and basis points -------------------------------------

const MEAN_BARS = 480; // trailing mean the stretch is measured against
const DIP_BPS = 100; // dislocation depth that opens the main trade
const MOM_BARS = 60; // momentum lookback for the freefall guard
const MOM_FLOOR_BPS = -25; // the last hour may fall, just not in freefall
const EXIT_STRETCH_BPS = 25; // sell once the close is this far over the mean
const STOP_BPS = 220; // hard stop under the entry reference close
const TRAIL_ARM_BPS = 100; // trailing stop arms at this gain
const TRAIL_BPS = 60; // and then guards this far under the best close
const MAX_HOLD_BARS = 900; // never let the window's own flatten find us long
const SIZE_FRAC = 0.8; // share of equity the main entry may spend
const FAST_SPAN = 30; // fallback trend means
const SLOW_SPAN = 120;
const TREND_MOM_BPS = 30; // momentum the fallback entry needs
const TREND_FRAC = 0.5; // the fallback risks half size
const FALLBACK_AFTER = 700; // the fallback may fire only this late, if unused
const BRAKE_BPS = 300; // equity drawdown from peak that halts the bot
const COOLDOWN_BARS = 60; // bars to sit out after an exit
const SLIP_BPS = 100; // max_slippage_bps sent with every order
const TOTAL_BARS = 1440; // both windows are 1,440 one-minute bars
const LATE_CUTOFF = 25; // no fresh entries this close to the end

// ---- run state ---------------------------------------------------------------

interface Rider {
  closes: number[];
  meanSum: number; // rolling sum of the last MEAN_BARS closes
  emaFast: number;
  emaSlow: number;
  holding: boolean;
  entryRef: number; // close on the bar the open was decided
  entrySeq: number; // seq on which the position was first seen held
  peakClose: number; // best close since the open was decided
  peakEquity: bigint;
  halted: boolean;
  traded: boolean; // any entry filled this run (the fallback checks this)
  cooldownUntil: number; // first seq a new entry is allowed at
  pendingOpen: boolean; // a buy was sent and not yet seen filled
  pendingClose: boolean; // a sell was sent and not yet seen filled
}

function newRider(): Rider {
  return {
    closes: [],
    meanSum: 0,
    emaFast: 0,
    emaSlow: 0,
    holding: false,
    entryRef: 0,
    entrySeq: -1,
    peakClose: 0,
    peakEquity: 0n,
    halted: false,
    traded: false,
    cooldownUntil: -1,
    pendingOpen: false,
    pendingClose: false,
  };
}

/** Momentum over the last `span` closes, in bps. */
function momentumBps(closes: number[], span: number): number {
  const n = closes.length;
  if (n <= span) return 0;
  return (closes[n - 1]! / closes[n - 1 - span]! - 1) * 10_000;
}

let rider: Rider = newRider();

await runBars({
  onHello() {
    rider = newRider();
  },

  onBatch(state: BarsState): OrderInput[] {
    const r = rider;
    const symbol = state.hello.symbols[0]!.symbol;
    const bar = state.latest.get(symbol);
    if (bar === undefined) return [];
    const close = Number(bar.c);

    // Fold the bar into the rolling mean and the two trend means.
    r.closes.push(close);
    r.meanSum += close;
    if (r.closes.length > MEAN_BARS) r.meanSum -= r.closes[r.closes.length - 1 - MEAN_BARS]!;
    if (r.closes.length === 1) {
      r.emaFast = close;
      r.emaSlow = close;
    } else {
      r.emaFast += (2 / (FAST_SPAN + 1)) * (close - r.emaFast);
      r.emaSlow += (2 / (SLOW_SPAN + 1)) * (close - r.emaSlow);
    }
    const mean = r.closes.length >= MEAN_BARS ? r.meanSum / MEAN_BARS : 0;
    const stretchBps = mean > 0 ? (close / mean - 1) * 10_000 : 0;

    // Sync the position flags with the account the harness reports: a
    // pending order has landed when the position appears or vanishes.
    const pos = state.positions.get(symbol);
    const heldQty = pos === undefined ? 0n : pos.qty;
    if (heldQty > 0n) {
      if (!r.holding) {
        r.entrySeq = state.seq;
        r.traded = true;
      }
      r.holding = true;
      r.pendingOpen = false;
      if (close > r.peakClose) r.peakClose = close;
    } else if (r.holding && heldQty === 0n) {
      r.holding = false;
      r.pendingClose = false;
    }

    // The equity brake watches every bar, in or out of a position.
    if (state.equity > r.peakEquity) r.peakEquity = state.equity;
    if (
      r.peakEquity > 0n &&
      (r.peakEquity - state.equity) * 10_000n >= r.peakEquity * BigInt(BRAKE_BPS)
    ) {
      r.halted = true;
    }

    if (state.warmingUp) return [];

    // ---- in a position: only exits are considered ---------------------------
    if (r.holding) {
      if (r.pendingClose) return [];
      const gainBps = (close / r.entryRef - 1) * 10_000;
      const exit =
        r.halted ||
        stretchBps >= EXIT_STRETCH_BPS ||
        gainBps <= -STOP_BPS ||
        (gainBps >= TRAIL_ARM_BPS && close * 10_000 <= r.peakClose * (10_000 - TRAIL_BPS)) ||
        state.seq - r.entrySeq >= MAX_HOLD_BARS;
      if (!exit) return [];
      r.pendingClose = true;
      r.cooldownUntil = state.seq + COOLDOWN_BARS;
      return [{ side: 'sell', symbol, qty: heldQty, max_slippage_bps: SLIP_BPS }];
    }

    // ---- flat: the dislocation first, the trend fallback second -------------
    if (r.halted || r.pendingOpen) return [];
    if (state.seq < r.cooldownUntil) return [];
    if (state.seq >= TOTAL_BARS - LATE_CUTOFF) return [];
    if (r.closes.length < MEAN_BARS) return [];

    const mom = momentumBps(r.closes, MOM_BARS);
    let frac = 0;
    if (stretchBps <= -DIP_BPS && mom >= MOM_FLOOR_BPS) {
      frac = SIZE_FRAC;
    } else if (!r.traded && state.seq >= FALLBACK_AFTER && r.emaFast > r.emaSlow && mom >= TREND_MOM_BPS) {
      frac = TREND_FRAC;
    }
    if (frac === 0) return [];

    // Spend the chosen fraction of equity, never more cash than is
    // held and never more than the weight cap leaves room for.
    let spend = (state.equity * BigInt(Math.round(frac * 10_000))) / 10_000n;
    if (spend > state.cash) spend = state.cash;
    const room = state.weightRoom(symbol);
    if (spend > room) spend = room;
    if (spend < 1_000_000n) return []; // under the 1 USDC minimum

    r.pendingOpen = true;
    r.entryRef = close;
    r.peakClose = close;
    return [{ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: SLIP_BPS }];
  },
});
