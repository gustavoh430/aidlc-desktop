'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Engine } = require('../src/engine');
const { createAct, createRepoService, TokenRepo, tokenEnv } = require('../src/host');
const { managedParents } = require('../src/git/repo');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-hostrepo-'));
const gitconfig = path.join(tmp, 'gitconfig');
fs.writeFileSync(gitconfig, '[user]\n\tname = Teste Fictício\n\temail = teste@exemplo.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
process.env.GIT_CONFIG_GLOBAL = gitconfig;
const g = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();
const TOKEN = 'gho_falso123';

let seq = 0;
function bareOrigin() {
  const dir = path.join(tmp, 'Área de Teste', `origem-${++seq}.git`);
  fs.mkdirSync(dir, { recursive: true });
  g(dir, 'init', '-q', '--bare', '-b', 'main');
  return dir;
}

/** Engine local com cadastro pronto apontando para repo; devolve também o serviço e o que a interface recebeu. */
async function setup(repo, o = {}) {
  let stored;
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); },
    repo: null, managed: true, requireRepo: false,
    onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {},
    onSalvage: (items, reason) => svc.onSalvage(items, reason),
  });
  await e.init();
  const act = createAct(e);
  const ok = async (a, p) => { const r = await act(a, p); assert.ok(r.ok, `${a}: ${r.error && r.error.message}`); return r.result; };
  await ok('setup.fillExample');
  await ok('setup.complete');
  if (repo) await ok('settings.save', Object.assign({}, e.state.workspace, { repo }));
  else e.state.workspace.repo = '';
  const seen = { notify: [], status: [], flow: 0, salvaged: [], logs: [], confirms: [] };
  const ui = {
    notify: (level, text, action) => seen.notify.push({ level, text, action }),
    confirm: async (m, b) => { seen.confirms.push({ m, b }); return o.confirm !== false; },
    status: (t, ms) => seen.status.push({ t, ms }),
    openSalvaged: (items, reason) => seen.salvaged.push({ items, reason }),
    showRepoFlow: () => { seen.flow += 1; },
  };
  const storageDir = path.join(tmp, 'Armazém', String(++seq));
  const svc = createRepoService({ engine: e, act, ui, log: (t) => seen.logs.push(t), storageDir, getToken: o.getToken, git: o.git });
  return { e, act, ok, svc, seen, storageDir };
}

/** Publica no origin uma estrutura .aidlc/ (com a demanda do exemplo, se houver) pelo motor de outra máquina. */
async function seedOrigin(origin) {
  const a = await setup(origin);
  const dir = path.join(tmp, 'semente', String(++seq));
  g(tmp, 'clone', '-q', origin, dir);
  a.e.setRepo(new TokenRepo(dir, { managed: true }));
  a.e.o.requireRepo = true;
  assert.equal((await a.ok('repo.connect', { includeLocal: true })).created, true);
  const keys = a.e.state.demands.map((d) => d.key);
  a.e.dispose();
  return keys;
}

test('sem workspace.repo: aviso exato e nada é clonado', async () => {
  const { svc, seen } = await setup(null);
  const r = await svc.clone();
  assert.equal(r.ok, false);
  assert.deepEqual(seen.notify, [{ level: 'warn', text: 'Cadastre o repositório de artefatos da squad em Configurações e equipe.', action: undefined }]);
});

test('origin vazio: clone pede o diálogo; connect com includeLocal cria .aidlc/ no origin', async (t) => {
  const origin = bareOrigin();
  const { e, ok, svc, seen, storageDir } = await setup(origin);
  t.after(() => e.dispose());
  const r = await svc.clone();
  assert.equal(r.ok, true);
  assert.equal(seen.flow, 1);
  assert.equal(e.connected, false);
  assert.equal(e.o.requireRepo, true);
  // No Windows o clone vai para o caminho curto em %LOCALAPPDATA%; nos outros, para dentro de storageDir.
  assert.ok(svc.cloneRoot() && managedParents(origin, { storageDir }).some((p) => svc.cloneRoot().startsWith(p)));
  assert.equal((await ok('repo.connect', { includeLocal: true })).created, true);
  // O push tem de ter dado certo (se não, o motivo aparece aqui); a branch é a do clone, que no Windows pode não ser a main.
  assert.ok(!e.info.pendingPush, `push pendente: ${e.info.lastError}`);
  assert.match(g(origin, 'log', '--oneline', '--all'), /estrutura padrão/);
});

