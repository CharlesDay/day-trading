<script>
  import { money, shortTime } from './format.js';
  import HelpTip from './HelpTip.svelte';
  import { help } from './help.js';
  let { history = [] } = $props();
  let hours = $state(24);
  const points = $derived(history.filter(p => Date.parse(p.timestamp) >= Date.now() - hours * 3600000 && Number.isFinite(Number(p.equity))));
  const min = $derived(points.length ? Math.min(...points.map(p => Number(p.equity))) : 0);
  const max = $derived(points.length ? Math.max(...points.map(p => Number(p.equity))) : 0);
  const padding = $derived(Math.max((max - min) * 0.2, max * 0.0001, 1));
  const low = $derived(min - padding); const high = $derived(max + padding);
  const start = $derived(points.length ? Date.parse(points[0].timestamp) : 0);
  const span = $derived(points.length > 1 ? Date.parse(points.at(-1).timestamp) - start : 1);
  const coords = $derived(points.map(p => [28 + (Date.parse(p.timestamp) - start) / Math.max(1, span) * 688, 190 - (Number(p.equity) - low) / (high - low) * 160]));
  const line = $derived(coords.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' '));
</script>
<div class="flex items-center justify-between gap-4 mb-5">
  <div><h2 class="inline-heading">Account equity<HelpTip text={help.chartRange}/></h2><p class="caption mt-1">Recorded snapshots · includes cash and unrealized P&amp;L</p></div>
  <div class="segmented" aria-label="Chart time range">{#each [1, 6, 24] as h}<button class:chosen={hours === h} onclick={() => hours = h}>{h === 24 ? '24H' : `${h}H`}</button>{/each}</div>
</div>
{#if points.length}
  <div class="equity-chart">
    <div class="chart-labels"><span>{money(high, 0)}</span><span>{money((high + low) / 2, 0)}</span><span>{money(low, 0)}</span></div>
    <svg viewBox="0 0 744 220" role="img" aria-label={`Account equity across ${points.length} recorded snapshots. Latest ${money(points.at(-1).equity)}`}>
      <defs><linearGradient id="equity-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#b7f470" stop-opacity=".17"/><stop offset="100%" stop-color="#b7f470" stop-opacity="0"/></linearGradient></defs>
      {#each [30, 110, 190] as y}<line x1="28" y1={y} x2="716" y2={y} stroke="#28313a" stroke-dasharray="3 6"/>{/each}
      {#if points.length > 1}<path d={`${line} L716,205 L28,205 Z`} fill="url(#equity-fill)"/><path d={line} fill="none" stroke="#b7f470" stroke-width="2.3" vector-effect="non-scaling-stroke"/>{/if}
      <circle cx={coords.at(-1)[0]} cy={coords.at(-1)[1]} r="4" fill="#b7f470"/>
    </svg>
    <div class="chart-times"><span>{shortTime(points[0].timestamp)}</span><span>{shortTime(points.at(-1).timestamp)} CT</span></div>
  </div>
  <div class="chart-footer"><span><i class="legend-line"></i> Account equity</span><span>{points.length} snapshots · {min === max ? 'No equity change in this window' : 'Actual recorded values'}</span></div>
{:else}
  <div class="empty-chart"><span class="chart-empty-mark">∿</span><strong>No equity history yet</strong><p>Snapshots appear after the first successful account sync.</p></div>
{/if}
