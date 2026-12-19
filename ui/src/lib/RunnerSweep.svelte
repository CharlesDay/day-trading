<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  import RunnerDataQuality from './RunnerDataQuality.svelte';
  import { money, signedMoney, time } from './format.js';
  let { onStageCandidate = () => {} } = $props();
  let config = $state(null);
  let form = $state(null);
  let runs = $state([]);
  let selected = $state(null);
  let loading = $state(false);
  let running = $state(false);
  let error = $state('');
  const result = $derived(selected?.result);

  async function load() {
    loading = true;
    try {
      config = (await api('/strategy/runner/sweep/config')).sweep;
      form = { ...config.defaults };
      runs = (await api('/strategy/runner/sweeps?limit=20')).runs;
      error = '';
    } catch (failure) { error = failure.message; }
    finally { loading = false; }
  }
  async function run() {
    if (running) return;
    running = true; error = '';
    try {
      selected = (await api('/strategy/runner/sweep', form)).result;
      runs = [selected, ...runs.filter(item => item.id !== selected.id)].slice(0, 20);
    } catch (failure) { error = failure.message; }
    finally { running = false; }
  }
  async function open(id) {
    error = '';
    try { selected = (await api(`/strategy/runner/sweeps/${id}`)).run; }
    catch (failure) { error = failure.message; }
  }
  function reviewCandidate(item) {
    if (!selected || !item.eligible || !item.validation) return;
    onStageCandidate({
      source: 'Runner parameter search', runId: selected.id,
      sourceVersion: selected.parameters.runnerVersion,
      values: { ...selected.parameters.runner, shortWindow: item.shortWindow, longWindow: item.longWindow },
      model: { startingCash: selected.parameters.startingCash, slippageBps: selected.parameters.slippageBps,
        feePerOrder: selected.parameters.feePerOrder },
      training: item.training, holdout: item.validation, baseline: result.savedSettings,
      from: selected.dataset.requestedFrom, to: selected.dataset.requestedTo,
      trainingSessions: result.split.trainingSessions, holdoutSessions: result.split.validationSessions,
      quality: selected.dataset.quality, datasetHash: selected.dataset.sha256,
    });
  }
  onMount(load);
</script>

