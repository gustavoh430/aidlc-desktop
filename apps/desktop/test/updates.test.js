'use strict';
// Atualizador privado (incremento 6, T6). Duas camadas:
//  1. createUpdates com um makeUpdater falso (estado, geração por conta, mensagens pt-BR, sem rede em build interno).
//  2. createElectronUpdaterFactory sobre o electron-updater 6.8.11 real, com transporte falso no lugar do net do Electron:
//     confere a API fixada, o token do cofre (nunca GH_TOKEN) e que a autorização não vai para outro host num redirect.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { createUpdates, createElectronUpdaterFactory, semAutorizacaoEmOutraOrigem, isUpdatesEnabled, MENSAGENS, REPO } = require('../src/updates');

const TOKEN_A = 'gho_tokenDaContaA_nao_pode_vazar';
const TOKEN_B = 'gho_tokenDaContaB_nao_pode_vazar';
const ERRO_CRU = 'HttpError: 401 Bad credentials https://api.github.com/repos/x/y token gho_segredo';

function adiado() {
  let resolve; let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// makeUpdater falso: cada sessão guarda o token recebido; check/download respondem pelo que o teste programar.
function fakeFactory({ check, download } = {}) {
  const fake = { sessions: [], quitCalls: 0 };
  fake.makeUpdater = ({ token }) => {
    const s = { token, checks: 0, downloads: 0, cancels: 0, disposed: 0, listeners: 0 };
    s.check = () => { s.checks++; return check ? check(s) : Promise.resolve({ version: '1.2.0' }); };
    s.download = ({ onProgress } = {}) => {
      s.downloads++; s.listeners++;
      if (onProgress) onProgress({ percent: 50 });
      return download ? download(s) : Promise.resolve();
    };
    s.cancel = () => { s.cancels++; };
    s.quitAndInstall = () => { fake.quitCalls++; };
    s.dispose = () => { s.disposed++; s.listeners = 0; };
    fake.sessions.push(s);
    return s;
  };
  return fake;
}

function montar(opts = {}) {
  const fake = fakeFactory(opts);
  const estados = [];
  const logs = [];
  let token = opts.token === undefined ? TOKEN_A : opts.token;
  const service = createUpdates({
    makeUpdater: fake.makeUpdater,
    getToken: () => token,
    enabled: opts.enabled === undefined ? true : opts.enabled,
    clock: () => 1000,
    onState: (s) => estados.push(s),
    log: (l) => logs.push(l),
  });
  return { fake, service, estados, logs, setToken: (t) => { token = t; }, ultimo: () => estados[estados.length - 1] };
}

function semSegredos(t, ...coisas) {
  const texto = JSON.stringify(coisas);
  for (const proibido of [TOKEN_A, TOKEN_B, 'gho_segredo', 'Bad credentials', 'HttpError', 'api.github.com']) {
    assert.ok(!texto.includes(proibido), `${t}: vazou "${proibido}"`);
  }
}

test('troca de conta durante download', async () => {
  const d = adiado();
  const { fake, service, setToken, ultimo } = montar({ download: () => d.promise });
  await service.check();
  const pending = service.download();
  assert.equal(ultimo().status, 'downloading');
  setToken(TOKEN_B);
  service.invalidate();
  d.resolve(); // o download antigo termina depois da troca (retorno tardio)
  await pending;
  assert.equal(service.install(), false);
  assert.equal(fake.quitCalls, 0);
  assert.equal(fake.sessions[0].cancels, 1, 'download antigo cancelado');
  assert.equal(fake.sessions[0].disposed, 1, 'listeners da sessão antiga removidos');
  assert.notEqual(ultimo().status, 'ready');
  // a conta nova começa outra sessão, com o próprio token
  await service.check();
  assert.equal(fake.sessions.length, 2);
  assert.equal(fake.sessions[1].token, TOKEN_B);
});

test('build interno: nenhuma sessão, nenhuma rede, install recusado', async () => {
  const { fake, service, ultimo } = montar({ enabled: false });
  assert.equal(ultimo().status, 'disabled');
  assert.equal(ultimo().message, MENSAGENS.disabled);
  await service.check();
  await service.download();
  assert.equal(service.install(), false);
  service.invalidate();
  assert.equal(fake.sessions.length, 0);
  assert.equal(fake.quitCalls, 0);
  assert.equal(ultimo().status, 'disabled');
});

test('isUpdatesEnabled: só true explícito liga (ausente = false)', () => {
  assert.equal(isUpdatesEnabled({ updatesEnabled: true }), true);
  for (const pkg of [{}, { updatesEnabled: false }, { updatesEnabled: 'true' }, null, undefined]) assert.equal(isUpdatesEnabled(pkg), false);
});

test('sem conta: signedOut e nenhuma sessão', async () => {
  const { fake, service, ultimo } = montar({ token: null });
  assert.equal(ultimo().status, 'signedOut');
  await service.check();
  assert.equal(ultimo().status, 'signedOut');
  assert.equal(ultimo().message, MENSAGENS.signedOut);
  assert.equal(fake.sessions.length, 0);
});

test('fluxo completo: disponível, baixando, pronto e instalar', async () => {
  const { fake, service, estados, ultimo } = montar();
  assert.equal(ultimo().status, 'idle');
  await service.check();
  assert.equal(fake.sessions[0].token, TOKEN_A);
  assert.deepEqual(ultimo(), { status: 'available', version: '1.2.0', message: 'Atualização disponível: versão 1.2.0.', checkedAt: 1000 });
  assert.ok(estados.some((s) => s.status === 'checking' && s.message === MENSAGENS.checking));
  await service.download();
  assert.ok(estados.some((s) => s.status === 'downloading' && s.percent === 50));
  assert.equal(ultimo().status, 'ready');
  assert.equal(ultimo().message, 'Atualização pronta: versão 1.2.0. Reinicie para instalar.');
  assert.equal(service.install(), true);
  assert.equal(fake.quitCalls, 1);
});

test('sem atualização: idle com mensagem fixa', async () => {
  const { service, ultimo } = montar({ check: () => Promise.resolve(null) });
  await service.check();
  assert.equal(ultimo().status, 'idle');
  assert.equal(ultimo().message, MENSAGENS.upToDate);
});

test('download sem atualização disponível não faz nada', async () => {
  const { fake, service } = montar({ check: () => Promise.resolve(null) });
  await service.download();
  await service.check();
  await service.download();
  assert.equal(fake.sessions[0]?.downloads ?? 0, 0);
});

for (const [nome, erro, chave] of [
  ['401', Object.assign(new Error(ERRO_CRU), { statusCode: 401 }), 'unauthorized'],
  ['403', Object.assign(new Error(ERRO_CRU), { statusCode: 403 }), 'forbidden'],
  ['404', Object.assign(new Error(ERRO_CRU), { statusCode: 404 }), 'notFound'],
  ['offline', new Error(`net::ERR_INTERNET_DISCONNECTED ${ERRO_CRU}`), 'offline'],
  ['DNS', Object.assign(new Error(ERRO_CRU), { code: 'ENOTFOUND' }), 'offline'],
  ['desconhecido', new Error(ERRO_CRU), 'checkFailed'],
  ['versão inválida', null, 'checkFailed'],
]) {
  test(`verificação com erro ${nome}: só mensagem pt-BR predefinida`, async () => {
    const check = erro ? () => Promise.reject(erro) : () => Promise.resolve({ version: '9.9.9<img src=x>' });
    const { service, estados, logs, ultimo } = montar({ check });
    await service.check(); // não rejeita
    assert.equal(ultimo().status, 'error');
    assert.equal(ultimo().reason, chave);
    assert.equal(ultimo().message, MENSAGENS[chave]);
    assert.equal(service.install(), false);
    semSegredos(nome, estados, logs);
    assert.ok(!JSON.stringify(estados).includes('<img'));
  });
}

test('hash inválido no download: integridade, descartado, sem instalar', async () => {
  const erro = Object.assign(new Error(`sha512 checksum mismatch ${ERRO_CRU}`), { code: 'ERR_CHECKSUM_MISMATCH' });
  const { fake, service, estados, logs, ultimo } = montar({ download: () => Promise.reject(erro) });
  await service.check();
  await service.download();
  assert.equal(ultimo().status, 'error');
  assert.equal(ultimo().reason, 'integrity');
  assert.equal(ultimo().message, MENSAGENS.integrity);
  assert.equal(service.install(), false);
  assert.equal(fake.quitCalls, 0);
  semSegredos('hash', estados, logs);
});

test('assinatura do Windows inválida também é integridade', async () => {
  const erro = Object.assign(new Error('not signed'), { code: 'ERR_UPDATER_INVALID_SIGNATURE' });
  const { service, ultimo } = montar({ download: () => Promise.reject(erro) });
  await service.check();
  await service.download();
  assert.equal(ultimo().reason, 'integrity');
});

test('download falha por rede: mensagem de download, sem texto cru', async () => {
  const erro = new Error(`Cannot download "https://objects.githubusercontent.com/x?sig=abc", status 500: ${ERRO_CRU}`);
  const { service, estados, ultimo } = montar({ download: () => Promise.reject(erro) });
  await service.check();
  await service.download();
  assert.equal(ultimo().reason, 'downloadFailed');
  assert.equal(ultimo().message, MENSAGENS.downloadFailed);
  semSegredos('download', estados);
  assert.ok(!JSON.stringify(estados).includes('sig=abc'));
});

test('retorno tardio da verificação após trocar de conta é descartado', async () => {
  const d = adiado();
  const { fake, service, setToken, ultimo } = montar({ check: (s) => (s.token === TOKEN_A ? d.promise : Promise.resolve(null)) });
  const p = service.check();
  setToken(TOKEN_B);
  service.invalidate();
  d.resolve({ version: '1.2.0' });
  await p;
  assert.equal(ultimo().status, 'idle');
  assert.equal(fake.sessions[0].disposed, 1);
  await service.download();
  assert.equal(fake.sessions[0].downloads, 0, 'a sessão antiga não baixa');
});

test('erro tardio da sessão antiga também é descartado', async () => {
  const d = adiado();
  const { service, ultimo } = montar({ check: () => d.promise });
  const p = service.check();
  service.invalidate();
  d.reject(Object.assign(new Error(ERRO_CRU), { statusCode: 401 }));
  await p;
  assert.equal(ultimo().status, 'idle');
});

test('logout: invalidate sem token vai para signedOut', async () => {
  const { service, setToken, ultimo } = montar();
  await service.check();
  setToken(null);
  service.invalidate();
  assert.equal(ultimo().status, 'signedOut');
});

test('install revalida a sessão: token trocado sem invalidate recusa', async () => {
  const { fake, service, setToken, ultimo } = montar();
  await service.check();
  await service.download();
  assert.equal(ultimo().status, 'ready');
  setToken(TOKEN_B);
  assert.equal(service.install(), false);
  assert.equal(fake.quitCalls, 0);
  assert.equal(fake.sessions[0].disposed, 1, 'sessão da conta antiga descartada');
  assert.equal(ultimo().status, 'idle');
});

test('install revalida a sessão: cofre limpo (401 do host) recusa', async () => {
  const { fake, service, setToken, ultimo } = montar();
  await service.check();
  await service.download();
  setToken(null);
  assert.equal(service.install(), false);
  assert.equal(fake.quitCalls, 0);
  assert.equal(ultimo().status, 'signedOut');
});

test('install só uma vez', async () => {
  const { fake, service } = montar();
  await service.check();
  await service.download();
  assert.equal(service.install(), true);
  assert.equal(service.install(), false);
  assert.equal(fake.quitCalls, 1);
});

test('sem concorrência: verificações simultâneas viram uma só', async () => {
  const d = adiado();
  const { fake, service } = montar({ check: () => d.promise });
  const a = service.check(); const b = service.check();
  d.resolve(null);
  await Promise.all([a, b]);
  assert.equal(fake.sessions.length, 1);
  assert.equal(fake.sessions[0].checks, 1);
});

test('verificar durante download ou pronto não reinicia o fluxo', async () => {
  const d = adiado();
  const { fake, service, ultimo } = montar({ download: () => d.promise });
  await service.check();
  const p = service.download();
  await service.check();
  assert.equal(ultimo().status, 'downloading');
  d.resolve();
  await p;
  await service.check();
  assert.equal(ultimo().status, 'ready');
  assert.equal(fake.sessions[0].checks, 1);
  assert.equal(fake.sessions[0].downloads, 1);
});

test('dispose cancela, remove listeners e silencia', async () => {
  const d = adiado();
  const { fake, service, estados } = montar({ download: () => d.promise });
  await service.check();
  const p = service.download();
  const antes = estados.length;
  service.dispose();
  d.resolve();
  await p;
  assert.equal(fake.sessions[0].cancels, 1);
  assert.equal(fake.sessions[0].listeners, 0);
  assert.equal(estados.length, antes, 'nenhum estado depois do dispose');
  await service.check();
  assert.equal(service.install(), false);
  assert.equal(fake.sessions.length, 1);
});

test('makeUpdater que lança não vaza o erro', async () => {
  const estados = [];
  const service = createUpdates({
    makeUpdater: () => { throw new Error(ERRO_CRU); }, getToken: () => TOKEN_A, enabled: true, onState: (s) => estados.push(s),
  });
  await service.check();
  assert.equal(estados[estados.length - 1].reason, 'checkFailed');
  semSegredos('makeUpdater', estados);
});

test('createUpdates exige makeUpdater e getToken quando ligado', () => {
  assert.throws(() => createUpdates({ enabled: true, getToken: () => null }), /makeUpdater/);
  assert.throws(() => createUpdates({ enabled: true, makeUpdater: () => ({}) }), /getToken/);
  assert.doesNotThrow(() => createUpdates({ enabled: false }));
});

test('repositório das atualizações é o mesmo do candidato (release.mjs)', () => {
  const texto = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'release.mjs'), 'utf8');
  const m = texto.match(/const REPO = \{ owner: '([^']+)', repo: '([^']+)' \}/);
  assert.ok(m, 'REPO em release.mjs');
  assert.deepEqual(REPO, { owner: m[1], repo: m[2] });
});

