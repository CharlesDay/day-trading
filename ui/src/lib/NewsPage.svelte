<script>
  import { onMount } from 'svelte';
  import { api } from './api.js';
  import Icon from './Icon.svelte';
  import NewsIntelligence from './NewsIntelligence.svelte';

  let symbol = $state('');
  let enteredSymbol = $state('');
  let news = $state(null);
  let movers = $state(null);
  let watchlist = $state(null);
  let newsError = $state('');
  let moversError = $state('');
  let watchlistError = $state('');
  let loading = $state(false);
  let request = 0;

  function observed(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return 'Time unavailable';
    return new Date(value).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  }
  async function refresh() {
    const current = ++request;
    loading = true;
    const [stories, leaders, watched] = await Promise.allSettled([
      api(`/news?${new URLSearchParams({ ...(symbol ? { symbol } : {}), limit: '30' })}`),
      api('/news/movers?top=8'),
      api('/news/watchlist'),
    ]);
    if (current !== request) return;
    if (stories.status === 'fulfilled') { news = stories.value.news; newsError = ''; }
    else newsError = stories.reason.message;
    if (leaders.status === 'fulfilled') { movers = leaders.value.movers; moversError = ''; }
    else moversError = leaders.reason.message;
    if (watched.status === 'fulfilled') { watchlist = watched.value.watchlist; watchlistError = ''; }
    else watchlistError = watched.reason.message;
    loading = false;
  }
  function selectSymbol(next) {
    symbol = next;
    enteredSymbol = next;
    refresh();
  }
  function search(event) {
    event.preventDefault();
    const next = enteredSymbol.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(next)) { newsError = 'Enter a valid stock or ETF ticker.'; return; }
    selectSymbol(next);
  }
  onMount(() => {
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  });
</script>