test('origin com estrutura e estado sem demandas locais: conecta sozinho e avisa', async (t) => {
  const origin = bareOrigin();
  await seedOrigin(origin);
  const { e, svc, seen } = await setup(origin);
  t.after(() => e.dispose());
  e.state.demands = [];
  assert.equal((await svc.clone()).ok, true);
  assert.equal(e.connected, true);
  assert.equal(seen.flow, 0);
  assert.equal(seen.status.length, 1);
  assert.match(seen.status[0].t, /clonado e conectado/);
});

test('origin com estrutura e demanda só local: não conecta, pede o diálogo e expõe a chave', async (t) => {
  const origin = bareOrigin();
  const sementes = await seedOrigin(origin);
  const { e, ok, svc, seen } = await setup(origin);
  t.after(() => e.dispose());
  e.state.demands = e.state.demands.filter((d) => !sementes.includes(d.key));
  const local = await ok('demand.create', { title: 'Só nesta máquina', workflowId: e.state.workflows[0].id });
  assert.ok(local);
  const key = e.state.demands.find((d) => d.title === 'Só nesta máquina').key;
  assert.equal((await svc.clone()).ok, true);
  assert.equal(e.connected, false);
  assert.equal(seen.flow, 1);
  assert.equal(svc.connectPolicy(), 'ask');
  assert.deepEqual(svc.localOnlyKeys(), [key]);
  assert.equal(seen.status.length, 0);
});

test('rebind liga e desliga requireRepo', async (t) => {
  const origin = bareOrigin();
  await seedOrigin(origin);
  const { e, ok, svc } = await setup(origin);
  t.after(() => e.dispose());
  e.state.demands = [];
  await svc.clone();
  assert.equal(e.o.requireRepo, true);
  // outro cadastro, sem clone: volta ao modo local
  await ok('settings.save', Object.assign({}, e.state.workspace, { repo: bareOrigin() }));
  await svc.rebind();
  assert.equal(e.repo, null);
  assert.equal(e.o.requireRepo, false);
  // volta ao cadastro com clone: religa sem rede e conecta
  await ok('settings.save', Object.assign({}, e.state.workspace, { repo: origin }));
  await svc.rebind();
  assert.ok(e.repo);
  assert.equal(e.o.requireRepo, true);
  assert.equal(e.connected, true);
});

test('bindFromState liga o clone existente sem rede', async (t) => {
  const origin = bareOrigin();
  await seedOrigin(origin);
  const a = await setup(origin);
  t.after(() => a.e.dispose());
  a.e.state.demands = [];
  await a.svc.clone();
  const b = await setup(origin);
  t.after(() => b.e.dispose());
  const svc2 = createRepoService({ engine: b.e, act: b.act, ui: { notify() {}, confirm() {}, status() {}, openSalvaged() {}, showRepoFlow() {} }, log() {}, storageDir: a.storageDir, git: async () => { throw new Error('sem rede'); } });
  svc2.bindFromState();
  assert.equal(b.e.repo.root, a.svc.cloneRoot());
  assert.equal(b.e.o.requireRepo, true);
});

test('reclone: cancelar não apaga; confirmar abre o item não publicado e baixa de novo', async (t) => {
  const origin = bareOrigin();
  const sementes = await seedOrigin(origin);
  const a = await setup(origin, { confirm: false });
  t.after(() => a.e.dispose());
  a.e.state.demands = [];
  await a.svc.clone();
  assert.equal(a.e.connected, true);
  const root = a.svc.cloneRoot();
  const key = sementes[0];
  const arq = path.join(root, '.aidlc', 'demands', key, 'artefatos');
  fs.mkdirSync(arq, { recursive: true });
  const file = path.join(arq, 'a.md');
  fs.writeFileSync(file, 'edição não publicada');

  assert.equal(await a.svc.reclone(), false);
  assert.ok(fs.existsSync(file));
  assert.match(a.seen.confirms[0].m, /Clonar de novo apaga o clone do app/);
  assert.equal(a.seen.confirms[0].b, 'Clonar de novo');

  const b = await setup(origin, { confirm: true });
  t.after(() => b.e.dispose());
  b.e.state.demands = [];
  await b.svc.clone();
  const root2 = b.svc.cloneRoot();
  const arq2 = path.join(root2, '.aidlc', 'demands', key, 'artefatos');
  fs.mkdirSync(arq2, { recursive: true });
  fs.writeFileSync(path.join(arq2, 'a.md'), 'minha edição');
  assert.equal(await b.svc.reclone(), true);
  assert.equal(b.seen.salvaged.length, 1);
  assert.ok(b.seen.salvaged[0].items.some((i) => i.content === 'minha edição'));
  assert.match(b.seen.notify.find((n) => n.level === 'warn').text, /Abri 1 item\(ns\) não publicado\(s\)/);
  assert.ok(fs.existsSync(b.svc.cloneRoot()));
  assert.equal(fs.existsSync(path.join(b.svc.cloneRoot(), '.aidlc', 'demands', key, 'artefatos', 'a.md')), false);
  assert.equal(b.e.o.requireRepo, true);
});

