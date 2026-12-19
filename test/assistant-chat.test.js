import test from 'node:test';
import assert from 'node:assert/strict';
import { createSiteAssistant, validateChatMessages } from '../src/assistant/chat.js';

const message = text => ({ type: 'message', content: [{ type: 'output_text', text }] });
const completed = output => Response.json({ status: 'completed', model: 'gpt-6-luna', output });

test('assistant rejects invalid histories and requires an API key', async () => {
  assert.throws(() => validateChatMessages([{ role: 'assistant', content: 'hi' }]), /last chat message/i);
  assert.throws(() => validateChatMessages([{ role: 'user', content: 'x'.repeat(2001) }]), /2000/);
  const assistant = createSiteAssistant({ config: { openaiKey: '' } });
  assert.equal(assistant.status().available, false);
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
  assert.deepEqual(requests[0].tools.map(tool => tool.name), ['get_news', 'get_assessments', 'get_market_status', 'open_section']);
  assert.ok(requests[1].input.some(item => item.type === 'function_call_output' && item.call_id === 'n1'));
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
