import Decimal from 'decimal.js';

const D = value => new Decimal(value);
function marketValue(value) {
  if (value == null) return null;
  try { const amount = D(value); return amount.isFinite() ? amount.abs() : null; }
  catch { return null; }
}

/** Current broker holdings, grouped only when recorded fill ownership is complete. */
export function buildAllocation(positions, journal, risk) {
  const openCycles = new Map(journal.trades.filter(trade => trade.status === 'open').map(trade => [trade.symbol, trade]));
  const discrepancies = new Map(journal.discrepancies.map(row => [row.symbol, row]));
  const rows = positions.filter(position => !D(position.qty).isZero()).map(position => {
    const cycle = openCycles.get(position.symbol);
    const discrepancy = discrepancies.get(position.symbol);
    const matches = Boolean(cycle && !discrepancy && D(cycle.remainingQty).eq(position.qty));
    const source = matches && cycle.attribution === 'platform' && cycle.strategies.length === 1
      ? cycle.strategies[0] : matches ? cycle.attribution : 'unattributed';
    const status = discrepancy ? 'inventory_mismatch' : matches ? cycle.attribution : 'unattributed';
    const value = marketValue(position.marketValue);
    return { symbol: position.symbol, qty: String(position.qty), marketValue: value?.toString() ?? null,
      source, status, recordedSource: cycle?.strategies.join(', ') ?? null,
      journalQty: discrepancy?.journalQty ?? null };
  }).sort((a, b) => a.symbol.localeCompare(b.symbol));

  const groups = new Map();
  for (const row of rows) {
    const group = groups.get(row.source) ?? { source: row.source, positions: 0, knownValue: D(0), complete: true };
    group.positions++;
    if (row.marketValue === null) group.complete = false;
    else group.knownValue = group.knownValue.plus(row.marketValue);
    groups.set(row.source, group);
  }
  const bySource = [...groups.values()].map(group => ({ source: group.source, positions: group.positions,
    marketValue: group.complete ? group.knownValue.toString() : null,
    knownValue: group.knownValue.toString() })).sort((a, b) => a.source.localeCompare(b.source));
  const knownValue = rows.reduce((sum, row) => row.marketValue === null ? sum : sum.plus(row.marketValue), D(0));
  const complete = rows.every(row => row.marketValue !== null);
  const limit = D(risk.MAX_PORTFOLIO_EXPOSURE);
  return { positions: rows, bySource, positionCount: rows.length, unresolvedCount: rows.filter(row => row.status === 'inventory_mismatch' || row.status === 'unattributed').length,
    knownValue: knownValue.toString(), heldExposure: complete ? knownValue.toString() : null,
    limit: limit.toString(), utilizationPct: complete ? knownValue.div(limit).mul(100).toDecimalPlaces(1).toString() : null,
    remainingBeforeOrders: complete ? Decimal.max(0, limit.minus(knownValue)).toString() : null,
    methodology: 'Current broker market values, grouped by the open position cycle in recorded fills. A source is shown only when fill quantity matches broker inventory. Open buy orders can reserve additional exposure; this is not an order approval or the full risk calculation.' };
}
