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
  const summary = $derived(selected?.result?.summary);

  async function load() {
    loading = true;
    try {
      config = (await api('/strategy/runner/replay/config')).replay;
      form = { ...config.defaults };
      runs = (await api('/strategy/runner/replays?limit=20')).runs;
      error = '';
    } catch (failure) { error = failure.message; }
    finally { loading = false; }
  }
  async function run() {
    if (running) return;
    running = true; error = '';
    try {
      selected = (await api('/strategy/runner/replay', form)).result;
      runs = [selected, ...runs.filter(item => item.id !== selected.id)].slice(0, 20);
    } catch (failure) { error = failure.message; }
    finally { running = false; }
  }
  async function open(id) {
    error = '';
    try { selected = (await api(`/strategy/runner/replays/${id}`)).run; }
    catch (failure) { error = failure.message; }
  }
  onMount(load);
</script>

<section class="panel replay-panel mt-6">
  <div class="panel-heading"><div><h2 class="inline-heading">Historical runner replay<HelpTip text="Replays the saved paper runner's completed five-minute crossover rules on Alpaca one-minute bars. It models fills and costs but never places an order."/></h2><p class="caption mt-1">Validate the exact signal rules before changing the runner to Paper orders</p></div><span class="badge green">RESEARCH ONLY</span></div>
  {#if error}<p class="replay-error" role="alert">{error}</p>{/if}
  {#if loading}<p class="caption mt-4">Loading replay settings…</p>{/if}
  {#if config && form}
    <div class="runner-snapshot"><strong>{config.runnerValues.symbol} · settings version {config.runnerVersion}</strong><span>{config.runnerValues.shortWindow} / {config.runnerValues.longWindow} five-minute averages · {config.runnerValues.entryStart}–{config.runnerValues.entryEnd} ET entries · {config.runnerValues.forceExit} ET exit · {money(config.runnerValues.maxNotionalUsd)} budget · {config.feed.toUpperCase()} feed</span></div>
    <form class="replay-form" onsubmit={event => { event.preventDefault(); run(); }}>
      <label>From<input type="date" required bind:value={form.from}/></label>
      <label>Through<input type="date" required bind:value={form.to}/></label>
      <label>Starting cash · $<input type="number" min="100" max="1000000" step="100" required bind:value={form.startingCash}/></label>
      <label>Slippage · bps<input type="number" min="0" max="100" step="0.1" required bind:value={form.slippageBps}/></label>
      <label>Fee per order · $<input type="number" min="0" max="100" step="0.01" required bind:value={form.feePerOrder}/></label>
      <button class="button primary" type="submit" disabled={running}>{running ? 'Loading minute bars…' : 'Run replay'}</button>
    </form>
    <p class="caption replay-note">Choose 5–31 calendar days ending before today. Uses the saved runner settings at run time. Prices fill at the following minute's open with the costs above. Hard risk checks and broker fill behavior are outside this replay.</p>
  {/if}

  {#if selected && summary}
    <div class="replay-result">
      <div class="panel-heading"><div><h3>{selected.parameters.runner.symbol} · {selected.dataset.requestedFrom} to {selected.dataset.requestedTo}</h3><p class="caption mt-1">Runner v{selected.parameters.runnerVersion} · {selected.dataset.feed.toUpperCase()} raw minute bars · {selected.dataset.completeCandles} complete five-minute candles</p></div><span class="badge green">SAVED</span></div>
      <div class="replay-stats"><div><span>Ending equity</span><strong>{money(summary.endingEquity)}</strong></div><div><span>Total return</span><strong class:positive={summary.totalReturnPct > 0} class:negative={summary.totalReturnPct < 0}>{summary.totalReturnPct >= 0 ? '+' : ''}{summary.totalReturnPct}%</strong></div><div><span>Max drawdown</span><strong>{summary.maxDrawdownPct}%</strong></div><div><span>Completed trades</span><strong>{summary.completedTrades}</strong></div><div><span>Wins / losses</span><strong>{summary.wins} / {summary.losses}</strong></div><div><span>Unfilled signals</span><strong>{summary.unfilledSignals}</strong></div></div>
      <p class="caption mt-3">{summary.sessions} sessions · {summary.minuteBars} regular-session minute bars · {summary.signals} entry/exit signals · {summary.overnightCarries} missed intraday exits · {summary.openShares} shares open at end.</p>
      <p class="caption mt-2">Realized modeled P&amp;L: {signedMoney(summary.realizedPnl)} · fees: {money(summary.feesPaid)}. {selected.result.methodology}</p>
      <RunnerDataQuality quality={selected.dataset.quality}/>
      {#if selected.result.trades}
        <div class="table-wrap mt-4"><table><thead><tr><th>Entry (CT)</th><th>Exit (CT)</th><th>Shares</th><th>Entry</th><th>Exit</th><th>Modeled P&amp;L</th><th>Exit reason</th></tr></thead><tbody>{#each selected.result.trades as trade}<tr><td>{time(trade.entryAt)}</td><td>{time(trade.exitAt)}</td><td>{trade.quantity}</td><td>{money(trade.entryPrice)}</td><td>{money(trade.exitPrice)}</td><td class:positive={trade.pnl > 0} class:negative={trade.pnl < 0}>{signedMoney(trade.pnl)}</td><td>{trade.reason}</td></tr>{/each}</tbody></table></div>
        {#if !selected.result.trades.length}<p class="caption mt-3">No round trips completed in this range.</p>{/if}
      {:else}<button class="button secondary mt-4" onclick={() => open(selected.id)}>Load full trade ledger</button>{/if}
      <details class="mt-4"><summary>Dataset identity</summary><p>SHA-256: <code>{selected.dataset.sha256}</code></p><p>{selected.dataset.bars} raw bars · {selected.dataset.first} to {selected.dataset.last}</p></details>
    </div>
  {/if}
  <div class="replay-history"><h3>Saved runner replays</h3>{#if runs.length}<div class="history-list">{#each runs as item}<button class:selected={selected?.id === item.id} onclick={() => open(item.id)}><strong>{item.parameters.runner.symbol} · {item.dataset.requestedFrom} to {item.dataset.requestedTo}</strong><span>{item.result.summary.completedTrades} trades · {item.result.summary.totalReturnPct}% return · {item.dataset.feed.toUpperCase()}</span></button>{/each}</div>{:else}<p class="caption">No historical runner replays saved yet.</p>{/if}</div>
</section>

<style>
  .runner-snapshot{display:grid;gap:5px;background:#1b2d30;border:1px solid #385153;border-radius:9px;padding:14px;margin-top:19px}.runner-snapshot strong{font-size:13px;color:#e5f0e9}.runner-snapshot span{font-size:11px;color:#a3b8b8;line-height:1.5}
  .replay-form{display:grid;grid-template-columns:repeat(5,minmax(0,1fr)) auto;gap:10px;align-items:end;margin-top:18px}.replay-form label{display:grid;gap:6px;color:#a1b5b9;font-size:11px}.replay-form input{width:100%;min-width:0;padding:9px}.replay-form button{white-space:nowrap;height:39px}
  .replay-note{margin-top:10px}.replay-error{color:#ffadb1;font-size:12px;margin-top:14px}
  .replay-result{border-top:1px solid #344850;margin-top:25px;padding-top:24px}.replay-result h3,.replay-history h3{font-size:15px;color:#e6efeb}
  .replay-stats{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px;margin-top:15px}.replay-stats div{background:#1b2a2d;border:1px solid #34464a;border-radius:8px;padding:12px}.replay-stats span,.replay-stats strong{display:block}.replay-stats span{font-size:10px;color:#9bb0b3}.replay-stats strong{font-size:17px;color:#e9f2ed;margin-top:6px}
  .replay-history{border-top:1px solid #344850;margin-top:24px;padding-top:20px}.history-list{display:flex;gap:8px;flex-wrap:wrap;margin-top:11px}.history-list button{display:grid;gap:5px;text-align:left;border:1px solid #3b5052;border-radius:8px;background:#1b2a2d;color:#dcebe4;padding:10px 12px;cursor:pointer}.history-list button:hover,.history-list button.selected{border-color:#b7f470}.history-list strong{font-size:11px}.history-list span{font-size:10px;color:#9fb4b4}
  details{font-size:11px;color:#9fb3b7}summary{cursor:pointer;color:#b7f470}details p{margin-top:8px;overflow-wrap:anywhere}
  @media(max-width:1100px){.replay-form{grid-template-columns:repeat(3,minmax(0,1fr))}.replay-stats{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:650px){.replay-form{grid-template-columns:1fr 1fr}.replay-form button{grid-column:1/-1}.replay-stats{grid-template-columns:1fr 1fr}}
</style>
