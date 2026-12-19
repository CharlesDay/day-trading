import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertWebhook } from '../src/operations/webhook.js';
import { createHealthWatchdog } from '../src/operations/watchdog.js';

test('webhook sends bounded event metadata without account or position details', async () => {
  let body;
  const notifier = createAlertWebhook('https://alerts.example.test/inbox', { fetchImpl: async (url, options) => {
    assert.equal(url, 'https://alerts.example.test/inbox');
    assert.equal(options.method, 'POST');
    body = JSON.parse(options.body);
    return new Response(null, { status: 204 });
  } });
  await notifier.send({ event: 'opened', id: '42', code: 'runner_carry', severity: 'critical',
    occurredAt: '2026-12-21T20:56:00Z', account: { cash: 100000 } });
  assert.deepEqual(body, { source: 'day-trading', event: 'opened', id: '42', code: 'runner_carry',
    severity: 'critical', occurredAt: '2026-12-21T20:56:00Z' });
});

test('watchdog notifies after three failed checks and once on recovery', async () => {
  const events = []; let healthy = false;
  const watchdog = createHealthWatchdog({ check: async () => healthy,
    notifier: { send: async event => events.push(event) }, now: () => '2026-12-21T15:00:00Z' });
  await watchdog.tick(); await watchdog.tick(); assert.equal(events.length, 0);
  await watchdog.tick(); await watchdog.tick(); assert.deepEqual(events.map(event => event.event), ['app_down']);
  healthy = true; await watchdog.tick(); await watchdog.tick();
  assert.deepEqual(events.map(event => event.event), ['app_down', 'app_recovered']);
});
