'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGithubAuth, GithubAuthError, messageOf } = require('../src/host');

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

function setup(responses, o = {}) {
  const calls = []; const sleeps = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r() : r;
  };
  const sleep = async (ms) => { sleeps.push(ms); };
  const auth = createGithubAuth({ fetch, clientId: 'Iv1.fictício', sleep, now: () => 1000000, ...o });
  return { auth, calls, sleeps };
}
const deviceOk = (extra = {}) => json({ device_code: 'dc123', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5, ...extra });
const code = async (p) => { try { await p; } catch (e) { assert.ok(e instanceof GithubAuthError); return e.code; } assert.fail('não lançou'); };

test('start envia client_id e scope=repo e devolve expiresAt', async () => {
  const { auth, calls } = setup([deviceOk()]);
  assert.equal(auth.configured, true);
  const s = await auth.start();
  assert.equal(calls[0].url, 'https://github.com/login/device/code');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Accept, 'application/json');
  const body = new URLSearchParams(String(calls[0].init.body));
  assert.equal(body.get('client_id'), 'Iv1.fictício');
  assert.equal(body.get('scope'), 'repo');
  assert.equal(s.userCode, 'ABCD-1234');
  assert.equal(s.verificationUri, 'https://github.com/login/device');
  assert.equal(s.expiresAt, 1000000 + 900 * 1000);
  assert.equal(typeof s.poll, 'function');
});

test('start sem clientId lança NOT_CONFIGURED', async () => {
  const { auth, calls } = setup([], { clientId: '' });
  assert.equal(auth.configured, false);
  assert.equal(await code(auth.start()), 'NOT_CONFIGURED');
  assert.equal(calls.length, 0);
});

test('verification_uri http: ou de outro host dá BAD_RESPONSE', async () => {
  assert.equal(await code(setup([deviceOk({ verification_uri: 'http://github.com/login/device' })]).auth.start()), 'BAD_RESPONSE');
  assert.equal(await code(setup([deviceOk({ verification_uri: 'https://evil.example/login' })]).auth.start()), 'BAD_RESPONSE');
  assert.equal(await code(setup([deviceOk({ verification_uri: 'não é url' })]).auth.start()), 'BAD_RESPONSE');
});

test('verification_uri aceita o host de web', async () => {
  const { auth } = setup([deviceOk({ verification_uri: 'https://ghe.local/login/device' })], { web: 'https://ghe.local' });
  assert.equal((await auth.start()).verificationUri, 'https://ghe.local/login/device');
});

test('start: erro de rede dá NETWORK e resposta sem campos dá BAD_RESPONSE', async () => {
  assert.equal(await code(setup([new Error('boom')]).auth.start()), 'NETWORK');
  assert.equal(await code(setup([json({})]).auth.start()), 'BAD_RESPONSE');
  assert.equal(await code(setup([json({}, 500)]).auth.start()), 'BAD_RESPONSE');
});

