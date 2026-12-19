export function createAlertWebhook(url, { fetchImpl = fetch } = {}) {
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error('Alert webhook must use HTTPS');
  return { async send({ event, id, code, severity, occurredAt }) {
    if (!['opened', 'resolved', 'app_down', 'app_recovered'].includes(event)) throw new Error('Unknown alert event');
    const response = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'day-trading', event, id, code, severity, occurredAt }) });
    if (!response.ok) throw new Error(`Alert endpoint returned ${response.status}`);
  } };
}
