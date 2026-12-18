import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { ReconnectingStream, createStreams } from '../src/market/streams.js';
import { fixture } from './helpers.js';
class FakeSocket extends EventEmitter {
  static instances = [];
  constructor() { super(); this.readyState = 1; this.sent = []; FakeSocket.instances.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  ping() { this.emit('pong'); }
  terminate() { if (this.closed) return; this.closed = true; this.emit('close'); }
}
test('binary JSON messages authenticate, disconnect and reconnect; stop cancels reconnect', async () => {
  FakeSocket.instances = [];
  const stream = new ReconnectingStream({ url: 'ws://localhost', WebSocketImpl: FakeSocket, retryMs: 5,
    authenticate: () => ({ auth: true }), receive: async (data, send, ready) => { if (data.ok) ready(); }, logger: { error() {} } });
  stream.start(); const ws = stream.ws; ws.emit('open'); assert.deepEqual(ws.sent[0], { auth: true });
  ws.emit('message', Buffer.from('{"ok":true}')); await stream.messages; assert.equal(stream.status, 'subscribed');
  ws.terminate(); assert.equal(stream.status, 'disconnected'); await delay(20); assert.equal(FakeSocket.instances.length, 2);
  await stream.stop(); await delay(20); assert.equal(FakeSocket.instances.length, 2); assert.equal(stream.status, 'stopped');
});
test('malformed stream messages disconnect without unhandled rejection', async () => {
  const stream = new ReconnectingStream({ url: 'ws://localhost', WebSocketImpl: FakeSocket, authenticate: () => ({}), receive: async () => {}, logger: { error() {} } });
  stream.start(); stream.ws.emit('message', Buffer.from('invalid')); await stream.messages;
  assert.equal(stream.status, 'disconnected'); await stream.stop();
});
test('market subscription is ready only after acknowledgement; bars normalized', async () => {
  const f = fixture(); const streams = createStreams({ ...f, logger: { error() {} } }); let sent; let ready = false;
  const send = x => sent = x; const mark = () => ready = true;
  await streams.market.receive([{ T: 'success', msg: 'authenticated' }], send, mark);
  assert.deepEqual(sent.bars, ['QQQ']); assert.equal(ready, false);
  await streams.market.receive([{ T: 'subscription', bars: ['QQQ'], trades: ['QQQ'] }], send, mark); assert.equal(ready, true);
  await assert.rejects(streams.market.receive([{ T: 'error', code: 401 }], send, mark), /401/);
});
test('trade stream records event and triggers authoritative reconciliation', async () => {
  const f = fixture(); const streams = createStreams({ ...f, logger: { error() {} } }); let sent;
  await streams.trades.receive({ stream: 'authorization', data: { status: 'authorized' } }, x => sent = x, () => {});
  assert.deepEqual(sent.data.streams, ['trade_updates']);
  await streams.trades.receive({ stream: 'trade_updates', data: { event: 'partial_fill' } }, () => {}, () => {});
  await f.engine.run(async () => {}); assert.equal(f.store.events[0].kind, 'broker_trade_update'); assert.equal(f.engine.reconciled, true);
});
