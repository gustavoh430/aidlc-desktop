'use strict';
// Motor como serviço da squad (incremento 9): config, autenticação, papel por membro, entregas e repositório da squad.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { dispatch } = require('@aidlc/engine/src/core/actions');
const { buildFixture, MARKETPLACE } = require('@aidlc/engine/src/core/fixture');
const { makeCtx } = require('@aidlc/engine/src/core/util');
const { Engine } = require('@aidlc/engine/src/engine');
const { Repo } = require('@aidlc/engine/src/git/repo');
const { parseConfig, readConfig, issueToken, memberOfToken, ConfigError } = require('../src/config');
const { createSquadService } = require('../src/service');
const { createHttpServer } = require('../src/http');
const { createHttpClient, baseUrl } = require('@aidlc/mcp/src/http-client');
const cli = require('@aidlc/cli/src/cli');
const { main: servico } = require('../src/main');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-servico-ação '));
const gitconfig = path.join(tmp, 'gitconfig');
fs.writeFileSync(gitconfig, '[user]\n\tname = Teste Fictício\n\temail = teste@exemplo.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
process.env.GIT_CONFIG_GLOBAL = gitconfig;
let seq = 0;
const dir = () => { const d = path.join(tmp, `caso-${++seq}`); fs.mkdirSync(d, { recursive: true }); return d; };

function readyState() {
  let s = buildFixture();
  for (const a of ['setup.fillExample', 'setup.complete']) s = dispatch(s, a, {}, makeCtx({ listings: MARKETPLACE })).state;
  return s;
}

/** Sobe serviço + HTTP numa porta livre. tokens: { membro: token }. */
async function subir({ aceitarEntregas = false, membros = ['mb-bruno', 'mb-carla'], state = readyState(), repoDir = null } = {}) {
  const d = dir();
  const cfgFile = path.join(d, 'servico.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ aceitarEntregas }));
  const tokens = {};
  for (const m of membros) tokens[m] = issueToken(cfgFile, m);
  const statePath = path.join(d, 'state.json');
  if (state) fs.writeFileSync(statePath, JSON.stringify(state));
  const { config } = readConfig(cfgFile);
  const logs = [];
  const service = createSquadService({ statePath, repoDir, config, log: (l) => logs.push(l) });
  await service.init();
  const web = createHttpServer({ service, config, log: (l) => logs.push(l) });
  const addr = await web.listen(0, '127.0.0.1');
  const url = `http://127.0.0.1:${addr.port}`;
  const post = (rota, body, token) => fetch(`${url}/v1/${rota}`, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, token ? { authorization: `Bearer ${token}` } : {}), body: typeof body === 'string' ? body : JSON.stringify(body || {}) });
  return { url, tokens, service, web, statePath, cfgFile, logs, post, async fim() { await web.close(); service.close(); } };
}

test('config: padrões, validação e TLS obrigatório fora da máquina', () => {
  const c = parseConfig({});
  assert.deepEqual([c.host, c.porta, c.aceitarEntregas, c.tls, c.membros], ['127.0.0.1', 7420, false, null, []]);
  assert.throws(() => parseConfig({ host: '0.0.0.0' }), /tls/);
  assert.throws(() => parseConfig({ porta: 0 }), ConfigError);
  assert.throws(() => parseConfig({ membros: [{ membro: 'x', tokenSha256: 'abc' }] }), /aidlc-servico token/);
  assert.equal(parseConfig({ host: '0.0.0.0', tls: { cert: 'c.pem', key: 'k.pem' } }, '/base').tls.cert, path.resolve('/base', 'c.pem'));
});

test('token: só o hash vai para o arquivo (modo 600); reemitir troca o token', () => {
  const f = path.join(dir(), 'servico.json');
  const t1 = issueToken(f, 'mb-bruno');
  const texto = fs.readFileSync(f, 'utf8');
  assert.ok(!texto.includes(t1));
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const { config } = readConfig(f);
  assert.equal(memberOfToken(config, t1), 'mb-bruno');
  const t2 = issueToken(f, 'mb-bruno');
  const c2 = readConfig(f).config;
  assert.equal(c2.membros.length, 1);
  assert.equal(memberOfToken(c2, t1), null);
  assert.equal(memberOfToken(c2, t2), 'mb-bruno');
  assert.equal(memberOfToken(c2, ''), null);
});

