<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  import RunnerDataQuality from './RunnerDataQuality.svelte';
  import { money, signedMoney, time } from './format.js';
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
      config = (await api('/strategy/runner/walk-forward/config')).walkForward;
      form = { ...config.defaults };
      runs = (await api('/strategy/runner/walk-forwards?limit=20')).runs;
      error = '';
    } catch (failure) { error = failure.message; }
    finally { loading = false; }
  }
  async function run() {
    if (running) return;
    running = true; error = '';
    try {
      selected = (await api('/strategy/runner/walk-forward', form)).result;
      runs = [selected, ...runs.filter(item => item.id !== selected.id)].slice(0, 20);
    } catch (failure) { error = failure.message; }
    finally { running = false; }
  }
  async function open(id) {
    error = '';
    try { selected = (await api(`/strategy/runner/walk-forwards/${id}`)).run; }
    catch (failure) { error = failure.message; }
  }
  onMount(load);
</script>

<section class="panel walk-panel mt-6">
  <div class="panel-heading"><div><h2 class="inline-heading">Runner walk-forward validation<HelpTip text="Repeats the 49-setting search three times. Each training window grows through time, and its winner is tested on the next untouched sessions. Results are research only and never change the runner or send orders."/></h2><p class="caption mt-1">See whether settings hold up across several later periods</p></div><span class="badge green">RESEARCH ONLY</span></div>
  {#if error}<p class="walk-error" role="alert">{error}</p>{/if}
  {#if loading}<p class="caption mt-4">Loading validation settings…</p>{/if}
  {#if config && form}
    <p class="caption mt-4">{config.runnerValues.symbol} · saved runner version {config.runnerVersion} · {config.feed.toUpperCase()} feed</p>
    <form class="walk-form" onsubmit={event => { event.preventDefault(); run(); }}>
      <label>From<input type="date" required bind:value={form.from}/></label>
      <label>Through<input type="date" required bind:value={form.to}/></label>
      <label>Starting cash · $<input type="number" min="100" max="1000000" step="100" required bind:value={form.startingCash}/></label>
      <label>Slippage · bps<input type="number" min="0" max="100" step="0.1" required bind:value={form.slippageBps}/></label>
      <label>Fee per order · $<input type="number" min="0" max="100" step="0.01" required bind:value={form.feePerOrder}/></label>
      <button class="button primary" type="submit" disabled={running}>{running ? 'Validating three folds…' : 'Run walk-forward'}</button>
    </form>
    <p class="caption mt-3">Choose 25–31 calendar days with at least 19 market sessions. Three training windows expand through time; each later holdout is distinct. Every holdout restarts from the same cash amount.</p>
  {/if}
  {#if selected && result}
    <div class="walk-results"><div class="panel-heading"><div><h3>{selected.parameters.runner.symbol} · {selected.dataset.requestedFrom} to {selected.dataset.requestedTo}</h3><p class="caption mt-1">{result.sessions} sessions · three chronological folds · {selected.dataset.feed.toUpperCase()} raw minute bars</p></div><span class="badge green">SAVED</span></div>
      <div class="walk-summary"><div><span>Folds with a leader</span><strong>{result.summary.foldsWithLeader} / 3</strong></div><div><span>Positive leader holdouts</span><strong>{result.summary.leaderPositiveFolds} / {result.summary.foldsWithLeader}</strong></div><div><span>Leader pooled modeled P&amp;L</span><strong class:positive={result.summary.leaderHoldoutNet > 0} class:negative={result.summary.leaderHoldoutNet < 0}>{signedMoney(result.summary.leaderHoldoutNet)}</strong></div><div><span>Saved settings pooled modeled P&amp;L</span><strong class:positive={result.summary.savedHoldoutNet > 0} class:negative={result.summary.savedHoldoutNet < 0}>{signedMoney(result.summary.savedHoldoutNet)}</strong></div></div>
      <p class="caption mt-3">Pooled figures add separate holdout results. They are not a continuous account balance or a forecast.</p>
      <RunnerDataQuality quality={selected.dataset.quality}/>
      <div class="fold-grid">{#each result.folds as fold}<div class="fold-card"><div class="fold-head"><strong>Fold {fold.number}</strong><span>{fold.holdoutFrom} → {fold.holdoutThrough}</span></div><p>Training: {fold.trainingFrom} → {fold.trainingThrough} · {fold.trainingSessions} sessions · {fold.eligibleCandidates} eligible settings</p>
        {#if fold.leader}<div class="fold-metric"><span>Training leader {fold.leader.shortWindow} / {fold.leader.longWindow}</span><strong>{fold.leader.training.totalReturnPct}% training · {fold.leader.training.completedTrades} trades</strong><strong class:positive={fold.leader.holdout.totalReturnPct > 0} class:negative={fold.leader.holdout.totalReturnPct < 0}>{fold.leader.holdout.totalReturnPct}% holdout · {fold.leader.holdout.completedTrades} trades</strong></div>{:else}<p>No setting qualified in this training window.</p>{/if}
        <div class="fold-metric"><span>Saved runner {fold.savedSettings.shortWindow} / {fold.savedSettings.longWindow}</span><strong class:positive={fold.savedSettings.holdout.totalReturnPct > 0} class:negative={fold.savedSettings.holdout.totalReturnPct < 0}>{fold.savedSettings.holdout.totalReturnPct}% holdout · {fold.savedSettings.holdout.completedTrades} trades</strong></div></div>{/each}</div>
      {#if result.trades?.length}<details class="mt-4"><summary>Selected leader holdout trades · {result.trades.length}</summary><div class="table-wrap mt-3"><table><thead><tr><th>Fold</th><th>Windows</th><th>Entry (CT)</th><th>Exit (CT)</th><th>Shares</th><th>Modeled P&amp;L</th></tr></thead><tbody>{#each result.trades as trade}<tr><td>{trade.fold}</td><td>{trade.shortWindow} / {trade.longWindow}</td><td>{time(trade.entryAt)}</td><td>{time(trade.exitAt)}</td><td>{trade.quantity}</td><td class:positive={trade.pnl > 0} class:negative={trade.pnl < 0}>{signedMoney(trade.pnl)}</td></tr>{/each}</tbody></table></div></details>{/if}
      <details class="mt-4"><summary>Method and dataset</summary><p>{result.methodology}</p><p>SHA-256: {selected.dataset.sha256} · {selected.dataset.bars} raw bars</p></details>
    </div>
  {/if}
  <div class="walk-history"><h3>Saved walk-forward runs</h3>{#if runs.length}<div class="history-list">{#each runs as item}<button class:selected={selected?.id === item.id} onclick={() => open(item.id)}><strong>{item.parameters.runner.symbol} · {item.dataset.requestedFrom} to {item.dataset.requestedTo}</strong><span>{item.result.summary.foldsWithLeader}/3 leaders · {money(item.result.summary.leaderHoldoutNet)} pooled modeled P&amp;L</span></button>{/each}</div>{:else}<p class="caption">No walk-forward runs saved yet.</p>{/if}</div>
</section>

<style>
  .walk-form{display:grid;grid-template-columns:repeat(5,minmax(0,1fr)) auto;gap:10px;align-items:end;margin-top:18px}.walk-form label{display:grid;gap:6px;color:#a1b5b9;font-size:11px}.walk-form input{width:100%;min-width:0;padding:9px}.walk-form button{white-space:nowrap;height:39px}.walk-error{color:#ffadb1;font-size:12px;margin-top:14px}
  .walk-results,.walk-history{border-top:1px solid #344850;margin-top:24px;padding-top:22px}.walk-results h3,.walk-history h3{font-size:15px;color:#e6efeb}.walk-summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-top:15px}.walk-summary>div{background:#1b2a2d;border:1px solid #34464a;border-radius:8px;padding:12px}.walk-summary span,.walk-summary strong{display:block}.walk-summary span{font-size:10px;color:#9bb0b3}.walk-summary strong{font-size:17px;color:#e9f2ed;margin-top:6px}
  .fold-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:18px}.fold-card{border:1px solid #385153;border-radius:9px;background:#1b2d30;padding:14px}.fold-head{display:flex;justify-content:space-between;gap:8px;color:#e5f0e9;font-size:12px}.fold-head span{color:#a3b8b8;font-size:10px}.fold-card p{font-size:10px;color:#9fb4b4;line-height:1.5}.fold-metric{display:grid;gap:5px;border-top:1px solid #385153;padding-top:10px;margin-top:10px}.fold-metric span{font-size:10px;color:#9fb4b4}.fold-metric strong{font-size:11px;color:#e5f0e9}
  .history-list{display:flex;gap:8px;flex-wrap:wrap;margin-top:11px}.history-list button{display:grid;gap:5px;text-align:left;border:1px solid #3b5052;border-radius:8px;background:#1b2a2d;color:#dcebe4;padding:10px 12px;cursor:pointer}.history-list button:hover,.history-list button.selected{border-color:#b7f470}.history-list strong{font-size:11px}.history-list span{font-size:10px;color:#9fb4b4}details{font-size:11px;color:#9fb3b7}summary{cursor:pointer;color:#b7f470}details p{margin-top:8px;overflow-wrap:anywhere}
  @media(max-width:1100px){.walk-form{grid-template-columns:repeat(3,minmax(0,1fr))}.fold-grid{grid-template-columns:1fr}.walk-summary{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.walk-form{grid-template-columns:1fr 1fr}.walk-form button{grid-column:1/-1}}
</style>
