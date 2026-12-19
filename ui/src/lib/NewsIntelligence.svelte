<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';

  let ticker = $state('SPY');
  let rows = $state([]);
  let agent = $state(null);
  let acceptance = $state(null);
  let scorecard = $state(null);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let message = $state('');

  function when(value) {
    return value ? new Date(value).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  }
  function articleUrl(row, id) { return row.evidence.stories?.find(story => String(story.id) === id)?.url; }
  async function refresh() {
    loading = true;
    try {
      const result = await api('/news/assessments?limit=30');
      rows = result.assessments;
      agent = result.agent;
      acceptance = result.acceptance;
      scorecard = result.scorecard;
      error = '';
    } catch (e) { error = e.message; }
    finally { loading = false; }
  }
  async function assess(event) {
    event.preventDefault();
    const symbol = ticker.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol)) { error = 'Enter a valid stock or ETF ticker.'; return; }
    busy = true; error = ''; message = '';
    try {
      const result = await api('/news/assessments', { symbol });
      rows = [result.result, ...rows.filter(row => row.id !== result.result.id)].slice(0, 30);
      message = `${symbol} assessment saved. No order was placed.`;
      ticker = symbol;
      await refresh();
    } catch (e) { error = e.message; }
    finally { busy = false; }
  }
  async function review(row, decision) {
    busy = true; error = ''; message = '';
    try {
      const result = await api(`/news/assessments/${row.id}/review`, { decision });
      rows = rows.map(item => item.id === row.id ? result.result : item);
      message = `Proposal ${decision}. No order was placed.`;
    } catch (e) { error = e.message; }
    finally { busy = false; }
  }
  async function analyze(row) {
    busy = true; error = ''; message = '';
    try {
      const result = await api(`/news/assessments/${row.id}/analyze`, {});
      rows = rows.map(item => item.id === row.id ? result.result : item);
      message = `${row.symbol} AI research saved. No order was placed.`;
    } catch (e) { error = e.message; }
    finally { busy = false; }
  }
  async function paperAction(row, action) {
    busy = true; error = ''; message = '';
    try {
      const result = await api(`/news/assessments/${row.id}/${action}`, {});
      rows = rows.map(item => item.id === row.id ? result.result : item);
      message = action === 'submit' ? `Paper buy request: ${result.result.execution?.status ?? 'submitted'}. Check Orders for the broker result.`
        : `Paper close request: ${result.result.execution?.closeStatus ?? 'submitted'}. Check Orders for the broker result.`;
    } catch (e) { error = e.message; }
    finally { busy = false; }
  }
  onMount(() => {
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  });
</script>

