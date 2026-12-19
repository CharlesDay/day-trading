import Decimal from 'decimal.js';

const D = value => new Decimal(value);
const round = (value, places = 2) => D(value).toDecimalPlaces(places).toNumber();

export function buildExecutionQuality(rows, { total = rows.length, limit = rows.length, offset = 0 } = {}) {
  const orders = rows.map(row => {
    const request = row.request ?? {};
    if (!['buy', 'sell'].includes(request.side) || !['market', 'limit'].includes(request.type) ||
      !request.symbol || !D(request.qty ?? NaN).isFinite() || !D(request.qty).gt(0)) {
      throw new Error('Order audit has an invalid request');
    }
    const requested = D(request.qty);
    let filled = D(0), value = D(0), firstFillAt = null, lastFillAt = null;
    for (const fill of row.fills ?? []) {
      const qty = D(fill.qty ?? NaN), price = D(fill.price ?? NaN);
      const time = Date.parse(fill.timestamp);
      if (!qty.isFinite() || !qty.gt(0) || !price.isFinite() || !price.gt(0) || !Number.isFinite(time) ||
        fill.symbol !== request.symbol || fill.side !== request.side) throw new Error('Order audit has an invalid fill');
      filled = filled.plus(qty); value = value.plus(qty.mul(price));
      if (!firstFillAt || time < Date.parse(firstFillAt)) firstFillAt = fill.timestamp;
      if (!lastFillAt || time > Date.parse(lastFillAt)) lastFillAt = fill.timestamp;
    }
    const vwap = filled.gt(0) ? value.div(filled) : null;
    const market = row.decision_market;
    const reference = market?.price == null ? null : D(market.price);
    const validReference = reference?.isFinite() && reference.gt(0) && market.symbol === request.symbol;
    const direction = request.side === 'buy' ? D(1) : D(-1);
    const adversePerShare = vwap && validReference ? vwap.minus(reference).mul(direction) : null;
    const driftUsd = adversePerShare ? adversePerShare.mul(filled) : null;
    const driftBps = adversePerShare ? adversePerShare.div(reference).mul(10000) : null;
    const intentAt = row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at;
    const firstLatency = firstFillAt ? Date.parse(firstFillAt) - Date.parse(intentAt) : null;
    const issues = [];
    if (filled.gt(requested)) issues.push('Fill quantity exceeds the recorded request');
    if (firstLatency != null && firstLatency < 0) issues.push('First fill predates the local order intent');
    if (filled.gt(0) && !validReference) issues.push('Decision price is unavailable');
    return { clientId: row.client_id, signalId: row.signal_id, brokerId: row.broker_id,
      status: row.status, symbol: request.symbol, side: request.side, type: request.type,
      strategyId: row.signal?.strategyId ?? null, strategyVersion: row.signal?.strategyVersion ?? null,
      requestedQty: requested.toString(), filledQty: filled.toString(),
      fillCount: (row.fills ?? []).length, vwap: vwap?.toDecimalPlaces(6).toString() ?? null,
      decisionPrice: validReference ? reference.toString() : null,
      decisionFeed: validReference ? market.feed ?? null : null,
      decisionAt: validReference ? market.timestamp ?? null : null,
      driftBps: driftBps == null ? null : round(driftBps),
      driftUsd: driftUsd == null ? null : round(driftUsd),
      referenceNotional: validReference ? reference.mul(filled).toString() : null,
      intentAt, firstFillAt, lastFillAt,
      firstFillLatencyMs: firstLatency != null && firstLatency >= 0 ? firstLatency : null,
      issues };
  });
  const priced = orders.filter(order => order.driftBps != null);
  const adverse = priced.reduce((sum, order) => sum.plus(D(order.vwap).minus(order.decisionPrice)
    .mul(order.side === 'buy' ? 1 : -1).mul(order.filledQty)), D(0));
  const notional = priced.reduce((sum, order) => sum.plus(order.referenceNotional), D(0));
  const summarize = subset => ({ orders: subset.length,
    withFills: subset.filter(order => D(order.filledQty).gt(0)).length,
    unfilled: subset.filter(order => D(order.filledQty).isZero()).length,
    partial: subset.filter(order => D(order.filledQty).gt(0) && D(order.filledQty).lt(order.requestedQty)).length,
    withDecisionPrice: subset.filter(order => order.driftBps != null).length,
    issues: subset.filter(order => order.issues.length).length });
  const byStrategy = [...new Set(orders.map(order => `${order.strategyId ?? 'unknown'}@${order.strategyVersion ?? '?'}`))]
    .sort().map(id => ({ id, ...summarize(orders.filter(order => `${order.strategyId ?? 'unknown'}@${order.strategyVersion ?? '?'}` === id)) }));
  return { generatedAt: new Date().toISOString(), total, limit, offset,
    summary: { ...summarize(orders), adverseOrders: priced.filter(order => order.driftBps > 0).length,
      favorableOrders: priced.filter(order => order.driftBps < 0).length,
      netAdverseUsd: priced.length ? round(adverse) : null,
      notionalWeightedDriftBps: notional.gt(0) ? round(adverse.div(notional).mul(10000)) : null,
      byStrategy }, orders,
    methodology: 'Latest local platform orders only. Fill quantity and VWAP come from deduplicated Alpaca FILL activities. Decision-to-fill drift compares the order fill VWAP with the latest trade recorded when the risk check ran; positive values are adverse. It is not NBBO execution slippage. IEX and SIP trade prices can differ from paper fills. Partial, unfilled, and unpriced orders stay visible and are excluded from drift totals.' };
}

export async function loadExecutionQuality(store, { limit = 50, offset = 0 } = {}) {
  const count = await store.query('SELECT count(*)::int AS total FROM orders WHERE mode=$1 AND signal_id IS NOT NULL', [store.mode]);
  const result = await store.query(`SELECT o.client_id,o.broker_id,o.status,o.request,o.created_at,o.updated_at,
    s.id AS signal_id,s.payload AS signal,
    (SELECT r.data->'market' FROM risk_evaluations r WHERE r.signal_id=o.signal_id ORDER BY r.id DESC LIMIT 1) AS decision_market,
    COALESCE((SELECT jsonb_agg(f.data ORDER BY (f.data->>'timestamp')::timestamptz,f.id)
      FROM fills f WHERE f.mode=o.mode AND f.broker_order_id=o.broker_id),'[]'::jsonb) AS fills
    FROM orders o JOIN signals s ON s.id=o.signal_id AND s.mode=o.mode
    WHERE o.mode=$1 ORDER BY o.created_at DESC,o.client_id DESC LIMIT $2 OFFSET $3`, [store.mode, limit, offset]);
  return buildExecutionQuality(result.rows, { total: Number(count.rows[0].total), limit, offset });
}
