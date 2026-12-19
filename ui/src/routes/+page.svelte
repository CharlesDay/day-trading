<script>
  import { onMount } from 'svelte';
  import Icon from '../lib/Icon.svelte';
  import HelpTip from '../lib/HelpTip.svelte';
  import { help } from '../lib/help.js';
  import EquityChart from '../lib/EquityChart.svelte';
  import EquityBacktest from '../lib/EquityBacktest.svelte';
  import NewsPage from '../lib/NewsPage.svelte';
  import ParameterRunner from '../lib/ParameterRunner.svelte';
  import RunnerReplay from '../lib/RunnerReplay.svelte';
  import RunnerSweep from '../lib/RunnerSweep.svelte';
  import RunnerWalkForward from '../lib/RunnerWalkForward.svelte';
  import ChatBubble from '../lib/ChatBubble.svelte';
  import AllocationPanel from '../lib/AllocationPanel.svelte';
  import ExecutionQuality from '../lib/ExecutionQuality.svelte';
  import PaperReadiness from '../lib/PaperReadiness.svelte';
  import OperationalAlerts from '../lib/OperationalAlerts.svelte';
  import PaperAcceptanceWizard from '../lib/PaperAcceptanceWizard.svelte';
  import { fixedRiskProjection } from '../lib/r-projection.js';
  import { money, signedMoney, number, time, shortTime, human, tone, terminal, orderData } from '../lib/format.js';
  import { api, exportCsv } from '../lib/api.js';
  let editingSettings = $state(false); let settingsForm = $state({}); let settingsError = $state(''); let settingsSaving = $state(false);
  let accountView = $state('paper'); let viewInitialized = false;
  let liveData = $state(null); let liveError = $state(''); let liveLoading = $state(false);
  let paperData = $state(null); let paperError = $state(''); let paperLoading = $state(false);
  let data = $state(null); let error = $state(''); let refreshing = $state(false); let tab = $state('overview');
  let scope = $state('account'); let search = $state(''); let tradeFilter = $state('all'); let orderFilter = $state('all');
  let journal = $state(null); let notice = $state(null); let audit = $state(null); let auditLoading = $state(false);
  let dialog; let confirmation = $state(null); let busy = $state(false); let actionError = $state('');
  let orderAction = $state('BUY'); let orderSymbol = $state('QQQ'); let orderQty = $state(1);
  let orderType = $state('limit'); let limitPrice = $state(''); let reason = $state('Controlled paper test from dashboard');
  let orderPreview = $state(null); let previewBusy = $state(false); let previewError = $state('');
  const orderSignature = $derived(JSON.stringify({ symbol: orderSymbol, action: orderAction, qty: Number(orderQty), orderType, limitPrice, reason }));
  let pendingOrder = $state(null); let selectedTrade = $state(null);
  let backtestConfig = $state(null); let backtestForm = $state({}); let backtestResult = $state(null);
  let backtestError = $state(''); let backtestRunning = $state(false); let backtestChecks = $state(false);
  let backtestRuns = $state([]); let selectedBacktest = $state(null); let backtestHistoryLoading = $state(false);
  let strategyView = $state('equity');
  let stagedRunnerCandidate = $state(null);
  let runnerStageSequence = 0;
  function stageRunnerCandidate(candidate) {
    stagedRunnerCandidate = { ...candidate, sequence: ++runnerStageSequence };
    setTimeout(() => document.getElementById('runner-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }
  let projectionCapital = $state(4000); let projectionRiskPercent = $state(3);
  const nav = [{ id: 'overview', label: 'Overview', icon: 'overview' }, { id: 'journal', label: 'Trade journal', icon: 'journal' },
    { id: 'orders', label: 'Orders', icon: 'orders' }, { id: 'signals', label: 'Signals & decisions', icon: 'signal' },
    { id: 'strategy', label: 'Strategy lab', icon: 'trend' }, { id: 'runner', label: 'Strategy runner', icon: 'trend' }, { id: 'news', label: 'Market news', icon: 'news' }, { id: 'risk', label: 'Risk & controls', icon: 'shield' }];
  const journalData = $derived(journal ?? data?.journal);
  const strategyScope = $derived(scope.startsWith('strategy:') ? scope.slice('strategy:'.length) : null);
  const stats = $derived(strategyScope ? journalData?.summary?.byStrategy?.find(item => item.id === strategyScope) : journalData?.summary?.[scope]);
  function matchesScope(trade) { return scope === 'account' || (scope === 'platform' && trade.attribution === 'platform') ||
    (strategyScope && trade.strategies.length === 1 && trade.strategies[0] === strategyScope); }
  const openOrders = $derived((data?.orders ?? []).filter(o => !terminal.has(o.status)));
  const selectedRows = $derived((journalData?.trades ?? []).filter(t => matchesScope(t) &&
    (tradeFilter === 'all' || t.status === tradeFilter || t.outcome === tradeFilter) && t.symbol.toLowerCase().includes(search.toLowerCase())));
  const orderRows = $derived((data?.orders ?? []).filter(o => orderFilter === 'all' || (orderFilter === 'open' ? !terminal.has(o.status) : o.status === orderFilter)));
  const marketOpen = $derived(Boolean(data?.clock?.open && Date.now() - Date.parse(data.clock.timestamp) < 120000));
  const canOrder = $derived(Boolean(data?.mode === 'paper' && data?.connected && marketOpen));
  const equityChange = $derived(data?.account ? Number(data.account.equity) - Number(data.account.lastEquity) : null);
  const grossExposure = $derived((data?.positions ?? []).reduce((sum, p) => sum + Math.abs(Number(p.marketValue)), 0));
  const title = $derived(nav.find(n => n.id === tab)?.label ?? 'Overview');
  const projectionResult = $derived(backtestResult ?? backtestRuns[0]?.result);
  const projection = $derived(fixedRiskProjection(projectionResult?.baseline?.totalR, projectionCapital, projectionRiskPercent));
  const viewData = $derived(accountView === 'live' ? liveData : paperData);
  const viewError = $derived(accountView === 'live' ? liveError : paperError);
  const viewLoading = $derived(accountView === 'live' ? liveLoading : paperLoading);
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try { data = await api('/dashboard'); error = '';
      if (!viewInitialized) { accountView = data.mode; viewInitialized = true; }
      if (tab === 'journal' && data.mode === 'paper') journal = (await api('/journal')).journal;
      if (accountView === 'live' || data.mode === 'live') await switchAccount(accountView); }
    catch (e) { error = e.message; }
    finally { refreshing = false; }
  }
  async function switchAccount(view) {
    accountView = view;
    if (view === 'paper' && data?.mode === 'paper') return;
    if (view === 'live') {
      liveLoading = true; liveError = '';
      try { liveData = await api('/live/overview'); } catch (e) { liveError = e.message; } finally { liveLoading = false; }
    } else {
      paperLoading = true; paperError = '';
      try { paperData = await api('/paper/overview'); } catch (e) { paperError = e.message; } finally { paperLoading = false; }
    }
  }
  async function editSettings() {
    settingsError = '';
    try { const settings = await api('/settings'); settingsForm = { ...settings.active, ...settings.saved }; editingSettings = true; }
    catch (e) { settingsError = e.message; }
  }
  async function saveSettings() {
    settingsSaving = true; settingsError = '';
    try { await api('/settings', { values: settingsForm }); editingSettings = false; await refresh(); notice = { kind: 'success', text: 'Settings saved for the active account. Run npm start to apply the changes.' }; }
    catch (e) { settingsError = e.message; } finally { settingsSaving = false; }
  }
  async function loadBacktestConfig() {
    if (backtestConfig) { if (!backtestRuns.length) loadBacktestHistory(); return; }
    backtestError = '';
    try {
      backtestConfig = (await api('/strategy/backtest/config')).backtest;
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem('day-trading.backtest-values') ?? '{}'); } catch { /* Ignore corrupt local preferences. */ }
      backtestForm = { ...backtestConfig.defaults, ...saved };
      await loadBacktestHistory();
    } catch (e) { backtestError = e.message; }
  }
  async function loadBacktestHistory() {
    if (backtestHistoryLoading) return;
    backtestHistoryLoading = true;
    try { backtestRuns = (await api('/strategy/backtests?limit=100')).runs; }
    catch (e) { backtestError = e.message; }
    finally { backtestHistoryLoading = false; }
  }
  async function openBacktest(id) {
    backtestError = '';
    try {
      selectedBacktest = (await api(`/strategy/backtests/${id}`)).run;
      backtestResult = selectedBacktest.result;
    } catch (e) { backtestError = e.message; }
  }
  async function runBacktest() {
    if (backtestRunning) return;
    backtestRunning = true; backtestError = '';
    try {
      const response = await api('/strategy/backtest', { values: backtestForm, checks: backtestChecks });
      selectedBacktest = response.result;
      backtestResult = selectedBacktest.result;
      backtestRuns = [selectedBacktest, ...backtestRuns.filter(run => run.id !== selectedBacktest.id)];
      localStorage.setItem('day-trading.backtest-values', JSON.stringify(backtestForm));
    } catch (e) { backtestError = e.message; }
    finally { backtestRunning = false; }
  }
  function resetBacktest() {
    backtestForm = { ...backtestConfig.defaults }; backtestResult = null; selectedBacktest = null; backtestError = '';
    localStorage.removeItem('day-trading.backtest-values');
  }
  function selectStrategyView(view) {
    strategyView = view;
    if (view === 'nq') loadBacktestConfig();
  }
  function strategyTabKeydown(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const view = event.key === 'Home' ? 'equity' : event.key === 'End' ? 'nq' : strategyView === 'equity' ? 'nq' : 'equity';
    selectStrategyView(view);
    document.getElementById(`strategy-tab-${view}`)?.focus();
  }
  function clockMinute(value) {
    const hour = Math.floor(value / 60), minute = value % 60;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }
  function navigate(id) { accountView = data?.mode ?? 'paper'; tab = id; selectedTrade = null; audit = null; window.location.hash = id; if (id === 'journal') refresh(); }
  onMount(() => {
    const syncHash = () => { const id = location.hash.slice(1); if (nav.some(n => n.id === id)) tab = id; };
    syncHash(); window.addEventListener('hashchange', syncHash);
    try { pendingOrder = JSON.parse(localStorage.getItem('day-trading.pending-order') ?? 'null'); } catch { /* Ignore corrupt local storage, never execute it. */ }
    let disposed = false; let timer;
    const tick = async () => { await refresh(); if (!disposed) timer = setTimeout(tick, 15000); };
    tick();
    return () => { disposed = true; clearTimeout(timer); window.removeEventListener('hashchange', syncHash); };
  });
  async function inspectSignal(id) {
    auditLoading = true; selectedTrade = null; audit = null;
    try { audit = (await api(`/audit/signals/${id}`)).audit; } catch (e) { notice = { kind: 'error', text: e.message }; }
    finally { auditLoading = false; }
  }
  function confirm(action, payload = {}) {
    actionError = ''; confirmation = { action, ...payload };
    if (action === 'order') { orderSymbol = data?.symbols?.[0] ?? 'QQQ'; orderAction = 'BUY'; orderQty = 1; orderType = 'limit'; limitPrice = ''; orderPreview = null; previewError = ''; }
    dialog.showModal();
  }
  async function previewPaperOrder() {
    if (previewBusy) return;
    previewBusy = true; previewError = ''; orderPreview = null;
    const signature = orderSignature;
    try {
      const body = { symbol: orderSymbol, action: orderAction, qty: Number(orderQty), orderType,
        ...(orderType === 'limit' ? { limitPrice } : {}), reason };
      const { result } = await api('/orders/preview', body);
      orderPreview = { ...result, signature };
    } catch (e) { previewError = e.message; }
    finally { previewBusy = false; }
  }
  function reviewChatOrder(draft) {
    if (data?.mode !== 'paper') throw new Error('Paper account must be active to review this draft.');
    if (!data.symbols.includes(draft.symbol)) throw new Error('This symbol is no longer allowed in paper settings.');
    if (pendingOrder) throw new Error('Review the saved unconfirmed paper request first.');
    confirm('order');
    orderSymbol = draft.symbol; orderAction = draft.action; orderQty = draft.qty;
    orderType = 'limit'; limitPrice = ''; reason = 'AI chat paper draft reviewed in dashboard';
  }
  const confirmTitles = { start: 'Enable paper entries?', stop: 'Stop new entries?', kill: 'Activate emergency stop?', clear: 'Clear emergency stop?',
    cancel: 'Cancel this paper order?', close: 'Close this paper position?', order: 'Create a controlled paper order', retry: 'Review the saved paper request', environment: 'Switch active account?' };
  const confirmDetails = { start: 'This enables entry signals after reconciliation. It does not start an automated strategy or submit an order.',
    stop: 'New entries will be blocked. Working orders remain active, and risk-checked position reductions remain available.',
    kill: 'Persistently block new exposure. This does not cancel working orders or liquidate positions.',
    clear: 'Clear the persistent emergency stop. Entries remain stopped until you explicitly enable them.',
    cancel: 'Request cancellation at Alpaca. An order can still fill before cancellation is confirmed.',
    close: 'Submit a market sell for the current whole-share position through the risk engine. Execution price is not guaranteed.',
    order: 'This sends a real order to the simulated paper account. All risk checks run on submission. It is not a trading strategy.',
    retry: 'The prior response was uncertain. Retry uses the same signal ID and identical order parameters to prevent duplicate submission.',
    environment: 'Entries stop and both accounts are checked before the engine restarts. Live order submission remains disabled.' };
  async function execute() {
    if (busy || !confirmation) return;
    busy = true; actionError = '';
    const c = confirmation;
    try {
      let path; let body = {};
      if (c.action === 'environment') { path = '/trading/environment'; body = { mode: c.mode }; }
      else if (['start', 'stop'].includes(c.action)) path = `/trading/${c.action}`;
      else if (['kill', 'clear'].includes(c.action)) { path = '/trading/kill-switch'; body = { enabled: c.action === 'kill' }; }
      else if (c.action === 'cancel') { path = '/orders/cancel'; body = { orderId: c.orderId }; }
      else {
        path = c.action === 'close' ? '/positions/close' : '/test/signals';
        if (c.action === 'retry') { path = pendingOrder.path; body = pendingOrder.body; }
        else {
          if (pendingOrder) throw new Error('Review the saved unconfirmed request before creating another order.');
          body = { id: crypto.randomUUID(), symbol: c.symbol ?? orderSymbol, action: c.action === 'close' ? 'CLOSE_POSITION' : orderAction,
            orderType: c.action === 'close' ? 'market' : orderType, reason: c.action === 'close' ? 'Explicit close from paper dashboard' : reason };
          if (c.action !== 'close') { body.qty = Number(orderQty); if (orderType === 'limit') body.limitPrice = limitPrice; }
          if (body.action !== 'CLOSE_POSITION' && (!Number.isSafeInteger(body.qty) || body.qty <= 0)) throw new Error('Quantity must be a positive whole number.');
          if (body.orderType === 'limit' && !/^\d+(\.\d{1,2})?$/.test(body.limitPrice)) throw new Error('Enter a positive limit price with at most two decimals.');
          pendingOrder = { path, body }; localStorage.setItem('day-trading.pending-order', JSON.stringify(pendingOrder));
        }
      }
      const response = await api(path, body); const result = response.result;
      const status = result.status ?? result.signal?.status;
      if (['order', 'close', 'retry'].includes(c.action)) {
        if (status && !['unknown', 'submitting', 'received'].includes(status)) { localStorage.removeItem('day-trading.pending-order'); pendingOrder = null; }
        const rejected = result.risk?.checks?.filter(check => !check.passed).map(check => human(check.name)).join(', ');
        notice = { kind: ['risk_rejected', 'rejected', 'unknown', 'error'].includes(status) ? 'error' : 'success',
          text: `Paper signal ${human(status)}.${rejected ? ` Blocked by: ${rejected}.` : ' Inspect order and fill status in the journal.'}` };
      } else notice = { kind: 'success', text: c.action === 'environment' ? `Switching to ${c.mode}. The workspace will reload after the engine restarts.` : c.action === 'cancel' ? 'Cancellation requested. Wait for the broker to confirm the final status.' : 'Paper controls updated.' };
      dialog.close();
      if (c.action === 'environment') setTimeout(() => location.reload(), 3000);
      else await refresh();
    } catch (e) { actionError = e.message; }
    finally { busy = false; }
  }
  async function reconcile() {
    if (busy) return; busy = true;
    try { await api('/reconcile', {}); await refresh(); notice = { kind: 'success', text: 'Orders, fills and positions reconciled with Alpaca.' }; }
    catch (e) { notice = { kind: 'error', text: e.message }; }
    finally { busy = false; }
  }
  async function downloadJournal() {
    try { journal = (await api('/journal')).journal; exportCsv(journal.trades.filter(matchesScope)); }
    catch (e) { notice = { kind: 'error', text: e.message }; }
  }
