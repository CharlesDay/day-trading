export async function api(path, body) {
  const response = await fetch(`/api${path}`, { cache: 'no-store', signal: AbortSignal.timeout(body ? 120000 : 45000),
    ...(body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Local-Action': 'confirm' }, body: JSON.stringify(body) } : {}) });
  let data;
  try { data = await response.json(); } catch { throw new Error('The engine is unavailable. Last displayed values may be out of date.'); }
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}
export function exportCsv(rows) {
  const fields = ['symbol', 'status', 'attribution', 'openedAt', 'closedAt', 'quantity', 'entryPrice', 'exitPrice', 'realizedPnl', 'outcome'];
  const escape = value => { let text = String(value ?? ''); if (/^[=+@\t\r]/.test(text)) text = `'${text}`; return `"${text.replaceAll('"', '""')}"`; };
  const csv = [fields.join(','), ...rows.map(row => fields.map(f => escape(row[f])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a'); a.href = url; a.download = `paper-trade-journal-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url);
}
