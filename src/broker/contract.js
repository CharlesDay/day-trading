/** Broker boundary. Monetary values/quantities are decimal strings; timestamps are ISO UTC.
 * Implementations must normalize account, position, order, fill, price and bar payloads.
 * submit must NEVER retry; getOrderByClientId returns null ONLY on a verified 404.
 */
export function assertBroker(broker) {
  for (const name of ['account', 'positions', 'orders', 'getOrderByClientId', 'submit', 'cancel',
    'clock', 'calendar', 'latest', 'bars', 'fills']) {
    if (typeof broker[name] !== 'function') throw new Error(`Broker missing ${name}`);
  }
  return broker;
}
export const terminalStatuses = new Set(['filled', 'canceled', 'expired', 'rejected', 'replaced']);
