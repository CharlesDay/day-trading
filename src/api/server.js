import http from 'node:http';
import { serveUi } from './static.js';
import { createDashboard } from '../reporting/dashboard.js';
import { buildJournal } from '../reporting/journal.js';
import { loadExecutionQuality } from '../reporting/execution-quality.js';
import { loadConfig } from '../config/index.js';
import { editableValues, validateEditable, EDITABLE_KEYS } from '../config/editable.js';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { chicagoTime } from '../time.js';
import { descriptor } from '../strategy/controlled.js';
import { backtestDescriptor, createBacktestService } from '../strategy/backtest-service.js';
import { equityDescriptor, createEquityBacktestService } from '../strategy/equity-backtest-service.js';
import { sweepDescriptor, createEquitySweepService } from '../strategy/equity-sweep.js';
import { createNewsService } from '../news/service.js';
import { createNewsIntelligence } from '../news/intelligence.js';
import { createPaperAcceptance } from '../acceptance/paper.js';
import { createRunnerReplayService, runnerReplayDescriptor } from '../strategy/runner-replay-service.js';
import { createRunnerSweepService, runnerSweepDescriptor } from '../strategy/runner-sweep.js';
import { buildPaperReadiness } from '../operations/paper-readiness.js';
import { createOperationalMonitor } from '../operations/monitor.js';
import { createRunnerWalkForwardService, runnerWalkForwardDescriptor } from '../strategy/runner-walk-forward.js';
import { createSiteAssistant } from '../assistant/chat.js';
import { createChatGptAuth } from '../assistant/chatgpt-auth.js';
function fail(message, status = 400) { const e = new Error(message); e.statusCode = status; throw e; }
function backtestRecord(row) {
  return { id: row.id, mode: row.mode, strategyId: row.strategy_id, strategyVersion: row.strategy_version,
    dataset: row.dataset, parameters: row.parameters, result: row.result,
    checksRequested: row.checks_requested, createdAt: row.created_at };
}
function assessmentRecord(row) {
  return { id: row.id, mode: row.mode, symbol: row.symbol, version: row.version,
    assessedAt: row.assessed_at, price: Number(row.price), evidence: row.evidence,
    assessment: row.assessment, proposal: row.proposal, reviewStatus: row.review_status,
    reviewedAt: row.reviewed_at, outcomes: row.outcomes, execution: row.execution,
    aiAnalysis: row.ai_analysis, aiAnalyzedAt: row.ai_analyzed_at };
}
async function jsonBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail('Content-Type must be application/json', 415);
  let body = ''; let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16384) fail('Request body exceeds 16 KB', 413);
    body += chunk;
  }
  try { return JSON.parse(body || '{}'); } catch { fail('Invalid JSON'); }
}
export function createServer({ engine, store, broker, liveView = null, paperView = null, onRestart = () => {}, config, streams, logger,
  backtest = createBacktestService(), equityBacktest = null, equitySweep = null, runner = null, runnerReplay = null, runnerSweep = null,
  runnerWalkForward = null, operationsMonitor = null,
  assistant = null, chatgptAuth = null, autoObserveNews = false }) {
  const equityResearch = equityBacktest ?? createEquityBacktestService({ broker });
  const sweepResearch = equitySweep ?? createEquitySweepService({ broker });
  const runnerResearch = runnerReplay ?? createRunnerReplayService({ broker, feed: config.feed });
  const runnerSearch = runnerSweep ?? createRunnerSweepService({ broker, feed: config.feed });
  const runnerValidation = runnerWalkForward ?? createRunnerWalkForwardService({ broker, feed: config.feed });
  const monitor = operationsMonitor ?? createOperationalMonitor({ engine, store, broker, runner, config, streams });
  const news = createNewsService({ broker, logger });
  news.start();
  const acceptance = createPaperAcceptance({ engine, store, broker, config });
  const intelligence = createNewsIntelligence({ broker, news, store, engine, config, acceptance, logger });
  const auth = chatgptAuth ?? createChatGptAuth();
  const siteAssistant = assistant ?? createSiteAssistant({ config, news, intelligence, broker, engine, store, auth });
  if (autoObserveNews) intelligence.start();
  const dashboard = createDashboard({ engine, store, broker, config, streams });
  const server = http.createServer(async (req, res) => {
    const requestId = randomUUID();
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ mode: config.mode, requestId, ...data }));
    };
    try {
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) fail('Local Host header required', 403);
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/auth/callback') {
        try { await auth.complete(url.searchParams); res.writeHead(303, { Location: '/?chatgpt=connected', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); }
        catch (error) { logger.error({ event: 'chatgpt_auth_failed', message: error.message });
          res.writeHead(303, { Location: '/?chatgpt=error', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); }
        res.end(); return;
      }
      const expectedOrigin = `http://${req.headers.host}`;
      if ((req.headers.origin && req.headers.origin !== expectedOrigin) ||
        (req.headers['sec-fetch-site'] && !['none', 'same-origin'].includes(req.headers['sec-fetch-site']))) fail('Cross-origin requests are disabled', 403);
      const path = url.pathname.startsWith('/api/') ? url.pathname.slice(4) : url.pathname;
      if (!url.pathname.startsWith('/api/') && await serveUi(req, res, path)) return;
      if (req.method === 'GET') {
        if (path === '/health') return reply(200, { status: 'alive' });
        if (path === '/assistant/status') return reply(200, { assistant: await siteAssistant.status() });
        if (path === '/openapi.json') return reply(200, openapi());
        if (path === '/strategy/backtest/config') return reply(200, { backtest: await backtest.config() });
        if (path === '/strategy/equity/config') return reply(200, { backtest: equityResearch.config() });
        if (path === '/strategy/equity/sweep/config') return reply(200, { sweep: sweepResearch.config() });
        if (path === '/strategy/runner') {
          if (!runner) fail('Parameter runner is unavailable', 503);
          return reply(200, { runner: await engine.run(() => runner.status()) });
        }
        if (path === '/strategy/runner/observations') {
          if (!runner) fail('Parameter runner is unavailable', 503);
          const limit = Number(url.searchParams.get('limit') ?? 20);
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('Invalid pagination');
          return reply(200, { versions: await engine.run(() => runner.observationVersions(limit)) });
        }
        const observationPath = /^\/strategy\/runner\/observations\/([1-9]\d*)(\.csv)?$/.exec(path);
        if (observationPath) {
          if (!runner) fail('Parameter runner is unavailable', 503);
          const version = Number(observationPath[1]);
          if (!Number.isSafeInteger(version) || version > 2147483647) fail('Invalid runner version');
          if (observationPath[2]) {
            const csv = await engine.run(() => runner.observationCsv(version));
            if (csv === null) fail('Runner observation version not found', 404);
            res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="runner-observe-v${version}.csv"`,
              'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
            res.end(csv); return;
          }
          const limit = Number(url.searchParams.get('limit') ?? 50);
          const offset = Number(url.searchParams.get('offset') ?? 0);
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
            !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination');
          const report = await engine.run(() => runner.observationReport(version, { limit, offset }));
          if (!report) fail('Runner observation version not found', 404);
          return reply(200, { report });
        }
        if (path === '/strategy/runner/replay/config') {
          if (!runner) fail('Parameter runner is unavailable', 503);
          return reply(200, { replay: runnerResearch.config(await engine.run(() => runner.row())) });
        }
        if (path === '/strategy/runner/sweep/config') {
          if (!runner) fail('Parameter runner is unavailable', 503);
          return reply(200, { sweep: runnerSearch.config(await engine.run(() => runner.row())) });
        }
        if (path === '/strategy/runner/walk-forward/config') {
          if (!runner) fail('Parameter runner is unavailable', 503);
          return reply(200, { walkForward: runnerValidation.config(await engine.run(() => runner.row())) });
        }
        if (path === '/news' || path === '/news/movers' || path === '/news/watchlist') {
          if (!config.key) fail('Connect an Alpaca account to load market news', 503);
        }
        if (path === '/news') {
          const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
          const limit = Number(url.searchParams.get('limit') ?? 30);
          return reply(200, { news: await news.articles({ symbol, limit }) });
        }
        if (path === '/news/movers') {
          const top = Number(url.searchParams.get('top') ?? 8);
          return reply(200, { movers: await news.movers(top) });
        }
        if (path === '/news/watchlist') return reply(200, { watchlist: await news.watchlist() });
        if (path === '/news/assessments') {
          const symbol = (url.searchParams.get('symbol') ?? '').trim().toUpperCase();
          const limit = Number(url.searchParams.get('limit') ?? 30);
          return reply(200, { agent: intelligence.status(), acceptance: await acceptance.status(),
            scorecard: await intelligence.scorecard(),
            assessments: (await intelligence.list({ symbol, limit })).map(assessmentRecord) });
        }
        if (path === '/paper/acceptance') return reply(200, { acceptance: await acceptance.status() });
        if (path === '/paper/acceptance/preflight') return reply(200, { preflight: await acceptance.preflight() });
        if (path === '/paper/readiness') {
          const current = await engine.run(async () => {
            const state = await store.state();
            const runnerStatus = runner ? await runner.status() : null;
            return { state, acceptance: runnerStatus?.paperAcceptance ?? await acceptance.current(),
              runner: runnerStatus, unresolvedCount: (await store.unresolved()).length };
          });
          let clock = null;
          if (config.key) { try { clock = await broker.clock(); } catch { /* Report clock unavailable. */ } }
          return reply(200, { readiness: buildPaperReadiness({ mode: config.mode, config, ...current,
            reconciled: engine.reconciled, lastReconciledAt: engine.lastReconciledAt,
            clock, streams: streams.status() }) });
        }
        if (path === '/operations/alerts') return reply(200, { operations: await monitor.snapshot() });
        if (path === '/execution/quality') {
          const limit = Number(url.searchParams.get('limit') ?? 50);
          const offset = Number(url.searchParams.get('offset') ?? 0);
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
            !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination');
          return reply(200, { execution: await engine.run(() => loadExecutionQuality(store, { limit, offset })) });
        }
        if (path === '/operations/incidents') {
          const limit = Number(url.searchParams.get('limit') ?? 30);
          if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('Invalid pagination');
          return reply(200, { incidents: await monitor.history(limit) });
        }
        const result = await engine.run(async () => {
          if (path === '/strategy/runner/walk-forwards') {
            const limit = Number(url.searchParams.get('limit') ?? 20);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('Invalid pagination');
            return { runs: (await store.backtests(limit, 0, runnerWalkForwardDescriptor.id)).map(backtestRecord) };
          }
          if (path.startsWith('/strategy/runner/walk-forwards/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid validation ID');
            const run = await store.backtest(id);
            if (!run || run.strategy_id !== runnerWalkForwardDescriptor.id) fail('Walk-forward run not found', 404);
            return { run: backtestRecord(run) };
          }
          if (path === '/strategy/runner/sweeps') {
            const limit = Number(url.searchParams.get('limit') ?? 20);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('Invalid pagination');
            return { runs: (await store.backtests(limit, 0, runnerSweepDescriptor.id)).map(backtestRecord) };
          }
          if (path.startsWith('/strategy/runner/sweeps/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid search ID');
            const run = await store.backtest(id);
            if (!run || run.strategy_id !== runnerSweepDescriptor.id) fail('Runner search not found', 404);
            return { run: backtestRecord(run) };
          }
          if (path === '/strategy/runner/replays') {
            const limit = Number(url.searchParams.get('limit') ?? 20);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('Invalid pagination');
            return { runs: (await store.backtests(limit, 0, runnerReplayDescriptor.id)).map(backtestRecord) };
          }
          if (path.startsWith('/strategy/runner/replays/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid replay ID');
            const run = await store.backtest(id);
            if (!run || run.strategy_id !== runnerReplayDescriptor.id) fail('Runner replay not found', 404);
            return { run: backtestRecord(run) };
          }
          if (path === '/strategy/equity/sweeps') {
            const limit = Number(url.searchParams.get('limit') ?? 20); const offset = Number(url.searchParams.get('offset') ?? 0);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination');
            return { runs: (await store.backtests(limit, offset, sweepDescriptor.id)).map(backtestRecord), limit, offset };
          }
          if (path.startsWith('/strategy/equity/sweeps/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid search ID');
            const run = await store.backtest(id);
            if (!run || run.strategy_id !== sweepDescriptor.id) fail('Parameter search not found', 404);
            return { run: backtestRecord(run) };
          }
          if (path === '/strategy/equity/backtests') {
            const limit = Number(url.searchParams.get('limit') ?? 20); const offset = Number(url.searchParams.get('offset') ?? 0);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination');
            return { runs: (await store.backtests(limit, offset, equityDescriptor.id)).map(backtestRecord), limit, offset };
          }
          if (path.startsWith('/strategy/equity/backtests/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid backtest ID');
            const run = await store.backtest(id);
            if (!run || run.strategy_id !== equityDescriptor.id) fail('Equity backtest not found', 404);
            return { run: backtestRecord(run) };
          }
          if (path === '/strategy/backtests') {
            const limit = Number(url.searchParams.get('limit') ?? 50); const offset = Number(url.searchParams.get('offset') ?? 0);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination');
            return { runs: (await store.backtests(limit, offset, backtestDescriptor.id)).map(backtestRecord), limit, offset };
          }
          if (path.startsWith('/strategy/backtests/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid backtest ID');
            const run = await store.backtest(id);
            if (!run || run.strategy_id !== backtestDescriptor.id) fail('Backtest not found', 404);
            return { run: backtestRecord(run) };
          }
          if (path === '/settings') { const state = await store.state(); return { active: editableValues(config), saved: state.settings ?? {}, pendingRestart: Boolean(state.settingsPending), editableKeys: EDITABLE_KEYS, note: 'Changes apply after npm start. Credentials stay in .env; use the account switch for the active mode.' }; }
          if (path === '/paper/overview') return paperView ? { view: 'paper', snapshot: await paperView.snapshot() } : { view: 'paper', configured: false, snapshot: null };
          if (path === '/live/overview') return liveView ? { view: 'live', tradingEnabled: false, snapshot: await liveView.snapshot() } : { view: 'live', tradingEnabled: false, configured: false, snapshot: null };
          if (path === '/dashboard') return dashboard();
          if (path === '/journal') {
            const positions = (await store.latestSnapshot('positions'))?.data ?? [];
            return { journal: buildJournal(await store.journalData(), positions) };
          }
          if (path.startsWith('/audit/signals/')) {
            const id = path.split('/').at(-1);
            if (!/^[0-9a-f-]{36}$/i.test(id)) fail('Invalid signal ID');
            const audit = await store.signalAudit(id);
            if (!audit) fail('Signal not found', 404);
            return { audit };
          }
          if (path === '/ready') {
            await store.query('SELECT 1');
            const fresh = engine.lastReconciledAt && Date.now() - Date.parse(engine.lastReconciledAt) < Math.max(config.reconcileIntervalMs * 3, 60000);
            return { httpStatus: engine.reconciled && fresh ? 200 : 503, ready: Boolean(engine.reconciled && fresh), streams: streams.status() };
          }
          if (path === '/status' || path === '/risk/status') return { state: await store.state(), risk: config.risk,
            reportingTime: chicagoTime(), reconciled: engine.reconciled, lastReconciledAt: engine.lastReconciledAt, streams: streams.status(), symbols: config.symbols };
          if (path === '/account') return { account: await broker.account() };
          if (path === '/positions') return { positions: await broker.positions() };
          if (path === '/clock') return { clock: await broker.clock() };
          if (path === '/calendar') {
            const start = url.searchParams.get('start'); const end = url.searchParams.get('end');
            if (![start, end].every(v => /^\d{4}-\d{2}-\d{2}$/.test(v ?? ''))) fail('Calendar requires start and end YYYY-MM-DD');
            return { calendar: await broker.calendar(start, end) };
          }
          if (path === '/strategies') return { strategies: [descriptor] };
          if (path === '/performance') {
            const a = await broker.account();
            return { equity: a.equity, previousCloseEquity: a.lastEquity,
              equityChangeSincePreviousClose: new Decimal(a.equity).minus(a.lastEquity).toString(),
              note: 'Account-wide equity change; includes unrealized P&L and cash flows. Not strategy performance.' };
          }
          if (path === '/market/latest' || path === '/market/bars') {
            const symbol = url.searchParams.get('symbol') ?? 'QQQ';
            if (!config.symbols.includes(symbol)) fail('Symbol is not allowed');
            if (path.endsWith('latest')) return { market: await broker.latest(symbol) };
            const data = await broker.bars(symbol, { start: url.searchParams.get('start'), end: url.searchParams.get('end'),
              pageToken: url.searchParams.get('pageToken') });
            for (const bar of data.bars) await store.market('historical_bar', bar);
            return data;
          }
          if (path === '/broker/orders') {
            const status = url.searchParams.get('status') ?? 'all';
            if (!['open', 'closed', 'all'].includes(status)) fail('Invalid order status');
            return { orders: await broker.orders({ status, until: url.searchParams.get('until') }),
              note: 'At most 500 rows; until supplies the next historical boundary.' };
          }
          const collections = { '/orders': 'orders', '/signals': 'signals', '/trades': 'fills', '/audit/decisions': 'decisions',
            '/audit/risk': 'risk_evaluations', '/audit/order-events': 'order_events', '/audit/events': 'events', '/audit/snapshots': 'snapshots', '/audit/sessions': 'sessions' };
          if (collections[path]) {
            const limit = Number(url.searchParams.get('limit') ?? 100); const offset = Number(url.searchParams.get('offset') ?? 0);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500 || !Number.isSafeInteger(offset) || offset < 0) fail('Invalid pagination');
            return { items: await store.list(collections[path], limit, offset), limit, offset };
          }
          fail('Route not found', 404);
        });
        return reply(result.httpStatus ?? 200, result);
      }
      if (req.method !== 'POST') fail('Method not allowed', 405);
      if (req.headers['x-local-action'] !== 'confirm') fail('Sensitive operations require X-Local-Action: confirm', 403);
      const body = await jsonBody(req);
      if (!body || Array.isArray(body) || typeof body !== 'object') fail('JSON object required');
      if (config.mode !== 'paper' && !['/trading/stop', '/trading/kill-switch', '/trading/environment', '/strategy/backtest', '/strategy/runner/replay', '/strategy/runner/sweep', '/strategy/runner/walk-forward', '/strategy/equity/backtest', '/strategy/equity/sweep', '/news/assessments', '/assistant/chat', '/assistant/chatgpt/connect', '/assistant/chatgpt/disconnect', '/assistant/provider'].includes(path) &&
        !/^\/news\/assessments\/[0-9a-f-]{36}\/analyze$/i.test(path)) fail('Live operations unavailable in Phase 1', 403);
      let data;
      if (path === '/paper/acceptance/record') data = await acceptance.record(body);
      else if (path === '/assistant/chat') data = await siteAssistant.chat(body.messages);
      else if (path === '/assistant/chatgpt/connect') data = await auth.begin({ port: Number(req.headers.host.split(':')[1] ?? 80), clientId: body.clientId ?? null });
      else if (path === '/assistant/chatgpt/disconnect') data = await auth.disconnect();
      else if (path === '/assistant/provider') data = await auth.selectProvider(body.provider, body.clientId ?? null);
      else if (path === '/orders/preview') data = await engine.previewPaperOrder(body);
      else if (path === '/news/assessments') data = assessmentRecord(await intelligence.assess(body.symbol));
      else if (/^\/news\/assessments\/[0-9a-f-]{36}\/analyze$/i.test(path)) {
        data = assessmentRecord(await intelligence.analyze(path.split('/')[3]));
      }
      else if (/^\/news\/assessments\/[0-9a-f-]{36}\/review$/i.test(path)) {
        data = assessmentRecord(await intelligence.review(path.split('/')[3], body.decision));
      }
      else if (/^\/news\/assessments\/[0-9a-f-]{36}\/submit$/i.test(path)) {
        data = assessmentRecord(await intelligence.submitApproved(path.split('/')[3]));
      }
      else if (/^\/news\/assessments\/[0-9a-f-]{36}\/close$/i.test(path)) {
        data = assessmentRecord(await intelligence.closePosition(path.split('/')[3]));
      }
      else if (path === '/strategy/runner') {
        if (!runner) fail('Parameter runner is unavailable', 503);
        data = await engine.run(() => runner.configure(body));
      }
      else if (path === '/strategy/runner/replay') {
        if (!runner) fail('Parameter runner is unavailable', 503);
        const current = await engine.run(() => runner.row());
        const report = await runnerResearch.run(body, current);
        const saved = await engine.run(() => store.saveBacktest({ strategyId: runnerReplayDescriptor.id,
          strategyVersion: runnerReplayDescriptor.version, dataset: report.dataset, parameters: report.parameters,
          result: report.result, checksRequested: false }));
        data = backtestRecord(saved);
      }
      else if (path === '/strategy/runner/sweep') {
        if (!runner) fail('Parameter runner is unavailable', 503);
        const current = await engine.run(() => runner.row());
        const report = await runnerSearch.run(body, current);
        const saved = await engine.run(() => store.saveBacktest({ strategyId: runnerSweepDescriptor.id,
          strategyVersion: runnerSweepDescriptor.version, dataset: report.dataset, parameters: report.parameters,
          result: report.result, checksRequested: false }));
        data = backtestRecord(saved);
      }
      else if (path === '/strategy/runner/walk-forward') {
        if (!runner) fail('Parameter runner is unavailable', 503);
        const current = await engine.run(() => runner.row());
        const report = await runnerValidation.run(body, current);
        const saved = await engine.run(() => store.saveBacktest({ strategyId: runnerWalkForwardDescriptor.id,
          strategyVersion: runnerWalkForwardDescriptor.version, dataset: report.dataset, parameters: report.parameters,
          result: report.result, checksRequested: false }));
        data = backtestRecord(saved);
      }
      else if (path === '/strategy/equity/sweep') {
        const report = await sweepResearch.run(body);
        const saved = await engine.run(() => store.saveBacktest({ strategyId: sweepDescriptor.id,
          strategyVersion: sweepDescriptor.version, dataset: report.dataset, parameters: report.parameters,
          result: report.result, checksRequested: false }));
        data = backtestRecord(saved);
      }
      else if (path === '/strategy/equity/backtest') {
        const report = await equityResearch.run(body);
        const saved = await engine.run(() => store.saveBacktest({ strategyId: equityDescriptor.id,
          strategyVersion: equityDescriptor.version, dataset: report.dataset, parameters: report.parameters,
          result: report.result, checksRequested: false }));
        data = backtestRecord(saved);
      }
      else if (path === '/strategy/backtest') {
        const report = await backtest.run(body);
        const saved = await engine.run(() => store.saveBacktest({ strategyId: backtestDescriptor.id,
          strategyVersion: backtestDescriptor.version, dataset: report.dataset, parameters: report.values,
          result: report, checksRequested: body.checks }));
        const result = { ...saved.result }; delete result.trades;
        data = backtestRecord({ ...saved, result });
      }
      else if (path === '/trading/environment') {
        if (!['paper', 'live'].includes(body.mode)) fail('Choose paper or live');
        if (body.mode === config.mode) data = { activeMode: config.mode, restartRequired: false };
        else {
          const target = body.mode === 'live' ? liveView : paperView;
          if (!target) fail(`${body.mode} account credentials are not configured`);
          loadConfig({ ...process.env, TRADING_MODE: body.mode });
          await engine.control('stop');
          data = await engine.run(async () => {
            const current = await engine.reconcile();
            if (current.openOrders.length || (await store.unresolved()).length) throw new Error('Resolve current open or unknown orders before switching accounts');
            const selected = await target.snapshot();
            if (selected.account.status !== 'ACTIVE' || selected.account.blocked) throw new Error('Target account is not active for trading');
            if (selected.openOrders.length) throw new Error('Resolve target open orders before switching accounts');
            await store.transaction(async () => {
              await store.query('UPDATE environment_selection SET active_mode=$1,updated_at=now() WHERE id=1', [body.mode]);
              await store.event('environment_switch', { from: config.mode, to: body.mode, positionsLeftBehind: current.positions.length });
            });
            return { activeMode: body.mode, restartRequired: true, tradingEnabled: false };
          });
          setTimeout(onRestart, 150).unref?.();
        }
      } else if (path === '/settings') {
        const state = await engine.control('stop');
        const merged = validateEditable(body.values, { ...process.env, TRADING_MODE: config.mode }, state.settings ?? {});
        data = await engine.run(async () => { await store.setState({ settings: merged, settingsPending: true, enabled: false }); await store.event('settings_updated', { keys: Object.keys(body.values), restartRequired: true }); return { saved: merged, restartRequired: true, tradingEnabled: false }; });
      } else if (path === '/trading/start' || path === '/trading/stop') data = await engine.control(path.split('/').at(-1));
      else if (path === '/trading/kill-switch') {
        if (typeof body.enabled !== 'boolean') fail('enabled must be a boolean');
        data = await engine.control('kill-switch', body.enabled);
      } else if (path === '/test/signals') data = await engine.controlled(body);
      else if (path === '/positions/close') data = await engine.controlled({ ...body, action: 'CLOSE_POSITION' });
      else if (path === '/orders/cancel') {
        if (typeof body.orderId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.orderId)) fail('orderId must be a broker UUID');
        data = await engine.cancel(body.orderId);
      } else if (path === '/reconcile') data = await engine.initialize();
      else fail('Route not found', 404);
      reply(200, { result: data });
    } catch (error) {
      logger.error({ event: 'api_error', mode: config.mode, requestId, message: error.message });
      reply(error.statusCode ?? (error.status || error.code ? 503 : 400), { error: error.message });
    }
  });
  server.requestTimeout = 30000; server.headersTimeout = 10000;
  server.on('close', () => { intelligence.stop(); news.stop().catch(() => {}); });
  return server;
}
export function openapi() {
  const reads = ['/settings', '/strategy/runner', '/strategy/runner/observations', '/strategy/runner/observations/{version}', '/strategy/runner/observations/{version}.csv', '/strategy/runner/replay/config', '/strategy/runner/replays', '/strategy/runner/replays/{id}', '/strategy/runner/sweep/config', '/strategy/runner/sweeps', '/strategy/runner/sweeps/{id}', '/strategy/runner/walk-forward/config', '/strategy/runner/walk-forwards', '/strategy/runner/walk-forwards/{id}', '/execution/quality', '/strategy/backtest/config', '/strategy/backtests', '/strategy/backtests/{id}', '/strategy/equity/config', '/strategy/equity/backtests', '/strategy/equity/backtests/{id}', '/strategy/equity/sweep/config', '/strategy/equity/sweeps', '/strategy/equity/sweeps/{id}', '/news', '/news/movers', '/news/watchlist', '/news/assessments', '/assistant/status', '/paper/acceptance', '/paper/acceptance/preflight', '/paper/readiness', '/operations/alerts', '/operations/incidents', '/paper/overview', '/live/overview', '/dashboard', '/journal', '/health', '/ready', '/status', '/account', '/positions', '/orders', '/trades', '/signals', '/strategies',
    '/performance', '/risk/status', '/clock', '/calendar', '/market/latest', '/market/bars', '/broker/orders',
    '/audit/decisions', '/audit/risk', '/audit/order-events', '/audit/events', '/audit/snapshots', '/audit/sessions'];
  const writes = ['/strategy/runner', '/strategy/runner/replay', '/strategy/runner/sweep', '/strategy/runner/walk-forward', '/strategy/backtest', '/strategy/equity/backtest', '/strategy/equity/sweep', '/news/assessments', '/news/assessments/{id}/analyze', '/news/assessments/{id}/review', '/news/assessments/{id}/submit', '/news/assessments/{id}/close', '/assistant/chat', '/assistant/chatgpt/connect', '/assistant/chatgpt/disconnect', '/assistant/provider', '/orders/preview', '/paper/acceptance/record', '/trading/environment', '/settings', '/trading/start', '/trading/stop', '/trading/kill-switch', '/test/signals', '/positions/close', '/orders/cancel', '/reconcile'];
  return { openapi: '3.1.0', info: { title: 'Local paper trading management API', version: '0.1.0' },
    servers: [{ url: 'http://127.0.0.1:3000' }],
    paths: Object.fromEntries([...reads.map(p => [p, { get: { responses: { 200: { description: 'Operational response including active mode' }, 503: { description: 'Dependency unavailable' } } } }]),
      ...writes.map(p => [p, { post: { parameters: [{ in: 'header', name: 'X-Local-Action', required: true, schema: { const: 'confirm' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
        responses: { 200: { description: 'Operation result; inspect risk and order status' }, 400: { description: 'Invalid request' }, 403: { description: 'Operation not permitted' } } } }])]) };
}