test('HTTP: saúde sem token; rotas exigem token válido, JSON e POST', async () => {
  const s = await subir();
  try {
    const saude = await (await fetch(`${s.url}/v1/saude`)).json();
    assert.equal(saude.ok, true);
    assert.equal((await s.post('status', {})).status, 401);
    assert.equal((await s.post('status', {}, 'aidlc_errado_123')).status, 401);
    assert.equal((await fetch(`${s.url}/v1/status`, { headers: { authorization: `Bearer ${s.tokens['mb-bruno']}` } })).status, 405);
    assert.equal((await s.post('nada', {}, s.tokens['mb-bruno'])).status, 404);
    assert.equal((await s.post('status', '[1]', s.tokens['mb-bruno'])).status, 400);
    assert.equal((await s.post('status', { x: 'a'.repeat(400 * 1024) }, s.tokens['mb-bruno'])).status, 413);
    const ok = await (await s.post('status', {}, s.tokens['mb-bruno'])).json();
    assert.equal(ok.ok, true);
    assert.ok(ok.result.demands.length > 0);
    assert.ok(!s.logs.some((l) => l.includes(s.tokens['mb-bruno'])), 'o token não vai para o log');
  } finally { await s.fim(); }
});

test('HTTP: tokens errados demais do mesmo endereço recebem 429', async () => {
  const s = await subir();
  try {
    for (let i = 0; i < 20; i++) await s.post('status', {}, `aidlc_errado_${i}xxxxxx`);
    assert.equal((await s.post('status', {}, s.tokens['mb-bruno'])).status, 429);
  } finally { await s.fim(); }
});

test('papel por membro: "Sua vez" e o próximo passo seguem o dono do token', async () => {
  const s = await subir();
  try {
    const de = async (m) => (await (await s.post('proximo', {}, s.tokens[m])).json()).result.items;
    const bruno = await de('mb-bruno');
    const carla = await de('mb-carla');
    assert.notDeepEqual(bruno.filter((i) => i.mine).map((i) => `${i.demandKey}|${i.phaseKey}`), carla.filter((i) => i.mine).map((i) => `${i.demandKey}|${i.phaseKey}`));
  } finally { await s.fim(); }
});

test('entregas: desligadas por padrão; ligadas, gravam com a regra de papel e persistem', async () => {
  {
    const s = await subir();
    try {
      const r = await (await s.post('entregar', { demanda: 'x', fase: 'y', conteudo: '# a' }, s.tokens['mb-bruno'])).json();
      assert.deepEqual([r.ok, r.code], [false, 'DELIVERY_DISABLED']);
    } finally { await s.fim(); }
  }
  const s = await subir({ aceitarEntregas: true });
  try {
    let alvo = null;
    let dono = null;
    for (const m of ['mb-bruno', 'mb-carla']) {
      const items = (await (await s.post('proximo', {}, s.tokens[m])).json()).result.items;
      alvo = items.find((i) => i.mine && i.kind === 'execute' && i.artifact && !i.running);
      if (alvo) { dono = m; break; }
    }
    assert.ok(alvo, 'algum membro tem uma fase para executar');
    const outro = dono === 'mb-bruno' ? 'mb-carla' : 'mb-bruno';
    const corpo = `# Artefato\n\n${alvo.artifact.sections.map((x) => `## ${x.title}\n\nConteúdo (suposição).\n`).join('\n')}`;
    const negado = await (await s.post('entregar', { demanda: alvo.demandKey, fase: alvo.phaseKey, conteudo: corpo }, s.tokens[outro])).json();
    if (!negado.ok) assert.equal(negado.code, 'FORBIDDEN');
    const r = await (await s.post('entregar', { demanda: alvo.demandKey, fase: alvo.phaseKey, conteudo: corpo, cliente: 'teste' }, s.tokens[dono])).json();
    assert.equal(r.ok, true, r.message);
    const salvo = JSON.parse(fs.readFileSync(s.statePath, 'utf8'));
    const d = salvo.demands.find((x) => x.key === alvo.demandKey);
    assert.ok(d.phases.some((p) => (p.artifacts || []).some((a) => a.content === corpo)));
    assert.ok(s.logs.some((l) => /entrega de mb-/.test(l)));
  } finally { await s.fim(); }
});

