import pg from 'pg';
import { loadConfig } from './config/index.js';
import { validateEditable } from './config/editable.js';
import { migrate } from './db/migrate.js';
import { Store } from './db/store.js';
import { AlpacaBroker } from './broker/alpaca.js';
import { createLiveView, createPaperView } from './broker/live-view.js';
import { Engine } from './engine/index.js';
import { createStreams } from './market/streams.js';
import { createServer } from './api/server.js';
import { ParameterRunner } from './strategy/parameter-runner.js';
import { createOperationalMonitor } from './operations/monitor.js';
import { createAlertWebhook } from './operations/webhook.js';
let config;
const log = (level, data) => console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, mode: config?.mode ?? 'starting', ...data }));
const logger = { info: data => log('info', data), error: data => log('error', data) };
const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://trading:local_only@localhost:5432/trading', connectionTimeoutMillis: 5000, statement_timeout: 15000 });
let store; let streams; let server; let timer; let runnerTimer; let monitorTimer; let stopping = false;
async function shutdown(signal, exitCode = 0) {
  if (stopping) return; stopping = true; clearInterval(timer); clearInterval(runnerTimer); clearInterval(monitorTimer);
  logger.info({ event: 'shutdown', signal });
  const deadline = setTimeout(() => process.exit(1), 25000); deadline.unref();
  try {
    if (server) await new Promise(resolve => server.close(resolve));
    if (streams) await streams.stop();
    if (store && engine) await engine.run(() => store.close());
    else await client.end();
  } catch { exitCode = 1; }
  clearTimeout(deadline); process.exitCode = exitCode;
  if (signal === 'environment_switch') process.exit(exitCode);
}
let engine;
try {
  await client.connect();
  store = new Store(client, 'paper');
  await store.acquire(async connection => {
    await migrate(connection);
    const selection = await connection.query('SELECT active_mode FROM environment_selection WHERE id=1');
    const mode = selection.rows[0].active_mode;
    config = loadConfig({ ...process.env, TRADING_MODE: mode });
    store.mode = mode;
  });
  const savedSettings = (await store.state()).settings ?? {};
  if (Object.keys(savedSettings).length) {
    validateEditable(savedSettings, { ...process.env, TRADING_MODE: store.mode });
    config = loadConfig({ ...process.env, ...savedSettings, TRADING_MODE: store.mode });
    await store.setState({ settingsPending: false });
  }
  const broker = new AlpacaBroker(config);
  engine = new Engine({ broker, store, config, logger });
  const runner = new ParameterRunner({ engine, store, broker, config, logger });
  client.on('error', () => { engine.reconciled = false; shutdown('database_connection_lost', 1); });
  streams = createStreams({ config, engine, store, logger });
  const operationsMonitor = createOperationalMonitor({ engine, store, broker, runner, config, streams,
    notifier: createAlertWebhook(config.alertWebhookUrl), logger });
  if (config.key) {
    try { await engine.initialize(); } catch { logger.error({ event: 'startup_reconciliation_failed', ready: false }); }
    streams.start();
  } else logger.info({ event: 'credentials_missing', ready: false, message: 'Configure paper keys to connect; management API remains available' });
  let reconciling = false;
  timer = setInterval(() => {
    if (!config.key || reconciling || stopping) return;
    reconciling = true;
    engine.initialize().catch(() => {}).finally(() => { reconciling = false; });
  }, config.reconcileIntervalMs);
  let runnerBusy = false;
  runnerTimer = setInterval(() => {
    if (!config.key || runnerBusy || stopping) return;
    runnerBusy = true;
    engine.run(() => runner.tick()).catch(error => logger.error({ event: 'parameter_runner_tick_failed', message: error.message }))
      .finally(() => { runnerBusy = false; });
  }, 10000);
  let monitorBusy = false;
  const monitorTick = () => {
    if (monitorBusy || stopping) return;
    monitorBusy = true;
    operationsMonitor.tick().catch(error => logger.error({ event: 'operations_monitor_failed', message: error.message }))
      .finally(() => { monitorBusy = false; });
  };
  monitorTimer = setInterval(monitorTick, 30000);
  server = createServer({ engine, store, broker, liveView: createLiveView(config), paperView: createPaperView(config),
    onRestart: () => shutdown('environment_switch'), config, streams, runner, operationsMonitor, logger, autoObserveNews: true });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(config.port, config.host, resolve); });
  monitorTick();
  logger.info({ event: 'listening', host: config.host, port: config.port, tradingEnabled: false });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
} catch (error) {
  logger.error({ event: 'startup_failed', message: error.message });
  await shutdown('startup_failed', 1);
}
