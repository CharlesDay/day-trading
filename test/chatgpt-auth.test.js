import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatGptAuth } from '../src/assistant/chatgpt-auth.js';
import { createSiteAssistant } from '../src/assistant/chat.js';

function idToken(privateKey, kid, claims) {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url');
  return `${head}.${body}.${signature}`;
}

test('ChatGPT sign-in validates identity, stores protected credentials, refreshes and selects a model', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'chatgpt-auth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig' };
  let nonce; let refreshes = 0; let revoked = false;
  const fakeFetch = async (url, options = {}) => {
    if (url.endsWith('/.well-known/openid-configuration')) return Response.json({ revocation_endpoint: 'https://auth.openai.com/api/accounts/oauth/revoke' });
    if (url.endsWith('/oauth/revoke')) { revoked = new URLSearchParams(options.body).get('token') === 'refresh-refreshed'; return new Response(null, { status: 200 }); }
    if (url.endsWith('/.well-known/jwks.json')) return Response.json({ keys: [jwk] });
    if (url.endsWith('/models')) {
      assert.equal(options.headers.Authorization, 'Bearer access-refreshed');
      return Response.json({ models: [{ slug: 'gpt-6-luna', visibility: 'list' }] });
    }
    if (url.endsWith('/oauth/token')) {
      const params = new URLSearchParams(options.body);
      if (params.get('grant_type') === 'authorization_code') {
        assert.equal(params.get('client_id'), 'oaiapp_test');
        assert.equal(params.get('redirect_uri'), 'http://127.0.0.1:3000/auth/callback');
        return Response.json({ access_token: 'access-initial', refresh_token: 'refresh-initial',
          id_token: idToken(privateKey, 'test-key', { iss: 'https://auth.openai.com', aud: 'oaiapp_test',
            sub: 'subject-1', email: 'trader@example.com', nonce, iat: 1000, exp: 2000 }),
          expires_in: 1, scope: 'openid offline_access resource.invoke chatgpt.tokens.use.direct' });
      }
      assert.equal(params.get('refresh_token'), 'refresh-initial'); refreshes++;
      return Response.json({ access_token: 'access-refreshed', refresh_token: 'refresh-refreshed',
        expires_in: 3600, scope: 'openid offline_access resource.invoke chatgpt.tokens.use.direct' });
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  const auth = createChatGptAuth({ dir, fetchImpl: fakeFetch, now: () => 1_100_000 });
  const { authorizeUrl } = await auth.begin({ port: 3000 });
  const url = new URL(authorizeUrl); nonce = url.searchParams.get('nonce');
  assert.equal(url.origin, 'https://auth.openai.com');
  assert.equal(url.searchParams.get('client_id'), 'dynamic_agent_client');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const callback = new URLSearchParams({ state: url.searchParams.get('state'), client_id: 'oaiapp_test', code: 'code-1' });
  await assert.rejects(auth.complete(new URLSearchParams({ ...Object.fromEntries(callback), state: 'wrong' })), /expired or did not start/);
  assert.deepEqual(await auth.complete(callback), { connected: true });
  await assert.rejects(auth.complete(callback), /expired or did not start/);
  const status = await auth.status();
  assert.equal(status.provider, 'chatgpt'); assert.equal(status.accounts[0].email, 'trader@example.com');
  assert.equal((await auth.credential()).model, 'gpt-6-luna');
  assert.equal(refreshes, 1);
  const saved = JSON.parse(await readFile(join(dir, 'credentials.json'), 'utf8'));
  assert.equal(saved.accounts[0].refreshToken, 'refresh-refreshed');
  assert.equal((await stat(join(dir, 'credentials.json'))).mode & 0o077, 0);
  await auth.selectProvider('api_key'); assert.equal((await auth.status()).provider, 'api_key');
  assert.deepEqual(await auth.disconnect(), { revocationConfirmed: true });
  assert.equal(revoked, true);
  assert.equal((await auth.status()).accounts[0].connected, false);
});

test('ChatGPT plan request streams a completed response with namespaced read-only tools', async () => {
  let body;
  const assistant = createSiteAssistant({
    config: { openaiKey: null, key: null, mode: 'paper' },
    auth: { status: async () => ({ provider: 'chatgpt', connected: true, accounts: [] }),
      credential: async () => ({ provider: 'chatgpt', token: 'test-access', model: 'gpt-6-luna' }) },
    fetchImpl: async (_url, options) => { body = JSON.parse(options.body);
      return new Response(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed',
        response: { status: 'completed', model: 'gpt-6-luna', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Market is closed.' }] }] } })}\n\n`,
      { headers: { 'Content-Type': 'text/event-stream' } }); },
  });
  const result = await assistant.chat([{ role: 'user', content: 'Is the market open?' }]);
  assert.equal(result.answer, 'Market is closed.'); assert.equal(result.provider, 'chatgpt');
  assert.equal(body.stream, true); assert.equal(body.store, false);
  assert.equal(body.max_output_tokens, undefined);
  assert.equal(body.tools[0].type, 'namespace');
  assert.ok(body.tools[0].tools.every(tool => !/submit|execute|cancel|close_position/.test(tool.name)));
});