test('onSalvage sem itens avisa que não havia edição', async (t) => {
  const { e, svc, seen } = await setup(bareOrigin());
  t.after(() => e.dispose());
  svc.onSalvage([], 'clone danificado');
  assert.deepEqual(seen.notify.map((n) => [n.level, n.text]), [['info', 'AI-DLC: o clone do app foi restaurado a partir do remoto (clone danificado). Não havia edição pendente.']]);
  assert.equal(seen.salvaged.length, 0);
});

test('syncNow conectado chama repo.sync e checking volta a false; sem conexão pede o diálogo', async (t) => {
  const origin = bareOrigin();
  await seedOrigin(origin);
  const { e, svc, seen } = await setup(origin);
  t.after(() => e.dispose());
  e.state.demands = [];
  await svc.clone();
  const chamadas = [];
  const sync = e.handle.bind(e);
  e.handle = (req) => { if (req.action === 'repo.sync') chamadas.push(e.info.checking); return sync(req); };
  assert.deepEqual(await svc.syncNow(), { ok: true });
  assert.deepEqual(chamadas, [true]);
  assert.equal(e.info.checking, false);
  assert.equal(seen.status.at(-1).t, 'AI-DLC: sincronizado.');
  assert.equal(seen.status.at(-1).ms, 4000);
  e.connected = false;
  assert.deepEqual(await svc.syncNow(), { ok: false });
  assert.equal(seen.flow, 1);
});

