import { loadConfig } from '../src/config/index.js';
import { AlpacaBroker } from '../src/broker/alpaca.js';
// Explicitly invoked, read-only real paper integration. No orders or credential fallback.
const config = loadConfig();
if (config.mode !== 'paper' || process.env.PAPER_INTEGRATION !== 'true') throw new Error('Requires TRADING_MODE=paper and PAPER_INTEGRATION=true');
if (!config.key || !config.secret) throw new Error('Set ALPACA_PAPER_KEY and ALPACA_PAPER_SECRET');
const broker = new AlpacaBroker(config);
const [account, clock, market, bars] = await Promise.all([broker.account(), broker.clock(), broker.latest('QQQ'), broker.bars('QQQ')]);
console.log(JSON.stringify({ mode: 'paper', accountStatus: account.status, buyingPower: account.buyingPower,
  clock, market, barCount: bars.bars.length, note: 'Read-only smoke check. No paper orders submitted; use the documented lifecycle runbook.' }, null, 2));