<NewsIntelligence />
<div class="news-layout">
  <section class="panel stories">
    <div class="panel-heading"><div><h2>Market headlines</h2><p class="caption mt-2">Latest available Alpaca news for {symbol || 'all symbols'} · refreshes every minute</p></div><button class="button secondary icon-button" onclick={refresh} disabled={loading} aria-label="Refresh market news"><Icon name="refresh"/></button></div>
    {#if news}<div class="feed-state"><span class="badge" class:green={news.stream === 'subscribed'}>{news.stream === 'subscribed' ? 'NEWS STREAM CONNECTED' : `NEWS STREAM ${news.stream.toUpperCase()}`}</span><span>Recent articles also load from Alpaca’s REST feed, which may be delayed by your data plan.</span></div>{/if}
    <div class="symbol-tools">
      <div class="chips"><button class:chosen={symbol === 'SPY'} onclick={() => selectSymbol('SPY')}>SPY</button><button class:chosen={symbol === 'QQQ'} onclick={() => selectSymbol('QQQ')}>QQQ</button><button class:chosen={symbol === ''} onclick={() => selectSymbol('')}>All news</button></div>
      <form onsubmit={search}><label for="news-symbol">Ticker</label><input id="news-symbol" maxlength="10" bind:value={enteredSymbol} placeholder="AAPL"/><button class="button secondary" type="submit">Show</button></form>
    </div>
    {#if newsError}<p class="news-error" role="alert">{newsError}</p>{/if}
    {#if news?.items?.length}
      <div class="story-list">
        {#each news.items as article (article.id)}
          <article class="story">
            <div class="story-meta"><span>{article.source || 'Source unavailable'}</span><span>{observed(article.createdAt)}</span></div>
            <h3>{#if article.url}<a href={article.url} target="_blank" rel="noopener noreferrer">{article.headline}</a>{:else}{article.headline}{/if}</h3>
            {#if article.summary}<p>{article.summary}</p>{/if}
            {#if article.symbols.length}<div class="story-symbols">{#each article.symbols.slice(0, 8) as ticker}<button onclick={() => selectSymbol(ticker)}>{ticker}</button>{/each}</div>{/if}
          </article>
        {/each}
      </div>
    {:else if !loading && !newsError}<div class="empty-state compact"><h3>No recent headlines for {symbol || 'this feed'}</h3><p>Try another ticker or all news.</p></div>{/if}
    {#if news}<p class="caption fetched">Fetched {observed(news.fetchedAt)}. Availability and timing depend on your Alpaca news entitlement.</p>{/if}
  </section>
  <div class="side-panels"><aside class="panel movers"><h2>Watched stocks</h2><p class="caption mt-2">Latest {watchlist?.feed?.toUpperCase() ?? 'market'} trade compared with the previous daily close. Select a ticker to read its news.</p>
    {#if watchlistError}<p class="news-error" role="alert">{watchlistError}</p>{/if}
    {#if watchlist}<div class="watch-list">{#each watchlist.items as item}<button class="mover-row" onclick={() => selectSymbol(item.symbol)}><strong>{item.symbol}</strong><span>${item.price.toFixed(2)}</span><em class:up={item.percentChange >= 0} class:down={item.percentChange < 0}>{item.percentChange >= 0 ? '+' : ''}{item.percentChange.toFixed(2)}%</em></button>{/each}</div><p class="caption fetched">Latest trade times vary by ticker. IEX covers one exchange, not the full US market.</p>{/if}
  </aside>
  <aside class="panel movers"><h2>Top stock movers</h2><p class="caption mt-2">Today’s leading gainers and losers from Alpaca’s stock screener. Select a ticker to read its news.</p>
    {#if moversError}<p class="news-error" role="alert">{moversError}</p>{/if}
    {#if movers}<div class="mover-columns"><div><h3>Gainers</h3>{#each movers.gainers as item}<button class="mover-row" onclick={() => selectSymbol(item.symbol)}><strong>{item.symbol}</strong><span>${item.price.toFixed(2)}</span><em class="up">+{item.percentChange.toFixed(2)}%</em></button>{/each}</div><div><h3>Losers</h3>{#each movers.losers as item}<button class="mover-row" onclick={() => selectSymbol(item.symbol)}><strong>{item.symbol}</strong><span>${item.price.toFixed(2)}</span><em class="down">{item.percentChange.toFixed(2)}%</em></button>{/each}</div></div>
      <p class="caption fetched">Fetched {observed(movers.fetchedAt)}. These moves alone do not establish an entry signal.</p>
    {/if}
  </aside></div>
</div>

<style>
  .news-layout{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(280px,.8fr);gap:18px;align-items:start}.stories,.movers{min-width:0}.side-panels{display:grid;gap:18px}.feed-state{display:flex;align-items:center;flex-wrap:wrap;gap:10px;color:#98acb4;font-size:11px;margin-top:12px}.symbol-tools{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:12px;margin:20px 0 8px}.chips{display:flex;flex-wrap:wrap;gap:6px}.chips button,.story-symbols button{border:1px solid #3d505a;border-radius:999px;background:#202e36;color:#c7d7da;padding:6px 11px;font-size:11px;cursor:pointer}.chips button.chosen,.chips button:hover,.story-symbols button:hover{border-color:#7bc3ba;color:#e8fffb}.symbol-tools form{display:flex;align-items:end;gap:7px}.symbol-tools label{font-size:11px;color:#9eb0ba}.symbol-tools input{width:90px;border:1px solid #40515a;border-radius:6px;background:#142028;color:#e8f0ef;padding:8px}.story-list{margin-top:12px}.story{padding:18px 0;border-top:1px solid #32424b}.story-meta{display:flex;gap:12px;color:#8fa3ad;font-size:11px}.story h3{margin:7px 0;font-size:16px;line-height:1.4;color:#ecf6f4}.story h3 a{color:inherit;text-decoration:none}.story h3 a:hover{text-decoration:underline}.story p{color:#b2c2c7;font-size:12px;line-height:1.55}.story-symbols{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.story-symbols button{padding:3px 8px}.mover-columns{display:grid;gap:20px;margin-top:20px}.mover-columns h3{color:#bacbd0;font-size:11px;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px}.mover-row{width:100%;display:grid;grid-template-columns:1fr auto auto;gap:9px;align-items:center;text-align:left;border:0;border-bottom:1px solid #30414a;background:transparent;color:#dce8e8;padding:10px 0;cursor:pointer;font-size:12px}.mover-row:hover{color:#fff}.mover-row em{font-style:normal;min-width:58px;text-align:right}.up{color:#6fd4a0}.down{color:#f18d91}.news-error{color:#ffadb1;font-size:12px;margin:14px 0}.fetched{margin-top:18px}@media(max-width:1000px){.news-layout{grid-template-columns:1fr}.mover-columns{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:620px){.mover-columns{grid-template-columns:1fr}.symbol-tools{align-items:start}.symbol-tools form{width:100%}}
</style>
