import { setTimeout as delay } from 'node:timers/promises';
import Decimal from 'decimal.js';
function decimal(value) {
  if (value === null || value === undefined || value === '') throw new Error('Missing broker numeric field');
  const n = new Decimal(value);
  if (!n.isFinite()) throw new Error('Nonfinite broker numeric field');
  return n.toString();
}
export function normalizeOrder(o) {
  return { id: o.id, clientId: o.client_order_id, symbol: o.symbol, side: o.side, type: o.type,
    qty: decimal(o.qty), filledQty: decimal(o.filled_qty), averagePrice: o.filled_avg_price == null ? null : decimal(o.filled_avg_price),
    limitPrice: o.limit_price == null ? null : decimal(o.limit_price), status: o.status,
    submittedAt: o.submitted_at ?? o.created_at, updatedAt: o.updated_at ?? o.created_at };
}
export class BrokerError extends Error {
  constructor(status) { super(`Broker request failed (${status})`); this.status = status; }
}
export class AlpacaBroker {
  constructor(config, { fetchImpl = fetch, sleep = delay } = {}) { this.config = config; this.fetch = fetchImpl; this.mockTransport = fetchImpl !== fetch; this.sleep = sleep; }
  async request(path, { method = 'GET', body, data = false } = {}) {
    const c = this.config;
    if (!c.key || !c.secret) throw new Error('Alpaca credentials are not configured');
    const base = data ? c.dataUrl : c.tradingUrl;
    if (!['https://paper-api.alpaca.markets', 'https://api.alpaca.markets', 'https://data.alpaca.markets'].includes(base)) throw new Error('Invalid broker endpoint');
    if (!data && base !== (c.mode === 'paper' ? 'https://paper-api.alpaca.markets' : 'https://api.alpaca.markets')) throw new Error('Broker mode mismatch');
    if (c.mode === 'live' && (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) && !this.mockTransport) throw new Error('Live network requests forbidden in tests');
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.fetch(`${base}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { 'APCA-API-KEY-ID': c.key, 'APCA-API-SECRET-KEY': c.secret, 'Content-Type': 'application/json' },
          ...(body ? { body: JSON.stringify(body) } : {}) });
        if (!response.ok) throw new BrokerError(response.status);
        return response.status === 204 ? null : await response.json();
      } catch (error) {
        if (method !== 'GET' || attempt >= 2 || (error.status && error.status !== 429 && error.status < 500)) throw error;
        await this.sleep(250 * 2 ** attempt);
      }
    }
  }
  async account() {
    const a = await this.request('/v2/account');
    return { id: a.id, equity: decimal(a.equity), lastEquity: decimal(a.last_equity), cash: decimal(a.cash),
      buyingPower: decimal(a.buying_power), status: a.status,
      blocked: Boolean(a.trading_blocked || a.account_blocked || a.trade_suspended_by_user), timestamp: new Date().toISOString() };
  }
  async positions() {
    return (await this.request('/v2/positions')).map(p => ({ symbol: p.symbol, qty: decimal(p.qty),
      marketValue: decimal(p.market_value), averageEntryPrice: decimal(p.avg_entry_price), unrealizedPnl: decimal(p.unrealized_pl) }));
  }
  async orders({ status = 'open', until, after } = {}) {
    const query = new URLSearchParams({ status, limit: '500', direction: 'desc', nested: 'false', ...(until ? { until } : {}), ...(after ? { after } : {}) });
    const orders = (await this.request(`/v2/orders?${query}`)).map(normalizeOrder);
    // Never approve orders against a potentially truncated reservation set.
    if (status === 'open' && orders.length === 500) throw new Error('Open order result limit reached; exposure cannot be established');
    return orders;
  }
  async getOrderByClientId(id) {
    try { return normalizeOrder(await this.request(`/v2/orders:by_client_order_id?${new URLSearchParams({ client_order_id: id })}`)); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }
  async submit(order) {
    return normalizeOrder(await this.request('/v2/orders', { method: 'POST', body: {
      client_order_id: order.clientId, symbol: order.symbol, side: order.side, qty: order.qty,
      type: order.type, time_in_force: 'day', extended_hours: false,
      ...(order.type === 'limit' ? { limit_price: order.limitPrice } : {}),
    } }));
  }
  cancel(id) { return this.request(`/v2/orders/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  async clock() {
    const c = await this.request('/v2/clock');
    return { open: c.is_open, timestamp: c.timestamp, nextOpen: c.next_open, nextClose: c.next_close };
  }
  calendar(start, end) { return this.request(`/v2/calendar?${new URLSearchParams({ start, end })}`); }
  async latest(symbol) {
    const { trade } = await this.request(`/v2/stocks/${encodeURIComponent(symbol)}/trades/latest?feed=${this.config.feed}`, { data: true });
    return { symbol, price: decimal(trade.p), timestamp: trade.t, feed: this.config.feed };
  }
  async quote(symbol) {
    const { quote } = await this.request(`/v2/stocks/${encodeURIComponent(symbol)}/quotes/latest?feed=${this.config.feed}`, { data: true });
    return { symbol, bid: decimal(quote.bp), ask: decimal(quote.ap), timestamp: quote.t, feed: this.config.feed };
  }
  async bars(symbol, { start, end, timeframe = this.config.timeframe, pageToken, feed = this.config.feed, adjustment = 'raw' } = {}) {
    if (!['iex', 'sip'].includes(feed) || !['raw', 'split', 'all'].includes(adjustment)) throw new Error('Invalid historical feed or adjustment');
    const query = new URLSearchParams({ symbols: symbol, timeframe, feed, adjustment, sort: 'asc', limit: '1000',
      ...(start ? { start } : {}), ...(end ? { end } : {}), ...(pageToken ? { page_token: pageToken } : {}) });
    const data = await this.request(`/v2/stocks/bars?${query}`, { data: true });
    return { bars: (data.bars?.[symbol] ?? []).map(b => ({ symbol, timestamp: b.t, open: decimal(b.o), high: decimal(b.h),
      low: decimal(b.l), close: decimal(b.c), volume: decimal(b.v), timeframe, feed })), nextPageToken: data.next_page_token };
  }
  async fills({ after, pageToken } = {}) {
    const query = new URLSearchParams({ activity_types: 'FILL', direction: 'asc', page_size: '100',
      ...(after ? { after } : {}), ...(pageToken ? { page_token: pageToken } : {}) });
    const rows = await this.request(`/v2/account/activities?${query}`);
    return { fills: rows.map(f => ({ id: f.id, orderId: f.order_id, symbol: f.symbol, side: f.side,
      qty: decimal(f.qty), price: decimal(f.price), timestamp: f.transaction_time })),
    nextPageToken: rows.length === 100 ? rows.at(-1).id : null };
  }
}
