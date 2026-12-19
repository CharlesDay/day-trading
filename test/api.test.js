import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createServer } from '../src/api/server.js';
import { fixture, signal } from './helpers.js';
async function api(t, options = {}) {
  const f = fixture(); const server = createServer({ ...f, streams: { status: () => ({ market: 'stopped', orders: 'stopped' }) }, logger: { error() {} }, ...options });
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { ...f, url: `http://127.0.0.1:${server.address().port}` };
}
test('API health includes mode; readiness stays false until reconciled', async t => {
  const f = await api(t); const health = await (await fetch(`${f.url}/health`)).json(); assert.equal(health.mode, 'paper');
  assert.equal((await fetch(`${f.url}/ready`)).status, 503); await f.engine.initialize(); assert.equal((await fetch(`${f.url}/ready`)).status, 200);
});
test('API blocks browser origin, DNS rebinding and unconfirmed mutations', async t => {
  const f = await api(t);
  assert.equal((await fetch(`${f.url}/health`, { headers: { Origin: 'https://evil.example' } })).status, 403);
  const hostileHostStatus = await new Promise((resolve, reject) => { const req = http.get(`${f.url}/health`, { headers: { Host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode); }); req.on('error', reject); });
  assert.equal(hostileHostStatus, 403);
  assert.equal((await fetch(`${f.url}/trading/start`, { method: 'POST', body: '{}' })).status, 403);
});
test('paper signal endpoint runs full pipeline and pagination rejects injection', async t => {
  const f = await api(t);
  const response = await fetch(`${f.url}/test/signals`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify(signal()) });
  assert.equal(response.status, 200); assert.equal((await response.json()).result.status, 'accepted');
  assert.equal((await fetch(`${f.url}/orders?limit=NaN`)).status, 400);
  assert.equal((await fetch(`${f.url}/openapi.json`)).status, 200);
});
test('same-origin dashboard request works while cross-origin requests remain blocked', async t => {
  const f = await api(t);
  const same = await fetch(`${f.url}/api/dashboard`, { headers: { Origin: f.url, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(same.status, 200); const body = await same.json(); assert.equal(body.mode, 'paper');
  assert.equal(body.journal.summary.account.completed, 0);
  assert.equal(body.allocation.positionCount, 0);
  assert.equal(body.allocation.remainingBeforeOrders, String(f.config.risk.MAX_PORTFOLIO_EXPOSURE));
  const foreign = await fetch(`${f.url}/api/dashboard`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
});

test('live account view is unconfigured without keys and no live mutation route exists', async t => {
  const f = await api(t); const r = await (await fetch(`${f.url}/api/live/overview`)).json();
  assert.equal(r.view, 'live'); assert.equal(r.configured, false); assert.equal(r.tradingEnabled, false);
  const post = await fetch(`${f.url}/api/live/overview`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: '{}' });
  assert.notEqual(post.status, 200);
});

test('news proposal paper submission is locked by default', async t => {
  const f = await api(t);
  const response = await fetch(`${f.url}/api/news/assessments/00000000-0000-4000-8000-000000000010/submit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: '{}',
  });
  assert.equal(response.status, 403);
  assert.equal(f.broker.submissions, 0);
});

test('AI research endpoint requires an API key and never reaches broker orders by default', async t => {
  const f = await api(t);
  const response = await fetch(`${f.url}/api/news/assessments/00000000-0000-4000-8000-000000000010/analyze`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: '{}',
  });
  assert.equal(response.status, 503);
  assert.equal(f.broker.submissions, 0);
});
test('news assessment API includes an all-history scorecard', async t => {
  const f = await api(t);
  const response = await fetch(`${f.url}/api/news/assessments?limit=1`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.scorecard.total, 0);
  assert.equal(body.scorecard.horizons['1d'].accuracyPct, null);
  assert.deepEqual(body.assessments, []);
});
test('paper readiness is read only and reports setup blockers', async t => {
  const f = await api(t);
  const response = await fetch(`${f.url}/api/paper/readiness`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.readiness.runner.status, 'setup_needed');
  assert.equal(body.readiness.runner.checks.find(item => item.id === 'credentials').passed, false);
  assert.equal(f.broker.submissions, 0);
  assert.equal((await fetch(`${f.url}/openapi.json`).then(r => r.json())).paths['/paper/readiness'].get !== undefined, true);
});
test('paper acceptance preflight checks the broker without submitting an order', async t => {
  const config = { ...fixture().config, key: 'paper-test-key', secret: 'paper-test-secret' };
  const f = await api(t, { config });
  const ready = await (await fetch(`${f.url}/api/paper/acceptance/preflight`)).json();
  assert.equal(ready.preflight.ready, true);
  assert.equal(f.broker.submissions, 0);
  f.broker.isOpen = false;
  const closed = await (await fetch(`${f.url}/api/paper/acceptance/preflight`)).json();
  assert.equal(closed.preflight.ready, false);
  assert.equal(closed.preflight.checks.find(check => check.name === 'market_open').passed, false);
  assert.equal(f.broker.submissions, 0);
});
test('runner observation history is read only and CSV can be downloaded', async t => {
  const runner = { observationVersions: async () => [{ version: 3, completed: 2 }],
    observationReport: async version => version === 3 ? { version, summary: { completed: 2 }, trades: [] } : null,
    observationCsv: async version => version === 3 ? 'id,version\n1,3\n' : null };
  const f = await api(t, { runner });
  const versions = await fetch(`${f.url}/api/strategy/runner/observations`);
  assert.equal(versions.status, 200);
  assert.equal((await versions.json()).versions[0].version, 3);
  const report = await fetch(`${f.url}/api/strategy/runner/observations/3?limit=1&offset=0`);
  assert.equal(report.status, 200);
  assert.equal((await report.json()).report.summary.completed, 2);
  const csv = await fetch(`${f.url}/api/strategy/runner/observations/3.csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /runner-observe-v3.csv/);
  assert.equal(await csv.text(), 'id,version\n1,3\n');
  assert.equal((await fetch(`${f.url}/api/strategy/runner/observations/999`)).status, 404);
  assert.equal((await fetch(`${f.url}/api/strategy/runner/observations/3?limit=999`)).status, 400);
  assert.equal(f.broker.submissions, 0);
});
test('execution quality endpoint is bounded and never submits an order', async t => {
  const f = await api(t);
  f.store.query = async sql => sql.includes('count(*)::int AS total FROM orders') ? { rows: [{ total: 0 }] } : { rows: [] };
  const response = await fetch(`${f.url}/api/execution/quality?limit=10&offset=0`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.execution.total, 0);
  assert.deepEqual(body.execution.orders, []);
  assert.equal((await fetch(`${f.url}/api/execution/quality?limit=101`)).status, 400);
  assert.equal(f.broker.submissions, 0);
});
test('runner replay saves research without invoking broker order submission', async t => {
  const runner = { row: async () => ({ version: 7, values: { symbol: 'SPY', shortWindow: 6, longWindow: 18 } }) };
  const replay = { config: row => ({ defaults: { from: '2026-12-01', to: '2026-12-18' }, runnerVersion: row.version }),
    run: async (body, row) => ({ dataset: { symbol: row.values.symbol, feed: 'iex' },
      parameters: { ...body, runner: row.values, runnerVersion: row.version },
      result: { summary: { completedTrades: 1 }, trades: [{ pnl: 2 }] } }) };
  const f = await api(t, { runner, runnerReplay: replay });
  let saved;
  f.store.saveBacktest = async run => { saved = { id: '00000000-0000-4000-8000-000000000042',
    strategy_id: run.strategyId, strategy_version: run.strategyVersion,
    dataset: run.dataset, parameters: run.parameters, result: run.result, checks_requested: false }; return saved; };
  f.store.backtests = async () => [{ ...saved, result: { summary: saved.result.summary } }];
  f.store.backtest = async () => saved;
  const config = await (await fetch(`${f.url}/api/strategy/runner/replay/config`)).json();
  assert.equal(config.replay.runnerVersion, 7);
  const response = await fetch(`${f.url}/api/strategy/runner/replay`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' },
    body: JSON.stringify({ from: '2026-12-01', to: '2026-12-18' }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.result.trades.length, 1);
  const history = await (await fetch(`${f.url}/api/strategy/runner/replays`)).json();
  assert.equal(history.runs[0].result.trades, undefined);
  const detail = await (await fetch(`${f.url}/api/strategy/runner/replays/${saved.id}`)).json();
  assert.equal(detail.run.result.trades[0].pnl, 2);
  assert.equal(f.broker.submissions, 0);
});
test('runner parameter search saves the separate train/holdout report without orders', async t => {
  const runner = { row: async () => ({ version: 9, values: { symbol: 'SPY', shortWindow: 6, longWindow: 18 } }) };
  const runnerSweep = { config: row => ({ runnerVersion: row.version, grid: { combinations: 49 } }),
    run: async (body, row) => ({ dataset: { symbol: row.values.symbol, sha256: 'hash' },
      parameters: { ...body, runner: row.values, runnerVersion: row.version },
      result: { grid: { candidates: 49, eligible: 8 }, leader: { shortWindow: 5, longWindow: 21 },
        candidates: [], trades: [{ pnl: 1 }], curve: [] } }) };
  const f = await api(t, { runner, runnerSweep });
  let saved;
  f.store.saveBacktest = async run => { saved = { id: '00000000-0000-4000-8000-000000000043',
    strategy_id: run.strategyId, strategy_version: run.strategyVersion,
    dataset: run.dataset, parameters: run.parameters, result: run.result, checks_requested: false }; return saved; };
  f.store.backtests = async () => [{ ...saved, result: { ...saved.result, trades: undefined, curve: undefined } }];
  f.store.backtest = async () => saved;
  const config = await (await fetch(`${f.url}/api/strategy/runner/sweep/config`)).json();
  assert.equal(config.sweep.grid.combinations, 49);
  const response = await fetch(`${f.url}/api/strategy/runner/sweep`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' },
    body: JSON.stringify({ from: '2026-11-30', to: '2026-12-14' }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.result.leader.longWindow, 21);
  assert.equal((await fetch(`${f.url}/api/strategy/runner/sweeps`)).status, 200);
  assert.equal((await fetch(`${f.url}/api/strategy/runner/sweeps/${saved.id}`)).status, 200);
  assert.equal(f.broker.submissions, 0);
});
test('walk-forward endpoint saves three-fold research without brokerage submission', async t => {
  const runner = { row: async () => ({ version: 5, values: { symbol: 'SPY', shortWindow: 6, longWindow: 18 } }) };
  const runnerWalkForward = { config: row => ({ runnerVersion: row.version }),
    run: async (body, row) => ({ dataset: { symbol: row.values.symbol, sha256: 'hash' },
      parameters: { ...body, runner: row.values, runnerVersion: row.version },
      result: { sessions: 20, folds: [{ number: 1 }, { number: 2 }, { number: 3 }],
        summary: { foldsWithLeader: 3 }, trades: [{ pnl: 1 }] } }) };
  const f = await api(t, { runner, runnerWalkForward });
  let saved;
  f.store.saveBacktest = async run => { saved = { id: '00000000-0000-4000-8000-000000000044',
    strategy_id: run.strategyId, strategy_version: run.strategyVersion,
    dataset: run.dataset, parameters: run.parameters, result: run.result, checks_requested: false }; return saved; };
  f.store.backtests = async () => [{ ...saved, result: { ...saved.result, trades: undefined } }];
  f.store.backtest = async () => saved;
  assert.equal((await fetch(`${f.url}/api/strategy/runner/walk-forward/config`)).status, 200);
  const response = await fetch(`${f.url}/api/strategy/runner/walk-forward`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' },
    body: JSON.stringify({ from: '2026-12-01', to: '2026-12-29' }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.result.folds.length, 3);
  assert.equal((await fetch(`${f.url}/api/strategy/runner/walk-forwards`)).status, 200);
  assert.equal((await fetch(`${f.url}/api/strategy/runner/walk-forwards/${saved.id}`)).status, 200);
  assert.equal(f.broker.submissions, 0);
});

test('operations alert endpoint reads current state and never submits an order', async t => {
  const f = await api(t);
  await f.engine.initialize();
  const response = await fetch(`${f.url}/api/operations/alerts`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.operations.status, 'clear');
  assert.equal(f.broker.submissions, 0);
});
test('incident history endpoint is read only and bounded', async t => {
  const operationsMonitor = { snapshot: async () => ({ status: 'clear', alerts: [] }),
    history: async limit => [{ code: 'broker_stale', observations: limit, resolved_at: null }] };
  const f = await api(t, { operationsMonitor });
  const response = await fetch(`${f.url}/api/operations/incidents?limit=20`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).incidents[0].observations, 20);
  assert.equal((await fetch(`${f.url}/api/operations/incidents?limit=101`)).status, 400);
  assert.equal(f.broker.submissions, 0);
});

test('chat status and read-only chat endpoint do not submit broker orders', async t => {
  const f = await api(t, { assistant: {
    status: () => ({ available: true, tools: ['news'], tradingEnabled: false }),
    chat: async messages => ({ answer: `Saw: ${messages[0].content}`, actions: [], sources: [] }),
  } });
  const status = await (await fetch(`${f.url}/api/assistant/status`)).json();
  assert.equal(status.assistant.tradingEnabled, false);
  const response = await fetch(`${f.url}/api/assistant/chat`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Get news' }] }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.answer, 'Saw: Get news');
  assert.equal(f.broker.submissions, 0);
});

test('paper order preview endpoint returns risk checks without broker submission', async t => {
  const f = await api(t);
  const response = await fetch(`${f.url}/api/orders/preview`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' },
    body: JSON.stringify({ symbol: 'QQQ', action: 'BUY', qty: 1, orderType: 'limit', limitPrice: '500.00' }),
  });
  assert.equal(response.status, 200);
  const body = await response.json(); assert.equal(body.result.risk.approved, true);
  assert.equal(f.broker.submissions, 0); assert.equal(f.store.signals.size, 0);
});

test('ChatGPT callback accepts the cross-site redirect only with a valid server-side state', async t => {
  let callback = 0;
  const f = await api(t, { chatgptAuth: {
    complete: async params => { assert.equal(params.get('state'), 'valid-state'); callback++; },
    begin: async ({ port }) => ({ authorizeUrl: `https://auth.openai.com/api/accounts/authorize?port=${port}` }),
    selectProvider: async () => ({ provider: 'api_key' }),
    status: async () => ({ provider: 'api_key', connected: false, accounts: [] }),
  } });
  const connect = await fetch(`${f.url}/api/assistant/chatgpt/connect`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: '{}' });
  assert.equal(connect.status, 200);
  assert.equal(new URL((await connect.json()).result.authorizeUrl).searchParams.get('port'), String(new URL(f.url).port));
  const callbackResponse = await new Promise((resolve, reject) => {
    const req = http.get(`${f.url}/auth/callback?state=valid-state`, { headers: { 'Sec-Fetch-Site': 'cross-site' } }, res => {
      res.resume(); resolve({ status: res.statusCode, location: res.headers.location });
    }); req.on('error', reject);
  });
  assert.equal(callbackResponse.status, 303); assert.equal(callbackResponse.location, '/?chatgpt=connected');
  assert.equal(callback, 1);
  const blocked = await fetch(`${f.url}/api/assistant/chatgpt/connect`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm', Origin: 'https://evil.example' }, body: '{}' });
  assert.equal(blocked.status, 403);
});

test('settings are validated, persisted as pending and stop paper entries', async t => {
  const f = await api(t);
  const headers = { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' };
  const post = values => fetch(`${f.url}/api/settings`, { method: 'POST', headers, body: JSON.stringify({ values }) });
  assert.equal((await post({ ALPACA_LIVE_KEY: 'x' })).status, 400);
  assert.equal((await post({ MAX_ORDER_VALUE: 250 })).status, 200);
  const settings = await (await fetch(`${f.url}/api/settings`)).json();
  assert.equal(settings.saved.MAX_ORDER_VALUE, '250'); assert.equal(settings.pendingRestart, true);
  assert.equal((await f.store.state()).enabled, false);
});

test('account switch requires configured target credentials and preserves active mode', async t => {
  const f = await api(t);
  const before = await f.store.state();
  const response = await fetch(`${f.url}/api/trading/environment`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify({ mode: 'live' }) });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /credentials/);
  assert.equal((await f.store.state()).enabled, before.enabled);
});

test('strategy API saves completed runs and reopens their full ledger without broker orders', async t => {
  const report = { values: { maPeriod: 16 }, dataset: { file: 'fixture.csv' },
    baseline: { trades: 1, totalR: 2 }, trades: [{ r: 2 }] };
  const f = await api(t, { backtest: {
    config: async () => ({ defaults: report.values }),
    run: async body => { if (body.checks !== false) throw new Error('checks must be false'); return report; },
  } });
  let saved;
  f.store.saveBacktest = async run => (saved = { id: '12345678-1234-1234-1234-123456789abc', mode: 'paper',
    strategy_id: run.strategyId, strategy_version: run.strategyVersion, dataset: run.dataset,
    parameters: run.parameters, result: run.result, checks_requested: run.checksRequested });
  f.store.backtests = async () => [{ ...saved, result: { baseline: saved.result.baseline } }];
  f.store.backtest = async id => id === saved.id ? saved : undefined;
  const post = body => fetch(`${f.url}/api/strategy/backtest`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify(body) });
  assert.equal((await (await fetch(`${f.url}/api/strategy/backtest/config`)).json()).backtest.defaults.maPeriod, 16);
  assert.equal((await post({ checks: 'invalid' })).status, 400);
  assert.equal(saved, undefined);
  const response = await post({ values: report.values, checks: false });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result.result.trades, undefined);
  const history = await (await fetch(`${f.url}/api/strategy/backtests`)).json();
  assert.equal(history.runs[0].id, saved.id);
  assert.equal(history.runs[0].result.trades, undefined);
  const detail = await (await fetch(`${f.url}/api/strategy/backtests/${saved.id}`)).json();
  assert.deepEqual(detail.run.result.trades, report.trades);
  assert.deepEqual(detail.run.parameters, report.values);
  assert.equal((await fetch(`${f.url}/api/strategy/backtests?limit=NaN`)).status, 400);
  assert.equal((await fetch(`${f.url}/api/strategy/backtests/00000000-0000-0000-0000-000000000000`)).status, 404);
  assert.equal(f.broker.submissions, 0);
});

test('equity backtest API saves research results separately without broker orders', async t => {
  const report = { parameters: { symbol: 'SPY', strategy: 'buy-and-hold' }, dataset: { symbol: 'SPY', bars: 3 },
    result: { summary: { totalReturnPct: 5 }, trades: [{ pnl: 50 }], curve: [{ equity: 1000 }] } };
  const f = await api(t, { equityBacktest: { config: () => ({ defaults: report.parameters }), run: async () => report } });
  let saved;
  f.store.saveBacktest = async run => (saved = { id: '12345678-1234-1234-1234-123456789abc', mode: 'paper',
    strategy_id: run.strategyId, strategy_version: run.strategyVersion, dataset: run.dataset,
    parameters: run.parameters, result: run.result, checks_requested: false });
  f.store.backtests = async (_limit, _offset, strategyId) => strategyId === saved.strategy_id ? [{ ...saved,
    result: { summary: saved.result.summary } }] : [];
  f.store.backtest = async id => id === saved.id ? saved : undefined;
  const response = await fetch(`${f.url}/api/strategy/equity/backtest`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify(report.parameters) });
  assert.equal(response.status, 200);
  assert.equal(saved.strategy_id, 'equity-daily-research');
  const history = await (await fetch(`${f.url}/api/strategy/equity/backtests`)).json();
  assert.equal(history.runs[0].result.trades, undefined);
  const detail = await (await fetch(`${f.url}/api/strategy/equity/backtests/${saved.id}`)).json();
  assert.deepEqual(detail.run.result.trades, report.result.trades);
  assert.equal((await fetch(`${f.url}/api/strategy/backtests/${saved.id}`)).status, 404);
  assert.equal(f.broker.submissions, 0);
});

test('equity parameter search API saves separately and submits no orders', async t => {
  const report = { parameters: { symbol: 'TSLA', grid: { trainPct: 70 } }, dataset: { bars: 100 },
    result: { candidatesTested: 2, top: [{ shortWindow: 20, longWindow: 31, training: { returnPct: 90 } }] } };
  const f = await api(t, { equitySweep: { config: () => ({ defaults: report.parameters.grid }), run: async () => report } });
  let saved;
  f.store.saveBacktest = async run => (saved = { id: '12345678-1234-1234-1234-123456789abc', mode: 'paper',
    strategy_id: run.strategyId, strategy_version: run.strategyVersion, dataset: run.dataset,
    parameters: run.parameters, result: run.result, checks_requested: false });
  f.store.backtests = async (_limit, _offset, strategyId) => strategyId === saved.strategy_id ? [saved] : [];
  f.store.backtest = async id => id === saved.id ? saved : undefined;
  const response = await fetch(`${f.url}/api/strategy/equity/sweep`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify({ values: { symbol: 'TSLA' } }) });
  assert.equal(response.status, 200);
  assert.equal(saved.strategy_id, 'equity-sma-sweep');
  const history = await (await fetch(`${f.url}/api/strategy/equity/sweeps`)).json();
  assert.equal(history.runs[0].result.candidatesTested, 2);
  const detail = await (await fetch(`${f.url}/api/strategy/equity/sweeps/${saved.id}`)).json();
  assert.equal(detail.run.result.top[0].longWindow, 31);
  assert.equal((await fetch(`${f.url}/api/strategy/equity/backtests/${saved.id}`)).status, 404);
  assert.equal(f.broker.submissions, 0);
});
