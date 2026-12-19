<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';

  const key = 'day-trading.paper-acceptance';
  const terminal = new Set(['rejected', 'canceled', 'expired', 'not_submitted', 'risk_rejected', 'held', 'error']);
  let workflow = $state(null);
  let acceptance = $state(null);
  let preflight = $state(null);
  let buy = $state(null);
  let close = $state(null);
  let positions = $state([]);
  let openOrders = $state([]);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let message = $state('');
  const buyOrder = $derived(buy?.orders?.[0]);
  const closeOrder = $derived(close?.orders?.[0]);
  const buyStatus = $derived(buyOrder?.status ?? buy?.signal?.status);
  const closeStatus = $derived(closeOrder?.status ?? close?.signal?.status);
  const failedAttempt = $derived(terminal.has(buyStatus) || terminal.has(closeStatus));
  const qqqQty = $derived(Number(positions.find(position => position.symbol === 'QQQ')?.qty ?? 0));
  const canClose = $derived(Boolean(workflow && buyOrder?.status === 'filled' && !close && qqqQty === 1 && openOrders.length === 0));
  const canRecord = $derived(Boolean(workflow && buyOrder?.status === 'filled' && closeOrder?.status === 'filled' && qqqQty === 0 && openOrders.length === 0));

  function save(value) { workflow = value; localStorage.setItem(key, JSON.stringify(value)); }
  async function refresh(clearError = true) {
    if (loading || busy) return;
    loading = true;
    try {
      if (workflow) await api('/reconcile', {});
      const [status, held, orders] = await Promise.all([
        api('/paper/acceptance'), api('/positions'), api('/broker/orders?status=open'),
      ]);
      acceptance = status.acceptance;
      positions = held.positions;
      openOrders = orders.orders;
      if (workflow) {
        const [entry, exit] = await Promise.all([
          api(`/audit/signals/${workflow.buy.id}`).catch(() => ({ audit: null })),
          workflow.close ? api(`/audit/signals/${workflow.close.id}`).catch(() => ({ audit: null })) : Promise.resolve({ audit: null }),
        ]);
        buy = entry.audit; close = exit.audit;
      } else preflight = (await api('/paper/acceptance/preflight')).preflight;
      if (clearError) error = '';
    } catch (failure) { error = failure.message; }
    finally { loading = false; }
  }
  onMount(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (stored?.version === 1 && /^[0-9a-f-]{36}$/i.test(stored.buy?.id) &&
          (!stored.close || /^[0-9a-f-]{36}$/i.test(stored.close.id))) workflow = stored;
    } catch { /* Corrupt browser state must never trigger a submission. */ }
    refresh();
    const timer = setInterval(() => refresh(false), 10000);
    return () => clearInterval(timer);
  });
  async function sendBuy() {
    if (busy || loading || acceptance?.verified || (workflow && buy)) return;
    busy = true; error = ''; message = '';
    try {
      const check = (await api('/paper/acceptance/preflight')).preflight;
      preflight = check;
      if (!check.ready) throw new Error('Preflight is not ready. Review the checklist and refresh.');
      if (localStorage.getItem('day-trading.pending-order')) throw new Error('Resolve the saved dashboard order request before acceptance.');
      if (!workflow) save({ version: 1, buy: { id: crypto.randomUUID() }, close: null });
      await api('/trading/start', {});
      const response = await api('/test/signals', { id: workflow.buy.id, symbol: 'QQQ', action: 'BUY', qty: 1,
        orderType: 'market', reason: 'Explicit one-share paper acceptance from dashboard' });
      message = `Buy signal: ${response.result?.status ?? 'received'}. Wait for a broker fill before closing.`;
    } catch (failure) { error = failure.message; }
    finally {
      try { await api('/trading/stop', {}); }
      catch (failure) { error = `${error ? `${error} ` : ''}Could not stop new entries: ${failure.message}`; }
      busy = false; await refresh(false);
    }
  }
  async function sendClose() {
    if (busy || loading || !canClose) return;
    busy = true; error = ''; message = '';
    try {
      const id = workflow.close?.id ?? crypto.randomUUID();
      if (!workflow.close) save({ ...workflow, close: { id } });
      const response = await api('/positions/close', { id, symbol: 'QQQ', action: 'CLOSE_POSITION',
        orderType: 'market', reason: 'Explicit close for paper acceptance from dashboard' });
      message = `Close signal: ${response.result?.status ?? 'received'}. Wait for the broker fill and flat position.`;
    } catch (failure) { error = failure.message; }
    finally { busy = false; await refresh(false); }
  }
  async function record() {
    if (busy || loading || !canRecord) return;
    busy = true; error = '';
    try {
      await api('/paper/acceptance/record', { buySignalId: workflow.buy.id, closeSignalId: workflow.close.id });
      localStorage.removeItem(key); workflow = null; buy = null; close = null;
      message = 'Paper buy and close verified against broker fills. Acceptance recorded.';
    } catch (failure) { error = failure.message; }
    finally { busy = false; await refresh(false); }
  }
  function reset() {
    if (busy || loading || !failedAttempt || qqqQty !== 0 || openOrders.length ||
        (buyStatus && !terminal.has(buyStatus)) || (closeStatus && !terminal.has(closeStatus))) return;
    localStorage.removeItem(key); workflow = null; buy = null; close = null; message = '';
    refresh(false);
  }
