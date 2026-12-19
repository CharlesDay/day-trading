import Decimal from 'decimal.js';
import { buildJournal } from '../reporting/journal.js';

// A buy can add to a held symbol only when recorded fills match broker inventory
// and the entire open position cycle belongs to the incoming strategy version.
export async function positionOwnership({ signal, order, positions, store }) {
  if (order.side !== 'buy') return { allowed: true, reason: 'Reducing order' };
  const held = new Decimal(positions.find(p => p.symbol === order.symbol)?.qty ?? 0);
  if (!held.gt(0)) return { allowed: true, reason: 'No existing long position' };
  const journal = buildJournal(await store.journalData(), positions);
  const cycle = journal.trades.find(row => row.symbol === order.symbol && row.status === 'open');
  const source = `${signal.strategyId}@${signal.strategyVersion}`;
  const inventoryMatches = !journal.discrepancies.some(row => row.symbol === order.symbol);
  const allowed = inventoryMatches && cycle?.attribution === 'platform' &&
    cycle.strategies.length === 1 && cycle.strategies[0] === source;
  return { allowed: Boolean(allowed), owner: cycle?.strategies.join(', ') ?? 'unattributed',
    reason: allowed ? `Existing position belongs to ${source}` :
      inventoryMatches ? `Existing position belongs to ${cycle?.strategies.join(', ') ?? 'unknown source'}` :
        'Recorded fills do not match broker inventory' };
}
