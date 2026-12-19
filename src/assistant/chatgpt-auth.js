import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from 'node:crypto';
import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`;
const TOKEN = `${ISSUER}/api/accounts/oauth/token`;
const JWKS = `${ISSUER}/.well-known/jwks.json`;
const MODELS = `${RESOURCE}/models`;
const DISCOVERY = `${ISSUER}/.well-known/openid-configuration`;
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const REQUIRED_SCOPE = 'chatgpt.tokens.use.direct';

function fail(message, statusCode = 400) { const error = new Error(message); error.statusCode = statusCode; throw error; }
function same(a, b) {
  const left = Buffer.from(String(a ?? '')); const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}
async function responseJson(response, label) {
  if (!response.ok) fail(`${label} failed (HTTP ${response.status})`, 503);
  const text = await response.text();
  if (text.length > 1_000_000) fail(`${label} returned too much data`, 503);
  try { return JSON.parse(text); } catch { fail(`${label} returned invalid JSON`, 503); }
}

export async function verifyIdentity(idToken, { clientId, nonce, fetchImpl = fetch, now = Date.now }) {
  if (typeof idToken !== 'string' || idToken.length > 16000) fail('Invalid ChatGPT identity token', 503);
  const parts = idToken.split('.');
  if (parts.length !== 3) fail('Invalid ChatGPT identity token', 503);
  let header; let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch { fail('Invalid ChatGPT identity token', 503); }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) fail('Unsupported ChatGPT identity signature', 503);
  let jwks;
  try { jwks = await responseJson(await fetchImpl(JWKS, { signal: AbortSignal.timeout(10000), redirect: 'error' }), 'ChatGPT identity keys'); }
  catch { fail('Could not verify ChatGPT identity', 503); }
  const key = jwks.keys?.find(item => item.kid === header.kid && item.kty === 'RSA' && (!item.use || item.use === 'sig'));
  if (!key) fail('ChatGPT identity signing key was not found', 503);
  let valid = false;
  try { valid = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2], 'base64url')); }
  catch { fail('Invalid ChatGPT identity signature', 503); }
  const seconds = Math.floor(now() / 1000);
  if (!valid || claims.iss !== ISSUER || !(claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId))) ||
    !Number.isFinite(claims.exp) || claims.exp <= seconds - 5 || !Number.isFinite(claims.iat) || claims.iat > seconds + 5 ||
    (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > seconds + 5)) ||
    typeof claims.sub !== 'string' || !claims.sub || !same(claims.nonce, nonce)) fail('ChatGPT identity verification failed', 503);
  return { subject: claims.sub, email: typeof claims.email === 'string' ? claims.email : null };
}

export function createChatGptAuth({ dir = process.env.CHATGPT_AUTH_DIR ?? './.local/chatgpt', fetchImpl = fetch, now = Date.now } = {}) {
  const path = join(dir, 'credentials.json');
  let state; let loading; let saving = Promise.resolve(); let refreshing; let modelCache = null;
  const pending = new Map();
  const load = async () => {
    if (state) return state;
    if (!loading) loading = (async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 }); await chmod(dir, 0o700);
      try { state = JSON.parse(await readFile(path, 'utf8')); await chmod(path, 0o600); }
      catch (error) { if (error.code !== 'ENOENT') throw error; state = { hostId: `urn:uuid:${randomUUID()}`, provider: 'api_key', selectedClientId: null, accounts: [] }; await save(); }
      if (!state.hostId?.startsWith('urn:uuid:') || !Array.isArray(state.accounts)) fail('Invalid ChatGPT credential file', 503);
      return state;
    })().catch(error => { loading = null; throw error; });
    return loading;
  };
  const save = async () => {
    const snapshot = JSON.stringify(state);
    saving = saving.catch(() => {}).then(async () => {
      const temp = `${path}.${randomUUID()}.tmp`;
      try { await writeFile(temp, snapshot, { mode: 0o600, flag: 'wx' }); await rename(temp, path); await chmod(path, 0o600); }
      catch (error) { try { await unlink(temp); } catch {} throw error; }
    });
    return saving;
  };
  const selected = () => state.accounts.find(item => item.clientId === state.selectedClientId) ?? null;
  const tokenRequest = async params => {
    let response;
    try { response = await fetchImpl(TOKEN, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) }); }
    catch { fail('ChatGPT sign-in service is unavailable', 503); }
    return responseJson(response, 'ChatGPT token exchange');
  };
  const credentialFields = (tokens, retainedIdToken = null) => {
    if (!tokens || typeof tokens.access_token !== 'string' || !tokens.access_token ||
      typeof tokens.refresh_token !== 'string' || !tokens.refresh_token ||
      !(typeof tokens.id_token === 'string' && tokens.id_token || retainedIdToken) ||
      !Number.isSafeInteger(tokens.expires_in) || tokens.expires_in < 1 ||
      typeof tokens.scope !== 'string') fail('ChatGPT returned incomplete credentials', 503);
    const scopes = tokens.scope.split(/\s+/).filter(Boolean);
    if (!scopes.includes(REQUIRED_SCOPE)) fail('ChatGPT plan usage was not authorized', 403);
    return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token, idToken: retainedIdToken ?? tokens.id_token,
      expiresAt: now() + tokens.expires_in * 1000, scopes };
  };
  const ensureToken = async () => {
    await load();
    const account = selected();
    if (!account?.refreshToken) fail('Connect ChatGPT to use your plan', 503);
    if (account.expiresAt > now() + 120_000) return account.accessToken;
    if (!refreshing) refreshing = (async () => {
      const tokens = await tokenRequest({ grant_type: 'refresh_token', client_id: account.clientId,
        refresh_token: account.refreshToken, resource: RESOURCE });
      const fields = credentialFields(tokens, account.idToken);
      Object.assign(account, fields); await save(); return account.accessToken;
    })().finally(() => { refreshing = null; });
    return refreshing;
  };
  return {
    async status() {
      await load();
      return { provider: state.provider, connected: Boolean(selected()?.refreshToken), selectedClientId: state.selectedClientId,
        accounts: state.accounts.map(item => ({ clientId: item.clientId, email: item.email, connected: Boolean(item.refreshToken) })),
        model: modelCache?.clientId === state.selectedClientId ? modelCache.model : null };
    },
    async begin({ port, clientId = null }) {
      await load();
      if (!Number.isSafeInteger(port) || port < 1 || port > 65535) fail('Invalid local callback port');
      const account = clientId ? state.accounts.find(item => item.clientId === clientId) : null;
      if (clientId && !account) fail('Unknown ChatGPT account');
      const stateValue = randomBytes(32).toString('base64url');
      const verifier = randomBytes(64).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
      pending.clear();
      pending.set(stateValue, { verifier, nonce, redirectUri, clientId: account?.clientId ?? null,
        subject: account?.subject ?? null, expiresAt: now() + 15 * 60_000 });
      const query = new URLSearchParams({ client_id: account?.clientId ?? 'dynamic_agent_client', response_type: 'code',
        redirect_uri: redirectUri, scope: SCOPES, resource: RESOURCE, state: stateValue, nonce,
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        ext_agent_host_id: state.hostId });
      if (account) { if (account.email) query.set('login_hint', account.email); }
      else query.set('agent_name_hint', 'Day Trading Workspace');
      return { authorizeUrl: `${AUTHORIZE}?${query}` };
    },
    async complete(params) {
      await load();
      const value = params.get('state'); const attempt = pending.get(value);
      if (!attempt || attempt.expiresAt < now()) fail('ChatGPT sign-in expired or did not start here', 400);
      pending.delete(value);
      if (params.has('error')) fail('ChatGPT sign-in was declined', 403);
      const code = params.get('code'); const issued = params.get('client_id') ?? attempt.clientId;
      if (!code || code.length > 4096 || !issued || !/^oaiapp_[A-Za-z0-9_-]+$/.test(issued) ||
        (attempt.clientId && issued !== attempt.clientId)) fail('ChatGPT returned an invalid authorization', 400);
      const tokens = await tokenRequest({ grant_type: 'authorization_code', client_id: issued, code,
        code_verifier: attempt.verifier, redirect_uri: attempt.redirectUri, resource: RESOURCE });
      const fields = credentialFields(tokens);
      const identity = await verifyIdentity(fields.idToken, { clientId: issued, nonce: attempt.nonce, fetchImpl, now });
      if (attempt.subject && identity.subject !== attempt.subject) fail('ChatGPT account did not match the saved connection', 403);
      let account = state.accounts.find(item => item.clientId === issued);
      if (account && account.subject !== identity.subject) fail('ChatGPT registration belongs to another account', 403);
      if (!account) { account = { clientId: issued, subject: identity.subject }; state.accounts.push(account); }
      Object.assign(account, { email: identity.email, ...fields });
      state.selectedClientId = issued; state.provider = 'chatgpt'; modelCache = null;
      await save();
      return { connected: true };
    },
    async selectProvider(provider, clientId = null) {
      await load();
      if (!['api_key', 'chatgpt'].includes(provider)) fail('Unknown AI provider');
      if (provider === 'chatgpt') {
        const account = state.accounts.find(item => item.clientId === (clientId ?? state.selectedClientId));
        if (!account?.refreshToken) fail('Connect ChatGPT first');
        state.selectedClientId = account.clientId; modelCache = null;
      }
      state.provider = provider; await save(); return this.status();
    },
    async disconnect() {
      await load(); const account = selected();
      if (!account?.refreshToken) return { revocationConfirmed: true };
      let confirmed = false;
      try {
        const discovery = await responseJson(await fetchImpl(DISCOVERY, { redirect: 'error', signal: AbortSignal.timeout(10000) }), 'ChatGPT discovery');
        const endpoint = new URL(discovery.revocation_endpoint);
        if (endpoint.origin !== ISSUER || endpoint.protocol !== 'https:') fail('Invalid ChatGPT revocation endpoint', 503);
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const response = await fetchImpl(endpoint.href, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({
                token: account.refreshToken, token_type_hint: 'refresh_token', client_id: account.clientId }) });
            if (response.ok) { confirmed = true; break; }
            if (response.status < 500) break;
          } catch { /* Retry a transient network failure. */ }
          if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 200 * (attempt + 1)));
        }
      } catch { /* Local disconnect still removes the credential; warn about remote revocation. */ }
      delete account.accessToken; delete account.refreshToken; delete account.idToken; delete account.expiresAt; delete account.scopes;
      state.provider = 'api_key'; modelCache = null; await save();
      return { revocationConfirmed: confirmed };
    },
    async credential() {
      const token = await ensureToken(); const account = selected();
      if (!modelCache || modelCache.clientId !== account.clientId || modelCache.expiresAt < now()) {
        let result;
        try { result = await responseJson(await fetchImpl(MODELS, { redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${token}` } }), 'ChatGPT model discovery'); }
        catch { fail('Could not load ChatGPT models', 503); }
        const models = result.models?.filter(item => item.visibility === 'list' && typeof item.slug === 'string') ?? [];
        const model = models.find(item => item.slug === 'gpt-6-luna')?.slug ?? models[0]?.slug;
        if (!model) fail('This ChatGPT account has no available model for the assistant', 503);
        modelCache = { clientId: account.clientId, model, expiresAt: now() + 60 * 60_000 };
      }
      return { token, model: modelCache.model, provider: 'chatgpt' };
    },
  };
}
