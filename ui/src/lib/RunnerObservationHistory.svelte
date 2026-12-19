<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import HelpTip from './HelpTip.svelte';
  import { signedMoney } from './format.js';

  let { currentVersion } = $props();
  let versions = $state([]);
  let selected = $state(null);
  let report = $state(null);
  let busy = $state(false);
  let error = $state('');
  const pageSize = 50;
  const shown = value => value ? new Date(value).toLocaleString('en-US', {
    timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }) : '—';
  const pct = value => value == null ? '—' : `${value.toFixed(1)}%`;
  const factor = value => value == null ? '—' : `${value.toFixed(2)}×`;
  let dailyScale = $derived(Math.max(1, ...(report?.daily ?? []).map(day => Math.abs(day.realizedPnl))));

  async function choose(version, offset = 0) {
    if (busy) return;
    busy = true; error = '';
    try {
      const response = await api(`/strategy/runner/observations/${version}?limit=${pageSize}&offset=${offset}`);
      selected = version; report = response.report;
    } catch (cause) { error = cause.message; }
    finally { busy = false; }
  }
  onMount(async () => {
    try {
      versions = (await api('/strategy/runner/observations?limit=30')).versions;
      if (versions.length) await choose(versions.some(item => item.version === currentVersion) ? currentVersion : versions[0].version);
    } catch (cause) { error = cause.message; }
  });
</script>

