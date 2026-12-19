import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPaperReadiness } from '../src/operations/paper-readiness.js';

const now = Date.parse('2026-12-21T15:00:00Z');
function context() {
  return { mode: 'paper', config: { key: 'paper-key', secret: 'paper-secret', reconcileIntervalMs: 15000,
    paperStrategyEnabled: true, newsPaperExecutionEnabled: true, symbols: ['QQQ', 'SPY'] },
    state: { enabled: true, killSwitch: false, settingsPending: false }, reconciled: true,
    lastReconciledAt: new Date(now - 10000).toISOString(), clock: { open: true, timestamp: new Date(now).toISOString(),
      nextOpen: '2026-12-22T14:30:00Z' }, streams: { market: 'subscribed' },
    acceptance: { verified: true }, runner: { state: 'paper', values: { symbol: 'SPY' } }, unresolvedCount: 0, now };
}

test('readiness distinguishes ready execution paths from a closed market', () => {
  const input = context();
  const ready = buildPaperReadiness(input);
  assert.equal(ready.runner.status, 'ready');
  assert.equal(ready.news.status, 'ready');
  assert.equal(ready.runner.nextAction, null);
  assert.match(ready.news.note, /explicit submit/);
  input.clock.open = false;
  const closed = buildPaperReadiness(input);
  assert.equal(closed.runner.status, 'market_closed');
  assert.equal(closed.news.status, 'market_closed');
  assert.match(closed.runner.nextAction, /next regular market session/);
});

test('readiness identifies setup blockers without treating a stale broker as current', () => {
  const input = context();
  input.acceptance.verified = false;
  input.config.paperStrategyEnabled = false;
  input.config.newsPaperExecutionEnabled = false;
  input.state.enabled = false;
  input.lastReconciledAt = new Date(now - 180000).toISOString();
  const blocked = buildPaperReadiness(input);
  assert.equal(blocked.runner.status, 'setup_needed');
  assert.equal(blocked.news.status, 'setup_needed');
  assert.equal(blocked.runner.checks.find(item => item.id === 'broker_current').passed, false);
  assert.match(blocked.runner.checks.find(item => item.id === 'acceptance').action, /TRADING_MODE=paper/);
  assert.equal(blocked.runner.checks.find(item => item.id === 'runner_flag').passed, false);
  assert.equal(blocked.news.checks.find(item => item.id === 'news_flag').passed, false);
  input.mode = 'live';
  assert.equal(buildPaperReadiness(input).runner.checks.find(item => item.id === 'paper_account').passed, false);
});
