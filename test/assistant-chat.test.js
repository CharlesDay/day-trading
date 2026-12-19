import test from 'node:test';
import assert from 'node:assert/strict';
import { createSiteAssistant, validateChatMessages } from '../src/assistant/chat.js';

const message = text => ({ type: 'message', content: [{ type: 'output_text', text }] });
const completed = output => Response.json({ status: 'completed', model: 'gpt-6-luna', output });

test('assistant rejects invalid histories and requires an API key', async () => {
  assert.throws(() => validateChatMessages([{ role: 'assistant', content: 'hi' }]), /last chat message/i);
  assert.throws(() => validateChatMessages([{ role: 'user', content: 'x'.repeat(2001) }]), /2000/);
  const assistant = createSiteAssistant({ config: { openaiKey: '' } });
  assert.equal((await assistant.status()).available, false);
  await assert.rejects(assistant.chat([{ role: 'user', content: 'Hi' }]), /OPENAI_API_KEY/);
});

test('assistant uses bounded read-only tools, returns sources, and requests navigation', async () => {
  const requests = []; let submissions = 0; let newsReads = 0;
  const responses = [completed([
    { type: 'function_call', name: 'get_news', call_id: 'n1', arguments: JSON.stringify({ symbol: 'SPY', limit: 2 }) },
    { type: 'function_call', name: 'open_section', call_id: 'n2', arguments: JSON.stringify({ section: 'news' }) },
  ]), completed([message('SPY has a recent headline. I opened Market news.')])];
  const assistant = createSiteAssistant({
    config: { openaiKey: 'test-key', key: 'paper-key', mode: 'paper' },
    news: { articles: async ({ symbol, limit }) => {
      newsReads++; assert.deepEqual({ symbol, limit }, { symbol: 'SPY', limit: 2 });
      return { fetchedAt: '2026-12-19T12:00:00Z', items: [{ id: 'article-1', headline: 'SPY headline',
        source: 'Wire', createdAt: '2026-12-19T12:00:00Z', symbols: ['SPY'], url: 'https://example.com/news' }] };
    } },
    intelligence: { list: async () => [], status: () => ({ observing: false }) },
    broker: { clock: async () => ({ open: false }), submit: async () => { submissions++; } },
    engine: { reconciled: true },
    fetchImpl: async (_url, options) => { requests.push(JSON.parse(options.body)); return responses.shift(); },
  });
  const result = await assistant.chat([{ role: 'user', content: 'Show SPY news and open the news page' }]);
  assert.equal(result.answer, 'SPY has a recent headline. I opened Market news.');
  assert.deepEqual(result.actions, [{ type: 'navigate', section: 'news' }]);
  assert.deepEqual(result.sources, [{ title: 'SPY headline', url: 'https://example.com/news' }]);
  assert.equal(newsReads, 1);
  assert.equal(submissions, 0);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].store, false);
  assert.deepEqual(requests[0].tools.map(tool => tool.name), ['get_news', 'get_assessments', 'get_market_status', 'get_journal_summary', 'get_backtest_runs', 'open_section', 'draft_paper_order']);
  assert.ok(requests[1].input.some(item => item.type === 'function_call_output' && item.call_id === 'n1'));
});

test('assistant summarizes saved backtests without exposing a full trade ledger', async () => {
  const requests = [];
  const responses = [completed([{ type: 'function_call', name: 'get_backtest_runs', call_id: 'b1', arguments: '{"limit":1}' }]),
    completed([message('The latest SPY simulation returned 5%.')])];
  const assistant = createSiteAssistant({ config: { openaiKey: 'test', mode: 'paper' },
    store: { backtests: async limit => { assert.equal(limit, 1); return [{ id: 'run-1', strategy_id: 'sma', mode: 'paper',
      created_at: '2026-12-18T00:00:00Z', dataset: { symbol: 'SPY', bars: 252 }, parameters: { shortWindow: 20, longWindow: 31 },
      result: { summary: { totalReturnPct: 5 }, trades: [{ privateLargeLedger: true }] } }]; } },
    fetchImpl: async (_url, options) => { requests.push(JSON.parse(options.body)); return responses.shift(); } });
  const result = await assistant.chat([{ role: 'user', content: 'How did my latest backtest do?' }]);
  assert.match(result.answer, /SPY/);
  const data = JSON.parse(requests[1].input.find(item => item.call_id === 'b1' && item.type === 'function_call_output').output);
  assert.equal(data.runs[0].result.summary.totalReturnPct, 5);
  assert.equal(JSON.stringify(data).includes('privateLargeLedger'), false);
});

test('assistant reads recorded win/loss outcomes and drafts paper forms without broker submission', async () => {
  let submissions = 0; const requests = [];
  const responses = [completed([
    { type: 'function_call', name: 'get_journal_summary', call_id: 'j1', arguments: '{}' },
    { type: 'function_call', name: 'draft_paper_order', call_id: 'd1', arguments: '{"symbol":"QQQ","action":"BUY","qty":1}' },
  ]), completed([message('No completed trades yet. I prepared a QQQ paper draft; no order was placed.')])];
  const assistant = createSiteAssistant({ config: { openaiKey: 'test', key: 'paper', mode: 'paper', symbols: ['QQQ'] },
    store: { latestSnapshot: async () => ({ data: [] }), journalData: async () => [] },
    broker: { submit: async () => { submissions++; } },
    fetchImpl: async (_url, options) => { requests.push(JSON.parse(options.body)); return responses.shift(); } });
  const result = await assistant.chat([{ role: 'user', content: 'How many wins and losses? Prepare a one-share QQQ paper buy draft.' }]);
  assert.equal(submissions, 0);
  assert.deepEqual(result.actions, [{ type: 'paper_order_draft', draft: {
    symbol: 'QQQ', action: 'BUY', qty: 1, orderType: 'limit', limitPrice: '' } }]);
  const outputs = requests[1].input.filter(item => item.type === 'function_call_output');
  assert.equal(JSON.parse(outputs[0].output).account.completed, 0);
  assert.equal(JSON.parse(outputs[1].output).drafted, true);
});

test('assistant stops excessive tool calls before running any of them', async () => {
  let reads = 0;
  const assistant = createSiteAssistant({ config: { openaiKey: 'test-key' },
    fetchImpl: async () => completed(Array.from({ length: 5 }, (_, i) => ({ type: 'function_call', name: 'get_assessments',
      call_id: String(i), arguments: '{"symbol":"","limit":1}' }))),
    intelligence: { list: async () => { reads++; return []; } },
  });
  await assert.rejects(assistant.chat([{ role: 'user', content: 'Assess' }]), /tool limit/i);
  assert.equal(reads, 0);
});