// ---------- electron-updater 6.8.11 real, transporte falso ----------

test('electron-updater fixado em 6.8.11 (dependência de produção, sem módulo nativo)', () => {
  const pkg = require('../package.json');
  assert.equal(pkg.dependencies['electron-updater'], '6.8.11');
  assert.equal(require('electron-updater/package.json').version, '6.8.11');
});

test('semAutorizacaoEmOutraOrigem: mantém na mesma origem, remove em outra', () => {
  const de = { protocol: 'https:', hostname: 'api.github.com', path: '/a', headers: { authorization: 'token x', Cookie: 'c', accept: 'y' } };
  const mesma = semAutorizacaoEmOutraOrigem(de, { protocol: 'https:', hostname: 'API.github.com', path: '/b', headers: { ...de.headers } });
  assert.equal(mesma.headers.authorization, 'token x');
  for (const para of [
    { protocol: 'https:', hostname: 'objects.githubusercontent.com' },
    { protocol: 'http:', hostname: 'api.github.com' },
    { protocol: 'https:', hostname: 'api.github.com', port: '8443' },
  ]) {
    const r = semAutorizacaoEmOutraOrigem(de, { ...para, path: '/b', headers: { ...de.headers, 'Proxy-Authorization': 'p' } });
    assert.equal(r.headers.authorization, undefined, JSON.stringify(para));
    assert.equal(r.headers.Cookie, undefined);
    assert.equal(r.headers['Proxy-Authorization'], undefined);
    assert.equal(r.headers.accept, 'y');
  }
  assert.equal(de.headers.authorization, 'token x', 'não altera as opções originais');
});

