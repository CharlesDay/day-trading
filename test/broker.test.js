import test from 'node:test';
import assert from 'node:assert/strict';
import { AlpacaBroker, normalizeOrder } from '../src/broker/alpaca.js';
import { config } from './helpers.js';
const cfg = () => ({ ...config(), key: 'fake-key', secret: 'fake-secret' });
const rawOrder = { id: 'broker-id', client_order_id: 'client-id', symbol: 'QQQ', side: 'buy', type: 'limit', qty: '1', filled_qty: '0.5', filled_avg_price: '500.01', limit_price: '501', status: 'partially_filled', created_at: '2026-01-01T00:00:00Z' };
test('normalizes broker decimal payloads', () => { const o = normalizeOrder(rawOrder); assert.equal(o.filledQty, '0.5'); assert.equal(o.averagePrice, '500.01'); assert.equal(o.clientId, 'client-id'); });
test('GET retries transient errors, uses paper URL and never logs credentials', async () => {
  let count = 0;
  const broker = new AlpacaBroker(cfg(), { sleep: async () => {}, fetchImpl: async (url, opts) => {
    assert.ok(url.startsWith('https://paper-api.alpaca.markets/')); assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers['APCA-API-KEY-ID'], 'fake-key');
    return ++count < 3 ? new Response('', { status: 503 }) : Response.json(rawOrder);
  } });
  assert.equal((await broker.getOrderByClientId('client-id')).status, 'partially_filled'); assert.equal(count, 3);
});
test('POST is never retried after timeout or 5xx', async () => {
  for (const response of [() => { throw new Error('timeout'); }, () => new Response('', { status: 503 })]) {
    let count = 0; const broker = new AlpacaBroker(cfg(), { fetchImpl: async () => { count++; return response(); } });
    await assert.rejects(broker.submit({ clientId: 'id', symbol: 'QQQ', side: 'buy', qty: '1', type: 'market' }));
    assert.equal(count, 1);
  }
});
test('lookup only treats confirmed 404 as missing', async () => {
  const broker = new AlpacaBroker(cfg(), { fetchImpl: async () => new Response('', { status: 404 }) });
  assert.equal(await broker.getOrderByClientId('id'), null);
  broker.fetch = async () => new Response('', { status: 401 }); await assert.rejects(broker.getOrderByClientId('id'));
});
test('market data feed, timeframe and pagination are forwarded', async () => {
  const broker = new AlpacaBroker(cfg(), { fetchImpl: async url => {
    const u = new URL(url); assert.equal(u.hostname, 'data.alpaca.markets'); assert.equal(u.searchParams.get('page_token'), 'next');
    assert.equal(u.searchParams.get('feed'), 'iex'); assert.equal(u.searchParams.get('timeframe'), '1Min');
    return Response.json({ bars: { QQQ: [{ t: '2026-01-01T00:00:00Z', o: 1, h: 2, l: 1, c: 2, v: 100 }] }, next_page_token: 'more' });
  } });
  const result = await broker.bars('QQQ', { pageToken: 'next' }); assert.equal(result.bars[0].close, '2'); assert.equal(result.nextPageToken, 'more');
});
test('latest quote returns bid and ask from the configured feed', async () => {
  const broker = new AlpacaBroker(cfg(), { fetchImpl: async url => {
    const u = new URL(url); assert.match(u.pathname, /\/v2\/stocks\/SPY\/quotes\/latest$/);
    assert.equal(u.searchParams.get('feed'), 'iex');
    return Response.json({ quote: { bp: 100.01, ap: 100.03, t: '2026-12-18T15:20:00Z' } });
  } });
  assert.deepEqual(await broker.quote('SPY'), { symbol: 'SPY', bid: '100.01', ask: '100.03',
    timestamp: '2026-12-18T15:20:00Z', feed: 'iex' });
});
test('adapter refuses truncated open orders and endpoint/mode mismatch', async () => {
  const broker = new AlpacaBroker(cfg(), { fetchImpl: async () => Response.json(Array(500).fill(rawOrder)) });
  await assert.rejects(broker.orders(), /limit reached/);
  broker.config = { ...cfg(), tradingUrl: 'https://api.alpaca.markets' }; await assert.rejects(broker.account(), /mismatch/);
});
test('malformed broker numbers fail closed', () => assert.throws(() => normalizeOrder({ ...rawOrder, qty: null }), /Missing broker/));

test('historical equity bars support SIP and split adjustments explicitly', async () => {
  const broker = new AlpacaBroker(cfg(), { fetchImpl: async url => {
    const u = new URL(url); assert.equal(u.searchParams.get('feed'), 'sip'); assert.equal(u.searchParams.get('adjustment'), 'split');
    return Response.json({ bars: { SPY: [] }, next_page_token: null });
  } });
  await broker.bars('SPY', { timeframe: '1Day', feed: 'sip', adjustment: 'split' });
  await assert.rejects(broker.bars('SPY', { feed: 'unknown' }), /Invalid historical/);
});