test('membro do token que não está na squad é recusado', async () => {
  const s = await subir({ membros: ['Fulano Inexistente'] });
  try {
    const r = await (await s.post('status', {}, s.tokens['Fulano Inexistente'])).json();
    assert.deepEqual([r.ok, r.code], [false, 'MEMBER_UNKNOWN']);
    assert.ok(s.logs.some((l) => /não é membro da squad/.test(l)));
  } finally { await s.fim(); }
});

test('repositório da squad: o serviço lê a squad e as demandas do clone, sem tela de primeiro uso', async () => {
  const repoDir = path.join(dir(), 'squad repo');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir });
  // um "app" cria a estrutura .aidlc/ no repositório
  let saved = readyState();
  const app = new Engine({ managed: false, repo: new Repo(repoDir), load: () => saved, save: async (x) => { saved = x; }, onState() {}, onProgress() {}, onNotices() {}, onEffect() {} });
  await app.init();
  await app.connectNow({ includeLocal: true });
  app.dispose();
  assert.ok(fs.existsSync(path.join(repoDir, '.aidlc', 'squad.json')));
  const s = await subir({ state: null, repoDir });
  try {
    const r = await (await s.post('status', {}, s.tokens['mb-bruno'])).json();
    assert.equal(r.ok, true, r.message);
    assert.equal(r.result.squad, saved.workspace.name);
    assert.equal(r.result.demands.length, saved.demands.length);
  } finally { await s.fim(); }
});

test('sem repositório e sem squad cadastrada, o serviço não sobe', async () => {
  const d = dir();
  const service = createSquadService({ statePath: path.join(d, 'state.json'), config: parseConfig({}) });
  await assert.rejects(service.init(), /squad não está cadastrada/);
  service.close();
});

test('cliente HTTP e comando aidlc com AIDLC_SERVIDOR', async () => {
  assert.throws(() => baseUrl('http://exemplo.test'), /https/);
  assert.throws(() => baseUrl('https://u:p@exemplo.test'), /usuário ou senha/);
  assert.equal(baseUrl('https://exemplo.test/aidlc/'), 'https://exemplo.test/aidlc');
  const s = await subir();
  try {
    const c = createHttpClient({ url: s.url, token: s.tokens['mb-bruno'] });
    assert.ok((await c.call('status', {})).demands.length > 0);
    assert.equal((await c.call('ping')).servico, 'aidlc');
    await assert.rejects(c.call('open', {}), /não abre o app/);
    await assert.rejects(createHttpClient({ url: s.url }).call('status', {}), /AIDLC_TOKEN/);
    await assert.rejects(createHttpClient({ url: s.url, token: 'aidlc_ruim_000000' }).call('status', {}), (e) => e.code === 'UNAUTHORIZED');
    await assert.rejects(createHttpClient({ url: 'http://127.0.0.1:1', token: 'x'.repeat(20) }).call('status', {}), (e) => e.code === 'SERVICE_DOWN');
    let out = '';
    let errOut = '';
    const code = await cli.main(['status', '--json'], { env: { AIDLC_SERVIDOR: s.url, AIDLC_TOKEN: s.tokens['mb-bruno'] }, stdout: { write: (t) => { out += t; } }, stderr: { write: (t) => { errOut += t; } } });
    assert.equal(code, 0, errOut);
    assert.ok(JSON.parse(out).demands.length > 0);
  } finally { await s.fim(); }
});

test('aidlc-servico: ajuda, token e erros de uso', async () => {
  let out = '';
  const io = { stdout: { write: (t) => { out += t; } }, stderr: { write: (t) => { out += t; } } };
  assert.equal(await servico(['--help'], io), 0);
  assert.match(out, /aidlc-servico iniciar/);
  const f = path.join(dir(), 'servico.json');
  out = '';
  assert.equal(await servico(['token', '--config', f, '--membro', 'mb-bruno'], io), 0);
  const token = out.trim().split('\n').pop();
  assert.equal(memberOfToken(readConfig(f).config, token), 'mb-bruno');
  out = '';
  assert.equal(await servico(['iniciar', '--config', f], io), 1);
  assert.match(out, /--estado/);
  assert.equal(await servico(['qualquer'], io), 2);
});