const API = 'https://api.github.com';
const LATEST = `${API}/repos/${REPO.owner}/${REPO.repo}/releases/latest`;
const ASSET = (n) => `${API}/repos/${REPO.owner}/${REPO.repo}/releases/assets/${n}`;
const CDN = 'https://objects.githubusercontent.com';
const YML = [
  'version: 1.2.0',
  'files:',
  '  - url: AI-DLC-Workbench-1.2.0-universal.zip',
  '    sha512: aGFzaA==',
  '    size: 10',
  'path: AI-DLC-Workbench-1.2.0-universal.zip',
  'sha512: aGFzaA==',
  "releaseDate: '2026-12-19T00:00:00.000Z'",
].join('\n');

function release() {
  return JSON.stringify({
    tag_name: 'v1.2.0', name: '1.2.0', html_url: 'https://github.com/x/y/releases/tag/v1.2.0',
    assets: [
      { name: 'latest-mac.yml', url: ASSET(1) },
      { name: 'latest.yml', url: ASSET(2) },
      { name: 'AI-DLC-Workbench-1.2.0-universal.zip', url: ASSET(3) },
    ],
  });
}

// Transporte falso no formato do net.request do Electron: com redirect "manual", um 3xx vira o evento 'redirect'
// (modo 'evento'); o modo 'resposta' entrega o 3xx como resposta, como o caminho do Node no HttpExecutor.
function transporte(rotas) {
  const pedidos = [];
  const createRequest = (options, callback) => {
    const req = new EventEmitter();
    req.abort = () => { req.aborted = true; };
    req.followRedirect = () => { throw new Error('followRedirect não deve ser usado'); };
    req.end = () => setImmediate(async () => {
      const url = `${options.protocol || 'https:'}//${options.hostname}${options.port ? `:${options.port}` : ''}${options.path}`;
      pedidos.push({ url, host: options.hostname, headers: { ...options.headers } });
      const r = rotas[url] || { status: 404, body: '' };
      if (r.hold) await r.hold; // resposta retida até o teste liberar
      if (req.aborted) return; // como o net do Electron: pedido abortado não entrega resposta
      if (r.error) { req.emit('error', r.error); return; }
      if (r.redirect && r.modo !== 'resposta') { req.emit('redirect', 302, 'GET', r.redirect); return; }
      const res = Readable.from(r.body === undefined ? [] : [Buffer.from(r.body)]);
      res.statusCode = r.redirect ? 302 : r.status || 200;
      res.statusMessage = 'X';
      res.headers = { ...(r.headers || {}), ...(r.redirect ? { location: r.redirect } : {}) };
      callback(res);
    });
    return req;
  };
  return { pedidos, createRequest };
}

