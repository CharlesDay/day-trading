import test from 'node:test';
import assert from 'node:assert/strict';
import { tradingDayStart, chicagoTime } from '../src/time.js';
test('exchange trading day boundaries handle DST transitions', () => {
  assert.equal(tradingDayStart(new Date('2026-03-08T18:00:00Z')), '2026-03-08T05:00:00.000Z');
  assert.equal(tradingDayStart(new Date('2026-11-01T18:00:00Z')), '2026-11-01T04:00:00.000Z');
  assert.equal(tradingDayStart(new Date('2026-12-18T02:00:00Z')), '2026-12-17T05:00:00.000Z');
  assert.match(chicagoTime('2026-12-18T18:00:00Z'), /12:00:00 PM/);
});
