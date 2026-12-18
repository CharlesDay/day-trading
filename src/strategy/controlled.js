import { randomUUID } from 'node:crypto';
export const descriptor = Object.freeze({ id: 'controlled-test', version: '1.0.0', purpose: 'Paper lifecycle validation only; no investment logic' });
export function validateSignal(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('Signal must be an object');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s.id ?? '')) throw new Error('Signal id must be a UUID');
  if (!s.strategyId || !s.strategyVersion || typeof s.reason !== 'string' || !s.reason.trim() || s.reason.length > 1000) throw new Error('Signal provenance and reason are required');
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(s.symbol ?? '')) throw new Error('Invalid symbol');
  if (!['BUY', 'SELL', 'HOLD', 'REDUCE_POSITION', 'CLOSE_POSITION'].includes(s.action)) throw new Error('Unsupported signal action');
  if (!Number.isFinite(Date.parse(s.timestamp))) throw new Error('Invalid signal timestamp');
  if (s.confidence != null && (typeof s.confidence !== 'number' || s.confidence < 0 || s.confidence > 1)) throw new Error('Invalid confidence');
  if (s.action !== 'HOLD' && s.action !== 'CLOSE_POSITION' && (!Number.isSafeInteger(s.qty) || s.qty <= 0)) throw new Error('Quantity must be a positive whole share count');
  if (!['market', 'limit'].includes(s.orderType)) throw new Error('Unsupported order type');
  if (s.orderType === 'limit' && !(typeof s.limitPrice === 'string' && /^\d+(\.\d{1,2})?$/.test(s.limitPrice) && Number(s.limitPrice) > 0)) throw new Error('Limit price must be a positive decimal string with at most two decimals');
  return s;
}
/** Pluggable strategy contract: evaluate({market, portfolio}, input) => signal; no broker access. */
export class ControlledStrategy {
  evaluate({ market, portfolio }, input) {
    return validateSignal({ id: input.id ?? randomUUID(), strategyId: descriptor.id, strategyVersion: descriptor.version,
      symbol: market.symbol, timestamp: input.timestamp ?? new Date().toISOString(), action: input.action,
      qty: input.qty, orderType: input.orderType ?? 'market', limitPrice: input.limitPrice,
      reason: input.reason ?? 'Explicit paper lifecycle test', confidence: null,
      metadata: { marketTimestamp: market.timestamp, positionCount: portfolio.length } });
  }
}