function realUpdater(Classe) {
  const { AppUpdater } = require('electron-updater');
  Classe = Classe || AppUpdater;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-updates-'));
  fs.writeFileSync(path.join(dir, 'app-update.yml'), 'updaterCacheDirName: aidlc-teste\n');
  const app = {
    version: '1.0.0', name: 'AI-DLC Workbench', isPackaged: true,
    appUpdateConfigPath: path.join(dir, 'app-update.yml'), userDataPath: dir, baseCachePath: dir,
    whenReady: () => Promise.resolve(), relaunch() {}, quit() {}, onQuit() {},
  };
  const updater = new Classe(null, app);
  updater.quitArgs = [];
  updater.quitAndInstall = (...a) => { updater.quitArgs.push(a); updater.quitCalls = (updater.quitCalls || 0) + 1; };
  return { updater, dir };
}

async function comEnv(fn) {
  const antes = { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
  process.env.GH_TOKEN = 'ghp_variavel_herdada_GH';
  process.env.GITHUB_TOKEN = 'ghp_variavel_herdada_GITHUB';
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('API real: github privado com token do cofre, sem GH_TOKEN, sem autorização no CDN', () => comEnv(async () => {
  const rotas = {
    [LATEST]: { body: release(), headers: { 'content-type': 'application/json' } },
    [ASSET(1)]: { redirect: `${CDN}/mac.yml?sig=1` },
    [ASSET(2)]: { redirect: `${CDN}/win.yml?sig=2`, modo: 'resposta' },
    [`${CDN}/mac.yml?sig=1`]: { body: YML },
    [`${CDN}/win.yml?sig=2`]: { body: YML },
  };
  const t = transporte(rotas);
  const { updater, dir } = realUpdater();
  const factory = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest });
  const sessao = factory.makeUpdater({ token: TOKEN_A });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.disableDifferentialDownload, true);
  assert.equal(updater.disableWebInstaller, true);
  const r = await sessao.check();
  assert.deepEqual(r, { version: '1.2.0' });
  const api = t.pedidos.filter((p) => p.host === 'api.github.com');
  const cdn = t.pedidos.filter((p) => p.host !== 'api.github.com');
  assert.ok(api.length >= 2 && cdn.length >= 1, JSON.stringify(t.pedidos.map((p) => p.url)));
  for (const p of api) assert.equal(p.headers.authorization, `token ${TOKEN_A}`);
  for (const p of cdn) assert.equal(p.headers.authorization, undefined, `autorização foi para ${p.url}`);
  assert.ok(!JSON.stringify(t.pedidos).includes('ghp_variavel_herdada'));
  sessao.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
}));