</script>

<section class="panel acceptance-panel mt-6" id="paper-acceptance">
  <div class="panel-heading">
    <div><h2 class="inline-heading">Paper execution acceptance<HelpTip text="One explicit QQQ paper share is bought, filled, closed, and verified against broker records. This unlocks the separate paper strategy gates but does not start them."/></h2><p class="caption mt-1">Guided one-share round trip · simulated funds</p></div>
    <button class="button secondary" onclick={refresh} disabled={loading || busy}>{loading ? 'Checking…' : 'Refresh'}</button>
  </div>
  {#if error}<p class="acceptance-error" role="alert">{error}</p>{/if}
  {#if message}<p class="acceptance-message" role="status">{message}</p>{/if}
  {#if acceptance?.verified}
    <p class="acceptance-success">✓ Verified {new Date(acceptance.verifiedAt).toLocaleString()} for this paper account.</p>
  {:else}
    <div class="acceptance-steps">
      <div><span class="step-number">1</span><strong>Buy one QQQ paper share</strong><p>Preflight requires an open market, empty account, no open orders, and risk room for the share.</p>
        {#if !workflow}<button class="button primary" onclick={sendBuy} disabled={busy || loading || !preflight?.ready}>Submit paper buy</button>
        {:else if !buy}<button class="button secondary" onclick={sendBuy} disabled={busy || loading}>Retry saved buy ID</button>
        {:else}<span class="step-status">{buyStatus ?? 'Awaiting audit'} · {workflow.buy.id}</span>{/if}</div>
      <div><span class="step-number">2</span><strong>Close that share</strong><p>Click after the entry is filled and the account shows exactly one QQQ share.</p>
        {#if workflow?.close}<span class="step-status">{closeStatus ?? 'Awaiting audit'} · {workflow.close.id}</span>
          {#if !close}<button class="button secondary mt-3" onclick={sendClose} disabled={busy || loading || !canClose}>Retry saved close ID</button>{/if}
        {:else}<button class="button secondary" onclick={sendClose} disabled={busy || loading || !canClose}>Submit paper close</button>{/if}</div>
      <div><span class="step-number">3</span><strong>Verify the round trip</strong><p>The server confirms both broker fills and a flat QQQ position before recording acceptance.</p>
        <button class="button secondary" onclick={record} disabled={busy || loading || !canRecord}>Record acceptance</button></div>
    </div>
    {#if !workflow && preflight}
      <details class="acceptance-checks" open={!preflight.ready}><summary>{preflight.ready ? 'Preflight ready' : 'Preflight blockers'} · view checks</summary>
        <ul>{#each preflight.checks as check}<li class:passed={check.passed}>{check.passed ? '✓' : '×'} <strong>{check.name.replaceAll('_', ' ')}</strong>{#if !check.passed} · {check.detail}{/if}</li>{/each}</ul>
        {#if !preflight.ready && preflight.clock?.nextOpen}<p>Next market open: {new Date(preflight.clock.nextOpen).toLocaleString()}</p>{/if}
      </details>
    {/if}
    {#if workflow}
      <p class="caption mt-4">Paper QQQ position: {qqqQty} share{qqqQty === 1 ? '' : 's'} · Open broker orders: {openOrders.length}. Refresh checks broker fills. Saved signal IDs survive a page reload.</p>
      {#if !buy && !close && qqqQty === 0 && openOrders.length === 0}
        <p class="caption mt-2">If submission timed out, retry the saved buy ID only after inspecting Orders and Signals.</p>
      {/if}
      {#if failedAttempt}
        <button class="text-button mt-3" onclick={reset} disabled={busy || loading || qqqQty !== 0 || openOrders.length}>Reset failed attempt after confirming the account is flat</button>
      {/if}
    {/if}
  {/if}
</section>

<style>
  .acceptance-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:18px}
  .acceptance-steps>div{border:1px solid #35464b;background:#192a2e;border-radius:10px;padding:18px;min-width:0}
  .step-number{display:inline-grid;place-items:center;width:25px;height:25px;border-radius:50%;background:#b7f470;color:#17251c;font-weight:800;margin-right:8px}
  .acceptance-steps strong{font-size:13px;color:#e7f0ed}
  .acceptance-steps p{font-size:11px;line-height:1.55;color:#9cb0b5;min-height:51px;margin:12px 0}
  .step-status{display:block;color:#aedbd0;font-size:11px;overflow-wrap:anywhere}
  .acceptance-checks{margin-top:17px;color:#a8bdbe;font-size:11px}
  .acceptance-checks summary{cursor:pointer;color:#aedbd0}
  .acceptance-checks ul{list-style:none;padding:0;display:grid;gap:7px;margin:12px 0}
  .acceptance-checks li{color:#efb2b1}.acceptance-checks li.passed{color:#a2d7b7}
  .acceptance-error,.acceptance-message,.acceptance-success{font-size:12px;margin-top:14px}
  .acceptance-error{color:#ffadb1}.acceptance-message,.acceptance-success{color:#a2d7b7}
  @media(max-width:900px){.acceptance-steps{grid-template-columns:1fr}.acceptance-steps p{min-height:0}}
</style>
