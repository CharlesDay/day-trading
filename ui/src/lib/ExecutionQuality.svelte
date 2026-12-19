<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  import { money, signedMoney } from './format.js';

  let { onInspectSignal } = $props();
  let report = $state(null);
  let loading = $state(false);
  let error = $state('');
  let strategy = $state('all');
  const pageSize = 50;
  let rows = $derived((report?.orders ?? []).filter(order => strategy === 'all' || `${order.strategyId ?? 'unknown'}@${order.strategyVersion ?? '?'}` === strategy));
  const time = value => value ? new Date(value).toLocaleString('en-US', {
    timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }) : '—';
  const bps = value => value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)} bps`;

  async function load(offset = 0) {
    if (loading) return;
    loading = true; error = '';
    try {
      report = (await api(`/execution/quality?limit=${pageSize}&offset=${offset}`)).execution;
      if (strategy !== 'all' && !report.summary.byStrategy.some(item => item.id === strategy)) strategy = 'all';
    } catch (cause) { error = cause.message; }
    finally { loading = false; }
  }
  onMount(() => { load(); });
</script>

<section class="panel execution-panel mt-6" aria-label="Execution quality">
  <div class="panel-heading"><div><h2 class="inline-heading">Execution quality<HelpTip text="Compares recorded broker fill prices with the latest trade price saved when each platform order passed risk checks. Positive drift is adverse. IEX trade prices and paper NBBO fills may differ, so this is a diagnostic, not a broker execution-quality rating."/></h2><p class="caption mt-1">Recorded platform orders and broker fill activities · read only</p></div><button type="button" class="button secondary" onclick={() => load(report?.offset ?? 0)} disabled={loading}>{loading ? 'Loading…' : 'Refresh report'}</button></div>
  {#if error}<p class="execution-error" role="alert">{error}</p>{/if}
  {#if report}
    <p class="caption mt-3">Showing {report.orders.length ? `${report.offset + 1}–${report.offset + report.orders.length}` : '0'} of {report.total} platform orders. Summary figures cover this page.</p>
    <div class="execution-metrics"><div><span>Orders with fills</span><strong>{report.summary.withFills} / {report.summary.orders}</strong></div><div><span>Partial / unfilled</span><strong>{report.summary.partial} / {report.summary.unfilled}</strong></div><div><span>Priced comparisons</span><strong>{report.summary.withDecisionPrice}</strong></div><div><span>Net price drift</span><strong class:adverse={report.summary.netAdverseUsd > 0} class:favorable={report.summary.netAdverseUsd < 0}>{report.summary.netAdverseUsd == null ? '—' : signedMoney(report.summary.netAdverseUsd)}</strong></div><div><span>Notional-weighted drift</span><strong class:adverse={report.summary.notionalWeightedDriftBps > 0} class:favorable={report.summary.notionalWeightedDriftBps < 0}>{bps(report.summary.notionalWeightedDriftBps)}</strong></div><div><span>Audit issues</span><strong class:adverse={report.summary.issues > 0}>{report.summary.issues}</strong></div></div>
    <p class="caption mt-3">Positive drift means a buy filled above, or a sell below, the recorded decision trade price. Only filled shares with a saved decision price enter the drift totals. Intent-to-fill time starts when the order intent was saved locally.</p>
    {#if report.summary.byStrategy.length}<div class="execution-filter"><label for="execution-strategy">Strategy on this page</label><select id="execution-strategy" bind:value={strategy}><option value="all">All platform strategies</option>{#each report.summary.byStrategy as item}<option value={item.id}>{item.id} · {item.orders} orders</option>{/each}</select></div>{/if}
    {#if rows.length}<div class="table-wrap mt-4"><table><thead><tr><th>Order</th><th>Strategy</th><th>Status</th><th>Filled</th><th>Decision → fill VWAP</th><th>Drift</th><th>First fill</th><th></th></tr></thead><tbody>{#each rows as order}<tr><td><strong>{order.symbol} · {order.side}</strong><small>{order.type} · {time(order.intentAt)}</small></td><td>{order.strategyId ?? 'Unknown'}<small>v{order.strategyVersion ?? '?'}</small></td><td>{order.status}{#if order.issues.length}<small class="adverse">{order.issues.join('; ')}</small>{/if}</td><td>{order.filledQty} / {order.requestedQty}<small>{order.fillCount} activities</small></td><td>{order.decisionPrice ? money(order.decisionPrice) : '—'} → {order.vwap ? money(order.vwap) : '—'}<small>{order.decisionFeed?.toUpperCase() ?? 'No feed'} reference</small></td><td class:adverse={order.driftBps > 0} class:favorable={order.driftBps < 0}>{bps(order.driftBps)}<small>{order.driftUsd == null ? '—' : signedMoney(order.driftUsd)}</small></td><td>{time(order.firstFillAt)}<small>{order.firstFillLatencyMs == null ? '—' : `${(order.firstFillLatencyMs / 1000).toFixed(1)} sec from intent`}</small></td><td><button type="button" class="text-button" onclick={() => onInspectSignal(order.signalId)}>Audit</button></td></tr>{/each}</tbody></table></div>
    {:else}<p class="caption mt-5">{report.total ? 'No orders match this page filter.' : 'No platform orders have been submitted yet. The report will populate after a paper signal passes risk checks and a broker order is recorded.'}</p>{/if}
    <div class="execution-pager"><button type="button" disabled={loading || report.offset === 0} onclick={() => load(Math.max(0, report.offset - pageSize))}>Previous</button><span>Page {Math.floor(report.offset / pageSize) + 1}</span><button type="button" disabled={loading || report.offset + pageSize >= report.total} onclick={() => load(report.offset + pageSize)}>Next</button></div>
    <p class="panel-footnote">{report.methodology} Alpaca paper fills are simulated, so these figures cannot establish live execution quality.</p>
  {:else if !loading}<p class="caption mt-4">Report unavailable. Refresh to retry.</p>{/if}
</section>

<style>
  .execution-panel{min-width:0}.execution-panel h2{font-size:18px}.execution-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:16px}.execution-metrics>div{padding:11px;border:1px solid #34464a;border-radius:8px;background:#1b292c}.execution-metrics span,.execution-metrics strong{display:block}.execution-metrics span{font-size:10px;color:#9db1b3}.execution-metrics strong{font-size:16px;margin-top:5px}.execution-filter{display:flex;align-items:center;gap:10px;margin-top:17px;font-size:11px;color:#aebfc1}.execution-filter select{background:#172529;border:1px solid #44575a;border-radius:6px;color:#e5efed;padding:7px}.execution-panel table{width:100%;font-size:11px}.execution-panel th,.execution-panel td{text-align:left;padding:9px;border-bottom:1px solid #314448;vertical-align:top}.execution-panel td small{display:block;margin-top:4px;color:#9db1b3}.execution-panel td strong{white-space:nowrap}.execution-pager{display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:15px;font-size:11px;color:#aebfc1}.execution-pager button{background:#26373a;border:1px solid #526467;border-radius:6px;color:#e7efed;padding:6px 10px;cursor:pointer}.execution-pager button:disabled{opacity:.45;cursor:default}.execution-error,.adverse{color:#f4a7a0!important}.favorable{color:#b7f470!important}@media(max-width:700px){.execution-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.execution-filter{align-items:start;flex-direction:column}}
</style>