test('API real: o 3xx como resposta (caminho do Node) também não leva autorização', () => comEnv(async () => {
  const rotas = {
    [LATEST]: { body: release() },
    [ASSET(1)]: { redirect: `${CDN}/mac.yml`, modo: 'resposta' },
    [ASSET(2)]: { redirect: `${CDN}/win.yml`, modo: 'resposta' },
    [`${CDN}/mac.yml`]: { body: YML },
    [`${CDN}/win.yml`]: { body: YML },
  };
  const t = transporte(rotas);
  const { updater, dir } = realUpdater();
  const sessao = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest }).makeUpdater({ token: TOKEN_A });
  await sessao.check();
  const cdn = t.pedidos.filter((p) => p.host !== 'api.github.com');
  assert.ok(cdn.length >= 1);
  for (const p of cdn) assert.equal(p.headers.authorization, undefined);
  sessao.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
}));

test('API real: a defesa própria tira a autorização mesmo se o builder-util-runtime deixar de tirar', async () => {
  const bur = require(require.resolve('builder-util-runtime', { paths: [path.dirname(require.resolve('electron-updater'))] }));
  const original = bur.HttpExecutor.prepareRedirectUrlOptions;
  // Simula uma regressão da biblioteca: segue o redirect mantendo todos os cabeçalhos.
  bur.HttpExecutor.prepareRedirectUrlOptions = (url, options) => {
    const u = new URL(url);
    return { ...options, headers: { ...options.headers }, protocol: u.protocol, hostname: u.hostname, path: u.pathname + u.search };
  };
  try {
    const t = transporte({
      [LATEST]: { body: release() },
      [ASSET(1)]: { redirect: `${CDN}/mac.yml` },
      [ASSET(2)]: { redirect: `${CDN}/win.yml` },
      [`${CDN}/mac.yml`]: { body: YML },
      [`${CDN}/win.yml`]: { body: YML },
    });
    const { updater, dir } = realUpdater();
    const sessao = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest }).makeUpdater({ token: TOKEN_A });
    await sessao.check();
    const cdn = t.pedidos.filter((p) => p.host !== 'api.github.com');
    assert.ok(cdn.length >= 1);
    for (const p of cdn) assert.equal(p.headers.authorization, undefined);
    sessao.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  } finally {
    bur.HttpExecutor.prepareRedirectUrlOptions = original;
  }
});

