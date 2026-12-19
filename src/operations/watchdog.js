export function createHealthWatchdog({ check, notifier, now = () => new Date().toISOString() }) {
  let failures = 0, downNotified = false;
  return { async tick() {
    let healthy = false;
    try { healthy = await check(); } catch { /* A failed health request counts as unavailable. */ }
    if (!healthy) {
      failures++;
      if (failures >= 3 && !downNotified) {
        await notifier.send({ event: 'app_down', id: 'local-engine', code: 'app_unavailable',
          severity: 'critical', occurredAt: now() });
        downNotified = true;
      }
    } else {
      failures = 0;
      if (downNotified) {
        await notifier.send({ event: 'app_recovered', id: 'local-engine', code: 'app_unavailable',
          severity: 'resolved', occurredAt: now() });
        downNotified = false;
      }
    }
    return { healthy, failures, downNotified };
  } };
}