<section class="observation-history mt-5" aria-label="Runner observation history">
  <div class="panel-heading"><div><h3 class="inline-heading">Observation history<HelpTip text="Saved runner settings versions and virtual outcomes. These are estimates from Observe mode, separate from broker fills. The detailed report uses only closed trades for realized metrics."/></h3><p class="caption mt-1">Compare saved versions and inspect the full virtual trade record.</p></div><span class="badge">RESEARCH</span></div>
  {#if error}<p class="history-error" role="alert">{error}</p>{/if}
  {#if !versions.length}<p class="caption mt-4">No observation versions are available yet.</p>
  {:else}
    <div class="version-list" role="group" aria-label="Saved runner versions">
      {#each versions as item}
        <button type="button" class:selected={selected === item.version} onclick={() => choose(item.version)} disabled={busy}>
          <span class="version-title">Version {item.version}{item.version === currentVersion ? ' · current' : ''}</span>
          <span>{item.values?.symbol ?? 'Settings unavailable'} · {item.state ?? 'legacy'} · {item.completed} closed{item.retired ? ` · ${item.retired} retired` : ''}</span>
          <strong class:positive={item.realizedPnl > 0} class:negative={item.realizedPnl < 0}>{signedMoney(item.realizedPnl)}</strong>
        </button>
      {/each}
    </div>
  {/if}
  {#if report}
    <div class="history-detail">
      <div class="detail-head"><div><h4>Version {report.version} report</h4><p class="caption">{report.values ? `${report.values.symbol} · ${report.values.shortWindow}/${report.values.longWindow} five-minute averages · ${report.state}` : 'Original settings unavailable for this earlier version'} · saved {shown(report.createdAt)}</p></div><a class="download" href={`/api/strategy/runner/observations/${report.version}.csv`}>Download all trades · CSV</a></div>
      <div class="history-metrics">
        <div><span>Closed trades</span><strong>{report.summary.completed}</strong></div>
        <div><span>Realized estimate</span><strong class:positive={report.summary.realizedPnl > 0} class:negative={report.summary.realizedPnl < 0}>{signedMoney(report.summary.realizedPnl)}</strong></div>
        <div><span>Average / trade</span><strong>{report.summary.averagePnl == null ? '—' : signedMoney(report.summary.averagePnl)}</strong></div>
        <div><span>Win rate</span><strong>{pct(report.summary.winRatePct)}</strong></div>
        <div><span>Profit factor</span><strong>{factor(report.summary.profitFactor)}</strong></div>
        <div><span>Max realized drawdown</span><strong>{signedMoney(report.summary.maxDrawdownUsd)}</strong></div>
      </div>
      <p class="caption mt-3">{report.summary.wins} wins · {report.summary.losses} losses · {report.summary.breakeven} flat · {report.summary.spreadPriced}/{report.summary.completed} trades with both quotes. Profit factor is gross winning P&amp;L divided by gross losing P&amp;L; it is blank without a loss. Drawdown uses closed-trade P&amp;L only, excluding the open position.</p>
      <h5>Decision funnel</h5>
      <p class="caption">Each completed five-minute candle can produce one recorded evaluation. A proposal is a rule action, not necessarily a broker order or fill.</p>
      <div class="activity-metrics"><div><strong>{report.activity.evaluations}</strong><span>evaluations</span></div><div><strong>{report.activity.buys}</strong><span>buy proposals</span></div><div><strong>{report.activity.closes}</strong><span>close proposals</span></div><div><strong>{report.activity.holds}</strong><span>holds</span></div><div><strong>{report.activity.errors}</strong><span>errors</span></div><div><strong>{report.activity.paperSignals}</strong><span>paper signals</span></div></div>
      {#if report.activity.reasons.length}<details class="reason-details"><summary>Most common decisions and blockers</summary><div class="reason-list">{#each report.activity.reasons as item}<div><strong>{item.count}×</strong><span>{item.action} · {item.outcome}</span><small>{item.reason}</small></div>{/each}</div></details>{:else}<p class="caption mt-3">No runner candles have been evaluated for this version yet.</p>{/if}
      {#if report.summary.completed > 0}
        <h5>Daily realized estimate</h5>
        <p class="caption">Latest 90 New York close dates. Each bar shows the size of that day's virtual P&amp;L relative to the largest day displayed.</p>
        <div class="daily-list">{#each report.daily as day}<div class="daily-row"><span>{day.day}</span><div class="bar-track"><div class:loss={day.realizedPnl < 0} style:width={`${Math.max(2, Math.abs(day.realizedPnl) / dailyScale * 100)}%`}></div></div><strong class:positive={day.realizedPnl > 0} class:negative={day.realizedPnl < 0}>{signedMoney(day.realizedPnl)}</strong><small>{day.completed} trades</small></div>{/each}</div>
      {:else}<p class="caption mt-4">No closed virtual trades for this version. Observe mode records them only when the signal rules produce a buy and later a close during market hours.</p>{/if}
      <h5>Virtual trades</h5>
      <p class="caption">{report.totalTrades} recorded, including {report.summary.open ? 'one open virtual position' : 'no open virtual position'} and {report.summary.retired} retired. A position is retired without realized P&amp;L when its settings version changes before a close. Bid/ask P&amp;L appears only when both quotes were fresh.</p>
      {#if report.trades.length}
        <div class="table-wrap mt-3"><table><thead><tr><th>Entry</th><th>Exit / retired</th><th>Symbol</th><th>Shares</th><th>Entry price</th><th>Exit price</th><th>Gross P&amp;L</th><th>Bid/ask P&amp;L</th></tr></thead><tbody>{#each report.trades as trade}<tr><td>{shown(trade.entry_at)}</td><td>{shown(trade.exit_at ?? trade.retired_at)}</td><td>{trade.symbol}</td><td>{trade.quantity}</td><td>{trade.entry_price}</td><td>{trade.exit_price ?? '—'}</td><td class:positive={Number(trade.pnl) > 0} class:negative={Number(trade.pnl) < 0}>{trade.retired_at ? 'Retired' : trade.pnl == null ? 'Open' : signedMoney(trade.pnl)}</td><td class:positive={Number(trade.spread_pnl) > 0} class:negative={Number(trade.spread_pnl) < 0}>{trade.spread_pnl == null ? '—' : signedMoney(trade.spread_pnl)}</td></tr>{/each}</tbody></table></div>
        <div class="pager"><button type="button" disabled={busy || report.offset === 0} onclick={() => choose(report.version, Math.max(0, report.offset - pageSize))}>Previous</button><span>{report.offset + 1}–{report.offset + report.trades.length} of {report.totalTrades}</span><button type="button" disabled={busy || report.offset + pageSize >= report.totalTrades} onclick={() => choose(report.version, report.offset + pageSize)}>Next</button></div>
      {/if}
      <p class="caption mt-4">These results use observed trade prices, not actual fills. The bid/ask estimate uses the selected Alpaca feed, which may be IEX only. It excludes slippage, fees and market impact. A small sample or changed settings cannot establish an edge.</p>
    </div>
  {/if}
</section>

<style>
  .observation-history{padding:18px;border:1px solid #40535c;border-radius:10px;background:#1a282b}.observation-history h3{font-size:14px}.observation-history h4{font-size:15px}.observation-history h5{font-size:12px;margin-top:22px;margin-bottom:8px;color:#e6efed}.version-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;margin-top:16px}.version-list button{text-align:left;padding:11px;border:1px solid #3b4d51;border-radius:8px;background:#182428;color:#b7c8c8;cursor:pointer}.version-list button.selected{border-color:#b7f470;background:#253a2d}.version-list button:disabled{cursor:wait}.version-list span,.version-list strong{display:block;font-size:11px}.version-list .version-title{font-size:12px;font-weight:700;color:#e5eeea;margin-bottom:4px}.version-list strong{margin-top:8px;font-size:14px;color:#e8f2ed}.history-detail{border-top:1px solid #35484a;margin-top:20px;padding-top:18px}.detail-head{display:flex;justify-content:space-between;gap:12px;align-items:start}.download{font-size:11px;color:#b7f470;white-space:nowrap}.history-metrics,.activity-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px;margin-top:18px}.history-metrics>div,.activity-metrics>div{padding:11px;border:1px solid #34464a;border-radius:7px}.history-metrics span,.history-metrics strong,.activity-metrics span,.activity-metrics strong{display:block}.history-metrics span,.activity-metrics span{font-size:10px;color:#9bb0b3}.history-metrics strong,.activity-metrics strong{margin-top:5px;font-size:15px;color:#e9f2ed}.activity-metrics strong{margin:0 0 4px}.reason-details{margin-top:14px}.reason-details summary{cursor:pointer;color:#b7f470;font-size:11px}.reason-list{margin-top:8px}.reason-list>div{display:grid;grid-template-columns:40px 125px 1fr;gap:8px;align-items:start;border-top:1px solid #304049;padding:8px 0;font-size:11px}.reason-list small{color:#b7c7c6}.daily-list{max-height:350px;overflow:auto;margin-top:12px}.daily-row{display:grid;grid-template-columns:92px minmax(0,1fr) 85px 64px;gap:9px;align-items:center;border-top:1px solid #304049;padding:7px 0;font-size:11px}.daily-row small{color:#9bb0b3;text-align:right}.bar-track{height:8px;background:#26363a;border-radius:4px}.bar-track>div{height:100%;background:#b7f470;border-radius:4px}.bar-track>div.loss{background:#e99891}.daily-row strong{text-align:right}.history-detail table{width:100%;font-size:11px;margin-top:8px}.history-detail th,.history-detail td{text-align:left;padding:8px;border-bottom:1px solid #304049;white-space:nowrap}.pager{display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:12px;font-size:11px;color:#aebfc1}.pager button{border:1px solid #526467;border-radius:6px;background:#26373a;color:#e6efed;padding:6px 10px;cursor:pointer}.pager button:disabled{opacity:.45;cursor:default}.history-error{color:#ffafb4;font-size:12px;margin-top:12px}.positive{color:#b7f470!important}.negative{color:#f4a7a0!important}@media(max-width:700px){.history-metrics,.activity-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.daily-row{grid-template-columns:80px minmax(0,1fr) 70px}.daily-row small{display:none}.detail-head{display:block}.download{display:inline-block;margin-top:10px}.reason-list>div{grid-template-columns:35px 1fr}.reason-list small{grid-column:2}}
</style>