<section class="panel intelligence">
  <div class="intelligence-head">
    <div>
      <div class="eyebrow">OBSERVATION AGENT <span class="dot"></span> {agent?.observing ? 'RUNNING' : 'ON DEMAND'}</div>
      <h2>News + trend assessments</h2>
      <p class="caption">Checks timestamped Alpaca headlines against completed daily bars. Watches {agent?.symbols?.join(', ') || 'configured symbols'} every 2 hours{agent?.eventDriven ? ' and reassesses when a new headline arrives' : ''}.</p>
      {#if agent?.lastNewsEventAt}<p class="caption">Last headline-triggered assessment: {when(agent.lastNewsEventAt)}.</p>{/if}
      {#if agent?.lastNewsEventError}<p class="notice error">Headline assessment retrying: {agent.lastNewsEventError}</p>{/if}
      <p class="caption">AI research: {agent?.aiResearchAvailable ? `available on demand with ${agent.aiModel}` : 'add OPENAI_API_KEY to .env and restart to enable'}. Clicking Analyze sends saved headlines and trend metrics to OpenAI and may incur API charges. It cannot change rule verdicts or place orders.</p>
      <p class="caption">A 1 day outcome uses the next trading day's close after the assessment. The worker checks hourly and retries each pending assessment at most once every 6 hours. Weekends and market holidays do not count.</p>
    </div>
    <div class="stats">
      <div><strong>{scorecard?.total ?? '—'}</strong><span>Saved</span></div>
      <div><strong>{scorecard?.horizons?.['1d']?.accuracyPct != null ? `${scorecard.horizons['1d'].accuracyPct}%` : '—'}</strong><span>1 day direction</span></div>
    </div>
  </div>
  {#if scorecard}
    <div class="scorecard" aria-label="Assessment outcome scorecard">
      {#each ['1d', '5d'] as horizon}
        {@const outcome = scorecard.horizons[horizon]}
        <div class="scorecard-metric">
          <span class="eyebrow">{horizon === '1d' ? 'NEXT TRADING DAY' : 'FIVE TRADING DAYS'}</span>
          <strong>{outcome.accuracyPct == null ? (outcome.directional ? 'Awaiting outcomes' : 'No directional calls') : `${outcome.accuracyPct}% held up`}</strong>
          <span>{outcome.correct} correct · {outcome.incorrect} incorrect · {outcome.pending} pending</span>
        </div>
      {/each}
      <div class="scorecard-metric">
        <span class="eyebrow">VERDICTS</span>
        <strong>{scorecard.verdicts.bullish} bullish · {scorecard.verdicts.bearish} bearish</strong>
        <span>{scorecard.verdicts.mixed} mixed · {scorecard.verdicts.insufficient} insufficient</span>
      </div>
    </div>
    <p class="caption scorecard-note" title={scorecard.methodology}>Direction score uses all saved assessments in this account mode. Only bullish and bearish calls count; pending, mixed and insufficient calls are excluded from accuracy. This is not trading P&amp;L.</p>
  {/if}
  <form class="assess-form" onsubmit={assess}>
    <label for="assess-ticker">Assess a ticker</label>
    <input id="assess-ticker" maxlength="10" bind:value={ticker} placeholder="SPY" />
    <button class="button secondary" type="submit" disabled={busy}>{busy ? 'Checking…' : 'Save assessment'}</button>
    <button class="button secondary" type="button" onclick={refresh} disabled={loading} aria-label="Refresh assessments">Refresh</button>
  </form>
  <p class="caption guardrail">Assessments are read only. Paper proposals are capped at two active tickers and $1,000 each. Review approval never places an order.</p>
  <p class="caption gate-status">{#if !acceptance?.verified}Paper order path locked: {acceptance?.reason ?? 'checking acceptance status'}.{:else if agent?.execution === 'disabled'}Paper buy/close acceptance passed. Enable NEWS_PAPER_EXECUTION_ENABLED in .env and restart before submitting reviewed proposals.{:else}Paper order path available for reviewed proposals; each buy and close needs a separate click and passes the risk engine.{/if}</p>
  {#if error}<p class="notice error" role="alert">{error}</p>{/if}
  {#if message}<p class="notice success" role="status">{message}</p>{/if}
  {#if rows.length}
    <div class="assessment-list">
      {#each rows as row (row.id)}
        <article class="assessment">
          <div class="assessment-top">
            <div><strong class="ticker">{row.symbol}</strong><span class="verdict" class:bullish={row.assessment.verdict === 'bullish'} class:bearish={row.assessment.verdict === 'bearish'}>{row.assessment.verdict}</span><span class="date">{when(row.assessedAt)}</span></div>
            <div class="outcome">{#if row.outcomes?.['1d']}1 day <b class:up={row.outcomes['1d'].returnPct >= 0} class:down={row.outcomes['1d'].returnPct < 0}>{row.outcomes['1d'].returnPct >= 0 ? '+' : ''}{row.outcomes['1d'].returnPct.toFixed(2)}%</b>{:else}1 day: waiting for next trading day close{/if}</div>
          </div>
          <p class="reason">{row.assessment.reason}</p>
          {#if row.assessment.proposalGate}<p class="gate">No proposal: {row.assessment.proposalGate}</p>{/if}
          <div class="metrics"><span>Price <b>${row.price.toFixed(2)}</b></span><span>20 day <b>{row.evidence.sma20?.toFixed(2) ?? '—'}</b></span><span>50 day <b>{row.evidence.sma50?.toFixed(2) ?? '—'}</b></span><span>5 day <b>{row.evidence.fiveDayChangePct?.toFixed(2) ?? '—'}%</b></span><span>Headlines <b>{row.evidence.positiveHeadlines} + / {row.evidence.negativeHeadlines} −</b></span></div>
          {#if row.aiAnalysis}
            <div class="ai-card">
              <div class="ai-card-head"><strong>AI research · {row.aiAnalysis.sentiment}</strong><span>{row.aiAnalysis.model} · {when(row.aiAnalyzedAt)}</span></div>
              <p>{row.aiAnalysis.summary}</p>
              {#if row.aiAnalysis.events.length}<ul>{#each row.aiAnalysis.events as event}<li><strong>{event.materiality}</strong> · {event.summary}<small>{#each event.articleIds as id}{#if articleUrl(row, id)}<a href={articleUrl(row, id)} target="_blank" rel="noopener noreferrer">Article {id}</a>{:else}Article {id}{/if} {/each}</small></li>{/each}</ul>{/if}
              {#if row.aiAnalysis.uncertainties.length}<p class="ai-uncertainty">Uncertain: {row.aiAnalysis.uncertainties.join(' · ')}</p>{/if}
              <small>AI-generated research. Verify claims in the linked articles. The rule verdict and paper proposal above are unchanged.</small>
            </div>
          {:else if agent?.aiResearchAvailable && row.evidence.stories?.length}
            <button class="button secondary ai-button" type="button" onclick={() => analyze(row)} disabled={busy}>Analyze saved evidence with AI</button>
          {/if}
          {#if row.proposal}
            <div class="proposal"><span>Paper proposal: buy {row.proposal.qty} share{row.proposal.qty === 1 ? '' : 's'} · est. ${row.proposal.estimatedValue.toFixed(2)} · {row.reviewStatus}</span>
              {#if row.reviewStatus === 'unreviewed' && new Date(row.proposal.expiresAt).getTime() > Date.now()}
                <div><button onclick={() => review(row, 'approved')} disabled={busy}>Approve review</button><button onclick={() => review(row, 'rejected')} disabled={busy}>Reject</button></div>
              {:else if row.reviewStatus === 'unreviewed'}<em>Expired</em>{/if}
              {#if row.reviewStatus === 'approved' && !row.execution && new Date(row.proposal.expiresAt).getTime() > Date.now() && acceptance?.verified && agent?.execution === 'gated'}
                <div><button onclick={() => paperAction(row, 'submit')} disabled={busy}>Submit paper buy</button></div>
              {/if}
              {#if row.execution?.signalId}<span>Buy request: {row.execution.status}{#if row.execution.closeSignalId} · Close request: {row.execution.closeStatus}{/if}</span>{/if}
              {#if row.execution?.signalId && (!row.execution?.closeSignalId || ['risk_rejected', 'held', 'error'].includes(row.execution?.closeStatus)) && !['risk_rejected', 'held', 'not_submitted'].includes(row.execution.status)}
                <div><button onclick={() => paperAction(row, 'close')} disabled={busy}>Close paper position</button></div>
              {/if}
            </div>
          {/if}
          <details><summary>Evidence and timestamps</summary>
            <div class="evidence-meta">Model {row.version} · Alpaca {row.evidence.feed?.toUpperCase()} · price at {when(row.evidence.priceAt)} · last completed bar {when(row.evidence.lastCompletedBarAt)} · {row.evidence.completedBars} completed bars</div>
            {#if row.evidence.stories?.length}<ul>{#each row.evidence.stories as story}<li><span class:up={story.tone === 'positive'} class:down={story.tone === 'negative'}>{story.tone}</span> · {when(story.createdAt)} · {#if story.url}<a href={story.url} target="_blank" rel="noopener noreferrer">{story.headline}</a>{:else}{story.headline}{/if}</li>{/each}</ul>{:else}<p>No relevant recent headlines were available.</p>{/if}
            {#if row.outcomes?.['5d']}<p>5 trading day return: {row.outcomes['5d'].returnPct.toFixed(2)}% · close {when(row.outcomes['5d'].barAt)}</p>{/if}
          </details>
        </article>
      {/each}
    </div>
  {:else if !loading}<div class="empty-state compact"><h3>No assessments yet</h3><p>Run one above, or let the observer scan your configured symbols.</p></div>{/if}
</section>

<style>
  .intelligence{margin-bottom:18px}.intelligence-head{display:flex;justify-content:space-between;gap:22px;align-items:start}.eyebrow{font-size:10px;letter-spacing:.14em;font-weight:800;color:#7bc3ba;margin-bottom:8px}.dot{display:inline-block;width:6px;height:6px;background:#71d4a3;border-radius:50%;margin:0 3px 1px 8px}.intelligence h2{font-size:21px;margin:0 0 7px}.stats{display:flex;gap:10px}.stats div{min-width:90px;padding:12px 15px;border:1px solid #344952;border-radius:10px;background:#182932;text-align:center}.stats strong{display:block;font-size:19px;color:#e9f5f0}.stats span{font-size:10px;color:#93a9b0}.assess-form{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin-top:22px}.assess-form label{font-size:11px;color:#abc1c6}.assess-form input{width:95px;border:1px solid #40515a;border-radius:6px;background:#142028;color:#e8f0ef;padding:9px}.guardrail{margin:12px 0 0;color:#aabdc2}.notice{font-size:12px;margin:12px 0}.notice.error{color:#ffadb1}.notice.success{color:#7bdbaa}.assessment-list{margin-top:18px}.assessment{border-top:1px solid #344650;padding:17px 0}.assessment-top{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}.assessment-top>div{display:flex;gap:10px;align-items:center}.ticker{font-size:15px;color:#ecf5f2}.verdict{font-size:10px;text-transform:uppercase;letter-spacing:.06em;border-radius:999px;padding:4px 8px;background:#35444b;color:#b5c9ca}.verdict.bullish{background:#1d473b;color:#86e3b6}.verdict.bearish{background:#4c3037;color:#ffadb1}.date,.outcome{font-size:11px;color:#92a8af}.outcome b{margin-left:4px}.up{color:#78dca9}.down{color:#f59a9d}.reason{font-size:12px;color:#bdced0;margin:9px 0}.gate{font-size:11px;color:#d9b987;margin:6px 0}.metrics{display:flex;flex-wrap:wrap;gap:5px 17px;font-size:11px;color:#8fa5ad}.metrics b{font-weight:600;color:#d6e4e3}.proposal{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;padding:10px 12px;border:1px solid #4b684f;border-radius:8px;background:#1d322d;color:#d7e7dc;font-size:11px}.proposal div{display:flex;gap:6px}.proposal button{border:1px solid #6b8a71;background:#294839;color:#e7f6e9;border-radius:5px;padding:5px 8px;cursor:pointer}.proposal button:disabled{opacity:.5;cursor:default}.proposal em{color:#adbfba}details{margin-top:12px;font-size:11px;color:#9cb2b8}summary{cursor:pointer;color:#9bd4cf}.evidence-meta{margin:10px 0}ul{margin:8px 0 0;padding-left:18px}li{margin-bottom:8px;line-height:1.45}li a{color:#d4eeeb}details p{margin:9px 0}@media(max-width:700px){.intelligence-head{display:block}.stats{margin-top:15px}.stats div{flex:1}}
  .ai-button{margin-top:12px}
  .ai-card{margin-top:13px;padding:14px;border:1px solid #45666a;border-radius:10px;background:#162b31;color:#dce9e8;font-size:12px}
  .ai-card-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;color:#92d8cd}
  .ai-card-head span,.ai-card small{color:#9eb8bd}
  .ai-card p{margin:10px 0;line-height:1.5}
  .ai-card ul{margin:8px 0;padding-left:20px}
  .ai-card li{margin:8px 0;line-height:1.5}
  .ai-card li small{display:block;margin-top:3px}
  .ai-card a{color:#9bd4cf;margin-right:8px}
  .ai-card .ai-uncertainty{color:#d9bc8d}
  .scorecard{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:19px}.scorecard-metric{display:flex;flex-direction:column;gap:7px;padding:15px;border:1px solid #344952;border-radius:10px;background:#172931}.scorecard-metric .eyebrow{margin:0}.scorecard-metric strong{color:#e7f5f1;font-size:15px}.scorecard-metric>span:last-child{color:#9eb5bb;font-size:11px}.scorecard-note{margin:8px 0 0}@media(max-width:700px){.scorecard{grid-template-columns:1fr}}
</style>
