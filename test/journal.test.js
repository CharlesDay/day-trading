import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJournal } from '../src/reporting/journal.js';
const fill = (id, side, qty, price, timestamp, extra = {}) => ({ id, orderId: id, symbol: 'QQQ', side, qty, price, timestamp, ...extra });
const t = n => `2026-12-18T15:0${n}:00Z`;
test('FIFO partial exits realize P&L without counting an unfinished cycle as a win', () => {
  const fills = [fill('a','buy','2','100',t(0),{strategyId:'controlled-test',strategyVersion:'1'}),
    fill('b','buy','1','110',t(1),{strategyId:'controlled-test',strategyVersion:'1'}),
    fill('c','sell','1','120',t(2),{strategyId:'controlled-test',strategyVersion:'1'})];
  const report = buildJournal(fills,[{symbol:'QQQ',qty:'2',unrealizedPnl:'8'}]);
  assert.equal(report.trades[0].realizedPnl,'20'); assert.equal(report.trades[0].remainingQty,'2');
  assert.equal(report.summary.account.completed,0); assert.equal(report.summary.account.winRate,null);
  assert.equal(report.summary.unrealizedPnl,'8'); assert.equal(report.discrepancies.length,0);
});
test('completed cycles count wins, losses and breakeven once each', () => {
  const fills = [fill('a','buy','1','100',t(0)),fill('b','sell','1','110',t(1)),
    fill('c','buy','1','100',t(2)),fill('d','sell','1','90',t(3)),
    fill('e','buy','1','100',t(4)),fill('f','sell','1','100',t(5))];
  const report = buildJournal(fills);
  assert.equal(report.summary.account.completed,3); assert.equal(report.summary.account.wins,1);
  assert.equal(report.summary.account.losses,1); assert.equal(report.summary.account.breakeven,1);
  assert.equal(report.summary.account.winRate,'33.333333333333333333'); assert.equal(report.summary.realizedPnl,'0');
});
test('unknown basis is excluded; mixed activity is never counted as platform-only', () => {
  const fills = [fill('x','sell','1','120',t(0)), fill('a','buy','1','100',t(1)),
    fill('b','sell','1','110',t(2),{strategyId:'controlled-test',strategyVersion:'1',signalId:'signal'})];
  const report = buildJournal(fills);
  assert.equal(report.unmatched[0].qty,'1'); assert.equal(report.summary.account.realizedPnl,'10');
  assert.equal(report.summary.platform.completed,0); assert.equal(report.trades[0].attribution,'mixed');
});
test('duplicate fill IDs, inventory discrepancies and zero-price fills are handled', () => {
  const rows=[fill('a','buy','1','0',t(0)), fill('a','buy','1','0',t(0))];
  const report=buildJournal(rows,[{symbol:'QQQ',qty:'2',unrealizedPnl:'0'}]);
  assert.equal(report.summary.fillCount,1); assert.equal(report.discrepancies[0].journalQty,'1');
});
test('bad fill data fails instead of fabricating performance', () => {
  assert.throws(() => buildJournal([fill('a','buy','NaN','100',t(0))]),/Invalid fill/);
});