// ---- token: git falso ----
const AUTH_FAIL = { code: 128, stdout: '', stderr: 'fatal: Authentication failed for \'https://github.com/acme/sq.git/\'', timedOut: false };
function fakeGit(origin) {
  const calls = [];
  const fn = async (cwd, args, opts) => {
    calls.push({ cwd, args, env: opts && opts.env });
    const comToken = opts && opts.env && Object.values(opts.env).some((v) => String(v).startsWith('AUTHORIZATION: basic'));
    if (args[0] === 'remote') return { code: 0, stdout: `${origin}\n`, stderr: '' };
    if (['clone', 'push', 'fetch'].includes(args.find((a) => ['clone', 'push', 'fetch'].includes(a)))) {
      if (!comToken) return AUTH_FAIL;
      if (args.includes('clone')) fs.mkdirSync(path.join(args.at(-1), '.git'), { recursive: true });
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  fn.calls = calls;
  return fn;
}

test('token: clone recusado repete uma vez com extraheader; nada do token em argv nem em log', async (t) => {
  const git = fakeGit('https://github.com/acme/sq.git');
  const { e, svc, seen } = await setup('acme/sq', { git, getToken: async () => TOKEN });
  t.after(() => e.dispose());
  const r = await svc.cloneWithFallback('https://github.com/acme/sq.git', path.join(tmp, 'pai-token'));
  assert.equal(r.ok, true);
  const clones = git.calls.filter((c) => c.args.includes('clone'));
  assert.equal(clones.length, 2);
  assert.equal(clones[0].env, undefined);
  const n = Number(require('../src/git/repo').gitEnv().GIT_CONFIG_COUNT) || 0;
  assert.equal(clones[1].env[`GIT_CONFIG_KEY_${n}`], 'http.https://github.com/.extraheader');
  assert.equal(clones[1].env[`GIT_CONFIG_VALUE_${n}`], `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`);
  assert.ok(clones[1].args.includes('--'));
  for (const c of git.calls) assert.ok(!JSON.stringify(c.args).includes(TOKEN));
  const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  for (const l of seen.logs) { assert.ok(!l.includes(TOKEN)); assert.ok(!l.includes(b64)); }
});

test('token: push de TokenRepo repete com o token; commit nunca recebe o env do token', async () => {
  const git = fakeGit('https://github.com/acme/sq.git');
  const repo = new TokenRepo(path.join(tmp, 'qualquer'), { managed: true, getToken: () => TOKEN, git });
  await repo.run(['push', '-q', '-u', 'origin', 'HEAD']);
  await repo.run(['commit', '-q', '-m', 'x']);
  const pushes = git.calls.filter((c) => c.args[0] === 'push');
  assert.equal(pushes.length, 2);
  assert.ok(pushes[1].env);
  const commits = git.calls.filter((c) => c.args[0] === 'commit');
  assert.equal(commits.length, 1);
  assert.equal(commits[0].env, undefined);
  for (const c of git.calls) assert.ok(!JSON.stringify(c.args).includes(TOKEN));
});

test('token: sem getToken é um Repo comum; origin local nunca usa o token', async () => {
  const git = fakeGit('https://github.com/acme/sq.git');
  const plain = new TokenRepo(path.join(tmp, 'x'), { managed: true, git });
  await plain.run(['push']);
  assert.equal(git.calls.filter((c) => c.args[0] === 'push').length, 1);
  const local = fakeGit('/tmp/origem.git');
  const repo = new TokenRepo(path.join(tmp, 'y'), { managed: true, getToken: () => TOKEN, git: local });
  const r = await repo.run(['push']);
  assert.equal(r.code, 128);
  assert.equal(local.calls.filter((c) => c.args[0] === 'push').length, 1);
});

test('token: recusa sem login acrescenta o convite a entrar e não há segunda tentativa sem token', async (t) => {
  const git = fakeGit('x');
  const { e, svc, seen } = await setup('https://github.com/acme/sq.git', { git });
  t.after(() => e.dispose());
  const r = await svc.clone();
  assert.equal(r.ok, false);
  assert.match(seen.notify[0].text, /Não foi possível clonar https:\/\/github\.com\/acme\/sq\.git: .*Authentication failed.* nunca pede senha\. Entre no GitHub em Configurações → Conta do GitHub\.$/);
  assert.equal(git.calls.filter((c) => c.args.includes('clone')).length, 1);
});

function windowsTokenEnv(entries) {
  const original = process.env;
  try {
    process.env = { ...original, GIT_CONFIG_COUNT: String(entries.length) };
    entries.forEach(([key, value], index) => {
      process.env[`GIT_CONFIG_KEY_${index}`] = key;
      process.env[`GIT_CONFIG_VALUE_${index}`] = value;
    });
    return tokenEnv(TOKEN, 'win32');
  } finally {
    process.env = original;
  }
}

test('tokenEnv usa o próximo índice após entradas herdadas no Windows', () => {
  const env = windowsTokenEnv([['demo.first', 'um'], ['demo.second', 'dois']]);
  assert.equal(env.GIT_CONFIG_COUNT, '4');
  assert.equal(env.GIT_CONFIG_KEY_0, 'demo.first');
  assert.equal(env.GIT_CONFIG_VALUE_0, 'um');
  assert.equal(env.GIT_CONFIG_KEY_1, 'demo.second');
  assert.equal(env.GIT_CONFIG_VALUE_1, 'dois');
  assert.equal(env.GIT_CONFIG_KEY_2, 'core.longpaths');
  assert.equal(env.GIT_CONFIG_KEY_3, 'http.https://github.com/.extraheader');
});

test('tokenEnv usa o próximo índice e preserva o longpaths do Windows', () => {
  const env = windowsTokenEnv([]);
  assert.equal(env.GIT_CONFIG_COUNT, '2');
  assert.equal(env.GIT_CONFIG_KEY_0, 'core.longpaths');
  assert.equal(env.GIT_CONFIG_KEY_1, 'http.https://github.com/.extraheader');
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('cloneWithFallback: nome "." ou ".." na URL é recusado sem tocar o disco nem apagar clones irmãos', async (t) => {
  const git = fakeGit('https://github.com/acme/sq.git');
  const { e, svc } = await setup('acme/sq', { git, getToken: async () => TOKEN });
  t.after(() => e.dispose());
  const pai = path.join(tmp, 'pai-traversal');
  const irmao = path.join(pai, 'outro-clone');
  fs.mkdirSync(path.join(irmao, '.git'), { recursive: true });
  fs.writeFileSync(path.join(irmao, 'commit-local.txt'), 'não publicado');
  for (const url of ['https://github.com/org/..', 'https://github.com/org/.', 'org/..']) {
    const antes = git.calls.length;
    const r = await svc.cloneWithFallback(url, pai);
    assert.equal(r.ok, false, url);
    assert.equal(git.calls.length, antes, `${url}: git não deve ser chamado`);
  }
  assert.ok(fs.existsSync(path.join(irmao, 'commit-local.txt')), 'o clone irmão continua intacto');
});
