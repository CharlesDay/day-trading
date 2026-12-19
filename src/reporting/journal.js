import Decimal from 'decimal.js';
const D = value => new Decimal(value);
const sourceOf = fill => fill.strategyId ? `${fill.strategyId}@${fill.strategyVersion ?? '?'}` : 'external';
function attribution(sources) {
  const values = [...sources];
  return values.length === 1 ? (values[0] === 'external' ? 'external' : 'platform') : 'mixed';
}
/** FIFO matched-fill P&L; position cycles, not individual executions, determine wins/losses.
 * Never invent basis for sells without known buys. Fees, transfers and corporate actions
 * are outside this ledger and surfaced as limitations / inventory discrepancies.
 */
export function buildJournal(fills, positions = []) {
  const active = new Map(); const trades = []; const unmatched = []; const seen = new Set();
  let realized = D(0);
  for (const fill of [...fills].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || a.id.localeCompare(b.id))) {
    if (seen.has(fill.id)) continue;
    seen.add(fill.id);
    if (!['buy', 'sell'].includes(fill.side) || !Number.isFinite(Date.parse(fill.timestamp))) throw new Error('Invalid fill in journal');
    const qty = D(fill.qty); const price = D(fill.price);
    if (!qty.isFinite() || !qty.gt(0) || !price.isFinite() || price.lt(0)) throw new Error('Invalid fill quantity or price');
    let cycle = active.get(fill.symbol);
    if (fill.side === 'buy') {
      if (!cycle) {
        cycle = { id: fill.id, symbol: fill.symbol, openedAt: fill.timestamp, closedAt: null, qty: D(0), bought: D(0), sold: D(0),
          entryValue: D(0), exitValue: D(0), realized: D(0), lots: [], sources: new Set(), signalIds: new Set(), fillIds: [] };
        active.set(fill.symbol, cycle);
      }
      cycle.qty = cycle.qty.plus(qty); cycle.bought = cycle.bought.plus(qty); cycle.entryValue = cycle.entryValue.plus(qty.mul(price));
      cycle.lots.push({ qty, price }); cycle.sources.add(sourceOf(fill)); cycle.fillIds.push(fill.id);
      if (fill.signalId) cycle.signalIds.add(fill.signalId);
    } else {
      let remaining = qty;
      if (cycle) {
        cycle.sources.add(sourceOf(fill)); cycle.fillIds.push(fill.id);
        if (fill.signalId) cycle.signalIds.add(fill.signalId);
        while (remaining.gt(0) && cycle.lots.length) {
          const lot = cycle.lots[0]; const matched = Decimal.min(remaining, lot.qty);
          const pnl = matched.mul(price.minus(lot.price));
          realized = realized.plus(pnl); cycle.realized = cycle.realized.plus(pnl);
          cycle.sold = cycle.sold.plus(matched); cycle.exitValue = cycle.exitValue.plus(matched.mul(price));
          cycle.qty = cycle.qty.minus(matched); lot.qty = lot.qty.minus(matched); remaining = remaining.minus(matched);
          if (lot.qty.isZero()) cycle.lots.shift();
        }
        if (cycle.qty.isZero()) { cycle.closedAt = fill.timestamp; trades.push(cycle); active.delete(fill.symbol); }
      }
      if (remaining.gt(0)) unmatched.push({ fillId: fill.id, symbol: fill.symbol, qty: remaining.toString(), timestamp: fill.timestamp,
        reason: 'Sell has no matching recorded buy. Cost basis and P&L are unknown.' });
    }
  }
  const serialize = cycle => ({ id: cycle.id, symbol: cycle.symbol, openedAt: cycle.openedAt, closedAt: cycle.closedAt,
    status: cycle.closedAt ? 'closed' : 'open', quantity: cycle.bought.toString(), remainingQty: cycle.qty.toString(),
    entryPrice: cycle.entryValue.div(cycle.bought).toString(), exitPrice: cycle.sold.gt(0) ? cycle.exitValue.div(cycle.sold).toString() : null,
    realizedPnl: cycle.realized.toString(), outcome: !cycle.closedAt ? 'open' : cycle.realized.gt(0) ? 'win' : cycle.realized.lt(0) ? 'loss' : 'breakeven',
    attribution: attribution(cycle.sources), strategies: [...cycle.sources], signalIds: [...cycle.signalIds], fillIds: cycle.fillIds });
  const rows = [...trades, ...active.values()].map(serialize).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  const summarize = subset => {
    const closed = subset.filter(t => t.status === 'closed');
    const wins = closed.filter(t => t.outcome === 'win').length; const losses = closed.filter(t => t.outcome === 'loss').length;
    return { completed: closed.length, wins, losses, breakeven: closed.length - wins - losses,
      winRate: closed.length ? D(wins).div(closed.length).mul(100).toString() : null,
      realizedPnl: subset.reduce((total, t) => total.plus(t.realizedPnl), D(0)).toString() };
  };
  const discrepancies = [];
  for (const symbol of new Set([...active.keys(), ...positions.map(p => p.symbol)])) {
    const tracked = active.get(symbol)?.qty ?? D(0); const broker = D(positions.find(p => p.symbol === symbol)?.qty ?? 0);
    if (!tracked.eq(broker)) discrepancies.push({ symbol, journalQty: tracked.toString(), brokerQty: broker.toString(),
      reason: 'Recorded fills and broker inventory differ. Transfers, corporate actions or missing history may affect this journal.' });
  }
  const purePlatform = rows.filter(t => t.attribution === 'platform' && t.strategies.length === 1);
  const byStrategy = [...new Set(purePlatform.map(t => t.strategies[0]))].sort().map(id => {
    const own = purePlatform.filter(t => t.strategies[0] === id);
    return { id, ...summarize(own), openPositions: own.filter(t => t.status === 'open').length };
  });
  return { trades: rows, summary: { account: summarize(rows), platform: summarize(purePlatform), byStrategy,
    mixed: summarize(rows.filter(t => t.attribution === 'mixed')),
    external: summarize(rows.filter(t => t.attribution === 'external')),
    realizedPnl: realized.toString(), unrealizedPnl: positions.reduce((total, p) => total.plus(p.unrealizedPnl ?? 0), D(0)).toString(), fillCount: seen.size },
    unmatched, discrepancies, methodology: 'FIFO, gross of fees. A completed trade is a long position cycle back to zero. Strategy totals include only cycles whose recorded fills all share one strategy and version; mixed or external cycles are shown separately. Not tax accounting. Win rate includes breakeven trades in its denominator.' };
}