test('poll: pending, pending, token', async () => {
  const { auth, calls, sleeps } = setup([deviceOk(), json({ error: 'authorization_pending' }), json({ error: 'authorization_pending' }), json({ access_token: 'gho_falso123' })]);
  const s = await auth.start();
  const r = await s.poll(new AbortController().signal);
  assert.deepEqual(r, { token: 'gho_falso123' });
  assert.deepEqual(sleeps, [5000, 5000, 5000]);
  assert.equal(calls[1].url, 'https://github.com/login/oauth/access_token');
  assert.equal(calls[1].init.headers.Accept, 'application/json');
  const b = new URLSearchParams(String(calls[1].init.body));
  assert.equal(b.get('client_id'), 'Iv1.fictício');
  assert.equal(b.get('device_code'), 'dc123');
  assert.equal(b.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
});

test('poll: slow_down com interval usa o devolvido; sem interval soma 5', async () => {
  const a = setup([deviceOk(), json({ error: 'slow_down', interval: 10 }), json({ access_token: 't' })]);
  await (await a.auth.start()).poll(new AbortController().signal);
  assert.deepEqual(a.sleeps, [5000, 10000]);
  const b = setup([deviceOk(), json({ error: 'slow_down' }), json({ error: 'slow_down' }), json({ access_token: 't' })]);
  await (await b.auth.start()).poll(new AbortController().signal);
  assert.deepEqual(b.sleeps, [5000, 10000, 15000]);
});

test('poll: erros do GitHub viram códigos', async () => {
  const casos = { access_denied: 'DENIED', expired_token: 'EXPIRED', device_flow_disabled: 'NOT_CONFIGURED', incorrect_client_credentials: 'NOT_CONFIGURED', incorrect_device_code: 'BAD_RESPONSE', unsupported_grant_type: 'BAD_RESPONSE', outro_erro: 'BAD_RESPONSE' };
  for (const [err, c] of Object.entries(casos)) {
    const { auth } = setup([deviceOk(), json({ error: err })]);
    assert.equal(await code((await auth.start()).poll(new AbortController().signal)), c, err);
  }
});

test('poll: abortar dá CANCELED, inclusive durante o sleep', async () => {
  const ac = new AbortController(); ac.abort();
  const a = setup([deviceOk()]);
  assert.equal(await code((await a.auth.start()).poll(ac.signal)), 'CANCELED');
  const ac2 = new AbortController();
  const sleep = (ms, signal) => new Promise((_, rej) => { signal.addEventListener('abort', () => rej(new Error('abortado'))); setTimeout(() => ac2.abort(), 0); });
  const b = setup([deviceOk()], { sleep });
  assert.equal(await code((await b.auth.start()).poll(ac2.signal)), 'CANCELED');
});

test('poll: fetch que lança dá NETWORK', async () => {
  const { auth } = setup([deviceOk(), new Error('offline')]);
  assert.equal(await code((await auth.start()).poll(new AbortController().signal)), 'NETWORK');
});

test('poll: passar de expiresAt dá EXPIRED', async () => {
  let t = 1000000;
  const { auth } = setup([deviceOk({ expires_in: 10 }), json({ error: 'authorization_pending' })], { now: () => t, sleep: async () => { t += 11000; } });
  assert.equal(await code((await auth.start()).poll(new AbortController().signal)), 'EXPIRED');
});

test('whoami: 200 devolve login; 401 UNAUTHORIZED; outro erro NETWORK', async () => {
  const a = setup([json({ login: 'ana-teste' })]);
  assert.deepEqual(await a.auth.whoami('gho_falso123'), { login: 'ana-teste' });
  assert.equal(a.calls[0].url, 'https://api.github.com/user');
  const h = a.calls[0].init.headers;
  assert.equal(h.Authorization, 'Bearer gho_falso123');
  assert.equal(h.Accept, 'application/vnd.github+json');
  assert.equal(h['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(h['User-Agent'], 'aidlc-workbench');
  assert.equal(await code(setup([json({}, 401)]).auth.whoami('t')), 'UNAUTHORIZED');
  assert.equal(await code(setup([json({}, 500)]).auth.whoami('t')), 'NETWORK');
  assert.equal(await code(setup([new Error('x')]).auth.whoami('t')), 'NETWORK');
});

test('o token nunca aparece em URL registrada', async () => {
  const { auth, calls } = setup([deviceOk(), json({ access_token: 'gho_falso123' }), json({ login: 'ana-teste' })]);
  const { token } = await (await auth.start()).poll(new AbortController().signal);
  await auth.whoami(token);
  for (const c of calls) assert.ok(!c.url.includes('gho_falso123'));
});

test('messageOf tem os textos exatos', () => {
  assert.equal(messageOf('NOT_CONFIGURED'), 'Login do GitHub ainda não configurado neste build.');
  assert.equal(messageOf('EXPIRED'), 'O código expirou. Comece o login de novo.');
  assert.equal(messageOf('DENIED'), 'O acesso foi negado no GitHub.');
  assert.equal(messageOf('CANCELED'), 'Login cancelado.');
  assert.equal(messageOf('NETWORK'), 'Sem conexão com o GitHub. Confira a rede e tente de novo.');
  assert.equal(messageOf('UNAUTHORIZED'), 'A sessão do GitHub expirou ou foi revogada. Entre de novo.');
  assert.equal(messageOf('BAD_RESPONSE'), 'O GitHub respondeu de um jeito inesperado. Tente de novo.');
  assert.equal(new GithubAuthError('EXPIRED').message, messageOf('EXPIRED'));
});
