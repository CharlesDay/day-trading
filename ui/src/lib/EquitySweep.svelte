<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';

  let { values, onUse } = $props();
  let config = $state(null);
  let grid = $state({});
  let runs = $state([]);
  let selected = $state(null);
  let running = $state(false);
  let error = $state('');
  const report = $derived(selected?.result);
  const count = $derived.by(() => {
    let total = 0;
    for (let short = Number(grid.shortMin); short <= Number(grid.shortMax); short += Number(grid.shortStep)) {
      for (let long = Number(grid.longMin); long <= Number(grid.longMax); long += Number(grid.longStep)) {
        if (short < long) total++;
        if (total > 5000) return total;
      }
    }
    return total;
  });
  const percent = value => value == null ? '—' : `${value >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;
  const date = value => value ? value.slice(0, 10) : '—';

  onMount(async () => {
    try {
      config = (await api('/strategy/equity/sweep/config')).sweep;
      grid = { ...config.defaults };
      await refresh();
    } catch (e) { error = e.message; }
  });
  async function refresh() {
    try { runs = (await api('/strategy/equity/sweeps?limit=20')).runs; }
    catch (e) { error = e.message; }
  }
  async function open(id) {
    error = '';
    try { selected = (await api(`/strategy/equity/sweeps/${id}`)).run; }
    catch (e) { error = e.message; }
  }
  async function search() {
    if (running) return;
    running = true; error = '';
    try {
      selected = (await api('/strategy/equity/sweep', { values: { ...values, strategy: 'sma-cross' }, grid })).result;
      runs = [selected, ...runs.filter(item => item.id !== selected.id)].slice(0, 20);
    } catch (e) { error = e.message; }
    finally { running = false; }
  }
  function nearExample() {
    grid = { ...grid, shortMin: 15, shortMax: 25, shortStep: 1, longMin: 26, longMax: 50, longStep: 1 };
  }
</script>

<section class="sweep-lab">
  <div class="sweep-heading"><div><div class="eyebrow">PARAMETER EXPLORER</div><h2>Search moving-average combinations</h2><p>Use the ticker, dates, feed, cash, and costs from the simulation setup above. Compare an earlier training period with later unseen dates.</p></div><span class="badge green">RESEARCH ONLY</span></div>
  {#if error}<div class="banner error" role="alert"><p>{error}</p></div>{/if}
  {#if config}
    <div class="sweep-layout">
      <form class="panel sweep-form" onsubmit={event => { event.preventDefault(); search(); }}>
        <div class="panel-heading"><div><h3>{(values.symbol || 'Ticker').toUpperCase()} · {values.from || 'start'} to {values.to || 'end'}</h3><p class="caption mt-1">Search ranges are inclusive. A step of 1 includes every day count in the range.</p></div><button type="button" class="text-button" onclick={nearExample}>Near 20/31</button></div>
        <div class="range-head">Short average · trading days <HelpTip text="The fast average. For example, short 20 uses the last 20 completed daily closes. Search each count from minimum to maximum by the chosen step."/></div>
        <div class="range-grid"><div><label for="sweep-short-min">Minimum</label><input id="sweep-short-min" type="number" min="2" max="100" step="1" bind:value={grid.shortMin}/></div><div><label for="sweep-short-max">Maximum</label><input id="sweep-short-max" type="number" min="2" max="100" step="1" bind:value={grid.shortMax}/></div><div><label for="sweep-short-step">Step</label><input id="sweep-short-step" type="number" min="1" max="25" step="1" bind:value={grid.shortStep}/></div></div>
        <div class="range-head mt-5">Long average · trading days <HelpTip text="The slow average. For example, long 31 uses the last 31 completed daily closes. Each combination requires short to be below long."/></div>
        <div class="range-grid"><div><label for="sweep-long-min">Minimum</label><input id="sweep-long-min" type="number" min="3" max="250" step="1" bind:value={grid.longMin}/></div><div><label for="sweep-long-max">Maximum</label><input id="sweep-long-max" type="number" min="3" max="250" step="1" bind:value={grid.longMax}/></div><div><label for="sweep-long-step">Step</label><input id="sweep-long-step" type="number" min="1" max="50" step="1" bind:value={grid.longStep}/></div></div>
        <div class="range-grid mt-5"><div><div class="field-title"><label for="sweep-training">Earlier period · %</label><HelpTip text="The first portion of historical bars is used to rank the combinations. The remaining later bars show how the ten training leaders did afterward."/></div><input id="sweep-training" type="number" min="50" max="85" step="1" bind:value={grid.trainPct}/></div><div><div class="field-title"><label for="sweep-trades">Minimum completed trades</label><HelpTip text="Exclude combinations with fewer completed buy-and-sell cycles in the earlier period. Zero allows open-position returns to rank."/></div><input id="sweep-trades" type="number" min="0" max="20" step="1" bind:value={grid.minTrades}/></div></div>
        <div class="sweep-count" class:invalid={count < 1 || count > 500}><strong>{count}</strong> valid combinations · maximum 500</div>
        <button class="button primary full mt-4" type="submit" disabled={running || count < 1 || count > 500}>{running ? 'Testing combinations…' : `Search ${count} combinations`}</button>
        <p class="caption mt-3">Only the earlier-period return determines rank. Repeatedly tuning after seeing later results can still overfit.</p>
      </form>
      <div class="sweep-output">
        {#if selected && report}
          <section class="panel"><div class="panel-heading"><div><h3>{selected.parameters.symbol} search results</h3><p class="caption mt-1">{date(report.training.first)} to {date(report.training.last)} ranked · {date(report.later.first)} to {date(report.later.last)} checked later</p></div><span class="badge green">SAVED</span></div>
            <div class="sweep-metrics"><div><span>Combinations tested</span><strong>{report.candidatesTested}</strong></div><div><span>Met trade minimum</span><strong>{report.candidatesMeetingTradeMinimum}</strong></div><div><span>Buy &amp; hold · earlier</span><strong>{percent(report.benchmark.trainingReturnPct)}</strong></div><div><span>Buy &amp; hold · later</span><strong>{percent(report.benchmark.later.returnPct)}</strong></div></div>
            {#if report.top.length}
              <div class="table-wrap sweep-table mt-4"><table><thead><tr><th>Rank</th><th>Short / long</th><th>Earlier return</th><th>Later return</th><th>Earlier trades</th><th>Earlier drawdown</th><th></th></tr></thead><tbody>{#each report.top as row}<tr><td>{row.rank}</td><td><strong>{row.shortWindow} / {row.longWindow}</strong></td><td class:positive={row.training.returnPct >= 0} class:negative={row.training.returnPct < 0}>{percent(row.training.returnPct)}</td><td class:positive={row.later.returnPct >= 0} class:negative={row.later.returnPct < 0}>{percent(row.later.returnPct)}</td><td>{row.training.completedTrades}{row.training.openShares ? ' + open' : ''}</td><td>{row.training.maxDrawdownPct.toFixed(2)}%</td><td><button type="button" class="text-button" onclick={() => onUse({ ...selected.parameters, shortWindow: row.shortWindow, longWindow: row.longWindow })}>Use</button></td></tr>{/each}</tbody></table></div>
              <p class="caption mt-3">“Use” copies the ticker, dates, costs, and periods into the single-run form above so you can inspect its full trade ledger. It does not submit an order.</p>
            {:else}<p class="caption mt-4">No combination met the trade minimum. Lower the minimum or extend the date range.</p>{/if}
          </section>
          <section class="panel mt-4"><h3>How to read this</h3><p class="caption mt-2">{report.methodology}</p><p class="caption mt-2">Alpaca {selected.dataset.feed.toUpperCase()} · {selected.dataset.adjustment} adjustment · {selected.dataset.bars} bars · SHA-256 {selected.dataset.sha256}</p></section>
        {:else}<section class="panel sweep-empty"><h3>Find a range worth investigating</h3><p>Try broad steps first, then a narrower range around any interesting result. A high training return is a starting point, not evidence that the parameters will work later.</p></section>{/if}
      </div>
    </div>
    <section class="panel mt-5"><div class="panel-heading"><div><h3>Saved parameter searches</h3><p class="caption mt-1">Reopen the exact ticker, dates, grid, and ranked results.</p></div><button class="text-button" onclick={refresh}>Refresh</button></div>{#if runs.length}<div class="sweep-runs">{#each runs as item}<button class:active={selected?.id === item.id} onclick={() => open(item.id)}><strong>{item.parameters.symbol}</strong><span>{date(item.dataset.first)} – {date(item.dataset.last)} · {item.result.candidatesTested} combinations</span><em>{item.result.top?.length ? `${item.result.top[0].shortWindow}/${item.result.top[0].longWindow} · ${percent(item.result.top[0].training.returnPct)} earlier` : 'No eligible result'}</em></button>{/each}</div>{:else}<p class="caption mt-3">No saved searches yet.</p>{/if}</section>
  {:else if !error}<section class="panel">Loading parameter search settings…</section>{/if}
</section>

<style>
  .sweep-lab{margin-top:30px}.sweep-heading{display:flex;justify-content:space-between;align-items:start;gap:18px;margin-bottom:18px}.sweep-heading h2{font-size:22px;margin:3px 0 6px}.sweep-heading p,.sweep-empty p{color:#a9bbc0;line-height:1.5}.sweep-layout{display:grid;grid-template-columns:minmax(310px,.92fr) minmax(0,1.4fr);gap:18px}.sweep-form,.sweep-output{min-width:0}.range-head{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;color:#dbe7e5}.range-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:10px}.range-grid label{font-size:11px;color:#98acb2}.range-grid input{display:block;width:100%;margin-top:6px}.range-grid.mt-5{grid-template-columns:repeat(2,minmax(0,1fr))}.sweep-count{margin-top:19px;padding:10px 12px;border-radius:8px;background:#20332c;color:#c7dfbb;font-size:12px}.sweep-count.invalid{background:#422a2c;color:#ffaaaa}.sweep-count strong{font-size:15px}.sweep-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.sweep-metrics div{padding:12px;background:#17262b;border:1px solid #34454b;border-radius:9px}.sweep-metrics span{display:block;font-size:11px;color:#9aafb5}.sweep-metrics strong{display:block;margin-top:5px;font-size:17px}.sweep-table table{min-width:720px}.sweep-table td,.sweep-table th{white-space:nowrap;padding:11px 9px}.sweep-empty{min-height:220px;display:flex;flex-direction:column;justify-content:center}.sweep-empty h3{margin-bottom:8px}.sweep-runs{display:grid;gap:8px;margin-top:16px}.sweep-runs button{display:flex;align-items:center;gap:12px;width:100%;padding:11px 13px;text-align:left;background:#17262b;border:1px solid #34454b;border-radius:9px;color:#e6f0ee}.sweep-runs button:hover,.sweep-runs button.active{border-color:#b7f470}.sweep-runs span{flex:1;color:#a9bbc0}.sweep-runs em{font-style:normal;font-size:12px}.positive{color:#b7f470}.negative{color:#ff9c9c}@media(max-width:1050px){.sweep-layout{grid-template-columns:1fr}}@media(max-width:620px){.sweep-runs button{flex-wrap:wrap}.sweep-runs span{flex-basis:100%;order:3}}
</style>
