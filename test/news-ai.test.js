import test from 'node:test';
import assert from 'node:assert/strict';
import { createAiNewsAnalyst } from '../src/news/ai-analysis.js';
import { createNewsIntelligence } from '../src/news/intelligence.js';

const row = { symbol: 'AAPL', assessed_at: '2026-12-18T15:00:00Z', price: '200',
  assessment: { verdict: 'mixed' }, evidence: { lastClose: 198, sma20: 195, sma50: 190,
    fiveDayChangePct: 2, lastCompletedBarAt: '2026-12-17T05:00:00Z',
    stories: [{ id: '123', headline: 'Company raises guidance', source: 'wire', createdAt: '2026-12-18T14:00:00Z' }] } };
const analysis = { summary: 'Guidance was raised.', sentiment: 'positive', events: [
  { summary: 'Guidance increase', materiality: 'medium', articleIds: ['123'] }],
uncertainties: ['Price impact is uncertain.'] };

test('AI research sends bounded saved evidence, validates citations and never includes a trading tool', async () => {
  let request;
  const analyst = createAiNewsAnalyst({ apiKey: 'private-test-key', now: () => '2026-12-18T15:01:00Z',
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, async json() { return { id: 'resp_test', status: 'completed', model: 'gpt-6-luna',
        output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(analysis) }] }],
        usage: { input_tokens: 100, output_tokens: 50 } }; } };
    } });
  const result = await analyst.analyze(row);
  assert.equal(request.url, 'https://api.openai.com/v1/responses');
  assert.equal(request.options.headers.Authorization, 'Bearer private-test-key');
  const body = JSON.parse(request.options.body);
  assert.equal(body.store, false);
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.text.format.type, 'json_schema');
  assert.equal(body.tools, undefined);
  assert.equal(body.input.includes('private-test-key'), false);
  assert.equal(result.events[0].articleIds[0], '123');
  assert.equal(result.usage.inputTokens, 100);
});

test('AI research rejects invented citations, refusals, and missing keys', async () => {
  const make = content => createAiNewsAnalyst({ apiKey: 'test', fetchImpl: async () => ({ ok: true,
    async json() { return { status: 'completed', output: [{ type: 'message', content }] }; } }) });
  await assert.rejects(make([{ type: 'output_text', text: JSON.stringify({ ...analysis, events: [
    { ...analysis.events[0], articleIds: ['made-up'] }] }) }]).analyze(row), /outside the saved evidence/);
  await assert.rejects(make([{ type: 'refusal', refusal: 'No' }]).analyze(row), /declined/);
  await assert.rejects(createAiNewsAnalyst({ apiKey: null, fetchImpl: () => { throw new Error('must not call'); } }).analyze(row), /OPENAI_API_KEY/);
});

test('saved assessment AI analysis is idempotent and cannot submit an order', async () => {
  let saved = { ...row, id: '00000000-0000-4000-8000-000000000025', ai_analysis: null };
  let calls = 0;
  const store = { mode: 'paper', async event() {}, async transaction(fn) { return fn(); }, async query(sql, values) {
    if (sql.startsWith('SELECT * FROM news_assessments')) return { rows: [saved] };
    if (sql.includes('UPDATE news_assessments SET ai_analysis')) {
      saved = { ...saved, ai_analysis: values[2], ai_analyzed_at: '2026-12-18T15:01:00Z' };
      return { rows: [saved] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  } };
  const service = createNewsIntelligence({ broker: { async submit() { throw new Error('No order'); } },
    news: {}, store, engine: { run: fn => fn() }, config: { mode: 'paper', openaiKey: 'test', symbols: ['AAPL'] },
    analyst: { model: 'mock', async analyze() { calls++; await Promise.resolve(); return { ...analysis, model: 'mock' }; } } });
  const [first, second] = await Promise.all([service.analyze(saved.id), service.analyze(saved.id)]);
  assert.equal(first.ai_analysis.summary, analysis.summary);
  assert.equal(second.ai_analysis.summary, analysis.summary);
  assert.equal((await service.analyze(saved.id)).ai_analysis.summary, analysis.summary);
  assert.equal(calls, 1);
});
