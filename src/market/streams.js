import WebSocket from 'ws';
/** Reconnect transport with authentication deadline and ping watchdog. Data handlers run serially. */
export class ReconnectingStream {
  constructor({ url, authenticate, receive, logger = console, WebSocketImpl = WebSocket, retryMs = 500, onDisconnect = () => {} }) {
    Object.assign(this, { url, authenticate, receive, logger, WebSocketImpl, retryMs, onDisconnect });
    this.status = 'stopped'; this.stopped = true; this.attempt = 0; this.messages = Promise.resolve(); this.pending = 0;
  }
  start() { this.stopped = false; this.connect(); }
  connect() {
    if (this.stopped) return;
    this.status = 'connecting'; this.authenticated = false;
    const ws = this.ws = new this.WebSocketImpl(this.url, { handshakeTimeout: 10000 });
    const send = value => { if (ws.readyState === 1) ws.send(JSON.stringify(value)); };
    this.deadline = setTimeout(() => { if (!this.authenticated) ws.terminate(); }, 15000);
    this.deadline.unref?.();
    ws.on('open', () => {
      this.status = 'authenticating'; this.alive = true; send(this.authenticate());
      this.heartbeat = setInterval(() => {
        if (!this.alive) return ws.terminate();
        this.alive = false; ws.ping();
      }, 15000);
      this.heartbeat.unref?.();
    });
    ws.on('pong', () => { this.alive = true; });
    ws.on('message', raw => {
      this.alive = true;
      if (++this.pending > 1000) { this.pending--; ws.terminate(); return; }
      this.messages = this.messages.then(async () => {
        if (this.stopped || ws !== this.ws) return;
        const payload = JSON.parse(raw.toString());
        await this.receive(payload, send, () => {
          this.authenticated = true; this.status = 'subscribed'; this.attempt = 0; clearTimeout(this.deadline);
        });
      }).catch(error => { this.logger.error({ event: 'stream_error', message: error.message }); ws.terminate(); })
        .finally(() => { this.pending--; });
    });
    ws.on('error', () => { this.logger.error({ event: 'stream_transport_error' }); });
    ws.on('close', () => {
      clearInterval(this.heartbeat); clearTimeout(this.deadline);
      this.status = this.stopped ? 'stopped' : 'disconnected'; this.onDisconnect();
      if (!this.stopped) {
        const wait = Math.min(30000, this.retryMs * 2 ** Math.min(this.attempt++, 6));
        this.retry = setTimeout(() => this.connect(), wait); this.retry.unref?.();
      }
    });
  }
  async stop() {
    this.stopped = true; this.status = 'stopped'; clearTimeout(this.retry); clearTimeout(this.deadline); clearInterval(this.heartbeat);
    this.ws?.terminate(); await this.messages;
  }
}
export function createStreams({ config, engine, store, logger }) {
  const common = { logger, onDisconnect: () => { /* REST reconciliation continues while streams reconnect. */ } };
  const market = new ReconnectingStream({ ...common, url: config.dataStreamUrl,
    authenticate: () => ({ action: 'auth', key: config.key, secret: config.secret }),
    receive: async (messages, send, ready) => {
      for (const m of messages) {
        if (m.T === 'error') throw new Error(`Market stream error ${m.code}`);
        if (m.T === 'success' && m.msg === 'authenticated') send({ action: 'subscribe', bars: config.symbols, trades: config.symbols });
        if (m.T === 'subscription' && config.symbols.every(s => m.bars?.includes(s) && m.trades?.includes(s))) ready();
        if (m.T === 'b') await engine.run(() => store.market('bar', { symbol: m.S, timestamp: m.t,
          open: String(m.o), high: String(m.h), low: String(m.l), close: String(m.c), volume: String(m.v), timeframe: '1Min', feed: config.feed }));
        if (m.T === 't') market.latest = { symbol: m.S, price: String(m.p), timestamp: m.t, feed: config.feed };
      }
    } });
  let reconcileQueued = false;
  const trades = new ReconnectingStream({ ...common, url: config.tradingStreamUrl,
    authenticate: () => ({ action: 'auth', key: config.key, secret: config.secret }),
    receive: async (message, send, ready) => {
      if (message.stream === 'authorization') {
        if (message.data.status !== 'authorized') throw new Error('Order stream authorization failed');
        send({ action: 'listen', data: { streams: ['trade_updates'] } });
      }
      if (message.stream === 'listening' && message.data.streams.includes('trade_updates')) ready();
      if (message.stream === 'trade_updates') {
        await engine.run(() => store.event('broker_trade_update', message.data));
        if (!reconcileQueued) {
          reconcileQueued = true;
          engine.run(() => engine.reconcile()).catch(() => {}).finally(() => { reconcileQueued = false; });
        }
      }
    } });
  return { market, trades, start() { market.start(); trades.start(); },
    async stop() { await Promise.all([market.stop(), trades.stop()]); },
    status() { return { market: market.status, orders: trades.status, latest: market.latest ?? null }; } };
}
