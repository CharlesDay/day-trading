<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  import RunnerObservationHistory from './RunnerObservationHistory.svelte';
  import { money, signedMoney } from './format.js';
  let { stagedCandidate = null } = $props();

  const tips = {
    symbol: 'Stock or ETF watched by this runner. It must also be in Allowed symbols so the market stream and risk engine can use it.',
    shortWindow: 'Number of completed five-minute closes in the faster same-day moving average. A buy is proposed when it crosses above the longer average.',
    longWindow: 'Number of completed five-minute closes in the slower same-day moving average. The runner waits for this many candles plus one before evaluating a cross.',
    maxNotionalUsd: 'Maximum dollars for a new buy, including a 2% price buffer. It must cover at least one whole share and remain within the active order risk limit. This is an order budget, not a fixed loss limit.',
    entryStart: 'First New York time when an upward cross may create a new buy. Five-minute candles must be complete.',
    entryEnd: 'Last New York time when a new buy is allowed. A downward cross can still close a runner-owned position later.',
    forceExit: 'New York time when the runner tries to close its own remaining position. On an early-close day, it exits five minutes before the broker session close if that is earlier. Broker or network problems can prevent the exit.',
    state: 'Off does nothing. Observe tracks a virtual position and its approximate outcome without orders. Paper can submit buys only after the real paper buy/close acceptance is recorded for this account and the separate strategy setting is enabled.',
  };
  let status = $state(null);
  let values = $state(null);
  let state = $state('off');
  let mode = $state('paper');
  let loading = $state(false);
  let saving = $state(false);
  let error = $state('');
  let message = $state('');
  let activeStage = $state(null);
  let lastStageSequence = 0;
  const stagedValuesModified = $derived(Boolean(activeStage && values &&
    JSON.stringify(values) !== JSON.stringify(activeStage.values)));

  $effect(() => {
    if (!stagedCandidate || !status || stagedCandidate.sequence === lastStageSequence) return;
    lastStageSequence = stagedCandidate.sequence;
    values = { ...stagedCandidate.values };
    state = 'observe';
    activeStage = stagedCandidate;
    error = '';
    message = '';
  });

  function cancelStage() {
    values = { ...status.values };
    state = status.state;
    activeStage = null;
  }

  function shown(value) {
    if (!value) return '—';
    return new Date(value).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  }
  async function load(initialize = false) {
    if (loading) return;
    loading = true;
    try {
      const response = await api('/strategy/runner');
      status = response.runner;
      mode = response.mode;
      if (initialize || !values) { values = { ...status.values }; state = status.state; }
      error = '';
    } catch (e) { error = e.message; }
    finally { loading = false; }
  }
  async function save(event) {
    event.preventDefault();
    if (saving) return;
    if (activeStage && state !== 'observe') { error = 'Research drafts can only be saved in Observe mode. Discard the draft to choose another mode.'; return; }
    saving = true; error = ''; message = '';
    try {
      await api('/strategy/runner', { state, values });
      await load(true);
      activeStage = null;
      message = `Runner saved in ${state} mode. New settings apply to future candles.`;
    } catch (e) { error = e.message; }
    finally { saving = false; }
  }
  onMount(() => {
    load(true);
    const timer = setInterval(() => load(false), 15000);
    return () => clearInterval(timer);
  });
</script>

