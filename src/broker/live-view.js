import { AlpacaBroker } from './alpaca.js';
/** A read-only live-account capability. No submit/cancel method leaves this boundary. */
export function createAccountView(config, mode, options = {}) {
  const credentials = mode === 'live' ? config.liveView : { key: process.env.ALPACA_PAPER_KEY, secret: process.env.ALPACA_PAPER_SECRET };
  if (!credentials?.key || !credentials?.secret) return null;
  const broker = new AlpacaBroker({ ...config, mode, key: credentials.key, secret: credentials.secret,
    tradingUrl: mode === 'live' ? 'https://api.alpaca.markets' : 'https://paper-api.alpaca.markets',
    tradingStreamUrl: mode === 'live' ? 'wss://api.alpaca.markets/stream' : 'wss://paper-api.alpaca.markets/stream' }, options);
  return Object.freeze({
    async snapshot() {
      const [account, positions, orders] = await Promise.all([broker.account(), broker.positions(), broker.orders({ status: 'open' })]);
      const { id: _id, ...safeAccount } = account;
      return { account: safeAccount, positions, openOrders: orders, observedAt: new Date().toISOString() };
    },
  });
}

export const createLiveView = (config, options) => createAccountView(config, 'live', options);
export const createPaperView = (config, options) => createAccountView(config, 'paper', options);
