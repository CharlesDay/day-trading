import { AlpacaBroker } from './alpaca.js';
/** A read-only live-account capability. No submit/cancel method leaves this boundary. */
export function createLiveView(config, options = {}) {
  if (!config.liveView) return null;
  const broker = new AlpacaBroker({ ...config, mode: 'live', key: config.liveView.key, secret: config.liveView.secret,
    tradingUrl: 'https://api.alpaca.markets', tradingStreamUrl: 'wss://api.alpaca.markets/stream' }, options);
  return Object.freeze({
    async snapshot() {
      const [account, positions, orders] = await Promise.all([broker.account(), broker.positions(), broker.orders({ status: 'open' })]);
      const { id: _id, ...safeAccount } = account;
      return { account: safeAccount, positions, openOrders: orders, observedAt: new Date().toISOString() };
    },
  });
}
