<script>
  import HelpTip from './HelpTip.svelte';
  let { quality } = $props();
</script>

{#if quality}
  <div class="quality-panel" class:poor={quality.status === 'poor'} class:caution={quality.status === 'caution'}>
    <div class="quality-head"><div><strong class="inline-heading">Minute-bar coverage<HelpTip text="Compares minute bars with Alpaca's regular-session calendar, including early closes. A missing bar can mean no trade on this feed. Historical signals may change when five-minute candles are incomplete."/></strong><p>{quality.coveragePct}% of expected regular-session minutes · {quality.observedMinutes} / {quality.expectedMinutes}</p></div><span class="quality-badge">{quality.status === 'good' ? 'GOOD COVERAGE' : quality.status === 'caution' ? 'REVIEW GAPS' : 'SPARSE DATA'}</span></div>
    {#if quality.status !== 'good'}<p class="quality-warning">Research results may be sensitive to missing minute bars. Inspect the session details before relying on rankings or modeled returns.</p>{/if}
    <div class="quality-metrics"><span>{quality.missingMinutes} minutes without bars</span><span>{quality.incompleteCandles} incomplete five-minute candles</span><span>{quality.sessionsBelow95Pct} sessions below 95%</span><span>{quality.sessionsWithoutBars} sessions without bars</span></div>
    <details><summary>Session coverage and gaps</summary><p class="quality-note">{quality.note}</p><div class="table-wrap"><table><thead><tr><th>Session</th><th>Hours (ET)</th><th>Coverage</th><th>Missing</th><th>Complete candles</th><th>Longest gap</th></tr></thead><tbody>{#each quality.sessions as session}<tr><td><strong>{session.date}</strong>{session.earlyClose ? ' · early close' : ''}</td><td>{session.open}–{session.close}</td><td class:low={session.coveragePct < 95}>{session.coveragePct}%</td><td>{session.missingMinutes}</td><td>{session.completeCandles} / {session.expectedCandles}</td><td>{session.longestGapMinutes} min</td></tr>{/each}</tbody></table></div></details>
  </div>
{:else}<p class="caption mt-3">Minute-bar coverage was not recorded for this older research run.</p>{/if}

<style>
  .quality-panel{border:1px solid #3e6455;border-left:3px solid #b7f470;background:#1c2d2b;border-radius:9px;padding:15px;margin-top:17px}.quality-panel.caution{border-color:#867341;border-left-color:#e6bc77;background:#2b2b27}.quality-panel.poor{border-color:#955a5c;border-left-color:#ffadb1;background:#302729}.quality-head{display:flex;align-items:start;justify-content:space-between;gap:14px}.quality-head strong{font-size:12px;color:#e8f1ea}.quality-head p{font-size:11px;color:#a9bdba;margin:6px 0 0}.quality-badge{font-size:9px;font-weight:800;letter-spacing:.08em;color:#b7f470;white-space:nowrap}.caution .quality-badge{color:#e6bc77}.poor .quality-badge{color:#ffadb1}.quality-warning{font-size:11px;color:#ffd1c3;line-height:1.5;margin:11px 0}.quality-metrics{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.quality-metrics span{border:1px solid #496058;border-radius:5px;padding:5px 8px;color:#cfdfd8;font-size:10px}details{margin-top:13px;font-size:11px;color:#a8bdbe}summary{cursor:pointer;color:#aedbd0}.quality-note{font-size:10px;line-height:1.55;margin:10px 0}.low{color:#ffadb1;font-weight:700}
  @media(max-width:650px){.quality-head{display:block}.quality-badge{display:inline-block;margin-top:9px}}
</style>
