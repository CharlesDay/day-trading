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
