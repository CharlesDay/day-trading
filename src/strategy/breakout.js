// One instance per instrument. Prime with completed overnight candles, then
// evaluate completed regular-session candles with close().
export class Breakout {
  constructor({
    ma = 16,
    lookback = 8,
    efficiency = 20,
    threshold = 0.4,
    noiseSessions = 14,
    band = 1,
    atrPeriod = 14,
    entryStartSlot = 1,
    entryEndSlot = 65,
    anchor = "gap",
  } = {}) {
    if (
      ![ma, lookback, efficiency, noiseSessions, atrPeriod].every(
        (n) => Number.isInteger(n) && n > 0 && n <= 1000,
      ) ||
      ![entryStartSlot, entryEndSlot].every(
        (n) => Number.isInteger(n) && n >= 0 && n < 78,
      ) ||
      entryStartSlot > entryEndSlot ||
      !(threshold >= 0 && threshold <= 1 && band >= 0) ||
      !["gap", "open"].includes(anchor)
    )
      throw Error("Invalid parameters");
    Object.assign(this, {
      ma,
      lookback,
      efficiency,
      threshold,
      noiseSessions,
      band,
      atrPeriod,
      entryStartSlot,
      entryEndSlot,
      anchor,
    });
    this.history = [];
    this.moves = new Float64Array(78 * noiseSessions);
    this.sums = new Float64Array(78);
    this.sessions = 0;
    this.atr = 0;
    this.count = 0;
  }
  #updateIndicators({ high, low, close }) {
    const h = this.history,
      prev = h.at(-1)?.close;
    const tr = Math.max(
      high - low,
      Math.abs(high - (prev ?? close)),
      Math.abs(low - (prev ?? close)),
    );
    this.atr += (tr - this.atr) / Math.min(++this.count, this.atrPeriod);
  }
  #remember(bar) {
    const h = this.history;
    if (h.length >= Math.max(this.efficiency, this.ma, this.lookback))
      h.shift();
    h.push(bar);
  }
  prime({ high, low, close }) {
    this.#updateIndicators({ high, low, close });
    this.#remember({ high, low, close });
  }
  close({ slot, open, high, low, close }) {
    const h = this.history;
    if (slot === 0) {
      this.base = open;
      this.upper =
        this.anchor === "gap" ? Math.max(open, this.priorClose ?? open) : open;
      this.lower =
        this.anchor === "gap" ? Math.min(open, this.priorClose ?? open) : open;
      this.sessions++;
    }
    const sigma = this.sums[slot] / this.noiseSessions,
      i = ((this.sessions - 1) % this.noiseSessions) * 78 + slot;
    const move = Math.abs(close / this.base - 1);
    this.sums[slot] += move - this.moves[i];
    this.moves[i] = move;
    this.#updateIndicators({ high, low, close });
    let direction = 0;
    const n = h.length;
    if (
      this.sessions > this.noiseSessions &&
      slot >= this.entryStartSlot &&
      slot <= this.entryEndSlot &&
      this.atr > 0 &&
      n >= Math.max(this.efficiency, this.ma, this.lookback)
    ) {
      // SMA slope has the sign of close minus the outgoing sample.
      const side = Math.sign(close - h[n - this.ma].close);
      if (
        side &&
        (side > 0
          ? close > this.upper * (1 + this.band * sigma)
          : close < this.lower * (1 - this.band * sigma))
      ) {
        direction = side;
        for (let j = 1; j <= this.lookback; j++) {
          const b = h[n - j];
          if (side > 0 ? close <= b.high : close >= b.low) {
            direction = 0;
            break;
          }
        }
        if (direction) {
          let sum = close;
          for (let j = 1; j < this.ma; j++) sum += h[n - j].close;
          if (side * (close - sum / this.ma) <= 0) direction = 0;
        }
        if (direction) {
          let path = 0,
            last = close;
          for (let j = 1; j <= this.efficiency; j++) {
            const c = h[n - j].close;
            path += Math.abs(last - c);
            last = c;
          }
          if (Math.abs(close - last) <= this.threshold * path) direction = 0;
        }
      }
    }
    this.#remember({ high, low, close });
    if (slot === 77) this.priorClose = close;
    return direction;
  }
}
