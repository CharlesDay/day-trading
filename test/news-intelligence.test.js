import test from 'node:test';
import assert from 'node:assert/strict';
import { createNewsIntelligence, evaluateNewsTrend, outcomeFor } from '../src/news/intelligence.js';

const at = Date.parse('2026-12-18T15:00:00Z');
const bars = Array.from({ length: 60 }, (_, i) => ({ timestamp: new Date(Date.parse('2026-09-01T04:00:00Z') + i * 86400000).toISOString(), close: 100 + i }));
// The assessment only uses completed bars; exact exchange sessions are irrelevant to this test.
const history = bars.map((bar, i) => ({ ...bar, timestamp: new Date(Date.parse('2026-10-01T04:00:00Z') + i * 86400000).toISOString() }));
const articles = [
  { id: '1', headline: 'Company beats earnings estimates', createdAt: '2026-12-18T14:00:00Z', symbols: ['SPY'], source: 'wire', url: null },
  { id: '2', headline: 'Company raises guidance', createdAt: '2026-12-18T14:10:00Z', symbols: ['SPY'], source: 'wire', url: null },
  { id: '3', headline: 'Company cuts outlook', createdAt: '2026-12-18T16:00:00Z', symbols: ['SPY'], source: 'wire', url: null },
];

test('assessment uses only timestamped evidence available at decision time', () => {
  const result = evaluateNewsTrend({ symbol: 'SPY', now: at, price: { price: 160, timestamp: '2026-12-18T14:59:00Z' },
    bars: [...history, { timestamp: '2026-12-18T05:00:00Z', close: 1 }], articles, feed: 'iex' });
  assert.equal(result.assessment.verdict, 'bullish');
  assert.equal(result.evidence.negativeHeadlines, 0);
  assert.equal(result.evidence.stories.length, 2);
  assert.equal(result.evidence.lastClose, 159);
  assert.equal(result.proposalEligible, true);
  const stale = evaluateNewsTrend({ symbol: 'SPY', now: at, price: { price: 160, timestamp: '2026-12-18T13:00:00Z' },
    bars: history, articles, feed: 'iex' });
  assert.equal(stale.assessment.verdict, 'bullish');
  assert.equal(stale.proposalEligible, false);
});

test('outcomes wait for completed future trading bars and preserve directional score', () => {
  const record = { assessed_at: '2026-12-18T15:00:00Z', price: 160, assessment: { verdict: 'bullish' }, outcomes: {} };
  const future = [161, 159, 162, 163, 165].map((close, i) => ({
    timestamp: `2026-12-${[21, 22, 23, 24, 28][i]}T05:00:00Z`, close,
  }));
  const one = outcomeFor(record, [...future.slice(0, 1), { timestamp: '2026-12-29T05:00:00Z', close: 999 }], '2026-12-22T14:00:00Z');
  assert.equal(one['1d'].heldUp, true);
  assert.equal(one['5d'], undefined);
  const five = outcomeFor({ ...record, outcomes: one }, future, '2026-12-29T14:00:00Z');
  assert.equal(five['5d'].returnPct, 3.125);
  assert.equal(five['5d'].heldUp, true);
});