<section class="panel runner-panel mt-6">
  <div class="panel-heading"><div><h2>SPY parameter runner</h2><p class="caption mt-2">Five-minute, same-session moving-average signals. Observe first; paper mode uses the platform risk checks.</p></div><span class="badge" class:green={status?.state === 'observe'} class:red={status?.state === 'paper'}>{status?.state?.toUpperCase() ?? 'LOADING'}</span></div>
  {#if error}<p class="runner-error" role="alert">{error}</p>{/if}
  {#if message}<p class="runner-message" role="status">{message}</p>{/if}
  {#if status && values}
    <div class="runner-status"><span>Version {status.version}</span><span>{status.symbolSubscribed ? 'Ticker subscribed' : 'Ticker not in Allowed symbols'}</span><span>{status.tradingEnabled ? 'Paper entries enabled' : 'Paper entries stopped'}</span><span>{status.paperStrategyEnabled ? 'Paper strategy setting enabled' : 'Paper strategy setting locked'}</span><span>{status.paperAcceptance?.verified ? 'Paper round trip verified' : 'Paper round trip pending'}</span></div>
    <div class="runner-observation"><div class="panel-heading"><div><h3 class="inline-heading">Observation results<HelpTip text="Virtual estimates for this settings version. Gross P&L uses latest trades. Spread-aware P&L assumes buying at the ask and selling at the bid when fresh quotes exist; it excludes slippage, fees, market impact and broker fills."/></h3><p class="caption mt-1">Version {status.version} only · no brokerage orders</p></div><span class="badge">VIRTUAL</span></div>
      <div class="runner-observation-metrics"><div><span>Completed</span><strong>{status.observation?.completed ?? 0}</strong></div><div><span>Wins / losses</span><strong>{status.observation?.wins ?? 0} / {status.observation?.losses ?? 0}</strong></div><div><span>Realized estimate</span><strong class:positive={status.observation?.realizedPnl > 0} class:negative={status.observation?.realizedPnl < 0}>{signedMoney(status.observation?.realizedPnl ?? 0)}</strong></div><div><span>Virtual position</span><strong>{status.observation?.open ? `${status.observation.open.quantity} ${status.values.symbol}` : 'Flat'}</strong></div></div>
      <div class="runner-observation-metrics"><div><span>Spread-aware estimate</span><strong class:positive={status.observation?.spreadPnl > 0} class:negative={status.observation?.spreadPnl < 0}>{status.observation?.spreadPriced ? signedMoney(status.observation.spreadPnl) : '—'}</strong></div><div><span>Trades with both quotes</span><strong>{status.observation?.spreadPriced ?? 0} / {status.observation?.completed ?? 0}</strong></div><div><span>Passive hold comparison</span><strong class:positive={status.observation?.passiveHoldPnl > 0} class:negative={status.observation?.passiveHoldPnl < 0}>{status.observation?.passiveHoldPnl == null ? '—' : signedMoney(status.observation.passiveHoldPnl)}</strong></div><div><span>Bar recovery</span><strong>{status.dataRecovery?.error ? 'Needs review' : status.dataRecovery?.recoveredBars ? `${status.dataRecovery.recoveredBars} restored` : 'No gaps filled'}</strong></div></div>
      <p class="caption mt-3">Passive hold comparison uses the first completed virtual trade's share count from its entry to the latest completed exit. It includes overnight exposure and is a reference, not an equal-risk strategy comparison. Spread-aware total covers only trades with fresh quotes at both ends.</p>
      {#if status.dataRecovery?.error}<p class="runner-error mt-3">Historical bar recovery: {status.dataRecovery.error}. Paper signals still require a complete live-stream candle.</p>{/if}
      <p class="caption mt-3">Saving settings starts a new observation version with a flat virtual position. Earlier versions remain in the database.</p>
      {#if status.observation?.open}<p class="caption mt-3">Open estimate: {status.observation.open.quantity} shares at {money(status.observation.open.entry_price)} since {shown(status.observation.open.entry_at)}. Unrealized P&amp;L is not included above.</p>{/if}
      {#if status.observation?.trades?.length}<details class="mt-4"><summary>Virtual trade ledger · {status.observation.trades.length} recent</summary><div class="table-wrap mt-3"><table><thead><tr><th>Entry</th><th>Exit</th><th>Shares</th><th>Trade entry</th><th>Trade exit</th><th>Gross P&amp;L</th><th>Bid/ask P&amp;L</th></tr></thead><tbody>{#each status.observation.trades as trade}<tr><td>{shown(trade.entry_at)}</td><td>{shown(trade.exit_at)}</td><td>{trade.quantity}</td><td>{money(trade.entry_price)}</td><td>{trade.exit_price ? money(trade.exit_price) : '—'}</td><td class:positive={Number(trade.pnl) > 0} class:negative={Number(trade.pnl) < 0}>{trade.retired_at ? 'Retired' : trade.pnl == null ? 'Open' : signedMoney(trade.pnl)}</td><td class:positive={Number(trade.spread_pnl) > 0} class:negative={Number(trade.spread_pnl) < 0}>{trade.spread_pnl == null ? '—' : signedMoney(trade.spread_pnl)}</td></tr>{/each}</tbody></table></div></details>{:else}<p class="caption mt-3">No virtual trades yet. Observe mode will start tracking them during regular market hours.</p>{/if}
    </div>
    {#key status.version}<RunnerObservationHistory currentVersion={status.version}/>{/key}
    {#if !status.symbolSubscribed}<p class="caption mt-3">Add {status.values.symbol} under <a href="#risk">Risk &amp; controls → Allowed symbols</a>, save, then restart the app before observing it.</p>{/if}
    {#if !status.paperStrategyEnabled || !status.paperAcceptance?.verified}<p class="caption mt-3">Paper buys require a recorded buy/close round trip for this account, <code>PAPER_STRATEGY_ENABLED=true</code> in the ignored .env, and a restart. Observation mode is available now.</p>{/if}
    <form id="runner-settings" onsubmit={save} class="runner-form">
      {#if activeStage}
        <div class="runner-stage" role="status">
          <div class="runner-stage-heading"><div><strong>Review research settings for Observe</strong><p>{activeStage.source} · saved run {activeStage.runId} · {activeStage.from} to {activeStage.to}</p></div><span class="badge">UNSAVED DRAFT</span></div>
          <div class="runner-stage-metrics"><div><span>Selected pair</span><strong>{activeStage.values.shortWindow} / {activeStage.values.longWindow} candles</strong></div><div><span>Training</span><strong>{activeStage.training.totalReturnPct}% · {activeStage.training.completedTrades} trades</strong></div><div><span>Later holdout</span><strong class:positive={activeStage.holdout.totalReturnPct > 0} class:negative={activeStage.holdout.totalReturnPct < 0}>{activeStage.holdout.totalReturnPct}% · {activeStage.holdout.completedTrades} trades</strong></div><div><span>Minute coverage</span><strong>{activeStage.quality ? `${activeStage.quality.coveragePct}% · ${activeStage.quality.status}` : 'Not recorded'}</strong></div></div>
          <p>On that same holdout, the saved runner pair {activeStage.baseline.shortWindow} / {activeStage.baseline.longWindow} returned {activeStage.baseline.validation.totalReturnPct}% across {activeStage.baseline.validation.completedTrades} trades. Both results are modeled and may be sensitive to the short sample.</p>
          <p>Research used runner version {activeStage.sourceVersion} with {activeStage.trainingSessions} training and {activeStage.holdoutSessions} later sessions. The draft copies all settings from that run, including ticker, budget, and trading hours. The model used {money(activeStage.model.startingCash)} starting cash, {activeStage.model.slippageBps} bps slippage, and {money(activeStage.model.feePerOrder)} per order.</p>
          <p class="runner-stage-hash">Minute dataset SHA-256: {activeStage.datasetHash}</p>
          {#if activeStage.sourceVersion !== status.version}<p class="runner-stage-caution">The saved runner is now version {status.version}. Check every field below before saving this older research configuration.</p>{/if}
          {#if activeStage.quality?.status !== 'good'}<p class="runner-stage-caution">Minute-bar coverage was not recorded or needs review. Missing bars can change the ranking.</p>{/if}
          {#if stagedValuesModified}<p class="runner-stage-caution">You changed the copied settings. The research results above no longer describe this exact draft.</p>{/if}
          <p>Saving creates a new observation version and retires any open virtual position. Mode is set to Observe for this draft; no broker order is sent.</p>
          <button class="button secondary" type="button" onclick={cancelStage}>Discard draft</button>
        </div>
      {/if}
      <div class="runner-grid">
        <div class="runner-field"><div class="field-title"><label for="runner-symbol">Ticker</label><HelpTip text={tips.symbol}/></div><input id="runner-symbol" required maxlength="10" bind:value={values.symbol}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-short">Short average · candles</label><HelpTip text={tips.shortWindow}/></div><input id="runner-short" type="number" required min="2" max="60" step="1" bind:value={values.shortWindow}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-long">Long average · candles</label><HelpTip text={tips.longWindow}/></div><input id="runner-long" type="number" required min="2" max="60" step="1" bind:value={values.longWindow}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-budget">Max buy budget · USD</label><HelpTip text={tips.maxNotionalUsd}/></div><input id="runner-budget" type="number" required min="1" max="100000" step="1" bind:value={values.maxNotionalUsd}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-entry-start">Entry start · ET</label><HelpTip text={tips.entryStart}/></div><input id="runner-entry-start" type="time" required step="300" bind:value={values.entryStart}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-entry-end">Entry end · ET</label><HelpTip text={tips.entryEnd}/></div><input id="runner-entry-end" type="time" required step="300" bind:value={values.entryEnd}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-force-exit">Forced exit · ET</label><HelpTip text={tips.forceExit}/></div><input id="runner-force-exit" type="time" required step="300" bind:value={values.forceExit}/></div>
        <div class="runner-field"><div class="field-title"><label for="runner-state">Mode</label><HelpTip text={tips.state}/></div><select id="runner-state" bind:value={state} disabled={!!activeStage}><option value="off">Off</option><option value="observe">Observe signals</option><option value="paper" disabled={!status.paperStrategyEnabled || !status.paperAcceptance?.verified}>Paper orders</option></select></div>
      </div>
      <button class="button primary mt-5" type="submit" disabled={saving || mode !== 'paper'}>{saving ? 'Saving…' : activeStage && state === 'observe' ? 'Save as Observe version' : 'Save runner settings'}</button>
    </form>
    <div class="runner-audit"><h3>Recent evaluations</h3>
      {#if status.recent.length}<div class="runner-rows">{#each status.recent as item}<div><span>{shown(item.bar_at)}</span><strong>{item.action}</strong><span>{item.reason}</span><small>{item.outcome}</small></div>{/each}</div>
      {:else}<p class="caption mt-3">No candles evaluated yet. Observe mode records decisions during regular market hours after the moving averages warm up.</p>{/if}
    </div>
  {/if}
</section>

<style>
  .runner-panel{min-width:0}.runner-status{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}.runner-status span{border:1px solid #40535c;border-radius:999px;padding:5px 9px;color:#bfd0d1;font-size:11px}.runner-observation{margin-top:20px;padding:16px;border:1px solid #40535c;border-radius:10px;background:#1b2a2d}.runner-observation h3{font-size:14px}.runner-observation-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-top:14px}.runner-observation-metrics>div{padding:10px;border:1px solid #34464a;border-radius:7px}.runner-observation-metrics span,.runner-observation-metrics strong{display:block}.runner-observation-metrics span{font-size:10px;color:#9bb0b3}.runner-observation-metrics strong{margin-top:5px;font-size:15px;color:#e9f2ed}.runner-observation summary{cursor:pointer;color:#b7f470}.runner-observation table{width:100%;font-size:11px}.runner-observation th,.runner-observation td{text-align:left;padding:7px}.runner-form{margin-top:22px}.runner-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}.runner-field .field-title{display:flex;align-items:center;gap:7px;color:#9aadb6;font-size:11px}.runner-field input,.runner-field select{display:block;width:100%;margin-top:7px;border:1px solid #42535d;border-radius:6px;background:#152129;color:#e7f0ee;padding:9px}.runner-error{color:#ffafb4;margin-top:14px;font-size:12px}.runner-message{color:#8ee0ac;margin-top:14px;font-size:12px}.runner-audit{margin-top:28px;border-top:1px solid #34444c;padding-top:20px}.runner-audit h3{font-size:14px;color:#e0eae8}.runner-rows{margin-top:10px}.runner-rows>div{display:grid;grid-template-columns:125px 75px minmax(0,1fr) 110px;gap:10px;align-items:start;border-top:1px solid #304049;padding:11px 0;font-size:11px;color:#b5c5c8}.runner-rows strong{color:#e2eeec}.runner-rows small{text-align:right;color:#91a6ae}@media(max-width:700px){.runner-grid{grid-template-columns:1fr}.runner-rows>div{grid-template-columns:1fr auto}.runner-rows>div span:nth-of-type(2){grid-column:1/-1}.runner-rows small{text-align:left}.runner-observation-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
  .runner-stage{border:1px solid #6d8455;border-radius:10px;background:#23342b;padding:16px;margin-bottom:20px}.runner-stage-heading{display:flex;justify-content:space-between;gap:10px;align-items:start}.runner-stage-heading strong{color:#e4f6d8;font-size:14px}.runner-stage-heading p,.runner-stage>p{color:#c5d5c7;font-size:11px;line-height:1.5;margin:7px 0}.runner-stage-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:13px 0}.runner-stage-metrics>div{border:1px solid #49624d;border-radius:7px;padding:10px}.runner-stage-metrics span,.runner-stage-metrics strong{display:block}.runner-stage-metrics span{font-size:10px;color:#a8c6af}.runner-stage-metrics strong{font-size:12px;color:#f0f6e9;margin-top:5px}.runner-stage .runner-stage-caution{color:#ffccad}.runner-stage .runner-stage-hash{font-family:monospace;overflow-wrap:anywhere;color:#aac4b0}.runner-stage button{margin-top:7px}@media(max-width:700px){.runner-stage-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
