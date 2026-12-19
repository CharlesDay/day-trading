<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  let operations = $state(null);
  let incidents = $state([]);
  let error = $state('');
  let historyError = $state('');
  let loading = $state(false);
  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      operations = (await api('/operations/alerts')).operations; error = '';
      try { incidents = (await api('/operations/incidents?limit=20')).incidents; historyError = ''; }
      catch (failure) { historyError = failure.message; }
    }
    catch (failure) { error = failure.message; }
    finally { loading = false; }
  }
  onMount(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  });
</script>

<section class="panel operations-panel mt-6">
  <div class="panel-heading"><div><h2 class="inline-heading">Operations attention<HelpTip text="Shows current reconciliation, unresolved intents, aged orders, runner inventory, recent runner errors and streams during an open market. This panel only reads state; it never changes orders or controls."/></h2><p class="caption mt-1">Current issues that need a closer look</p></div><div class="heading-right">{#if operations}<span class="badge" class:green={operations.status === 'clear'} class:amber={operations.status === 'warning'} class:red={operations.status === 'critical'}>{operations.status === 'clear' ? 'ALL CLEAR' : `${operations.alerts.length} ALERT${operations.alerts.length === 1 ? '' : 'S'}`}</span>{/if}<button class="button secondary" onclick={refresh} disabled={loading}>{loading ? 'Checking…' : 'Refresh'}</button></div></div>
  {#if error}<p class="operations-error" role="alert">{error}</p>{/if}
  {#if operations}
    {#if operations.alerts.length}<div class="operations-list">{#each operations.alerts as alert}<div class="operations-item" class:critical={alert.severity === 'critical'}><div><span class="severity">{alert.severity.toUpperCase()}</span><h3>{alert.title}</h3><p>{alert.detail}</p></div><a class="button secondary" href={`#${alert.section}`}>Inspect {alert.section}</a></div>{/each}</div>
    {:else}<p class="operations-clear">✓ No operational alerts from the latest check.</p>{/if}
    <p class="caption mt-3">Last broker reconciliation: {operations.lastReconciledAt ? new Date(operations.lastReconciledAt).toLocaleString() : 'none'} · {operations.note}</p>
    <div class="incident-history"><h3>Incident history</h3><p class="caption mt-1">Recorded by the engine every 30 seconds, including when this page is closed. An incident resolves when its check clears.</p>
      {#if historyError}<p class="operations-error" role="alert">{historyError}</p>{/if}
      {#if incidents.length}<div class="incident-list">{#each incidents as incident}<div class="incident-row"><div><span class="severity" class:resolved={incident.resolved_at}>{incident.resolved_at ? 'RESOLVED' : incident.severity.toUpperCase()}</span><strong>{incident.title}</strong><p>{new Date(incident.first_seen_at).toLocaleString()} → {incident.resolved_at ? new Date(incident.resolved_at).toLocaleString() : 'active'} · {incident.observations} check{incident.observations === 1 ? '' : 's'}</p></div><a href={`#${incident.section}`}>Inspect</a></div>{/each}</div>
      {:else if !historyError}<p class="caption mt-3">No incidents have been recorded for this active account mode.</p>{/if}
    </div>
  {:else if !error}<p class="caption mt-4">Checking operational state…</p>{/if}
</section>

<style>
  .heading-right{display:flex;align-items:center;gap:10px}.operations-list{display:grid;gap:9px;margin-top:18px}.operations-item{display:flex;justify-content:space-between;align-items:center;gap:16px;border:1px solid #795f3c;border-left:3px solid #d7b97e;background:#272b29;border-radius:8px;padding:12px 14px}.operations-item.critical{border-color:#a05b5c;border-left-color:#f29598;background:#31292a}.operations-item h3{font-size:13px;color:#e9f1ea;margin:3px 0 5px}.operations-item p{font-size:11px;line-height:1.5;color:#b8c4c0;margin:0}.operations-item .button{white-space:nowrap;font-size:11px}.severity{font-size:9px;letter-spacing:.08em;font-weight:800;color:#e6bc77}.critical .severity{color:#ffadb1}.severity.resolved{color:#a2d7b7}.operations-clear{margin-top:17px;color:#a2d7b7;font-size:12px}.operations-error{margin-top:14px;color:#ffadb1;font-size:12px}
  .incident-history{border-top:1px solid #344850;margin-top:20px;padding-top:18px}.incident-history h3{font-size:13px;color:#e6efeb;margin:0}.incident-list{display:grid;gap:7px;margin-top:12px}.incident-row{display:flex;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid #34464a;border-radius:8px;background:#1b2a2d}.incident-row strong{display:block;font-size:12px;color:#e6efeb;margin-top:4px}.incident-row p{font-size:10px;color:#9bb0b3;margin:4px 0 0}.incident-row a{font-size:11px;color:#b7f470;white-space:nowrap;align-self:center}
  @media(max-width:700px){.operations-item{display:block}.operations-item .button{display:inline-flex;margin-top:12px}.heading-right{flex-wrap:wrap;justify-content:flex-end}}
</style>
