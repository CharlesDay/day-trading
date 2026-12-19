import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config/index.js';
import { createLiveView } from '../src/broker/live-view.js';
const env = { ALPACA_PAPER_KEY: 'paper-key', ALPACA_PAPER_SECRET: 'paper-secret', ALPACA_LIVE_KEY: 'live-key', ALPACA_LIVE_SECRET: 'live-secret', NODE_ENV: 'test' };
test('live viewing remains optional and distinct from paper credentials', () => {
  assert.equal(loadConfig({}).liveView, null);
  assert.throws(() => loadConfig({ ...env, ALPACA_LIVE_SECRET: '' }), /Both live-account/);
  assert.throws(() => loadConfig({ ...env, ALPACA_LIVE_KEY: 'paper-key' }), /distinct/);
  assert.equal(loadConfig(env).mode, 'paper');
});
test('live view only issues GET requests to the live endpoint', async () => {
  const calls = [];
  const responses = {
    '/v2/account': { id: 'private-account-id', equity: '100', last_equity: '100', cash: '100', buying_power: '100', status: 'ACTIVE', trading_blocked: false },
    '/v2/positions': [], '/v2/orders': []
  };
  const view = createLiveView(loadConfig(env), { fetchImpl: async (url, options) => {
    const parsed = new URL(url); calls.push({ host: parsed.host, method: options.method });
    return Response.json(responses[parsed.pathname]);
  } });
  assert.equal(typeof view.submit, 'undefined'); assert.equal(typeof view.cancel, 'undefined');
  const result = await view.snapshot();
  assert.equal(result.account.id, undefined); assert.equal(result.account.equity, '100');
  assert.equal(calls.length, 3); assert.ok(calls.every(c => c.host === 'api.alpaca.markets' && c.method === 'GET'));
});
