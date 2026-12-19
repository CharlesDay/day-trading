import Decimal from 'decimal.js';
const D = value => new Decimal(value);
export function decide(signal, positions, market) {
  if (signal.action === 'HOLD') return { action: 'hold', reason: signal.reason };
  const held = D(positions.find(p => p.symbol === signal.symbol)?.qty ?? 0);
  const qty = signal.action === 'CLOSE_POSITION' ? held : D(signal.qty);
  if (!qty.isPositive() || !qty.isInteger()) throw new Error('No whole-share long position or invalid quantity');
  return { action: 'order', order: { clientId: `sig-${signal.id}`, symbol: signal.symbol,
    side: signal.action === 'BUY' ? 'buy' : 'sell', qty: qty.toString(), type: signal.orderType,
    ...(signal.orderType === 'limit' ? { limitPrice: signal.limitPrice } : {}) }, market };
}
export function evaluateRisk({ signal, order, market, account, positions, openOrders, clock, state, tradesToday, unresolved, config, ownership, now = Date.now() }) {
  const checks = [];
  const check = (name, passed, detail) => checks.push({ name, passed: Boolean(passed), ...(detail ? { detail } : {}) });
  const limits = config.risk;
  const qty = D(order.qty);
  const held = D(positions.find(p => p.symbol === order.symbol)?.qty ?? 0);
  const reducing = order.side === 'sell' && qty.lte(held) && held.gt(0);
  const price = D(market.price);
  // Market buys use a 2% valuation buffer. This is a pretrade bound, not a fill-price guarantee.
  const valuation = order.type === 'limit' ? Decimal.max(price, D(order.limitPrice)) : price.mul('1.02');
  const value = qty.mul(valuation);
  const buyReservations = openOrders.filter(o => o.side === 'buy').reduce((sum, o) => {
    const p = o.limitPrice ?? (o.symbol === market.symbol ? market.price : null);
    if (!p) throw new Error('Cannot value an external market order; wait for reconciliation');
    return sum.plus(Decimal.max(0, D(o.qty).minus(o.filledQty)).mul(p).mul('1.02'));
  }, D(0));
  const gross = positions.reduce((sum, p) => sum.plus(D(p.marketValue).abs()), D(0));
  const age = now - Date.parse(market.timestamp);
  const signalAge = now - Date.parse(signal.timestamp);
  const clockAge = now - Date.parse(clock.timestamp);
  check('valid_market_price', price.isFinite() && price.gt(0) && market.symbol === order.symbol);
  check('signal_age', signalAge >= -5000 && signalAge <= limits.MAX_DATA_AGE_SECONDS * 1000);
  check('fresh_market_data', age >= -5000 && age <= limits.MAX_DATA_AGE_SECONDS * 1000);
  check('market_hours', clock.open === true && clockAge >= -5000 && clockAge < 30000);
  check('account_active', account.status === 'ACTIVE' && !account.blocked && D(account.equity).gt(0));
  check('allowed_symbol', config.symbols.includes(order.symbol));
  check('whole_shares', qty.isInteger() && qty.gt(0));
  check('no_shorting', order.side === 'buy' || reducing);
  check('no_existing_short_positions', positions.every(p => D(p.qty).gte(0)) || reducing);
  check('strategy_position_ownership', order.side !== 'buy' || !held.gt(0) || ownership?.allowed === true,
    order.side === 'buy' && held.gt(0) ? ownership?.reason ?? 'Position ownership is unknown' : undefined);
  check('executor_enabled', reducing || state.enabled);
  check('kill_switch', reducing || !state.killSwitch);
  check('resolved_submission_outcomes', unresolved.length === 0);
  check('no_conflicting_open_order', !openOrders.some(o => o.symbol === order.symbol));
  check('max_order_value', value.lte(limits.MAX_ORDER_VALUE), value.toString());
  check('max_position_value', reducing || held.plus(qty).mul(valuation).lte(limits.MAX_POSITION_VALUE));
  check('max_portfolio_exposure', reducing || gross.plus(buyReservations).plus(value).lte(limits.MAX_PORTFOLIO_EXPOSURE));
  check('no_leverage', reducing || (value.plus(buyReservations).lte(account.cash) && gross.plus(buyReservations).plus(value).lte(account.equity)));
  check('buying_power', reducing || value.plus(buyReservations).lte(account.buyingPower));
  check('max_daily_loss', reducing || D(account.lastEquity).minus(account.equity).lt(limits.MAX_DAILY_LOSS));
  check('max_trades_per_day', reducing || tradesToday < limits.MAX_TRADES_PER_DAY);
  return { approved: checks.every(c => c.passed), reducing, estimatedValue: value.toString(), checks };
}
