<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import { money, signedMoney } from './format.js';
  import HelpTip from './HelpTip.svelte';
  import EquitySweep from './EquitySweep.svelte';

  let config = $state(null);
  let form = $state({});
  let runs = $state([]);
  let selected = $state(null);
  let loading = $state(false);
  let running = $state(false);
  let error = $state('');
  const result = $derived(selected?.result);
  const curve = $derived(result?.curve ?? []);
  const chart = $derived.by(() => {
    if (curve.length < 2) return '';
    const values = curve.map(point => point.equity);
    const low = Math.min(...values), high = Math.max(...values), span = Math.max(high - low, 1);
    return values.map((value, index) => `${(index / (values.length - 1) * 600).toFixed(1)},${(140 - (value - low) / span * 120).toFixed(1)}`).join(' ');
  });
  const pct = value => value == null ? '—' : `${value >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;
  const date = value => value ? value.slice(0, 10) : '—';

  onMount(load);
  async function load() {
    loading = true; error = '';
    try {
      config = (await api('/strategy/equity/config')).backtest;
      form = { ...config.defaults };
      await refreshHistory();
    } catch (e) { error = e.message; }
    finally { loading = false; }
  }
  async function refreshHistory() {
    try { runs = (await api('/strategy/equity/backtests?limit=50')).runs; }
    catch (e) { error = e.message; }
  }
  async function openRun(id) {
    error = '';
    try { selected = (await api(`/strategy/equity/backtests/${id}`)).run; }
    catch (e) { error = e.message; }
  }
  async function run() {
    if (running) return;
    running = true; error = '';
    try {
      selected = (await api('/strategy/equity/backtest', form)).result;
      runs = [selected, ...runs.filter(item => item.id !== selected.id)].slice(0, 50);
    } catch (e) { error = e.message; }
    finally { running = false; }
  }
</script>

<section class="equity-lab">
  <div class="lab-title"><div><div class="eyebrow">HISTORICAL EQUITIES</div><h2>Stock &amp; ETF backtesting</h2><p>Test a daily strategy on SPY, QQQ, or a U.S. ticker. SPY is an S&amp;P 500 ETF proxy.</p></div><span class="badge green">RESEARCH ONLY</span></div>
  {#if error}<div class="banner error" role="alert"><p>{error}</p></div>{/if}
  {#if loading}<div class="panel lab-loading">Loading historical research settings…</div>
  {:else if config}
    <div class="lab-layout">
      <form class="panel lab-form" onsubmit={event => { event.preventDefault(); run(); }}>
        <h3>Simulation setup</h3>
        <div class="lab-grid">
          <div class="strategy-field"><div class="field-title"><label for="eq-symbol">Ticker</label><HelpTip text="One U.S. stock or ETF at a time. Use SPY to approximate the S&P 500 index through a tradable ETF."/></div><input id="eq-symbol" required maxlength="10" placeholder="SPY" bind:value={form.symbol}/></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-strategy">Strategy</label><HelpTip text="Moving-average crossover buys when the short daily average crosses above the long average and sells on the reverse cross. Buy and hold buys after the first completed day."/></div><select id="eq-strategy" bind:value={form.strategy}><option value="sma-cross">Moving-average crossover</option><option value="buy-and-hold">Buy and hold</option></select></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-from">From</label><HelpTip text="Start of the requested historical daily-bar period. Use at least 60 days."/></div><input id="eq-from" type="date" required bind:value={form.from}/></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-to">Through</label><HelpTip text="Last requested completed date. The simulator never uses today's unfinished bar."/></div><input id="eq-to" type="date" required bind:value={form.to}/></div>
          {#if form.strategy === 'sma-cross'}
            <div class="strategy-field"><div class="field-title"><label for="eq-short">Short average · trading days</label><HelpTip text="Number of completed daily closes in the fast simple moving average. Must be smaller than the long period."/></div><input id="eq-short" type="number" min="2" max="250" step="1" bind:value={form.shortWindow}/></div>
            <div class="strategy-field"><div class="field-title"><label for="eq-long">Long average · trading days</label><HelpTip text="Number of completed daily closes in the slow simple moving average. Signals are filled at the following day's open."/></div><input id="eq-long" type="number" min="3" max="500" step="1" bind:value={form.longWindow}/></div>
          {/if}
          <div class="strategy-field"><div class="field-title"><label for="eq-cash">Starting cash · $</label><HelpTip text="Hypothetical starting balance. No margin, leverage, or short positions are modeled."/></div><input id="eq-cash" type="number" min="100" step="100" bind:value={form.startingCash}/></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-allocation">Cash per entry · %</label><HelpTip text="Maximum share purchase budget as a percent of cash available at each entry. Whole shares only."/></div><input id="eq-allocation" type="number" min="1" max="100" step="1" bind:value={form.allocationPct}/></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-feed">Historical feed</label><HelpTip text="IEX covers one exchange and can differ from consolidated market prices. SIP covers the consolidated tape and may require an Alpaca data subscription."/></div><select id="eq-feed" bind:value={form.feed}><option value="iex">IEX</option><option value="sip">SIP</option></select></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-adjustment">Price adjustment</label><HelpTip text="Split adjusts historical bars for stock splits. All also adjusts for dividends and spin-offs. Raw uses original reported prices."/></div><select id="eq-adjustment" bind:value={form.adjustment}><option value="split">Splits</option><option value="all">All corporate actions</option><option value="raw">Raw</option></select></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-slippage">Slippage · basis points</label><HelpTip text="Adverse fill-price shift on every buy and sell. Five basis points is 0.05%."/></div><input id="eq-slippage" type="number" min="0" max="100" step="0.1" bind:value={form.slippageBps}/></div>
          <div class="strategy-field"><div class="field-title"><label for="eq-fee">Fee per order · $</label><HelpTip text="Fixed simulated cost on each entry or exit fill."/></div><input id="eq-fee" type="number" min="0" max="100" step="0.01" bind:value={form.feePerOrder}/></div>
        </div>
        {#if form.strategy === 'sma-cross'}<p class="caption mt-3">20 / 31 means compare the average of the last 20 completed daily closes with the last 31. Buy when the short average crosses above the long; sell when it crosses below.</p>{/if}
        <button class="button primary full mt-5" type="submit" disabled={running}>{running ? 'Running simulation…' : 'Run historical backtest'}</button>
        <p class="caption mt-3">Completed close → next open. These runs never place paper or live orders.</p>
      </form>
      <div class="lab-output">
        {#if selected && result}
          <section class="panel">
            <div class="panel-heading"><div><h3>{selected.parameters.symbol} · {selected.parameters.strategy === 'sma-cross' ? 'Moving-average crossover' : 'Buy and hold'}</h3><p class="caption mt-1">{date(selected.dataset.first)} to {date(selected.dataset.last)} · {selected.dataset.bars} daily bars</p></div><span class="badge green">SAVED</span></div>
            <div class="lab-stats"><div><span>Ending equity</span><strong>{money(result.summary.endingEquity)}</strong></div><div><span>Total return</span><strong class:positive={result.summary.totalReturnPct >= 0} class:negative={result.summary.totalReturnPct < 0}>{pct(result.summary.totalReturnPct)}</strong></div><div><span>Buy &amp; hold return</span><strong>{pct(result.benchmark.totalReturnPct)}</strong></div><div><span>Max drawdown</span><strong>{Number(result.summary.maxDrawdownPct).toFixed(2)}%</strong></div><div><span>Completed trades</span><strong>{result.summary.completedTrades}</strong></div><div><span>Wins / losses</span><strong>{result.summary.wins} / {result.summary.losses}</strong></div></div>
            {#if chart}<div class="lab-chart"><svg viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label="Simulated account equity over the requested history"><polyline points={chart} fill="none" stroke="#b7f470" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg><div><span>{date(curve[0].timestamp)}</span><span>{date(curve.at(-1).timestamp)}</span></div></div>{/if}
            <div class="lab-stats lab-secondary"><div><span>Annualized return</span><strong>{pct(result.summary.annualizedReturnPct)}</strong></div><div><span>Win rate</span><strong>{result.summary.winRatePct == null ? '—' : `${result.summary.winRatePct}%`}</strong></div><div><span>Realized P&amp;L</span><strong>{signedMoney(result.summary.realizedPnl)}</strong></div><div><span>Open shares</span><strong>{result.summary.openShares}</strong></div><div><span>Fees paid</span><strong>{money(result.summary.feesPaid)}</strong></div><div><span>Unfilled final signal</span><strong>{result.summary.unfilledFinalSignal ?? 'None'}</strong></div></div>
          </section>
          <section class="panel mt-4"><h3>Completed trades</h3>{#if result.trades?.length}<div class="table-wrap mt-3"><table><thead><tr><th>Entry</th><th>Exit</th><th>Shares</th><th>Entry price</th><th>Exit price</th><th>Net P&amp;L</th><th>Return</th></tr></thead><tbody>{#each result.trades as trade}<tr><td>{date(trade.entryAt)}</td><td>{date(trade.exitAt)}</td><td>{trade.quantity}</td><td>{money(trade.entryPrice)}</td><td>{money(trade.exitPrice)}</td><td class:positive={trade.pnl >= 0} class:negative={trade.pnl < 0}>{signedMoney(trade.pnl)}</td><td>{pct(trade.returnPct)}</td></tr>{/each}</tbody></table></div>{:else}<p class="caption mt-3">No round trips completed. Any open shares are marked at the final close.</p>{/if}</section>
          <section class="panel mt-4"><h3>Data &amp; assumptions</h3><p class="caption mt-2">Alpaca {selected.dataset.feed.toUpperCase()} daily bars · {selected.dataset.adjustment} adjustment · SHA-256 {selected.dataset.sha256}</p><p class="caption mt-2">{result.methodology}</p></section>
        {:else}<section class="panel lab-empty"><h3>Ready to test an idea</h3><p>Choose a ticker and date range, then compare the moving-average crossover with buy and hold. Saved runs reopen with the full trade ledger.</p></section>{/if}
      </div>
    </div>
    <EquitySweep values={form} onUse={(parameters) => { const { grid, ...runValues } = parameters; form = { ...form, ...runValues, strategy: 'sma-cross' }; selected = null; document.getElementById('eq-symbol')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}/>
    <section class="panel mt-5"><div class="panel-heading"><div><h3>Saved stock &amp; ETF runs</h3><p class="caption mt-1">Each run stores its inputs, data fingerprint, results, and trade ledger.</p></div><button class="text-button" onclick={refreshHistory}>Refresh</button></div>{#if runs.length}<div class="lab-runs">{#each runs as item}<button class:active={selected?.id === item.id} onclick={() => openRun(item.id)}><strong>{item.parameters.symbol}</strong><span>{item.parameters.strategy === 'sma-cross' ? `${item.parameters.shortWindow}/${item.parameters.longWindow} SMA` : 'Buy and hold'} · {date(item.dataset.first)} – {date(item.dataset.last)}</span><em class:positive={item.result.summary.totalReturnPct >= 0} class:negative={item.result.summary.totalReturnPct < 0}>{pct(item.result.summary.totalReturnPct)}</em></button>{/each}</div>{:else}<p class="caption mt-3">No saved stock or ETF backtests yet.</p>{/if}</section>
  {/if}
</section>

<style>
  .equity-lab{margin-bottom:32px}.lab-title{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;margin:8px 0 18px}.lab-title h2{font-size:24px;letter-spacing:-.035em;margin:4px 0}.lab-title p,.lab-empty p{color:#a9bbc0;line-height:1.5}.lab-layout{display:grid;grid-template-columns:minmax(310px,.92fr) minmax(0,1.4fr);gap:18px}.lab-form,.lab-output{min-width:0}.lab-form h3,.lab-output h3{margin:0 0 16px}.lab-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.lab-grid input,.lab-grid select{width:100%}.lab-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:18px}.lab-stats div{padding:12px;border:1px solid #33464b;border-radius:10px;background:#16252a;min-width:0}.lab-stats span{display:block;color:#a9bbc0;font-size:12px}.lab-stats strong{display:block;margin-top:6px;font-size:18px;overflow-wrap:anywhere}.lab-secondary strong{font-size:15px}.lab-chart{margin-top:20px;padding:12px;border:1px solid #33464b;border-radius:10px;background:#16252a}.lab-chart svg{display:block;width:100%;height:160px}.lab-chart div{display:flex;justify-content:space-between;color:#a9bbc0;font-size:12px}.lab-empty{min-height:180px;display:flex;flex-direction:column;justify-content:center}.lab-empty h3{margin-bottom:6px}.lab-runs{display:grid;gap:8px;margin-top:16px}.lab-runs button{display:flex;align-items:center;gap:15px;width:100%;text-align:left;padding:11px 14px;border:1px solid #33464b;border-radius:10px;background:#16252a;color:#e7f0ef;cursor:pointer}.lab-runs button:hover,.lab-runs button.active{border-color:#b7f470}.lab-runs span{color:#a9bbc0;flex:1}.lab-runs em{font-style:normal;font-weight:700}.positive{color:#b7f470}.negative{color:#ff9c9c}.lab-loading{padding:24px}@media(max-width:1050px){.lab-layout{grid-template-columns:1fr}}@media(max-width:620px){.lab-grid,.lab-stats{grid-template-columns:1fr 1fr}.lab-runs button{flex-wrap:wrap}.lab-runs span{flex-basis:100%;order:3}}@media(max-width:390px){.lab-grid,.lab-stats{grid-template-columns:1fr}}
</style>
