<script>
  import HelpTip from './HelpTip.svelte';
  import { help } from './help.js';
  import { money, number } from './format.js';
  let { allocation } = $props();
  const percent = $derived(Math.max(0, Math.min(100, Number(allocation?.utilizationPct ?? 0))));
</script>

<section class="panel mt-6 allocation-panel">
  <div class="panel-heading">
    <div><h2 class="inline-heading">Position ownership &amp; exposure<HelpTip text={help.positionAllocation}/></h2><p class="caption mt-1">Broker holdings matched to the recorded open fill cycle</p></div>
    <span class="badge" class:green={allocation.unresolvedCount === 0} class:amber={allocation.unresolvedCount > 0}>{allocation.unresolvedCount ? `${allocation.unresolvedCount} NEED REVIEW` : allocation.positionCount ? 'INVENTORY MATCHED' : 'NO POSITIONS'}</span>
  </div>
  <div class="allocation-summary">
    <div><span>Held exposure</span><strong>{allocation.heldExposure == null ? 'Incomplete' : money(allocation.heldExposure)}</strong><small>of {money(allocation.limit)} portfolio limit</small></div>
    <div><span>Limit remaining</span><strong>{allocation.remainingBeforeOrders == null ? 'Unknown' : money(allocation.remainingBeforeOrders)}</strong><small>before open buy orders</small></div>
    <div><span>Open positions</span><strong>{allocation.positionCount}</strong><small>{allocation.unresolvedCount} without verified ownership</small></div>
  </div>
  <div class="allocation-track" aria-hidden="true"><span style={`width:${percent}%`}></span></div>
  <p class="caption allocation-scale">{allocation.utilizationPct == null ? `${money(allocation.knownValue)} known market value; at least one position value is unavailable` : `${allocation.utilizationPct}% of held exposure limit used`}</p>

  {#if allocation.bySource.length}
    <h3>Exposure by source</h3>
    <div class="allocation-sources">
      {#each allocation.bySource as group}
        <div><span>{group.source}</span><strong>{group.marketValue == null ? `${money(group.knownValue)} known` : money(group.marketValue)}</strong><small>{group.positions} position{group.positions === 1 ? '' : 's'}</small></div>
      {/each}
    </div>
    <div class="table-wrap mt-5"><table><thead><tr><th>Ticker</th><th>Shares</th><th>Broker value</th><th>Recorded owner</th><th>Inventory</th></tr></thead><tbody>
      {#each allocation.positions as position}
        <tr><td><strong>{position.symbol}</strong></td><td>{number(position.qty)}</td><td>{money(position.marketValue)}</td><td><strong>{position.source}</strong>{#if position.status === 'inventory_mismatch' && position.recordedSource}<small>Recorded: {position.recordedSource}</small>{/if}</td><td><span class="badge" class:green={position.status === 'platform'} class:amber={position.status !== 'platform'}>{position.status === 'inventory_mismatch' ? 'QTY MISMATCH' : position.status === 'unattributed' ? 'NO MATCHING FILLS' : position.status.toUpperCase()}</span>{#if position.status === 'inventory_mismatch'}<small>Recorded {position.journalQty ?? 0} shares</small>{/if}</td></tr>
      {/each}
    </tbody></table></div>
  {:else}<p class="caption allocation-empty">No open positions. Ownership will appear after broker fills are recorded.</p>{/if}
  <p class="panel-footnote" title={allocation.methodology}>Market values come from the broker snapshot. Open buy orders can use more of the limit, so this view is not an order approval. Use Preview risk before submitting a paper order.</p>
</section>

<style>
  .allocation-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:11px;margin-top:20px}
  .allocation-summary>div,.allocation-sources>div{padding:15px;border:1px solid #34464a;border-radius:9px;background:#192a2e;min-width:0}
  .allocation-summary span,.allocation-summary strong,.allocation-summary small,.allocation-sources span,.allocation-sources strong,.allocation-sources small{display:block}
  .allocation-summary span,.allocation-sources span{color:#9fb4b5;font-size:11px;overflow-wrap:anywhere}
  .allocation-summary strong{color:#e5f2eb;font-size:20px;margin-top:6px}
  .allocation-summary small,.allocation-sources small{color:#8fa5a7;font-size:11px;margin-top:5px}
  .allocation-track{height:8px;background:#344148;border-radius:99px;overflow:hidden;margin-top:20px}
  .allocation-track span{display:block;height:100%;border-radius:99px;background:#b7f470}
  .allocation-scale{margin-top:7px}
  h3{font-size:13px;margin:24px 0 11px}
  .allocation-sources{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
  .allocation-sources strong{color:#e5f2eb;font-size:17px;margin-top:6px}
  .allocation-empty{padding:30px 0;text-align:center}
  @media(max-width:700px){.allocation-summary{grid-template-columns:1fr}}
</style>