test('API real: download com redirect e hash inválido', async () => {
  const { CancellationToken } = require(require.resolve('builder-util-runtime', { paths: [path.dirname(require.resolve('electron-updater'))] }));
  const rotas = {
    [ASSET(3)]: { redirect: `${CDN}/app.zip?sig=3` },
    [`${CDN}/app.zip?sig=3`]: { body: 'conteudo-adulterado' },
  };
  const t = transporte(rotas);
  const { updater, dir } = realUpdater();
  const sessao = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest }).makeUpdater({ token: TOKEN_A });
  const destino = path.join(dir, 'app.zip');
  await assert.rejects(
    updater.httpExecutor.download(new URL(ASSET(3)), destino, {
      headers: { authorization: `token ${TOKEN_A}`, accept: 'application/octet-stream' },
      sha512: 'aGFzaA==', cancellationToken: new CancellationToken(),
    }),
    (e) => e.code === 'ERR_CHECKSUM_MISMATCH',
  );
  assert.equal(t.pedidos[0].headers.authorization, `token ${TOKEN_A}`);
  assert.equal(t.pedidos[1].host, 'objects.githubusercontent.com');
  assert.equal(t.pedidos[1].headers.authorization, undefined);
  sessao.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

for (const [status, chave] of [[401, 'unauthorized'], [403, 'forbidden'], [404, 'notFound']]) {
  test(`API real: ${status} do GitHub vira mensagem ${chave}, sem token nos logs`, async () => {
    const t = transporte({ [LATEST]: { status, body: '{"message":"Bad credentials"}', headers: { 'content-type': 'application/json' } } });
    const { updater, dir } = realUpdater();
    const registros = [];
    const factory = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest });
    const estados = [];
    const service = createUpdates({ makeUpdater: factory.makeUpdater, getToken: () => TOKEN_A, enabled: true, onState: (s) => estados.push(s), log: (l) => registros.push(l) });
    for (const nivel of ['info', 'warn', 'error', 'debug']) {
      const orig = console[nivel];
      console[nivel] = (...a) => registros.push(a.map(String).join(' '));
      registros.restaurar = [...(registros.restaurar || []), () => { console[nivel] = orig; }];
    }
    try { await service.check(); } finally { for (const f of registros.restaurar) f(); }
    const ultimo = estados[estados.length - 1];
    assert.equal(ultimo.reason, chave);
    assert.equal(ultimo.message, MENSAGENS[chave]);
    semSegredos(String(status), estados, registros);
    service.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('API real: offline vira mensagem offline', async () => {
  const t = transporte({ [LATEST]: { error: new Error('net::ERR_INTERNET_DISCONNECTED') } });
  const { updater, dir } = realUpdater();
  const factory = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest });
  const estados = [];
  const service = createUpdates({ makeUpdater: factory.makeUpdater, getToken: () => TOKEN_A, enabled: true, onState: (s) => estados.push(s) });
  await service.check();
  assert.equal(estados[estados.length - 1].reason, 'offline');
  service.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('API real: sessão descartada não manda mais o token', async () => {
  const t = transporte({ [LATEST]: { body: release() } });
  const { updater, dir } = realUpdater();
  const factory = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest });
  const sessao = factory.makeUpdater({ token: TOKEN_A });
  sessao.dispose();
  await assert.rejects(updater.checkForUpdates());
  assert.equal(t.pedidos.filter((p) => p.headers.authorization).length, 0);
  assert.equal(updater.updateInfoAndProvider, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('build interno: a fábrica nem carrega o electron-updater', async () => {
  let carregou = 0;
  const factory = createElectronUpdaterFactory({ loadUpdater: () => { carregou++; throw new Error('não devia'); } });
  const service = createUpdates({ makeUpdater: factory.makeUpdater, getToken: () => TOKEN_A, enabled: false });
  await service.check();
  await service.download();
  assert.equal(service.install(), false);
  assert.equal(carregou, 0);
});

// ---------- fábrica real: download, troca de conta e instalação ----------

// AppUpdater real cujo doDownloadUpdate segue o caminho de download completo do MacUpdater (executeDownload real +
// httpExecutor.download real), sem o proxy do Squirrel: o que muda entre sessões (provedor, token, cabeçalhos,
// cancelamento, listeners) é todo do electron-updater 6.8.11.
function classeQueBaixa() {
  const { AppUpdater } = require('electron-updater');
  return class extends AppUpdater {
    doDownloadUpdate(o) {
      const arquivo = o.updateInfoAndProvider.provider.resolveFiles(o.updateInfoAndProvider.info)[0];
      return this.executeDownload({
        fileExtension: 'zip', fileInfo: arquivo, downloadUpdateOptions: o,
        task: (destino, opcoes) => this.httpExecutor.download(arquivo.url, destino, opcoes),
        done: async (ev) => { this.emit('update-downloaded', ev); return []; },
      });
    }
  };
}

const ZIP = 'conteudo-do-zip-1.2.0';
const SHA = require('node:crypto').createHash('sha512').update(ZIP).digest('base64');
const YML_OK = YML.replace(/aGFzaA==/g, SHA).replace('size: 10', `size: ${ZIP.length}`);

function rotasComDownload(hold) {
  return {
    [LATEST]: { body: release() },
    [ASSET(1)]: { redirect: `${CDN}/mac.yml` },
    [ASSET(2)]: { redirect: `${CDN}/win.yml` },
    [`${CDN}/mac.yml`]: { body: YML_OK },
    [`${CDN}/win.yml`]: { body: YML_OK },
    [ASSET(3)]: { redirect: `${CDN}/app.zip` },
    [`${CDN}/app.zip`]: { body: ZIP, headers: { 'content-length': String(ZIP.length) }, hold },
  };
}

function servicoReal({ hold } = {}) {
  const t = transporte(rotasComDownload(hold));
  const { updater, dir } = realUpdater(classeQueBaixa());
  const factory = createElectronUpdaterFactory({ loadUpdater: () => updater, createRequest: t.createRequest });
  const tokens = [];
  const makeUpdater = (o) => { tokens.push(o.token); return factory.makeUpdater(o); };
  let token = TOKEN_A;
  const estados = [];
  const service = createUpdates({ makeUpdater, getToken: () => token, enabled: true, onState: (s) => estados.push(s) });
  return { t, updater, dir, factory, tokens, service, estados, setToken: (x) => { token = x; }, ultimo: () => estados[estados.length - 1] };
}

test('fábrica real: troca de conta durante o download descarta a sessão A e B só usa o próprio token', async () => {
  const retido = adiado();
  const r = servicoReal({ hold: retido.promise });
  await r.service.check();
  assert.equal(r.ultimo().status, 'available');
  const pending = r.service.download();
  // espera o pedido do zip chegar ao CDN (download de A em curso)
  while (!r.t.pedidos.some((p) => p.url === `${CDN}/app.zip`)) await new Promise((res) => setImmediate(res));
  assert.equal(r.ultimo().status, 'downloading');
  assert.equal(r.updater.listenerCount('download-progress'), 1);
  const pedidosDeA = r.t.pedidos.length;

  r.setToken(TOKEN_B);
  r.service.invalidate();
  assert.equal(r.factory.sessoesVivas(), 0, 'sessão A descartada');
  assert.equal(r.updater.listenerCount('download-progress'), 0, 'listeners de A removidos');
  assert.equal(r.updater.updateInfoAndProvider, null);
  const depoisDoInvalidate = r.estados.length;

  // eventos tardios de A: progresso, baixado e erro não mudam nada
  retido.resolve();
  r.updater.emit('download-progress', { percent: 99 });
  r.updater.emit('update-downloaded', { version: '1.2.0', downloadedFile: '/tmp/x' });
  r.updater.emit('error', Object.assign(new Error(ERRO_CRU), { statusCode: 401 }), 'tardio');
  await pending;
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(r.estados.length, depoisDoInvalidate, 'nenhum estado depois do invalidate');
  assert.equal(r.ultimo().status, 'idle');
  assert.equal(r.service.install(), false);
  assert.equal(r.updater.quitCalls || 0, 0);
  assert.equal(r.t.pedidos.length, pedidosDeA, 'o download abortado de A não fez novos pedidos');

  // sessão B: segundo makeUpdater, outro token
  await r.service.check();
  assert.deepEqual(r.tokens, [TOKEN_A, TOKEN_B]);
  assert.equal(r.ultimo().status, 'available');
  await r.service.download();
  assert.equal(r.ultimo().status, 'ready');
  const deB = r.t.pedidos.slice(pedidosDeA);
  const apiB = deB.filter((p) => p.host === 'api.github.com');
  assert.ok(apiB.length >= 3, 'B consultou a API e baixou o zip');
  for (const p of apiB) assert.equal(p.headers.authorization, `token ${TOKEN_B}`);
  for (const p of deB.filter((x) => x.host !== 'api.github.com')) assert.equal(p.headers.authorization, undefined);
  assert.ok(!JSON.stringify(deB).includes(TOKEN_A), 'nenhum pedido de B leva o token de A');
  r.service.dispose();
  fs.rmSync(r.dir, { recursive: true, force: true });
});

test('fábrica real: download concluído e install() revalidado chega ao quitAndInstall', async () => {
  const r = servicoReal();
  await r.service.check();
  await r.service.download();
  assert.equal(r.ultimo().status, 'ready');
  assert.ok(r.estados.some((s) => s.status === 'downloading' && s.percent === 100), 'progresso real repassado');
  assert.equal(r.updater.listenerCount('download-progress'), 0, 'listener de progresso solto ao terminar');
  for (const p of r.t.pedidos.filter((x) => x.host === 'api.github.com')) assert.equal(p.headers.authorization, `token ${TOKEN_A}`);
  assert.equal(r.service.install(), true);
  assert.deepEqual(r.updater.quitArgs, [[false, true]]);
  assert.equal(r.service.install(), false, 'só uma vez');
  assert.equal(r.updater.quitCalls, 1);
  r.service.dispose();
  fs.rmSync(r.dir, { recursive: true, force: true });
});

test('fábrica real: token trocado depois de pronto não instala', async () => {
  const r = servicoReal();
  await r.service.check();
  await r.service.download();
  assert.equal(r.ultimo().status, 'ready');
  r.setToken(TOKEN_B);
  assert.equal(r.service.install(), false);
  assert.equal(r.updater.quitCalls || 0, 0);
  assert.equal(r.factory.sessoesVivas(), 0);
  fs.rmSync(r.dir, { recursive: true, force: true });
});
