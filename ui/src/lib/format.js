export const money = (value, digits = 2) => value == null || !Number.isFinite(Number(value)) ? '—' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value));
export const signedMoney = value => value == null ? '—' : `${Number(value) > 0 ? '+' : ''}${money(value)}`;
export const number = value => value == null ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(Number(value));
export const time = value => value ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';
export const shortTime = value => value ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';
export const human = value => String(value ?? 'unknown').replaceAll('_', ' ').replaceAll('-', ' ');
export const tone = value => Number(value) > 0 ? 'positive' : Number(value) < 0 ? 'negative' : '';
export const terminal = new Set(['filled', 'canceled', 'expired', 'rejected', 'replaced', 'not_submitted']);
export const orderData = order => order.broker_data ?? order.request;