</script>

<svelte:head><title>Day Trading · Trading workspace</title><meta name="description" content="Your local trading workspace. Portfolio, trade journal, execution audit and risk controls."/></svelte:head>

<div class="app-shell">
  <aside class="sidebar">
    <a class="brand" href="#overview" onclick={() => navigate('overview')} aria-label="Day Trading home"><span class="brand-icon"><i></i><i></i><i></i></span><span>day<span class="brand-light">trading</span><small>PERSONAL TRADING WORKSPACE</small></span></a>
    <div class="workspace-label">WORKSPACE</div>
    <nav aria-label="Main navigation">{#each nav as item}<a href={`#${item.id}`} class:active={tab === item.id} aria-current={tab === item.id ? 'page' : undefined} onclick={() => navigate(item.id)}><Icon name={item.icon}/><span>{item.label}</span>{#if item.id === 'orders' && openOrders.length}<span class="nav-count">{openOrders.length}</span>{/if}</a>{/each}</nav>
    <div class="sidebar-bottom">
      <div class="sandbox-note"><Icon name="shield" size={22}/><strong>A space to prove it.</strong><p>Test execution. Track outcomes. Build confidence.</p><span class="badge" class:green={data?.mode !== 'live'} class:red={data?.mode === 'live'}>{data?.mode === 'live' ? 'LIVE ACCOUNT' : 'SIMULATED FUNDS'}</span></div>
      <div class="local-workspace"><div class="avatar">CD</div><div><strong>Local workspace</strong><span>Alpaca · {data?.mode ?? 'Connecting'}</span></div><Icon name="code" size={17}/></div>
    </div>
  </aside>
  <div class="main-shell">
    <header class="topbar"><div class="breadcrumb">Workspace <span>/</span> <strong>{title}</strong></div><div class="flex items-center gap-4"><div class="segmented account-switch" aria-label="Account view"><button class:chosen={accountView === 'paper'} onclick={() => switchAccount('paper')}>Paper</button><button class:chosen={accountView === 'live'} onclick={() => switchAccount('live')}>Live</button></div><HelpTip text={help.accountView} placement="bottom" align="right"/><span class="badge" class:green={data?.mode === 'paper'} class:red={data?.mode === 'live'}>{data?.mode === 'live' ? 'LIVE ACTIVE · READ ONLY' : 'PAPER ACTIVE'}</span><HelpTip text={help.activeMode} placement="bottom" align="right"/><span class="top-connection"><i class:online={data?.connected && !error}></i>{error ? 'Engine offline' : data?.connected ? 'Engine connected' : 'Engine connecting'}</span></div></header>
    <main>
      <div class="route-anchors" aria-hidden="true"><span id="overview"></span><span id="journal"></span><span id="orders"></span><span id="signals"></span><span id="strategy"></span><span id="runner"></span><span id="news"></span><span id="risk"></span></div>
      <div class="page-heading"><div><div class="eyebrow">YOUR EDGE STARTS WITH VISIBILITY</div><h1>{tab === 'strategy' ? 'Strategy lab' : tab === 'runner' ? 'Strategy runner' : tab === 'news' ? 'Market news' : accountView === 'live' ? 'Live account overview' : data?.mode === 'live' ? 'Paper account overview' : tab === 'overview' ? 'Portfolio overview' : title}</h1><p>{tab === 'strategy' ? 'Run historical simulations and inspect results for each strategy.' : tab === 'runner' ? 'Configure and observe a separate five-minute paper strategy.' : tab === 'news' ? 'Follow current headlines and stock movers before reviewing a ticker.' : accountView === 'live' ? 'Balances and holdings from your live Alpaca account. Viewing only.' : data?.mode === 'live' ? 'Balances and holdings from your paper account. Viewing only.' : tab === 'overview' ? 'Your account, execution, and outcomes. All in one place.' : tab === 'journal' ? 'From the first fill to the final exit. Every trade accounted for.' : tab === 'orders' ? 'Follow every order from intent to its final broker status.' : tab === 'signals' ? 'See what was proposed, what passed, and why.' : 'Hard limits and deliberate controls for your active account.'}</p></div><div class="heading-actions"><button class="button secondary icon-button" aria-label="Refresh dashboard" disabled={refreshing} onclick={refresh}><Icon name="refresh"/></button><button class="button primary" style:display={accountView === 'live' || data?.mode === 'live' || tab === 'strategy' || tab === 'runner' || tab === 'news' ? 'none' : undefined} disabled={!canOrder || !!pendingOrder} onclick={() => confirm('order')} title={!marketOpen ? 'Paper orders require an open market' : 'Create an explicit paper test signal'}><Icon name="plus" size={18}/>Paper order</button></div></div>

      {#if error}<div class="banner error" role="alert"><Icon name="info"/><div><strong>Connection interrupted</strong><p>{error} {data ? `Last updated ${time(data.generatedAt)} CT.` : 'Run npm start to start the local engine.'}</p></div><button class="button subtle" onclick={refresh}>Retry</button></div>{/if}
      {#if accountView === 'paper' && data?.mode === 'paper' && !data.credentialsConfigured}<div class="banner"><Icon name="wallet"/><div><strong>Connect your paper account</strong><p>Add ALPACA_PAPER_KEY and ALPACA_PAPER_SECRET to .env, then run npm start again. No real-money account is needed.</p></div></div>{:else if accountView === 'paper' && data?.mode === 'paper' && !data.connected && !error}<div class="banner error"><Icon name="info"/><div><strong>Broker reconciliation is not current</strong><p>Displayed snapshots may be stale. Order entry is unavailable until the engine reconnects.</p></div></div>{/if}
      {#if accountView === 'paper' && data?.mode === 'paper' && data?.state.killSwitch}<div class="banner error"><Icon name="stop"/><div><strong>Emergency stop is active</strong><p>New exposure is blocked. Existing orders and positions are not automatically canceled or closed.</p></div><button class="button subtle" onclick={() => navigate('risk')}>View controls</button></div>{/if}
      {#if accountView === 'paper' && data?.mode === 'paper' && pendingOrder}<div class="banner"><Icon name="info"/><div><strong>An unconfirmed paper request is saved</strong><p>Review its status before another order. Signal {pendingOrder.body?.id}.</p></div><button class="button subtle" onclick={() => confirm('retry')}>Review request</button></div>{/if}
      {#if notice}<div class="banner" class:error={notice.kind === 'error'} role="status"><Icon name={notice.kind === 'error' ? 'info' : 'check'}/><p>{notice.text}</p><button class="icon-button" aria-label="Dismiss notification" onclick={() => notice = null}><Icon name="close" size={18}/></button></div>{/if}

      {#if (accountView === 'live' || data?.mode === 'live') && tab !== 'strategy' && tab !== 'runner' && tab !== 'news'}
        {#if data?.mode === 'live' && accountView === 'live' && tab === 'risk'}
          <section class="panel"><div class="panel-heading"><h2>Hard risk limits · live account</h2><button class="button secondary" onclick={editSettings}>Edit settings</button></div>
            <div class="risk-grid">{#each [['MAX_ORDER_VALUE','Maximum order',money(data.risk.MAX_ORDER_VALUE)],['MAX_POSITION_VALUE','Maximum position',money(data.risk.MAX_POSITION_VALUE)],['MAX_PORTFOLIO_EXPOSURE','Portfolio exposure',money(data.risk.MAX_PORTFOLIO_EXPOSURE)],['MAX_DAILY_LOSS','Daily loss limit',money(data.risk.MAX_DAILY_LOSS)],['MAX_TRADES_PER_DAY','Orders per day',data.risk.MAX_TRADES_PER_DAY],['MAX_DATA_AGE_SECONDS','Maximum data age',`${data.risk.MAX_DATA_AGE_SECONDS} seconds`]] as [key, label, value]}<div><span class="risk-label">{label}<HelpTip text={help[key]}/></span><strong>{value}</strong></div>{/each}</div>
            <p class="panel-footnote">Live order controls are disabled. These limits are stored for the live environment and apply after restart.</p>
            {#if data.state.settingsPending}<div class="banner mt-4"><Icon name="info"/><p>Saved settings are pending. Run <code>npm start</code> to apply them.</p></div>{/if}
            {#if editingSettings}<form class="settings-form mt-5" onsubmit={event => { event.preventDefault(); saveSettings(); }}>
              <h3>Operating settings</h3><p class="caption mt-2">Changes take effect after <code>npm start</code>.</p>
              <div class="settings-grid mt-4">
                {#each [['MAX_ORDER_VALUE','Maximum order value ($)'],['MAX_POSITION_VALUE','Maximum position value ($)'],['MAX_PORTFOLIO_EXPOSURE','Portfolio exposure ($)'],['MAX_DAILY_LOSS','Maximum daily loss ($)'],['MAX_TRADES_PER_DAY','Maximum orders per day'],['MAX_DATA_AGE_SECONDS','Maximum data age (seconds)']] as [key,label]}
                  <div class="setting-field"><div class="field-title"><label for={`setting-${key}`}>{label}</label><HelpTip text={help[key]}/></div><input id={`setting-${key}`} type="number" min="0.000001" step={key === 'MAX_TRADES_PER_DAY' ? '1' : 'any'} required bind:value={settingsForm[key]}/></div>
                {/each}
                <div class="setting-field"><div class="field-title"><label for="setting-symbols">Allowed symbols</label><HelpTip text={help.SYMBOLS}/></div><input id="setting-symbols" required bind:value={settingsForm.SYMBOLS} placeholder="QQQ,SPY"/></div>
                <div class="setting-field"><div class="field-title"><label for="setting-feed">Market data feed</label><HelpTip text={help.MARKET_DATA_FEED}/></div><select id="setting-feed" bind:value={settingsForm.MARKET_DATA_FEED}><option value="iex">IEX</option><option value="sip">SIP (requires entitlement)</option></select></div>
                <div class="setting-field"><div class="field-title"><label for="setting-timeframe">Candle interval</label><HelpTip text={help.BAR_TIMEFRAME}/></div><input id="setting-timeframe" required bind:value={settingsForm.BAR_TIMEFRAME} placeholder="1Min"/></div>
                <div class="setting-field"><div class="field-title"><label for="setting-reconcile">Reconcile interval (ms)</label><HelpTip text={help.RECONCILE_INTERVAL_MS}/></div><input id="setting-reconcile" type="number" min="1" step="1" required bind:value={settingsForm.RECONCILE_INTERVAL_MS}/></div>
              </div>
              {#if settingsError}<p class="negative mt-3" role="alert">{settingsError}</p>{/if}
              <div class="flex gap-3 mt-5"><button class="button primary" type="submit" disabled={settingsSaving}>{settingsSaving ? 'Saving…' : 'Save settings'}</button><button class="button secondary" type="button" onclick={() => editingSettings = false}>Cancel</button></div>
            </form>{/if}
          </section>
        {:else}
        <div class="banner"><Icon name="shield"/><div><strong>{accountView === 'live' ? 'Live' : 'Paper'} account · viewing only</strong><p>{data?.mode === 'live' ? 'Live is the active account. Order submission and cancellation are disabled.' : 'Paper is the active account. Viewing live balances does not place orders.'}</p></div>
          {#if data && accountView !== data.mode}<button class="button secondary" onclick={() => confirm('environment', { mode: accountView })}>Make {accountView} active</button>{/if}</div>
        {#if accountView === 'live' && data?.mode !== 'live'}<div class="banner"><Icon name="info"/><div><strong>To activate live</strong><p>Add ALPACA_LIVE_KEY and ALPACA_LIVE_SECRET to the ignored .env file. Set LIVE_TRADING_ENABLED=true and explicitly set all six MAX_* risk limits, then restart with npm start. Keys cannot be entered in the browser.</p></div></div>{/if}
        {#if viewLoading}<div class="loading-state"><span class="loading-ring"></span><h2>Loading {accountView} account</h2></div>
        {:else if viewError}<div class="banner error" role="alert"><Icon name="info"/><p>{viewError}</p><button class="button subtle" onclick={() => switchAccount(accountView)}>Retry</button></div>
        {:else if !viewData?.snapshot}<section class="panel"><h2>{accountView === 'live' ? 'Live' : 'Paper'} Alpaca account not connected</h2><p class="caption mt-3">Add ALPACA_{accountView === 'live' ? 'LIVE' : 'PAPER'}_KEY and ALPACA_{accountView === 'live' ? 'LIVE' : 'PAPER'}_SECRET to the ignored .env file, then restart the app.</p></section>
        {:else}
          <div class="summary-grid"><section class="metric"><div class="metric-label">{human(accountView)} equity<HelpTip text={help.equity} align="right"/></div><div class="metric-value">{money(viewData.snapshot.account.equity)}</div></section><section class="metric"><div class="metric-label">Cash<HelpTip text={help.cash} align="right"/></div><div class="metric-value">{money(viewData.snapshot.account.cash)}</div></section><section class="metric"><div class="metric-label">Buying power<HelpTip text={help.buyingPower} align="right"/></div><div class="metric-value">{money(viewData.snapshot.account.buyingPower)}</div></section><section class="metric"><div class="metric-label">Open positions<HelpTip text={help.openPositions} align="right"/></div><div class="metric-value">{viewData.snapshot.positions.length}</div></section></div>
          <section class="panel"><div class="panel-heading"><h2>{human(accountView)} positions</h2><span class="badge red">READ ONLY</span></div>{#if viewData.snapshot.positions.length}<div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Shares</th><th>Market value</th><th>Unrealized P&amp;L</th></tr></thead><tbody>{#each viewData.snapshot.positions as p}<tr><td><strong>{p.symbol}</strong></td><td>{number(p.qty)}</td><td>{money(p.marketValue)}</td><td class={tone(p.unrealizedPnl)}>{signedMoney(p.unrealizedPnl)}</td></tr>{/each}</tbody></table></div>{:else}<div class="empty-state compact"><h3>No {accountView} positions</h3></div>{/if}</section>
          <section class="panel mt-6"><div class="panel-heading"><h2>{human(accountView)} open orders</h2><span class="counter">{viewData.snapshot.openOrders.length}</span></div>{#if viewData.snapshot.openOrders.length}<div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Side</th><th>Shares</th><th>Status</th></tr></thead><tbody>{#each viewData.snapshot.openOrders as o}<tr><td><strong>{o.symbol}</strong></td><td>{human(o.side)}</td><td>{number(o.qty)}</td><td>{human(o.status)}</td></tr>{/each}</tbody></table></div>{:else}<div class="empty-state compact"><h3>No open {accountView} orders</h3></div>{/if}</section>
          <p class="caption mt-4">Observed {time(viewData.snapshot.observedAt)} CT.</p>
        {/if}
        {/if}
      {:else}
      {#if !data && tab !== 'strategy'}<div class="loading-state"><span class="loading-ring"></span><h2>Connecting your workspace</h2><p>Loading account snapshots and execution history…</p></div>
      {:else}
        {#if tab === 'runner'}
          <ParameterRunner stagedCandidate={stagedRunnerCandidate}/>
          <RunnerReplay/>
          <RunnerSweep onStageCandidate={stageRunnerCandidate}/>
          <RunnerWalkForward/>
        {:else if tab === 'news'}
          <NewsPage/>
        {:else if tab === 'strategy'}
          <div class="strategy-switch" role="tablist" aria-label="Historical strategy views">
            <button id="strategy-tab-equity" type="button" role="tab" aria-selected={strategyView === 'equity'} aria-controls="strategy-panel-equity" tabindex={strategyView === 'equity' ? 0 : -1} class:active={strategyView === 'equity'} onclick={() => selectStrategyView('equity')} onkeydown={strategyTabKeydown}><span>Stocks &amp; ETFs</span><small>SPY, QQQ, or a ticker</small></button>
            <button id="strategy-tab-nq" type="button" role="tab" aria-selected={strategyView === 'nq'} aria-controls="strategy-panel-nq" tabindex={strategyView === 'nq' ? 0 : -1} class:active={strategyView === 'nq'} onclick={() => selectStrategyView('nq')} onkeydown={strategyTabKeydown}><span>NQ futures</span><small>Five-minute breakout replay</small></button>
          </div>
          <div id="strategy-panel-equity" class="strategy-pane" role="tabpanel" aria-labelledby="strategy-tab-equity" hidden={strategyView !== 'equity'}>
            <EquityBacktest/>
          </div>
          <div id="strategy-panel-nq" class="strategy-pane" role="tabpanel" aria-labelledby="strategy-tab-nq" hidden={strategyView !== 'nq'}>
          {#if backtestError}<div class="banner error" role="alert"><Icon name="info"/><p>{backtestError}</p></div>{/if}
          {#if !backtestConfig}<div class="loading-state"><span class="loading-ring"></span><h2>Loading strategy lab</h2><p>Checking the local NQ dataset and default parameters…</p></div>
          {:else}
            <div class="banner"><Icon name="info"/><div><strong>{backtestConfig.dataset.name}</strong><p>{backtestConfig.dataset.from} through {backtestConfig.dataset.to} · {(backtestConfig.dataset.bytes / 1048576).toFixed(1)} MB · {backtestConfig.dataset.provenance}</p></div><span class="badge green">RESEARCH ONLY</span></div>
            <section class="panel backtest-history"><h2>Capital and R calculator</h2><p class="caption mt-2">See what the selected replay's R would mean at a fixed dollar risk per trade.</p>
              <div class="projection-inputs mt-4"><div class="strategy-field"><div class="field-title"><label for="projection-capital">Starting capital ($)</label><HelpTip text={help.projectionCapital}/></div><input id="projection-capital" type="number" min="1" step="1" bind:value={projectionCapital}/></div><div class="strategy-field"><div class="field-title"><label for="projection-risk-percent">Risk per trade (%)</label><HelpTip text={help.projectionRiskPercent}/></div><input id="projection-risk-percent" type="number" min="0.01" max="100" step="0.1" bind:value={projectionRiskPercent}/></div></div>
              {#if projectionResult}
                <p class="caption mt-4">{selectedBacktest ? 'Selected run' : 'Latest saved run'} · {projectionResult.dataset.first} to {projectionResult.dataset.last} · {projectionResult.baseline.totalR.toFixed(2)}R</p>
                {#if projection}
                  <div class="result-grid mt-4"><div><span>Fixed risk per trade</span><strong>{money(projection.riskPerTrade)}</strong></div><div><span>Replay-period profit</span><strong class={tone(projection.profit)}>{signedMoney(projection.profit)}</strong></div><div><span>Replay-period ending capital</span><strong>{money(projection.endingCapital)}</strong></div></div>
                  <div class="year-grid mt-4">{#each Object.entries(projectionResult.baseline.yearly) as [year,r]}<div><span>{year} · {r.toFixed(2)}R</span><strong class={tone(r)}>{signedMoney(r * projection.riskPerTrade)}</strong></div>{/each}</div>
                {:else}<p class="negative mt-4" role="alert">Enter positive capital and a risk percentage from 0.01% to 100%.</p>{/if}
              {:else}<p class="caption mt-4">Run a backtest to see dollar illustrations here.</p>{/if}
              <p class="caption mt-4">Uses the same dollar risk on every trade, based on starting capital. The replay uses one NQ contract with changing stop distances; this does not model contract sizing, margin, compounding, or future returns. Some calendar years in this dataset are incomplete.</p>
            </section>
            <section class="panel backtest-history">
              <div class="panel-heading"><div><h2>Saved test runs</h2><p class="caption mt-1">Every completed replay is stored with its exact inputs and full trade ledger.</p></div><button class="text-button" disabled={backtestHistoryLoading} onclick={loadBacktestHistory}>{backtestHistoryLoading ? 'Loading…' : 'Refresh'}</button></div>
              {#if backtestRuns.length}
                <div class="run-strip">
                  {#each backtestRuns as run}
                    <button class="run-card" class:selected={selectedBacktest?.id === run.id} onclick={() => openBacktest(run.id)}>
                      <span><time>{new Date(run.createdAt).toLocaleString()}</time><span class="badge">{run.mode}</span></span>
                      <strong class:positive={run.result.baseline.totalR >= 0} class:negative={run.result.baseline.totalR < 0}>{run.result.baseline.totalR >= 0 ? '+' : ''}{run.result.baseline.totalR.toFixed(2)}R</strong>
                      <small>{number(run.result.baseline.trades)} trades · RR {run.result.baseline.rewardRisk.toFixed(2)} · PF {run.result.baseline.profitFactorR.toFixed(2)}</small>
                    </button>
                  {/each}
                </div>
              {:else}<p class="caption mt-4">Your first completed replay will appear here.</p>{/if}
            </section>
            <div class="strategy-layout">
              <form class="panel strategy-form" onsubmit={event => { event.preventDefault(); runBacktest(); }}>
                <div class="panel-heading"><div><h2>NQ five-minute breakout</h2><p class="caption mt-1">Defaults reproduce the supplied strategy. Changes apply to this replay only.</p></div><button type="button" class="text-button" onclick={resetBacktest}>Reset defaults</button></div>
                <h3>Signal filters</h3>
                <div class="strategy-grid">
                  <div class="strategy-field"><div class="field-title"><label for="strategy-ma-period">Moving average period</label><HelpTip text={help.strategyMaPeriod}/></div><input id="strategy-ma-period" type="number" min="1" max="200" step="1" bind:value={backtestForm.maPeriod}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-breakout-lookback">Breakout lookback</label><HelpTip text={help.strategyBreakoutLookback}/></div><input id="strategy-breakout-lookback" type="number" min="1" max="200" step="1" bind:value={backtestForm.breakoutLookback}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-efficiency-period">Efficiency period</label><HelpTip text={help.strategyEfficiencyPeriod}/></div><input id="strategy-efficiency-period" type="number" min="1" max="200" step="1" bind:value={backtestForm.efficiencyPeriod}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-efficiency-threshold">Efficiency threshold</label><HelpTip text={help.strategyEfficiencyThreshold}/></div><input id="strategy-efficiency-threshold" type="number" min="0" max="1" step="0.01" bind:value={backtestForm.efficiencyThreshold}/></div>
                </div>
                <h3 class="mt-5">Noise band</h3>
                <div class="strategy-grid">
                  <div class="strategy-field"><div class="field-title"><label for="strategy-noise-sessions">Prior sessions</label><HelpTip text={help.strategyNoiseSessions}/></div><input id="strategy-noise-sessions" type="number" min="1" max="100" step="1" bind:value={backtestForm.noiseSessions}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-noise-multiplier">Band multiplier</label><HelpTip text={help.strategyNoiseMultiplier}/></div><input id="strategy-noise-multiplier" type="number" min="0" max="10" step="0.1" bind:value={backtestForm.noiseMultiplier}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-noise-anchor">Gap anchoring</label><HelpTip text={help.strategyNoiseAnchor}/></div><select id="strategy-noise-anchor" bind:value={backtestForm.noiseAnchor}><option value="gap">Session open + prior close</option><option value="open">Session open only</option></select></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-atr-period">ATR period</label><HelpTip text={help.strategyAtrPeriod}/></div><input id="strategy-atr-period" type="number" min="1" max="200" step="1" bind:value={backtestForm.atrPeriod}/></div>
                </div>
                <h3 class="mt-5">Stops and execution</h3>
                <div class="strategy-grid">
                  <div class="strategy-field"><div class="field-title"><label for="strategy-initial-stop-atr">Initial stop · ATR</label><HelpTip text={help.strategyInitialStopAtr}/></div><input id="strategy-initial-stop-atr" type="number" min="0.1" max="20" step="0.1" bind:value={backtestForm.initialStopAtr}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-trailing-stop-atr">Trailing stop · ATR</label><HelpTip text={help.strategyTrailingStopAtr}/></div><input id="strategy-trailing-stop-atr" type="number" min="0" max="30" step="0.1" bind:value={backtestForm.trailingStopAtr}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-entry-start">Entry start</label><HelpTip text={help.strategyEntryStart}/></div><input id="strategy-entry-start" type="time" step="300" bind:value={backtestForm.entryStart}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-entry-end">Entry end</label><HelpTip text={help.strategyEntryEnd}/></div><input id="strategy-entry-end" type="time" step="300" bind:value={backtestForm.entryEnd}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-force-exit">Forced exit</label><HelpTip text={help.strategyForceExit}/></div><input id="strategy-force-exit" type="time" step="300" bind:value={backtestForm.forceExit}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-slippage-ticks">Slippage · ticks</label><HelpTip text={help.strategySlippageTicks}/></div><input id="strategy-slippage-ticks" type="number" min="0" max="100" step="0.25" bind:value={backtestForm.slippageTicks}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-fee-per-side">Fee per side · USD</label><HelpTip text={help.strategyFeePerSide}/></div><input id="strategy-fee-per-side" type="number" min="0" max="1000" step="0.01" bind:value={backtestForm.feePerSide}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-point-value">Point value · USD</label><HelpTip text={help.strategyPointValue}/></div><input id="strategy-point-value" type="number" min="0.000001" max="10000" step="0.01" bind:value={backtestForm.pointValue}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-tick-size">Tick size</label><HelpTip text={help.strategyTickSize}/></div><input id="strategy-tick-size" type="number" min="0.000001" max="100" step="0.01" bind:value={backtestForm.tickSize}/></div>
                </div>
                <h3 class="mt-5">Test range</h3>
                <div class="strategy-grid">
                  <div class="strategy-field"><div class="field-title"><label for="strategy-from">From</label><HelpTip text={help.strategyFrom}/></div><input id="strategy-from" type="date" bind:value={backtestForm.from}/></div>
                  <div class="strategy-field"><div class="field-title"><label for="strategy-to">Through</label><HelpTip text={help.strategyTo}/></div><input id="strategy-to" type="date" bind:value={backtestForm.to}/></div>
                </div>
                <div class="check-option mt-5"><label for="strategy-checks"><input id="strategy-checks" type="checkbox" bind:checked={backtestChecks}/><span><strong>Run robustness tests</strong><small>Includes 100 random-direction runs and the 80-combination parameter grid.</small></span></label><HelpTip text={help.strategyChecks}/></div>
                <button class="button primary full mt-5" type="submit" disabled={backtestRunning}>{backtestRunning ? 'Running historical replay…' : 'Run backtest'}</button>
              </form>
              <div class="strategy-results">
                {#if backtestRunning}<section class="panel loading-panel"><span class="loading-ring"></span><h2>Replaying NQ history</h2><p class="caption mt-2">The first run loads the local minute dataset. Later runs use the cached copy.</p></section>
                {:else if !backtestResult}<section class="panel empty-state strategy-empty"><div class="empty-icon"><Icon name="trend" size={28}/></div><h3>Ready for a historical replay</h3><p>Run the defaults first, then change one parameter family at a time so comparisons remain interpretable.</p></section>
                {:else}
                  <div class="strategy-summary">
                    <section class="metric"><div class="metric-label">Total R</div><div class="metric-value positive">{backtestResult.baseline.totalR >= 0 ? '+' : ''}{backtestResult.baseline.totalR.toFixed(2)}R</div><div class="metric-foot">{number(backtestResult.baseline.trades)} trades · {backtestResult.dataset.first} to {backtestResult.dataset.last}</div></section>
                    <section class="metric"><div class="metric-label">Reward / risk</div><div class="metric-value">{backtestResult.baseline.rewardRisk.toFixed(2)}</div><div class="metric-foot">Average winning R ÷ losing R</div></section>
                    <section class="metric"><div class="metric-label">Profit factor</div><div class="metric-value">{backtestResult.baseline.profitFactorR.toFixed(2)}</div><div class="metric-foot">Gross winning R ÷ losing R</div></section>
                    <section class="metric"><div class="metric-label">Maximum drawdown</div><div class="metric-value">{backtestResult.baseline.maxDrawdownR.toFixed(2)}R</div><div class="metric-foot">Longest loss streak · {backtestResult.baseline.longestLossStreak}</div></section>
                  </div>
                  <section class="panel mt-4"><div class="panel-heading"><div><h2>Replay details</h2><p class="caption mt-1">{backtestResult.dataset.first} through {backtestResult.dataset.last} · {number(backtestResult.dataset.sessions)} complete sessions</p></div><span class="badge green">{backtestResult.elapsedMs.toFixed(0)} MS</span></div>
                    <div class="result-grid">{#each [['Win rate',`${(backtestResult.baseline.winRate * 100).toFixed(2)}%`],['Expectancy',`${backtestResult.baseline.expectancyR >= 0 ? '+' : ''}${backtestResult.baseline.expectancyR.toFixed(3)}R`],['Median trade',`${backtestResult.baseline.medianR.toFixed(3)}R`],['Without best 5%',`${backtestResult.baseline.excludingBest5pctR.toFixed(2)}R`],['Net modeled P&L',money(backtestResult.baseline.net)],['Days between highs',number(backtestResult.baseline.daysBetweenHighsOrLastTrade)]] as [label,value]}<div><span>{label}</span><strong>{value}</strong></div>{/each}</div>
                  </section>
                  <section class="panel mt-4"><div class="panel-heading"><h2>Yearly R</h2><span class="badge">ONE NQ CONTRACT</span></div><div class="year-grid">{#each Object.entries(backtestResult.baseline.yearly) as [year,r]}<div><span>{year}</span><strong class:positive={r >= 0} class:negative={r < 0}>{r >= 0 ? '+' : ''}{r.toFixed(2)}R</strong></div>{/each}</div></section>
                  <section class="panel mt-4"><h2>Exit and cost checks</h2><div class="comparison-grid mt-4"><div><span>Default trailing exit</span><strong>{backtestResult.baseline.totalR.toFixed(2)}R</strong></div><div><span>Initial stop + 15:55 exit</span><strong>{backtestResult.fixedStop.totalR.toFixed(2)}R</strong></div><div><span>One-point slippage</span><strong>{backtestResult.pointSlippage.totalR.toFixed(2)}R</strong></div></div></section>
                  {#if backtestResult.checks}<section class="panel mt-4"><div class="panel-heading"><h2>Robustness</h2><span class="badge green">{backtestResult.checks.profitable} / 80 PROFITABLE</span></div><div class="result-grid"><div><span>Worst parameter result</span><strong>{backtestResult.checks.worstR.toFixed(2)}R</strong></div><div><span>Random median</span><strong>{backtestResult.checks.randomMedianR.toFixed(2)}R</strong></div><div><span>Best random run</span><strong>{backtestResult.checks.randomBestR.toFixed(2)}R</strong></div><div><span>Strategy minus best random</span><strong>{(backtestResult.baseline.totalR - backtestResult.checks.randomBestR).toFixed(2)}R</strong></div></div></section>{/if}
                  {#if selectedBacktest}
                    <section class="panel mt-4 run-detail">
                      <div class="panel-heading"><div><h2>Saved run details</h2><p class="caption mt-1">{new Date(selectedBacktest.createdAt).toLocaleString()} · {selectedBacktest.strategyId} v{selectedBacktest.strategyVersion}</p></div><span class="badge green">SAVED</span></div>
                      <h3>Exact parameters</h3>
                      <div class="parameter-grid mt-3">{#each Object.entries(selectedBacktest.parameters) as [key,value]}<div><span>{key}</span><strong>{value}</strong></div>{/each}</div>
                      <h3 class="mt-5">Dataset identity</h3>
                      <div class="dataset-detail mt-3"><div><span>File</span><strong>{selectedBacktest.dataset.file}</strong></div><div><span>Coverage</span><strong>{selectedBacktest.dataset.first} – {selectedBacktest.dataset.last}</strong></div><div><span>Rows / sessions</span><strong>{number(selectedBacktest.dataset.rows)} / {number(selectedBacktest.dataset.sessions)}</strong></div><div class="wide"><span>SHA-256</span><code>{selectedBacktest.dataset.sha256}</code></div></div>
                      {#if backtestResult.trades}
                        <h3 class="mt-5">Complete trade ledger</h3>
                        <p class="caption mt-1">{number(backtestResult.trades.length)} fills. Entry and exit times are New York time.</p>
                        <div class="table-wrap trade-ledger mt-3"><table><thead><tr><th>Date</th><th>Side</th><th>Entry</th><th>Exit</th><th>Entry price</th><th>Exit price</th><th>Risk</th><th>Net</th><th>R</th><th>Reason</th></tr></thead><tbody>{#each backtestResult.trades as trade}<tr><td>{trade.date}</td><td><span class="badge" class:green={trade.side > 0} class:red={trade.side < 0}>{trade.side > 0 ? 'LONG' : 'SHORT'}</span></td><td>{clockMinute(trade.minute)}</td><td>{clockMinute(trade.exitMinute)}</td><td>{trade.entry.toFixed(2)}</td><td>{trade.fill.toFixed(2)}</td><td>{trade.risk.toFixed(2)}</td><td class={tone(trade.net)}>{signedMoney(trade.net)}</td><td class:positive={trade.r >= 0} class:negative={trade.r < 0}>{trade.r >= 0 ? '+' : ''}{trade.r.toFixed(3)}R</td><td>{human(trade.reason)}</td></tr>{/each}</tbody></table></div>
                      {:else}<button class="button secondary mt-5" onclick={() => openBacktest(selectedBacktest.id)}>Load complete trade ledger</button>{/if}
                    </section>
                  {/if}
                  <div class="banner mt-4"><Icon name="shield"/><p>Historical simulation using one-minute OHLC bars. Results include modeled slippage and fees and do not represent executable live fills.</p></div>
                {/if}
              </div>
            </div>
          {/if}
          </div>
        {:else if tab === 'overview' || tab === 'journal'}
          <div class="summary-grid">
            <section class="metric"><div class="metric-label">{tab === 'journal' ? 'Realized P&L' : 'Account equity'}<span class="metric-label-end"><Icon name={tab === 'journal' ? 'trend' : 'wallet'} size={18}/><HelpTip text={tab === 'journal' ? help.realizedPnl : help.equity} align="right"/></span></div><div class="metric-value" class:positive={tab === 'journal' && Number(stats?.realizedPnl) > 0} class:negative={tab === 'journal' && Number(stats?.realizedPnl) < 0}>{tab === 'journal' ? money(stats?.realizedPnl) : money(data.account?.equity)}</div><div class="metric-foot">{#if tab === 'overview'}<span class={tone(equityChange)}>{signedMoney(equityChange)}</span><span>vs previous close</span>{:else}<span>FIFO matched exits · before fees</span>{/if}</div></section>
            <section class="metric"><div class="metric-label">{tab === 'journal' ? 'Completed trades' : 'Realized P&L'}<span class="metric-label-end"><Icon name="journal" size={18}/><HelpTip text={tab === 'journal' ? help.completedTrades : help.realizedPnl} align="right"/></span></div><div class="metric-value">{tab === 'journal' ? number(stats?.completed) : money(stats?.realizedPnl)}</div><div class="metric-foot">{tab === 'journal' ? `${stats?.wins ?? 0} wins · ${stats?.losses ?? 0} losses · ${stats?.breakeven ?? 0} flat` : 'All recorded matched exits · before fees'}</div></section>
            <section class="metric"><div class="metric-label">Unrealized P&amp;L<span class="metric-label-end"><Icon name="signal" size={18}/><HelpTip text={help.unrealizedPnl} align="right"/></span></div><div class="metric-value" class:positive={Number(data.journal.summary.unrealizedPnl) > 0} class:negative={Number(data.journal.summary.unrealizedPnl) < 0}>{data.account ? signedMoney(data.journal.summary.unrealizedPnl) : '—'}</div><div class="metric-foot">{data.positions.length} open position{data.positions.length === 1 ? '' : 's'} · account-wide</div></section>
            <section class="metric"><div class="metric-label">Win rate<span class="metric-label-end"><Icon name="trend" size={18}/><HelpTip text={help.winRate} align="right"/></span></div><div class="metric-value">{stats?.winRate == null ? '—' : `${Number(stats.winRate).toFixed(1)}%`}</div><div class="metric-foot">{stats?.completed ? `${stats.wins} wins / ${stats.completed} completed trades` : 'Available after your first completed trade'}</div></section>
          </div>
        {/if}

        {#if tab === 'overview'}
          <OperationalAlerts/>
          <PaperReadiness/>
          <PaperAcceptanceWizard/>
          <div class="overview-grid">
            <section class="panel chart-panel"><EquityChart history={data.accountHistory}/></section>
            <section class="panel session-panel"><div class="panel-heading"><h2 class="inline-heading">Trading session<HelpTip text={help.marketStatus}/></h2><span class="badge" class:amber={!marketOpen} class:green={marketOpen}>{data.clock ? marketOpen ? 'MARKET OPEN' : 'MARKET CLOSED' : 'UNAVAILABLE'}</span></div>
              <div class="session-clock"><Icon name="clock" size={26}/><div><strong>{data.clock ? marketOpen ? 'Regular session' : 'Next market open' : 'Waiting for broker clock'}</strong><span>{data.clock ? time(marketOpen ? data.clock.nextClose : data.clock.nextOpen) + ' CT' : 'Check your connection'}</span></div></div>
              <div class="detail-line"><span class="help-inline">Entry signals<HelpTip text={help.entrySignals}/></span><strong class:positive={data.state.enabled}>{data.state.enabled ? 'Enabled' : 'Stopped'}</strong></div>
              <div class="detail-line"><span>Strategy</span><strong>Controlled test</strong></div>
              <div class="detail-line"><span>Orders today</span><strong>{data.tradesToday} <span class="muted">/ {data.risk.MAX_TRADES_PER_DAY}</span></strong></div>
              <button class="button secondary full mt-5" disabled={!data.connected || data.mode !== 'paper' || data.state.killSwitch} onclick={() => confirm(data.state.enabled ? 'stop' : 'start')}><Icon name={data.state.enabled ? 'pause' : 'play'} size={16}/>{data.state.enabled ? 'Stop new entries' : 'Enable paper entries'}</button><p class="caption mt-3">Enabling entries does not start automatic trading.</p>
            </section>
          </div>
          <div class="overview-grid lower-grid">
            <section class="panel"><div class="panel-heading"><div><h2>Open positions</h2><p class="caption mt-1">Reconciled directly with Alpaca</p></div><span class="counter">{data.positions.length}</span></div>
              {#if data.positions.length}<div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Shares</th><th>Avg. entry</th><th>Market value</th><th>Unrealized</th><th></th></tr></thead><tbody>{#each data.positions as p}<tr><td><strong>{p.symbol}</strong></td><td>{number(p.qty)}</td><td>{money(p.averageEntryPrice)}</td><td>{money(p.marketValue)}</td><td class={tone(p.unrealizedPnl)}>{signedMoney(p.unrealizedPnl)}</td><td><button class="text-button" disabled={!canOrder || !!pendingOrder} onclick={() => confirm('close', { symbol: p.symbol, qty: p.qty })}>Close</button></td></tr>{/each}</tbody></table></div>
              {:else}<div class="empty-state compact"><div class="empty-icon"><Icon name="wallet" size={25}/></div><h3>No open positions</h3><p>Your holdings will appear here after a paper order fills.</p></div>{/if}
            </section>
            <section class="panel buying-panel"><h2 class="inline-heading">Capital &amp; exposure<HelpTip text={help.grossExposure}/></h2><div class="capital-value">{money(data.account?.cash)}</div><p class="caption">Available cash · leverage disabled</p><div class="exposure-track"><span style={`width:${Math.min(100, grossExposure / data.risk.MAX_PORTFOLIO_EXPOSURE * 100)}%`}></span></div><div class="flex justify-between caption mt-2"><span>{money(grossExposure, 0)} exposed</span><span>{money(data.risk.MAX_PORTFOLIO_EXPOSURE, 0)} limit</span></div><div class="detail-line mt-5"><span class="help-inline">Broker buying power<HelpTip text={help.buyingPower}/></span><strong>{money(data.account?.buyingPower)}</strong></div><p class="caption mt-2">The engine uses cash limits even if Alpaca reports margin buying power.</p></section>
          </div>
          <section class="panel mt-6"><div class="panel-heading"><div><h2>Recent trades</h2><p class="caption mt-1">Completed position cycles and partial exits</p></div><button class="text-button" onclick={() => navigate('journal')}>Open journal <Icon name="chevron" size={16}/></button></div>
            {#if data.journal.trades.length}<div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Opened</th><th>Source</th><th>Status</th><th>Realized P&amp;L</th><th></th></tr></thead><tbody>{#each data.journal.trades.slice(0, 5) as trade}<tr><td><strong>{trade.symbol}</strong></td><td>{time(trade.openedAt)}</td><td>{human(trade.attribution)}</td><td><span class="badge" class:green={trade.outcome === 'win'} class:red={trade.outcome === 'loss'}>{human(trade.status)}</span></td><td class={tone(trade.realizedPnl)}>{signedMoney(trade.realizedPnl)}</td><td><button class="text-button" onclick={() => { navigate('journal'); selectedTrade = trade; }}>Details</button></td></tr>{/each}</tbody></table></div>
            {:else}<div class="empty-state journal-empty"><div class="empty-icon"><Icon name="journal" size={26}/></div><div><h3>Your journal starts with a fill</h3><p>Every paper trade will have a story: its signal, risk checks, entry, exit, and result.</p></div><button class="button secondary" onclick={() => navigate('signals')}>Explore decisions</button></div>{/if}
          </section>
        {:else if tab === 'journal'}
          <section class="panel strategy-score-panel"><div class="panel-heading"><div><h2>Performance by source</h2><p class="caption mt-1">Completed position cycles and realized P&amp;L from recorded fills.</p></div><HelpTip text={help.strategyAttribution}/></div>
            {#if journalData?.summary?.byStrategy?.length}<div class="strategy-score-grid">{#each journalData.summary.byStrategy as item}<button type="button" class:selected={strategyScope === item.id} onclick={() => scope = `strategy:${item.id}`}><span>{item.id}</span><strong class={tone(item.realizedPnl)}>{signedMoney(item.realizedPnl)}</strong><small>{item.completed} completed · {item.wins} wins · {item.losses} losses · {item.openPositions} open</small></button>{/each}</div>
            {:else}<p class="caption mt-3">No completed or open position cycles belong to a single recorded strategy yet.</p>{/if}
            {#if Number(journalData?.summary?.mixed?.realizedPnl) !== 0 || journalData?.summary?.mixed?.completed}<p class="caption mt-3">Mixed-source cycles: {money(journalData.summary.mixed.realizedPnl)} realized across {journalData.summary.mixed.completed} completed trades. They are excluded from strategy totals.</p>{/if}
          </section>
          <section class="panel mt-5"><div class="panel-heading flex-wrap"><div class="segmented"><button class:chosen={scope === 'account'} onclick={() => scope = 'account'}>Account-wide</button><button class:chosen={scope === 'platform'} onclick={() => scope = 'platform'}>Platform only</button></div><select class="journal-strategy-select" aria-label="Filter journal by strategy" value={strategyScope ?? ''} onchange={event => scope = event.currentTarget.value ? `strategy:${event.currentTarget.value}` : 'account'}><option value="">Choose strategy</option>{#each journalData?.summary?.byStrategy ?? [] as item}<option value={item.id}>{item.id}</option>{/each}</select><HelpTip text={help.sourceScope}/><button class="button secondary" onclick={downloadJournal}><Icon name="download" size={17}/>Export CSV</button></div>
            <div class="filter-row"><label class="search-field"><Icon name="search" size={18}/><input aria-label="Search journal by symbol" placeholder="Search symbol…" bind:value={search}/></label><select aria-label="Filter trade journal" bind:value={tradeFilter}><option value="all">All outcomes</option><option value="open">Open trades</option><option value="closed">Closed trades</option><option value="win">Wins</option><option value="loss">Losses</option><option value="breakeven">Breakeven</option></select><span class="caption help-inline">{selectedRows.length} trades · FIFO matching<HelpTip text={help.fifo}/></span></div>
            {#if selectedRows.length}<div class="table-wrap"><table><thead><tr><th>Symbol / source</th><th>Entry / exit</th><th>Shares</th><th>Average prices</th><th>Realized P&amp;L</th><th>Outcome</th><th></th></tr></thead><tbody>{#each selectedRows as trade}<tr><td><strong>{trade.symbol}</strong><small>{human(trade.attribution)}</small></td><td>{time(trade.openedAt)}<small>{trade.closedAt ? time(trade.closedAt) : 'Position remains open'}</small></td><td>{number(trade.quantity)}<small>{number(trade.remainingQty)} remaining</small></td><td>{money(trade.entryPrice)}<small>{money(trade.exitPrice)} exit</small></td><td class={tone(trade.realizedPnl)}>{signedMoney(trade.realizedPnl)}</td><td><span class="badge" class:green={trade.outcome === 'win'} class:red={trade.outcome === 'loss'} class:amber={trade.outcome === 'open'}>{human(trade.outcome)}</span></td><td><button class="text-button" onclick={() => { selectedTrade = trade; audit = null; }}>Details</button></td></tr>{/each}</tbody></table></div>
            {:else}<div class="empty-state"><div class="empty-icon"><Icon name="journal" size={28}/></div><h3>{search || tradeFilter !== 'all' ? 'No matching trades' : 'A clean slate'}</h3><p>{search || tradeFilter !== 'all' ? 'Try another symbol or outcome filter.' : 'Filled orders will be paired into trades here. No simulated results or placeholder performance.'}</p></div>{/if}
            <div class="panel-footnote">{journalData?.methodology}</div>
          </section>
          {#if journalData?.unmatched.length || journalData?.discrepancies.length}<div class="banner mt-5"><Icon name="info"/><div><strong>Some history needs review</strong><p>{journalData.unmatched.length} unmatched sell fills · {journalData.discrepancies.length} inventory differences. Unknown cost basis is excluded from P&amp;L.</p>{#each journalData.discrepancies as d}<p>{d.symbol}: journal {d.journalQty} shares, broker {d.brokerQty} shares.</p>{/each}</div></div>{/if}
        {:else if tab === 'orders'}
          <section class="panel"><div class="panel-heading"><div><h2 class="inline-heading">Order activity<HelpTip text={help.orderStatus}/></h2><p class="caption mt-1">Latest 100 intents and reconciled broker orders</p></div><div class="help-inline"><HelpTip text={help.reconciliation} align="right"/><button class="button secondary" disabled={busy || !data.credentialsConfigured} onclick={reconcile}><Icon name="refresh" size={17}/>Reconcile</button></div></div><div class="filter-row"><div class="segmented">{#each ['all', 'open', 'filled', 'rejected', 'canceled'] as filter}<button class:chosen={orderFilter === filter} onclick={() => orderFilter = filter}>{human(filter)}</button>{/each}</div><span class="caption">{orderRows.length} orders</span></div>
            {#if orderRows.length}<div class="table-wrap"><table><thead><tr><th>Symbol / side</th><th>Type / quantity</th><th>Filled / avg. price</th><th>Status</th><th>Created (CT)</th><th>Actions</th></tr></thead><tbody>{#each orderRows as order}{@const o = orderData(order)}<tr><td><strong>{o.symbol}</strong><small class:positive={o.side === 'buy'}>{human(o.side)}</small></td><td>{human(o.type)}<small>{number(o.qty)} shares {o.limitPrice ? `@ ${money(o.limitPrice)}` : ''}</small></td><td>{number(o.filledQty ?? 0)}<small>{money(o.averagePrice)}</small></td><td><span class="badge" class:green={order.status === 'filled'} class:red={['rejected', 'unknown'].includes(order.status)}>{human(order.status)}</span></td><td>{time(order.created_at)}</td><td><div class="flex gap-3">{#if order.signal_id}<button class="text-button" onclick={() => inspectSignal(order.signal_id)}>Audit</button>{/if}{#if !terminal.has(order.status) && order.broker_id}<button class="text-button danger-text" disabled={!data.connected || data.mode !== 'paper'} onclick={() => confirm('cancel', { orderId: order.broker_id, symbol: o.symbol })}>Cancel</button>{/if}</div></td></tr>{/each}</tbody></table></div>{:else}<div class="empty-state"><div class="empty-icon"><Icon name="orders" size={28}/></div><h3>No {orderFilter === 'all' ? '' : orderFilter} orders</h3><p>Orders appear when a signal passes risk checks and an intent is recorded.</p></div>{/if}
          </section>
          <ExecutionQuality onInspectSignal={inspectSignal}/>
        {:else if tab === 'signals'}
          <section class="panel"><div class="panel-heading"><div><h2>Signals &amp; decisions</h2><p class="caption mt-1">Latest 100 signals · select one to follow its complete execution trail</p></div><span class="help-inline"><span class="badge">CONTROLLED TEST v1.0.0</span><HelpTip text={help.entrySignals} align="right"/></span></div>
            {#if data.signals.length}<div class="table-wrap"><table><thead><tr><th>Symbol / action</th><th>Reason</th><th>Strategy</th><th>Outcome</th><th>Received (CT)</th><th></th></tr></thead><tbody>{#each data.signals as signal}<tr><td><strong>{signal.payload.symbol}</strong><small>{human(signal.payload.action)}</small></td><td class="reason-cell">{signal.payload.reason}</td><td>{signal.payload.strategyId}<small>v{signal.payload.strategyVersion}</small></td><td><span class="badge" class:red={['risk_rejected','rejected','error','unknown'].includes(signal.status)}>{human(signal.status)}</span></td><td>{time(signal.created_at)}</td><td><button class="text-button" onclick={() => inspectSignal(signal.id)}>Inspect</button></td></tr>{/each}</tbody></table></div>{:else}<div class="empty-state"><div class="empty-icon"><Icon name="signal" size={30}/></div><h3>No signals yet</h3><p>A controlled paper order generates a signal. Its decision, risk checks, and outcome will be recorded here.</p><span class="caption mt-3">There is no autonomous strategy running.</span></div>{/if}
          </section>
        {:else if tab === 'risk'}
          <AllocationPanel allocation={data.allocation}/>
          <div class="overview-grid"><section class="panel"><div class="panel-heading"><h2>Hard risk limits</h2><div class="flex gap-3"><span class="badge green">ENFORCED ON EVERY ORDER</span><button class="button secondary" onclick={editSettings}>Edit settings</button></div></div><div class="risk-grid">{#each [['MAX_ORDER_VALUE','Maximum order',money(data.risk.MAX_ORDER_VALUE)],['MAX_POSITION_VALUE','Maximum position',money(data.risk.MAX_POSITION_VALUE)],['MAX_PORTFOLIO_EXPOSURE','Portfolio exposure',money(data.risk.MAX_PORTFOLIO_EXPOSURE)],['MAX_DAILY_LOSS','Daily loss limit',money(data.risk.MAX_DAILY_LOSS)],['MAX_TRADES_PER_DAY','Orders per day',data.risk.MAX_TRADES_PER_DAY],['MAX_DATA_AGE_SECONDS','Maximum data age',`${data.risk.MAX_DATA_AGE_SECONDS} seconds`]] as [key, label, value]}<div><span class="risk-label">{label}<HelpTip text={help[key]}/></span><strong>{value}</strong></div>{/each}</div><div class="safeguards"><span><Icon name="check" size={16}/>Long-only</span><span><Icon name="check" size={16}/>No leverage</span><span><Icon name="check" size={16}/>Regular market hours</span><span><Icon name="check" size={16}/>{data.symbols.join(', ')} only</span></div><p class="panel-footnote">Saved settings override matching .env values after a restart. Credentials and live trading controls remain in the local .env file.</p>
              {#if data.state.settingsPending}<div class="banner mt-4"><Icon name="info"/><p>Saved settings are pending. Entries are stopped. Run <code>npm start</code> to apply them.</p></div>{/if}
              {#if editingSettings}
                <form class="settings-form mt-5" onsubmit={event => { event.preventDefault(); saveSettings(); }}>
                  <h3>Operating settings</h3><p class="caption mt-2">Saving stops entries. Changes take effect after <code>npm start</code>.</p>
                  <div class="settings-grid mt-4">
                    {#each [['MAX_ORDER_VALUE','Maximum order value ($)'],['MAX_POSITION_VALUE','Maximum position value ($)'],['MAX_PORTFOLIO_EXPOSURE','Portfolio exposure ($)'],['MAX_DAILY_LOSS','Maximum daily loss ($)'],['MAX_TRADES_PER_DAY','Maximum orders per day'],['MAX_DATA_AGE_SECONDS','Maximum data age (seconds)']] as [key,label]}
                      <div class="setting-field"><div class="field-title"><label for={`setting-${key}`}>{label}</label><HelpTip text={help[key]}/></div><input id={`setting-${key}`} type="number" min="0.000001" step={key === 'MAX_TRADES_PER_DAY' ? '1' : 'any'} required bind:value={settingsForm[key]}/></div>
                    {/each}
                    <div class="setting-field"><div class="field-title"><label for="setting-symbols">Allowed symbols</label><HelpTip text={help.SYMBOLS}/></div><input id="setting-symbols" required bind:value={settingsForm.SYMBOLS} placeholder="QQQ,SPY"/></div>
                    <div class="setting-field"><div class="field-title"><label for="setting-feed">Market data feed</label><HelpTip text={help.MARKET_DATA_FEED}/></div><select id="setting-feed" bind:value={settingsForm.MARKET_DATA_FEED}><option value="iex">IEX</option><option value="sip">SIP (requires entitlement)</option></select></div>
                    <div class="setting-field"><div class="field-title"><label for="setting-timeframe">Candle interval</label><HelpTip text={help.BAR_TIMEFRAME}/></div><input id="setting-timeframe" required bind:value={settingsForm.BAR_TIMEFRAME} placeholder="1Min"/></div>
                    <div class="setting-field"><div class="field-title"><label for="setting-reconcile">Reconcile interval (ms)</label><HelpTip text={help.RECONCILE_INTERVAL_MS}/></div><input id="setting-reconcile" type="number" min="1" step="1" required bind:value={settingsForm.RECONCILE_INTERVAL_MS}/></div>
                  </div>
                  {#if settingsError}<p class="negative mt-3" role="alert">{settingsError}</p>{/if}
                  <div class="flex gap-3 mt-5"><button class="button primary" type="submit" disabled={settingsSaving}>{settingsSaving ? 'Saving…' : 'Save settings'}</button><button class="button secondary" type="button" onclick={() => editingSettings = false}>Cancel</button></div>
                </form>
              {/if}</section>
            <section class="panel"><h2>Execution controls</h2><div class="control-block"><strong class="help-inline">Paper entries {data.state.enabled ? 'enabled' : 'stopped'}<HelpTip text={help.entrySignals}/></strong><p>Reductions remain subject to hard risk checks.</p><button class="button secondary full" disabled={!data.connected || data.mode !== 'paper' || data.state.killSwitch} onclick={() => confirm(data.state.enabled ? 'stop' : 'start')}><Icon name={data.state.enabled ? 'pause' : 'play'} size={16}/>{data.state.enabled ? 'Stop new entries' : 'Enable paper entries'}</button></div><div class="control-block emergency"><strong class="help-inline">Emergency stop {data.state.killSwitch ? 'active' : 'ready'}<HelpTip text={help.killSwitch}/></strong><p>Blocks new exposure across restarts. Does not cancel orders or close positions.</p><button class="button danger full" onclick={() => confirm(data.state.killSwitch ? 'clear' : 'kill')}><Icon name="stop" size={17}/>{data.state.killSwitch ? 'Clear emergency stop' : 'Activate emergency stop'}</button></div></section></div>
          <section class="panel mt-6"><div class="panel-heading"><h2>System connections</h2><button class="text-button" onclick={refresh}>Refresh status</button></div><div class="connections-grid">{#each [['brokerConnection','Broker reconciliation',data.connected ? 'Current' : 'Not current'],['marketStream','Market data stream',human(data.streams.market)],['orderStream','Order update stream',human(data.streams.orders)],['feed','Data feed',data.feed.toUpperCase() + ' · equities']] as [key,label,value]}<div><span class="help-inline">{label}<HelpTip text={help[key]}/></span><strong>{value}</strong></div>{/each}</div><p class="panel-footnote">IEX is one exchange, not the full consolidated market. Prices and volume can differ from other feeds.</p></section>
          <section class="panel mt-6"><h2>Recent operational events</h2>{#if data.events.length}<div class="event-list">{#each data.events.slice(0, 12) as event}<div><span class="event-marker"></span><strong>{human(event.kind)}</strong><span>{event.data.message ?? event.data.action ?? event.data.event ?? 'Recorded by the engine'}</span><time>{time(event.created_at)}</time></div>{/each}</div>{:else}<p class="caption mt-5">Operational events will appear as controls are used and the engine reconciles.</p>{/if}</section>
        {/if}

        {#if selectedTrade}<section class="panel detail-panel mt-6"><div class="panel-heading"><h2>{selectedTrade.symbol} trade details</h2><button class="icon-button" aria-label="Close trade details" onclick={() => selectedTrade = null}><Icon name="close"/></button></div><div class="detail-grid"><div><span>Realized P&amp;L</span><strong class={tone(selectedTrade.realizedPnl)}>{signedMoney(selectedTrade.realizedPnl)}</strong></div><div><span>Matched executions</span><strong>{selectedTrade.fillIds.length} fills</strong></div><div><span>Attribution</span><strong>{human(selectedTrade.attribution)}</strong></div></div><p class="caption mt-4">{selectedTrade.strategies.join(' · ')}</p><div class="flex flex-wrap gap-3 mt-4">{#each selectedTrade.signalIds as id}<button class="button secondary" onclick={() => inspectSignal(id)}>Inspect signal {id.slice(0,8)}</button>{/each}{#if !selectedTrade.signalIds.length}<p class="caption">No originating platform signal was found for these broker fills.</p>{/if}</div></section>{/if}
        {#if auditLoading}<section class="panel mt-6"><p>Loading execution audit…</p></section>{/if}
        {#if audit}<section class="panel detail-panel mt-6"><div class="panel-heading"><div><h2 class="inline-heading">Execution audit · {audit.signal.payload.symbol}<HelpTip text={help.reconciliation}/></h2><p class="caption mt-1 mono">{audit.signal.id}</p></div><button class="icon-button" aria-label="Close audit" onclick={() => audit = null}><Icon name="close"/></button></div><p class="audit-reason">{audit.signal.payload.reason}</p><div class="audit-layout"><div><h3>Risk evaluations</h3>{#each audit.risks as evaluation}<div class="check-list">{#each evaluation.data.checks as check}<div class:negative={!check.passed}><Icon name={check.passed ? 'check' : 'close'} size={16}/><span>{human(check.name)}</span><strong>{check.passed ? 'Passed' : 'Blocked'}</strong></div>{/each}</div>{/each}{#if !audit.risks.length}<p class="caption mt-3">No risk evaluation recorded. Inspect the signal status and operational errors.</p>{/if}</div><div><h3>Order timeline</h3><div class="timeline"><div><strong>Signal received</strong><p>{time(audit.signal.created_at)} CT</p></div>{#each audit.events as event}<div><strong>{human(event.data.order?.status ?? event.data.status)}</strong><p>{time(event.created_at)} CT · {event.data.source ?? event.data.detail ?? ''}</p></div>{/each}{#each audit.fills as fill}<div><strong>Filled {number(fill.qty)} @ {money(fill.price)}</strong><p>{time(fill.timestamp)} CT</p></div>{/each}</div><details><summary>Recorded decision &amp; context</summary><pre>{JSON.stringify({ decisions: audit.decisions, risks: audit.risks }, null, 2)}</pre></details></div></div></section>{/if}
      {/if}
      {/if}
      <footer><span><span class="footer-dot"></span>Local execution · PostgreSQL audit trail</span><span>{data ? `Updated ${shortTime(data.generatedAt)} CT · refreshes every 15s` : 'Waiting for account data'}</span></footer>
    </main>
  </div>
</div>

<ChatBubble onNavigate={navigate} onReviewOrder={reviewChatOrder}/>

<dialog bind:this={dialog} onclose={() => { confirmation = null; actionError = ''; }} oncancel={event => { if (busy) event.preventDefault(); }}>
  {#if confirmation}<form onsubmit={event => { event.preventDefault(); execute(); }}><div class="modal-heading"><span class="badge" class:green={confirmation.action !== 'environment' || confirmation.mode === 'paper'} class:red={confirmation.action === 'environment' && confirmation.mode === 'live'}>{confirmation.action === 'environment' ? `${confirmation.mode.toUpperCase()} ACCOUNT` : 'PAPER ACCOUNT'}</span><button type="button" class="icon-button" aria-label="Close confirmation" disabled={busy} onclick={() => dialog.close()}><Icon name="close"/></button></div><h2>{confirmTitles[confirmation.action]}</h2><p class="modal-description">{confirmDetails[confirmation.action]}</p>
    {#if confirmation.action === 'order'}
      <div class="form-grid">
        <div class="order-field"><div class="field-title"><label for="order-symbol">Symbol</label><HelpTip text={help.orderSymbol}/></div><select id="order-symbol" bind:value={orderSymbol}>{#each data?.symbols ?? ['QQQ'] as symbol}<option>{symbol}</option>{/each}</select></div>
        <div class="order-field"><div class="field-title"><label for="order-action">Action</label><HelpTip text={help.orderAction}/></div><select id="order-action" bind:value={orderAction}><option value="BUY">Buy</option><option value="SELL">Sell</option><option value="REDUCE_POSITION">Reduce position</option></select></div>
        <div class="order-field"><div class="field-title"><label for="order-shares">Shares</label><HelpTip text={help.orderShares}/></div><input id="order-shares" type="number" min="1" step="1" required bind:value={orderQty}/></div>
        <div class="order-field"><div class="field-title"><label for="order-type">Order type</label><HelpTip text={help.orderType}/></div><select id="order-type" bind:value={orderType}><option value="limit">Limit · DAY</option><option value="market">Market · DAY</option></select></div>
        {#if orderType === 'limit'}<div class="order-field col-span-2"><div class="field-title"><label for="order-limit">Limit price (USD)</label><HelpTip text={help.limitPrice}/></div><input id="order-limit" type="text" inputmode="decimal" placeholder="Enter your chosen limit" required bind:value={limitPrice}/></div>{/if}
        <div class="order-field col-span-2"><div class="field-title"><label for="order-reason">Reason</label><HelpTip text={help.orderReason}/></div><input id="order-reason" required maxlength="1000" bind:value={reason}/></div>
      </div><div class="order-note"><Icon name="info" size={18}/><span>{orderType === 'market' ? 'Market orders have no guaranteed execution price.' : 'A limit order may remain open or only partially fill.'} Maximum order value: {money(data.risk.MAX_ORDER_VALUE)}.</span></div>
      {#if previewError}<p class="negative mt-3" role="alert">{previewError}</p>{/if}
      {#if orderPreview && orderPreview.signature === orderSignature}
        <div class="order-preview"><div class="order-preview-heading"><strong class:positive={orderPreview.risk.approved} class:negative={!orderPreview.risk.approved}>{orderPreview.risk.approved ? 'Current checks pass' : 'Current checks block this order'}</strong><span>Estimated value {money(orderPreview.risk.estimatedValue)}</span></div>
          <p>Checked {time(orderPreview.checkedAt)} CT at market price {money(orderPreview.market.price)}. This is a preview; submission checks again.</p>
          <div class="order-preview-checks">{#each orderPreview.risk.checks as check}<div class:failed={!check.passed}><span>{check.passed ? '✓' : '×'}</span>{human(check.name)}{#if check.name === 'strategy_position_ownership'}<HelpTip text={help.strategyPositionOwnership}/>{/if}{#if check.detail}<small>{check.detail}</small>{/if}</div>{/each}</div>
        </div>
      {:else if orderPreview}<p class="caption mt-3">Order details changed. Run the risk preview again.</p>{/if}
    {:else if confirmation.action === 'retry'}<pre>{JSON.stringify(pendingOrder?.body, null, 2)}</pre>
    {:else if confirmation.action === 'environment'}<div class="order-review"><span>Active account</span><strong>{human(data?.mode)} → {human(confirmation.mode)}</strong></div>
    {:else if confirmation.symbol}<div class="order-review"><span>{confirmation.symbol}</span><strong>{confirmation.qty ? `${number(confirmation.qty)} shares` : 'Working order'}</strong></div>{/if}
    {#if actionError}<div class="banner error mt-4" role="alert"><p>{actionError}</p></div>{/if}
    <div class="modal-actions"><button type="button" class="button secondary" disabled={busy} onclick={() => dialog.close()}>Go back</button>{#if confirmation.action === 'order'}<button type="button" class="button secondary" disabled={busy || previewBusy} onclick={previewPaperOrder} title="Read the current risk checks without placing an order">{previewBusy ? 'Checking…' : 'Preview risk'}</button>{/if}<button type="submit" class="button" class:danger={confirmation.action === 'kill'} class:primary={confirmation.action !== 'kill'} disabled={busy || previewBusy || (confirmation.action === 'order' && !canOrder)}>{busy ? 'Processing…' : ['order','close'].includes(confirmation.action) ? 'Submit paper order' : confirmation.action === 'retry' ? 'Retry same signal ID' : confirmation.action === 'environment' ? 'Switch active account' : 'Confirm'}</button></div>
  </form>{/if}
</dialog>