<section class="panel sweep-panel mt-6">
  <div class="panel-heading"><div><h2 class="inline-heading">Runner parameter search<HelpTip text="Compares 49 short/long average pairs using the same historical runner rules. Earlier sessions rank candidates; later sessions show separate holdout results. No settings are applied and no orders are sent."/></h2><p class="caption mt-1">Compare historical settings without changing the paper runner</p></div><span class="badge green">RESEARCH ONLY</span></div>
  {#if error}<p class="sweep-error" role="alert">{error}</p>{/if}
  {#if loading}<p class="caption mt-4">Loading search settings…</p>{/if}
  {#if config && form}
    <p class="caption mt-4">{config.runnerValues.symbol} · saved runner version {config.runnerVersion} · {config.grid.combinations} combinations ({config.grid.shortWindows.join(', ')} short × {config.grid.longWindows.join(', ')} long) · {config.feed.toUpperCase()} feed</p>
    <form class="sweep-form" onsubmit={event => { event.preventDefault(); run(); }}>
      <label>From<input type="date" required bind:value={form.from}/></label>
      <label>Through<input type="date" required bind:value={form.to}/></label>
      <label>Starting cash · $<input type="number" min="100" max="1000000" step="100" required bind:value={form.startingCash}/></label>
      <label>Slippage · bps<input type="number" min="0" max="100" step="0.1" required bind:value={form.slippageBps}/></label>
      <label>Fee per order · $<input type="number" min="0" max="100" step="0.01" required bind:value={form.feePerOrder}/></label>
      <button class="button primary" type="submit" disabled={running}>{running ? 'Comparing settings…' : 'Search 49 settings'}</button>
    </form>
    <p class="caption mt-3">Choose 14–31 calendar days with at least ten market sessions. A candidate needs three training trades to qualify. The ten training leaders receive separate holdout results.</p>
  {/if}
  {#if selected && result}
    <div class="sweep-results">
      <div class="panel-heading"><div><h3>{selected.parameters.runner.symbol} · {selected.dataset.requestedFrom} to {selected.dataset.requestedTo}</h3><p class="caption mt-1">{result.split.trainingSessions} training sessions through {result.split.trainingThrough} · {result.split.validationSessions} holdout sessions from {result.split.validationFrom}</p></div><span class="badge green">SAVED</span></div>
      <p class="caption mt-3">{result.grid.eligible} of {result.grid.candidates} combinations qualified. Ranked on training return only; holdout results did not select the leader.</p>
      <div class="sweep-baseline"><div><span>Saved runner {result.savedSettings.shortWindow} / {result.savedSettings.longWindow}</span><strong>Training: {result.savedSettings.training.totalReturnPct}% · {result.savedSettings.training.completedTrades} trades</strong><strong>Holdout: {result.savedSettings.validation.totalReturnPct}% · {result.savedSettings.validation.completedTrades} trades</strong></div>{#if result.leader}<div><span>Training leader {result.leader.shortWindow} / {result.leader.longWindow}</span><strong>Training: {result.leader.training.totalReturnPct}% · {result.leader.training.completedTrades} trades</strong><strong>Holdout: {result.leader.validation.totalReturnPct}% · {result.leader.validation.completedTrades} trades</strong></div>{/if}</div>
      {#if result.leader}<p class="caption mt-3">Review a tested pair in the Observe form. This copies the exact research settings into an unsaved draft; it does not change the runner or submit orders. Inspect holdout trades and coverage before saving.</p>{:else}<p class="caption mt-3">No combination met the three-training-trade threshold. Try a different date range; there is no ranked leader.</p>{/if}
      <RunnerDataQuality quality={selected.dataset.quality}/>
      {#if result.leader}
        <div class="sweep-evidence">
          <h4 class="inline-heading">Leader holdout evidence<HelpTip text="The training leader and the saved runner are replayed on the same later sessions. Extra slippage is adverse at both entry and exit. This repeats an already viewed holdout; it is a cost check, not new out-of-sample evidence."/></h4>
          {#if result.costSensitivity?.length}
            <p class="caption mt-2">Configured {selected.parameters.slippageBps} bps slippage and {money(selected.parameters.feePerOrder)} per order. Extra basis points apply to both buys and sells; trade count can change when costs prevent an entry.</p>
            <div class="table-wrap mt-3"><table><thead><tr><th>Extra slippage</th><th>Total slippage</th><th>Leader return</th><th>Leader trades</th><th>Saved runner return</th><th>Saved runner trades</th></tr></thead><tbody>{#each result.costSensitivity as scenario}<tr><td>{scenario.additionalSlippageBps === 0 ? 'Configured' : `+${scenario.additionalSlippageBps} bps`}</td><td>{scenario.slippageBps} bps</td><td class:positive={scenario.leader.totalReturnPct > 0} class:negative={scenario.leader.totalReturnPct < 0}>{scenario.leader.totalReturnPct}%</td><td>{scenario.leader.completedTrades}</td><td class:positive={scenario.savedSettings.totalReturnPct > 0} class:negative={scenario.savedSettings.totalReturnPct < 0}>{scenario.savedSettings.totalReturnPct}%</td><td>{scenario.savedSettings.completedTrades}</td></tr>{/each}</tbody></table></div>
            {#if result.costSensitivity.every(scenario => scenario.leader.totalReturnPct <= 0)}<p class="sweep-caution">The training leader did not show a positive modeled return on this holdout at any displayed cost level.</p>{/if}
          {:else}<p class="caption mt-2">Cost sensitivity was not recorded for this older search. Run a new search to see it.</p>{/if}
          {#if result.trades?.length}<details class="mt-4"><summary>Training leader holdout trades · {result.trades.length}</summary><div class="table-wrap mt-3"><table><thead><tr><th>Entry (CT)</th><th>Exit (CT)</th><th>Shares</th><th>Entry</th><th>Exit</th><th>Modeled P&amp;L</th><th>Exit reason</th></tr></thead><tbody>{#each result.trades as trade}<tr><td>{time(trade.entryAt)}</td><td>{time(trade.exitAt)}</td><td>{trade.quantity}</td><td>{money(trade.entryPrice)}</td><td>{money(trade.exitPrice)}</td><td class:positive={trade.pnl > 0} class:negative={trade.pnl < 0}>{signedMoney(trade.pnl)}</td><td>{trade.reason}</td></tr>{/each}</tbody></table></div></details>{:else}<p class="caption mt-3">No completed leader trades in the holdout.</p>{/if}
        </div>
      {/if}
      <div class="table-wrap mt-4"><table><thead><tr><th>Rank</th><th>Short / long</th><th>Training trades</th><th>Training return</th><th>Training drawdown</th><th>Holdout trades</th><th>Holdout return</th><th>Next step</th></tr></thead><tbody>{#each result.candidates as item, index}<tr><td>{item.eligible ? index + 1 : '—'}</td><td><strong>{item.shortWindow} / {item.longWindow}</strong></td><td>{item.training.completedTrades}</td><td class:positive={item.training.totalReturnPct > 0} class:negative={item.training.totalReturnPct < 0}>{item.training.totalReturnPct}%</td><td>{item.training.maxDrawdownPct}%</td><td>{item.validation?.completedTrades ?? '—'}</td><td class:positive={item.validation?.totalReturnPct > 0} class:negative={item.validation?.totalReturnPct < 0}>{item.validation ? `${item.validation.totalReturnPct}%` : '—'}</td><td>{#if item.validation}<button class="review-button" type="button" onclick={() => reviewCandidate(item)}>Review in Observe</button>{:else}<span class="caption">Not tested</span>{/if}</td></tr>{/each}</tbody></table></div>
      <details class="mt-4"><summary>Method and dataset</summary><p>{result.methodology}</p><p>Alpaca {selected.dataset.feed.toUpperCase()} raw minute bars · SHA-256 {selected.dataset.sha256}</p></details>
    </div>
  {/if}
  <div class="sweep-history"><h3>Saved searches</h3>{#if runs.length}<div class="history-list">{#each runs as item}<button class:selected={selected?.id === item.id} onclick={() => open(item.id)}><strong>{item.parameters.runner.symbol} · {item.dataset.requestedFrom} to {item.dataset.requestedTo}</strong><span>{item.result.grid.eligible} eligible · {item.result.leader ? `${item.result.leader.shortWindow}/${item.result.leader.longWindow} training leader` : 'no leader'}</span></button>{/each}</div>{:else}<p class="caption">No runner searches saved yet.</p>{/if}</div>
</section>

<style>
  .sweep-form{display:grid;grid-template-columns:repeat(5,minmax(0,1fr)) auto;gap:10px;align-items:end;margin-top:18px}.sweep-form label{display:grid;gap:6px;color:#a1b5b9;font-size:11px}.sweep-form input{width:100%;min-width:0;padding:9px}.sweep-form button{white-space:nowrap;height:39px}
  .sweep-error{color:#ffadb1;font-size:12px;margin-top:14px}.sweep-results,.sweep-history{border-top:1px solid #344850;margin-top:24px;padding-top:22px}.sweep-results h3,.sweep-history h3{font-size:15px;color:#e6efeb}.sweep-baseline{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:16px}.sweep-baseline>div{background:#1b2d30;border:1px solid #385153;border-radius:9px;padding:14px;display:grid;gap:7px}.sweep-baseline span{font-size:11px;color:#9fb4b4}.sweep-baseline strong{font-size:12px;color:#e5f0e9}
  .history-list{display:flex;gap:8px;flex-wrap:wrap;margin-top:11px}.history-list button{display:grid;gap:5px;text-align:left;border:1px solid #3b5052;border-radius:8px;background:#1b2a2d;color:#dcebe4;padding:10px 12px;cursor:pointer}.history-list button:hover,.history-list button.selected{border-color:#b7f470}.history-list strong{font-size:11px}.history-list span{font-size:10px;color:#9fb4b4}details{font-size:11px;color:#9fb3b7}summary{cursor:pointer;color:#b7f470}details p{margin-top:8px;overflow-wrap:anywhere}
  .review-button{white-space:nowrap;border:1px solid #63836b;border-radius:6px;background:#233c31;color:#c9f4cb;padding:7px 9px;font-size:10px;cursor:pointer}.review-button:hover,.review-button:focus-visible{border-color:#b7f470;background:#31523d}
  .sweep-evidence{margin-top:20px;padding:16px;border:1px solid #465b57;border-radius:9px;background:#1b2a2d}.sweep-evidence h4{font-size:13px;color:#e6efeb}.sweep-evidence table{font-size:11px}.sweep-evidence th,.sweep-evidence td{padding:8px;text-align:left}.sweep-caution{border-left:3px solid #e6bc77;padding:9px 11px;margin-top:12px;background:#302c27;color:#f5d5ac;font-size:11px;line-height:1.45}
  @media(max-width:1100px){.sweep-form{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:650px){.sweep-form{grid-template-columns:1fr 1fr}.sweep-form button{grid-column:1/-1}.sweep-baseline{grid-template-columns:1fr}}
</style>
