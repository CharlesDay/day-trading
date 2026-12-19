<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  let readiness = $state(null);
  let error = $state('');
  let loading = $state(false);
  const paths = $derived(readiness ? [
    { id: 'runner', title: 'Parameter runner', data: readiness.runner },
    { id: 'news', title: 'News paper proposals', data: readiness.news },
  ] : []);

  function nextOpen(value) {
    return value ? new Date(value).toLocaleString('en-US', { timeZone: 'America/Chicago',
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : null;
  }
  async function refresh() {
    if (loading) return;
    loading = true;
    try { readiness = (await api('/paper/readiness')).readiness; error = ''; }
    catch (failure) { error = failure.message; }
    finally { loading = false; }
  }
  onMount(() => {
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => clearInterval(timer);
  });
</script>

<section class="panel readiness-panel mt-6">
  <div class="panel-heading">
    <div><h2 class="inline-heading">Paper trading readiness<HelpTip text="Shows the current prerequisites for the two paper execution paths. It does not place an order or enable trading."/></h2><p class="caption mt-1">Exact gates for strategy orders and reviewed news proposals</p></div>
    <button class="button secondary" onclick={refresh} disabled={loading}>{loading ? 'Checking…' : 'Refresh checks'}</button>
  </div>
  {#if error}<p class="readiness-error" role="alert">{error}</p>{/if}
  {#if readiness}
    <div class="readiness-grid">
      {#each paths as path}
        {@const failed = path.data.checks.filter(item => !item.passed)}
        <div class="readiness-path">
          <div class="path-head"><h3>{path.title}</h3><span class="badge" class:green={path.data.status === 'ready'} class:amber={path.data.status === 'market_closed'} class:red={path.data.status === 'setup_needed'}>{path.data.status === 'ready' ? 'READY NOW' : path.data.status === 'market_closed' ? 'MARKET CLOSED' : 'SETUP NEEDED'}</span></div>
          <p class="path-note">{path.data.note}</p>
          {#if path.data.nextAction}<p class="next-action"><strong>Next action</strong><span>{path.data.nextAction}</span></p>
          {:else}<p class="next-action ready"><strong>All listed gates pass.</strong><span>Market conditions and each order's risk checks still determine whether an order can be sent.</span></p>{/if}
          {#if path.data.status === 'market_closed' && readiness.clock?.nextOpen}<p class="caption next-open">Next open: {nextOpen(readiness.clock.nextOpen)}</p>{/if}
          <details><summary>{failed.length ? `${failed.length} blocker${failed.length === 1 ? '' : 's'}` : 'All checks passed'} · view checklist</summary>
            <ul>{#each path.data.checks as item}<li class:passed={item.passed}><span>{item.passed ? '✓' : '×'}</span>{item.label}</li>{/each}</ul>
          </details>
        </div>
      {/each}
    </div>
    <p class="caption readiness-foot">The acceptance round trip is a separate one-share paper buy and close. Run it explicitly during market hours; its own preflight checks must pass.</p>
  {:else if !error}<p class="caption mt-4">Checking paper readiness…</p>{/if}
</section>

<style>
  .readiness-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:20px}
  .readiness-path{padding:17px;border:1px solid #35464b;border-radius:10px;background:#192a2e;min-width:0}
  .path-head{display:flex;gap:12px;justify-content:space-between;align-items:start;flex-wrap:wrap}
  .path-head h3{font-size:15px;color:#e7f0ed;margin:0}
  .path-note{font-size:11px;line-height:1.55;color:#9cb0b5;margin:10px 0 0}
  .next-action{border-left:3px solid #d7b97e;background:#2d2b28;padding:11px 12px;margin:16px 0 0;border-radius:0 7px 7px 0}
  .next-action.ready{border-color:#b7f470;background:#24362b}
  .next-action strong,.next-action span{display:block;font-size:11px;line-height:1.5}
  .next-action strong{color:#e7e8d5;margin-bottom:3px}.next-action span{color:#cbd4cf;overflow-wrap:anywhere}
  .next-open{margin-top:9px}
  details{margin-top:14px;color:#a8bdbe;font-size:11px}
  summary{cursor:pointer;color:#aedbd0}
  ul{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:6px}
  li{display:flex;align-items:start;gap:8px;color:#efb2b1;line-height:1.4}
  li.passed{color:#a2d7b7}li span{font-weight:800;min-width:10px}
  .readiness-error{color:#ffadb1;font-size:12px;margin-top:15px}
  .readiness-foot{margin-top:13px}
  @media(max-width:800px){.readiness-grid{grid-template-columns:1fr}}
</style>
