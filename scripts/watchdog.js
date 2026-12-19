import { createAlertWebhook } from '../src/operations/webhook.js';
import { createHealthWatchdog } from '../src/operations/watchdog.js';

const notifier = createAlertWebhook(process.env.ALERT_WEBHOOK_URL?.trim());
if (!notifier) throw new Error('ALERT_WEBHOOK_URL is required for the watchdog');
const watchdog = createHealthWatchdog({ notifier, check: async () => {
  const response = await fetch('http://trading-engine:3000/health', { signal: AbortSignal.timeout(5000) });
  return response.ok;
} });
let busy = false;
async function poll() {
  if (busy) return;
  busy = true;
  try { await watchdog.tick(); }
  catch (error) { console.error(JSON.stringify({ event: 'watchdog_alert_failed', message: error.message })); }
  finally { busy = false; }
}
await poll();
setInterval(poll, 30000);
