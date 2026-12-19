<script>
  import { onMount, tick } from 'svelte';
  import { api } from './api.js';

  let { onNavigate, onReviewOrder } = $props();
  let open = $state(false);
  let available = $state(null);
  let connection = $state(null);
  let showConnection = $state(false);
  let authBusy = $state(false);
  let authError = $state('');
  let messages = $state([]);
  let draft = $state('');
  let loading = $state(false);
  let error = $state('');
  let input = $state(null);
  let transcript = $state(null);
  const suggestions = ['What is the latest news for SPY?', 'How many paper wins and losses?', 'Is the market open?', 'Open risk settings'];

  async function loadStatus() {
    try { const { assistant } = await api('/assistant/status'); available = assistant.available; connection = assistant; }
    catch (e) { available = false; authError = e.message; }
  }
  onMount(() => {
    loadStatus();
    const outcome = new URLSearchParams(location.search).get('chatgpt');
    if (outcome) { showConnection = true; open = true;
      if (outcome === 'error') authError = 'ChatGPT sign-in did not complete. Try again.'; }
  });

  async function connect(clientId = null) {
    if (authBusy) return;
    authBusy = true; authError = '';
    try { const { result } = await api('/assistant/chatgpt/connect', { clientId });
      const url = new URL(result.authorizeUrl);
      if (url.origin !== 'https://auth.openai.com') throw new Error('Unexpected sign-in destination');
      window.location.assign(url.href);
    } catch (e) { authError = e.message; authBusy = false; }
  }
  async function selectProvider(provider, clientId = null) {
    authBusy = true; authError = '';
    try { await api('/assistant/provider', { provider, clientId }); await loadStatus(); }
    catch (e) { authError = e.message; }
    finally { authBusy = false; }
  }
  async function disconnect() {
    authBusy = true; authError = '';
    try { const { result } = await api('/assistant/chatgpt/disconnect', {}); await loadStatus();
      if (!result.revocationConfirmed) authError = 'Disconnected locally. Remote revocation was not confirmed; disconnect the app in ChatGPT Settings too.'; }
    catch (e) { authError = e.message; }
    finally { authBusy = false; }
  }

  async function toggle() {
    open = !open;
    if (open) { await tick(); input?.focus(); }
  }

  async function send(text = draft) {
    const prompt = text.trim();
    if (!prompt || loading || available !== true || prompt.length > 2000) return;
    error = '';
    draft = '';
    messages = [...messages, { role: 'user', content: prompt }];
    loading = true;
    await tick(); transcript?.scrollTo({ top: transcript.scrollHeight, behavior: 'smooth' });
    try {
      const history = [...messages.slice(-6, -1).map(({ role, content }) => ({ role, content: content.slice(0, 1000) })),
        { role: 'user', content: prompt }];
      const { result } = await api('/assistant/chat', { messages: history });
      messages = [...messages, { role: 'assistant', content: result.answer, sources: result.sources ?? [], actions: result.actions ?? [] }];
      for (const action of result.actions ?? []) if (action.type === 'navigate') onNavigate(action.section);
    } catch (e) { error = e.message; }
    finally {
      loading = false;
      await tick(); transcript?.scrollTo({ top: transcript.scrollHeight, behavior: 'smooth' });
      input?.focus();
    }
  }

  function keydown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send();
    }
  }
  function reviewDraft(draft) {
    try { error = ''; onReviewOrder(draft); open = false; }
    catch (e) { error = e.message; }
  }
</script>

