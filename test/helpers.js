import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config/index.js';
import { Engine } from '../src/engine/index.js';
export const config = () => loadConfig({ NODE_ENV: 'test' });
export const signal = (patch = {}) => ({ id: randomUUID(), symbol: 'QQQ', action: 'BUY', qty: 1, orderType: 'market', ...patch });
export class MemoryStore {
  constructor() { this.runtime = { enabled: true, killSwitch: false }; this.signals = new Map(); this.orders = new Map(); this.fills = new Map(); this.events = []; this.decisions = []; this.risks = []; this.snapshots = []; this.healthy = true; }
  async query() { return { rows: [], rowCount: 0 }; }
  async transaction(fn) { return fn(); }
  async state() { return structuredClone(this.runtime); }
  async setState(patch) { Object.assign(this.runtime, patch); return this.state(); }
  async event(kind, data) { this.events.push({ kind, data }); }
  async signal(id) { return this.signals.get(id); }
  async addSignal(s) { if (this.signals.has(s.id)) throw new Error('Duplicate signal'); this.signals.set(s.id, { id: s.id, payload: structuredClone(s), status: 'received' }); }
  async signalStatus(id, status) { this.signals.get(id).status = status; }
  async decision(id, data) { this.decisions.push({ id, data }); }
  async risk(id, data) { this.risks.push({ id, data }); }
  async addIntent(s, request) { this.orders.set(request.clientId, { client_id: request.clientId, signal_id: s.id, status: 'submitting', request, created_at: new Date(), updated_at: new Date() }); await this.signalStatus(s.id, 'submitting'); }
  async localOrders() { return [...this.orders.values()]; }
  async unresolved() { return [...this.orders.values()].filter(o => ['unknown', 'submitting'].includes(o.status)); }
  async updateOrder(order) {
    const o = this.orders.get(order.clientId) ?? { client_id: order.clientId, request: order };
    Object.assign(o, { status: order.status, broker_id: order.id, broker_data: order, updated_at: new Date() });
    this.orders.set(order.clientId, o);
    if (o.signal_id) await this.signalStatus(o.signal_id, order.status);
  }
  async markOrder(clientId, status) { this.orders.get(clientId).status = status; }
  async countToday() { return this.orders.size; }
  async fill(f) { this.fills.set(f.id, f); }
  async snapshot(kind, data) { this.snapshots.push({ kind, data }); }
  async market() {}
  async dashboardData() { return { account: await this.accountSnapshot(), positions: this.positionsSnapshot(), accountHistory: [],
    fills: [...this.fills.values()], orders: await this.list('orders'), signals: await this.list('signals'), events: this.events }; }
  async accountSnapshot() { return this.snapshots.filter(s => s.kind === 'account').at(-1)?.data ?? null; }
  positionsSnapshot() { return this.snapshots.filter(s => s.kind === 'positions').at(-1)?.data ?? []; }
  async journalData() { return [...this.fills.values()]; }
  async latestSnapshot(kind) { return { data: kind === 'positions' ? this.positionsSnapshot() : await this.accountSnapshot() }; }
  async signalAudit(id) { const signal = this.signals.get(id); return signal ? { signal, decisions: this.decisions.filter(d => d.id === id), risks: this.risks.filter(r => r.id === id), orders: [...this.orders.values()].filter(o => o.signal_id === id), events: [], fills: [] } : null; }
  async list(name) { return name === 'signals' ? [...this.signals.values()] : name === 'orders' ? [...this.orders.values()] : []; }
}
export class MockBroker {
  constructor() { this.submissions = 0; this.book = new Map(); this.holdings = []; this.priceTime = () => new Date().toISOString(); this.isOpen = true; this.submitMode = 'accepted'; this.activity = []; }
  async account() { return { id: 'paper-account', status: 'ACTIVE', blocked: false, equity: '100000', lastEquity: '100000', cash: '100000', buyingPower: '200000', timestamp: new Date().toISOString() }; }
  async positions() { return structuredClone(this.holdings); }
  async orders() { return [...this.book.values()].filter(o => !['filled', 'canceled', 'rejected'].includes(o.status)); }
  async getOrderByClientId(id) { return this.book.get(id) ?? null; }
  async submit(request) {
    this.submissions++;
    if (this.submitMode === 'timeout_before') throw new Error('Timeout');
    const order = { ...request, id: randomUUID(), status: this.submitMode === 'rejected' ? 'rejected' : 'accepted', filledQty: '0',
      submittedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    this.book.set(request.clientId, order);
    if (this.submitMode === 'timeout_after') throw new Error('Timeout after acceptance');
    return order;
  }
  async cancel(id) { for (const order of this.book.values()) if (order.id === id) order.status = 'canceled'; }
  async clock() { return { open: this.isOpen, timestamp: new Date().toISOString() }; }
  async calendar() { return []; }
  async latest(symbol) { return { symbol, price: '500', timestamp: this.priceTime(), feed: 'iex' }; }
  async bars() { return { bars: [], nextPageToken: null }; }
  async fills() { return { fills: this.activity, nextPageToken: null }; }
}
export function fixture() {
  const store = new MemoryStore(); const broker = new MockBroker(); const cfg = config();
  const engine = new Engine({ store, broker, config: cfg, logger: { error() {} } });
  return { store, broker, config: cfg, engine };
}