test('new streamed headlines create one durable assessment across duplicate delivery and restart', async () => {
  const queued = new Map();
  const assessments = [];
  const now = Date.parse('2026-12-18T15:00:00Z');
  const store = { mode: 'paper', async event() {}, async transaction(fn) { return fn(); }, async query(sql, values) {
    if (sql.includes('INSERT INTO news_observed_articles')) {
      const key = `${values[0]}:${values[1]}:${values[2]}`;
      if (!queued.has(key)) queued.set(key, { symbol: values[1], article_id: values[2], assessed: false });
      return { rows: [] };
    }
    if (sql.includes('SELECT symbol,article_id')) return { rows: [...queued.values()].filter(row => !row.assessed) };
    if (sql.includes('INSERT INTO news_assessments')) {
      const row = { id: values[0], symbol: values[2], assessment: values[7] };
      assessments.push(row);
      return { rows: [row] };
    }
    if (sql.includes('UPDATE news_observed_articles')) {
      for (const row of queued.values()) if (values[3].includes(row.article_id)) row.assessed = true;
      return { rows: [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const broker = { async latest() { return { price: 160, timestamp: '2026-12-18T14:00:00Z' }; },
    async bars() { return { bars: history }; }, async submit() { throw new Error('No order may be submitted'); } };
  const news = { async articles() { return { items: articles }; } };
  const config = { mode: 'paper', key: 'test', feed: 'iex', symbols: ['SPY'],
    risk: { MAX_ORDER_VALUE: 1000, MAX_POSITION_VALUE: 2000 } };
  const makeService = () => createNewsIntelligence({ broker, news, store, engine: { run: fn => fn() }, config, now: () => now });
  const article = { id: '1', createdAt: '2026-12-18T14:00:00Z', symbols: ['SPY'] };
  const first = makeService();
  await first.observeArticle(article);
  await first.observeArticle(article);
  assert.equal(queued.size, 1);
  assert.equal(await first.processNewsEvents(), 1);
  assert.equal(assessments.length, 1);
  first.stop();
  const restarted = makeService();
  await restarted.observeArticle(article);
  assert.equal(await restarted.processNewsEvents(), 0);
  assert.equal(assessments.length, 1);
  restarted.stop();
});

test('paper proposal review never calls the broker submit path', async () => {
  let saved;
  const store = { mode: 'paper', async query(sql, values) {
    if (sql.includes('SELECT symbol FROM news_assessments')) return { rows: [] };
    if (sql.includes('INSERT INTO news_assessments')) {
      saved = { id: values[0], mode: values[1], symbol: values[2], version: values[3], assessed_at: values[4],
        price: values[5], evidence: values[6], assessment: values[7], proposal: values[8],
        review_status: 'unreviewed', outcomes: {} };
      return { rows: [saved] };
    }
    if (sql.includes('UPDATE news_assessments')) { saved.review_status = values[2]; return { rows: [saved] }; }
    throw new Error(`Unexpected query: ${sql}`);
  }, async event() {} };
  const broker = { async latest() { return { price: 160, timestamp: '2026-12-18T14:59:00Z' }; },
    async bars() { return { bars: history }; }, async positions() { return []; }, async orders() { return []; },
    async submit() { throw new Error('Broker submission must remain unreachable'); } };
  const news = { async articles() { return { items: articles }; } };
  const service = createNewsIntelligence({ broker, news, store, engine: { run: fn => fn() },
    config: { mode: 'paper', key: 'test', feed: 'iex', risk: { MAX_ORDER_VALUE: 1000, MAX_POSITION_VALUE: 2000 }, symbols: ['SPY'] },
    now: () => at });
  const assessment = await service.assess('SPY');
  assert.equal(assessment.proposal.qty, 6);
  assert.equal((await service.review(assessment.id, 'approved')).review_status, 'approved');
});

test('paper submission requires acceptance and stays idempotent after an approved request', async () => {
  const id = '00000000-0000-4000-8000-000000000010';
  let stored = { id, mode: 'paper', symbol: 'SPY', version: 'news-trend-1.0.0',
    assessed_at: '2026-12-21T15:00:00Z', reviewed_at: '2026-12-21T15:01:00Z', review_status: 'approved',
    proposal: { side: 'buy', qty: 1, expiresAt: '2026-12-21T15:30:00Z' },
    assessment: { verdict: 'bullish' }, execution: null };
  let calls = 0;
  let ownedRows = [];
  const store = { mode: 'paper', async state() { return { enabled: true, killSwitch: false }; },
    async signal() { return calls ? { id } : null; }, async event() {}, async query(sql, values) {
      if (sql.includes('SELECT * FROM news_assessments')) return { rows: [stored] };
      if (sql.includes('FROM parameter_runner')) return { rows: [{ state: 'off', symbol: 'QQQ' }] };
      if (sql.includes("strategyId'='news-trend-proposal'")) return { rows: sql.includes('FROM fills') ? ownedRows : [] };
      if (sql.includes('UPDATE news_assessments')) { stored = { ...stored, execution: values[2] }; return { rows: [stored] }; }
      throw new Error(`Unexpected query: ${sql}`);
    } };
  const broker = { async positions() { return []; }, async orders() { return []; },
    async latest() { return { symbol: 'SPY', price: 200, timestamp: '2026-12-21T15:01:00Z' }; },
    async clock() { return { open: true }; }, async submit() { throw new Error('Submission goes through engine.process'); } };
  const config = { mode: 'paper', newsPaperExecutionEnabled: true, symbols: ['SPY'],
    risk: { MAX_ORDER_VALUE: 1000, MAX_POSITION_VALUE: 2000 } };
  const engine = { reconciled: true, run: fn => fn(), async reconcile() { return { positions: [], openOrders: [] }; }, async process(signal) {
    calls++;
    assert.equal(signal.id, id);
    assert.equal(signal.strategyId, 'news-trend-proposal');
    return { status: 'accepted', order: { clientId: 'paper-client' } };
  } };
  const acceptance = { current: async () => ({ verified: false }) };
  const service = createNewsIntelligence({ broker, news: {}, store, engine, config, acceptance,
    now: () => Date.parse('2026-12-21T15:02:00Z') });
  await assert.rejects(service.submitApproved(id), /acceptance first/);
  assert.equal(calls, 0);
  acceptance.current = async () => ({ verified: true });
  ownedRows = [{ symbol: 'QQQ', qty: '1' }, { symbol: 'AAPL', qty: '1' }];
  await assert.rejects(service.submitApproved(id), /position cap/);
  assert.equal(calls, 0);
  ownedRows = [];
  assert.equal((await service.submitApproved(id)).execution.status, 'accepted');
  await service.submitApproved(id);
  assert.equal(calls, 1);
});

test('news close refuses a broker position containing other strategy shares', async () => {
  const id = '00000000-0000-4000-8000-000000000020';
  const row = { id, mode: 'paper', symbol: 'SPY', version: 'news-trend-1.0.0',
    execution: { signalId: id, status: 'filled' } };
  let processed = 0;
  const store = { mode: 'paper', async query(sql) {
    if (sql.includes('SELECT * FROM news_assessments')) return { rows: [row] };
    throw new Error('Unexpected query');
  }, async signalAudit() { return { orders: [{ status: 'filled' }], fills: [{ qty: '1' }] }; } };
  const engine = { run: fn => fn(), async reconcile() {}, async process() { processed++; } };
  const broker = { async positions() { return [{ symbol: 'SPY', qty: '2' }]; }, async orders() { return []; },
    async latest() { return { symbol: 'SPY', price: '200', timestamp: '2026-12-21T15:00:00Z' }; },
    async clock() { return { open: true }; } };
  const service = createNewsIntelligence({ broker, news: {}, store, engine,
    config: { mode: 'paper', symbols: ['SPY'] } });
  await assert.rejects(service.closePosition(id), /does not match news-owned/);
  assert.equal(processed, 0);
});