<div class="chat-dock">
  {#if open}
    <section class="chat-panel" aria-label="AI site assistant">
      <header class="chat-header">
        <span class="chat-mark" aria-hidden="true">✦</span>
        <div><strong>Market assistant</strong><small>News, outcomes &amp; backtests</small></div>
        <button class="chat-settings" type="button" aria-label="AI connection settings" aria-expanded={showConnection} onclick={() => showConnection = !showConnection}>⚙</button>
        <button class="chat-close" type="button" aria-label="Close chat" onclick={toggle}>×</button>
      </header>
      {#if showConnection}
        <div class="chat-connection">
          <strong>AI connection</strong>
          <p>Using {connection?.provider === 'chatgpt' ? 'your ChatGPT plan' : 'the OpenAI API key'}{connection?.chatgpt?.accounts?.find(item => item.clientId === connection?.chatgpt?.selectedClientId)?.email ? ` · ${connection.chatgpt.accounts.find(item => item.clientId === connection.chatgpt.selectedClientId).email}` : ''}</p>
          <div class="connection-actions">
            {#if connection?.chatgpt?.connected && connection?.provider !== 'chatgpt'}<button type="button" disabled={authBusy} onclick={() => selectProvider('chatgpt')}>Use ChatGPT</button>{/if}
            {#if connection?.apiKeyAvailable && connection?.provider !== 'api_key'}<button type="button" disabled={authBusy} onclick={() => selectProvider('api_key')}>Use API key</button>{/if}
            {#if !connection?.chatgpt?.connected}<button type="button" data-oai-siwc-button disabled={authBusy} onclick={() => connect()}>Continue with ChatGPT</button>{/if}
            {#if connection?.chatgpt?.connected}<button type="button" data-oai-siwc-button disabled={authBusy} onclick={() => connect(connection.chatgpt.selectedClientId)}>Reconnect ChatGPT</button><button type="button" data-oai-siwc-button disabled={authBusy} onclick={() => connect()}>Add another account</button><button type="button" disabled={authBusy} onclick={disconnect}>Disconnect ChatGPT</button>{/if}
          </div>
          {#if connection?.chatgpt?.accounts?.length > 1}
            <div class="connection-accounts">{#each connection.chatgpt.accounts as account}
              <button type="button" disabled={authBusy || !account.connected} onclick={() => selectProvider('chatgpt', account.clientId)}>{account.email ?? account.clientId}{account.clientId === connection.chatgpt.selectedClientId ? ' · selected' : ''}</button>
            {/each}</div>
          {/if}
          {#if authError}<p class="chat-error" role="alert">{authError}</p>{/if}
          <small>ChatGPT sign-in happens at OpenAI. Eligible plan use follows your ChatGPT usage limits. No broker keys are shared.</small>
        </div>
      {/if}
      <div class="chat-transcript" bind:this={transcript} role="log" aria-live="polite" aria-relevant="additions">
        {#if !messages.length}
          <div class="chat-welcome">
            <span class="welcome-icon" aria-hidden="true">✦</span>
            <h2>Ask about the market.</h2>
            <p>I can read news, saved assessments, trade outcomes, and backtests, then prepare paper order drafts for your review.</p>
            <div class="chat-suggestions">
              {#each suggestions as suggestion}
                <button type="button" disabled={available !== true || loading} onclick={() => send(suggestion)}>{suggestion}<span aria-hidden="true">↗</span></button>
              {/each}
            </div>
          </div>
        {/if}
        {#each messages as message}
          <div class="chat-message" class:user={message.role === 'user'}>
            <span class="chat-author">{message.role === 'user' ? 'You' : 'Assistant'}</span>
            <p>{message.content}</p>
            {#each message.actions?.filter(action => action.type === 'paper_order_draft') ?? [] as action}
              <div class="chat-draft"><span>Paper draft · {action.draft.action} {action.draft.qty} {action.draft.symbol}</span>
                <small>No order placed. Choose a limit price and review all details.</small>
                <button type="button" onclick={() => reviewDraft(action.draft)}>Review paper order</button>
              </div>
            {/each}
            {#if message.sources?.length}
              <div class="chat-sources"><span>Sources</span>
                {#each message.sources as source}
                  {#if source.url?.startsWith('https://')}<a href={source.url} target="_blank" rel="noopener noreferrer">{source.title} ↗</a>{/if}
                {/each}
              </div>
            {/if}
          </div>
        {/each}
        {#if loading}<div class="chat-thinking" role="status"><span class="thinking-dot"></span><span class="thinking-dot"></span><span class="thinking-dot"></span> Looking into it…</div>{/if}
      </div>
      <div class="chat-compose">
        {#if available === false}<p class="chat-error" role="status">AI chat is unavailable. Connect ChatGPT in ⚙ or add OPENAI_API_KEY to .env and restart.</p>{/if}
        {#if error}<p class="chat-error" role="alert">{error}</p>{/if}
        <div class="chat-input-row">
          <textarea bind:this={input} bind:value={draft} onkeydown={keydown} aria-label="Message the market assistant" placeholder="Ask about news, assessments, or this site…" maxlength="2000" rows="2" disabled={available !== true || loading}></textarea>
          <button type="button" class="chat-send" aria-label="Send message" disabled={available !== true || loading || !draft.trim()} onclick={() => send()}><span aria-hidden="true">↑</span></button>
        </div>
        <p class="chat-footnote">No automatic orders · Messages and fetched site data are sent to OpenAI. {connection?.provider === 'chatgpt' ? 'Plan usage limits apply.' : 'API usage may be billed.'} Review facts before trading.</p>
      </div>
    </section>
  {/if}
  <button class="chat-launcher" type="button" aria-label={open ? 'Close market assistant' : 'Open market assistant'} aria-expanded={open} onclick={toggle}><span aria-hidden="true">{open ? '×' : '✦'}</span><span>{open ? 'Close' : 'Ask AI'}</span></button>
</div>

<style>
  .chat-dock{position:fixed;right:24px;bottom:22px;z-index:80;display:flex;flex-direction:column;align-items:flex-end;gap:12px;font-family:inherit}
  .chat-launcher{display:flex;align-items:center;gap:10px;padding:12px 18px;border:1px solid #9cd36a;border-radius:999px;background:#b7f470;color:#15231d;font-size:13px;font-weight:800;box-shadow:0 8px 30px #0009;cursor:pointer;transition:transform .16s,box-shadow .16s}
  .chat-launcher:hover{transform:translateY(-2px);box-shadow:0 12px 34px #000a}.chat-launcher:focus-visible,.chat-close:focus-visible,.chat-send:focus-visible,.chat-suggestions button:focus-visible{outline:2px solid #b7f470;outline-offset:3px}.chat-launcher>span:first-child{font-size:20px;line-height:14px}
  .chat-panel{width:min(390px,calc(100vw - 28px));height:min(610px,calc(100dvh - 105px));display:flex;flex-direction:column;overflow:hidden;border:1px solid #49605b;border-radius:18px;background:#132027;color:#e0ece9;box-shadow:0 20px 60px #000b}
  .chat-header{display:flex;align-items:center;gap:11px;padding:16px 17px;border-bottom:1px solid #2b3d40;background:linear-gradient(110deg,#20362f,#17292d)}.chat-header .chat-mark,.welcome-icon{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:11px;background:#b7f470;color:#17261d;font-size:22px}.chat-header strong,.chat-header small{display:block}.chat-header strong{font-size:14px}.chat-header small{margin-top:3px;color:#a4b6b4;font-size:11px}.chat-close{margin-left:auto;width:32px;height:32px;border:0;background:transparent;color:#b4c5c2;font-size:26px;cursor:pointer}
  .chat-settings{margin-left:auto;width:32px;height:32px;border:0;background:transparent;color:#b4c5c2;font-size:18px;cursor:pointer}.chat-header .chat-close{margin-left:0}.chat-settings:focus-visible,.connection-actions button:focus-visible,.connection-accounts button:focus-visible{outline:2px solid #b7f470;outline-offset:2px}
  .chat-connection{padding:13px 16px;border-bottom:1px solid #33484a;background:#1b2d2e}.chat-connection>strong{font-size:12px}.chat-connection p{margin:5px 0 10px;color:#c2d1ca;font-size:11px}.chat-connection small{display:block;margin-top:10px;color:#8ca19c;font-size:10px;line-height:1.4}.connection-actions,.connection-accounts{display:flex;flex-wrap:wrap;gap:7px}.connection-actions button,.connection-accounts button{padding:7px 9px;border:1px solid #57715c;border-radius:7px;background:#263c32;color:#dff0d5;font-size:10px;cursor:pointer}.connection-actions button:hover,.connection-accounts button:hover{border-color:#b7f470}.connection-actions button:disabled,.connection-accounts button:disabled{opacity:.5;cursor:default}.connection-accounts{margin-top:8px}
  .chat-transcript{flex:1;min-height:0;overflow-y:auto;padding:18px 17px;scrollbar-color:#516662 transparent}.chat-welcome{padding:18px 3px}.welcome-icon{width:42px;height:42px;font-size:26px}.chat-welcome h2{margin:20px 0 8px;font-size:21px;letter-spacing:-.03em}.chat-welcome p{margin:0;color:#9eb0af;font-size:12px;line-height:1.6}.chat-suggestions{display:grid;gap:8px;margin-top:25px}.chat-suggestions button{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px;border:1px solid #334c49;border-radius:10px;background:#1b2d30;color:#d9e8e3;text-align:left;font-size:12px;cursor:pointer}.chat-suggestions button:hover:enabled{border-color:#84b764;background:#233a33}.chat-suggestions button:disabled{opacity:.5;cursor:default}.chat-suggestions span{color:#b7f470}
  .chat-message{margin-bottom:17px;max-width:93%}.chat-message.user{margin-left:auto;padding:11px 13px;border-radius:13px 13px 3px 13px;background:#294535}.chat-message:not(.user){padding:11px 13px;border:1px solid #33484a;border-radius:13px 13px 13px 3px;background:#1b2b30}.chat-author{display:block;margin-bottom:5px;color:#b7f470;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.08em}.chat-message.user .chat-author{color:#cfebbf}.chat-message p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.6}.chat-sources{display:grid;gap:5px;margin-top:12px;padding-top:10px;border-top:1px solid #3a514e}.chat-sources span{color:#91a8a4;font-size:10px;font-weight:700;text-transform:uppercase}.chat-sources a{color:#b7f470;font-size:11px;text-decoration:none;overflow-wrap:anywhere}.chat-sources a:hover{text-decoration:underline}
  .chat-draft{display:grid;gap:6px;margin-top:12px;padding:10px;border:1px solid #658049;border-radius:9px;background:#263a2b}.chat-draft span{font-size:11px;font-weight:800}.chat-draft small{color:#b8cdb6;font-size:10px;line-height:1.4}.chat-draft button{width:max-content;margin-top:4px;padding:7px 9px;border:1px solid #aadf79;border-radius:7px;background:#b7f470;color:#17261d;font-size:11px;font-weight:800;cursor:pointer}
  .chat-thinking{display:flex;align-items:center;gap:5px;color:#9eafa9;font-size:11px}.thinking-dot{width:5px;height:5px;border-radius:50%;background:#b7f470;animation:pulse 1s infinite alternate}.thinking-dot:nth-child(2){animation-delay:.2s}.thinking-dot:nth-child(3){animation-delay:.4s}.chat-thinking .thinking-dot:last-child{margin-right:5px}@keyframes pulse{to{opacity:.25;transform:translateY(-2px)}}
  .chat-compose{padding:12px 14px 14px;border-top:1px solid #2b3d40;background:#17262b}.chat-input-row{display:flex;align-items:flex-end;gap:8px;padding:7px;border:1px solid #435953;border-radius:12px;background:#101d22}.chat-input-row:focus-within{border-color:#b7f470}.chat-input-row textarea{flex:1;min-width:0;max-height:100px;resize:none;border:0;outline:0;background:transparent;color:#e8f1ee;font:inherit;font-size:12px;line-height:1.45}.chat-input-row textarea::placeholder{color:#829794}.chat-send{flex:none;width:30px;height:30px;border:0;border-radius:8px;background:#b7f470;color:#15251c;font-size:19px;font-weight:800;cursor:pointer}.chat-send:disabled{opacity:.4;cursor:default}.chat-footnote{margin:9px 2px 0;color:#849a97;font-size:10px;line-height:1.45}.chat-error{margin:0 0 9px;color:#ffb6b6;font-size:11px;line-height:1.4}
  @media(max-width:550px){.chat-dock{right:14px;bottom:14px}.chat-panel{height:min(620px,calc(100dvh - 88px))}}
</style>
