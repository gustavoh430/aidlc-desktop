'use strict';
// Entrega no host: PR (uma e várias aplicações), link do PR e dados do diff de código. Sem rede: repositórios Git
// locais (git init --bare em pasta temporária) e fetch falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { dispatch } = require('../src/core/actions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const wf = require('../src/core/workflow');
const appsMod = require('../src/core/apps');
const { git, gitEnv, appCloneParent } = require('../src/git/repo');
const { createDeliveryService } = require('../src/host');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-hostentrega-'));
const gitconfig = path.join(tmp, 'gitconfig');
fs.writeFileSync(gitconfig, '[user]\n\tname = Teste Fictício\n\temail = teste@exemplo.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
process.env.GIT_CONFIG_GLOBAL = gitconfig;
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const TOKEN = 'gho_falso123';
const F = '```';
let seq = 0;
const dir = (n) => { const d = path.join(tmp, `${n}-${++seq}`); fs.mkdirSync(d, { recursive: true }); return d; };

/** Remoto local (bare) com um commit inicial, e um clone dele (a "pasta de trabalho"). */
function remoteWith(files) {
  const bare = path.join(dir('remoto'), 'app.git');
  fs.mkdirSync(bare);
  sh(bare, 'init', '-q', '--bare', '-b', 'main');
  const seed = dir('semente');
  sh(seed, 'init', '-q', '-b', 'main');
  for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(seed, p)), { recursive: true }); fs.writeFileSync(path.join(seed, p), c); }
  sh(seed, 'add', '-A');
  sh(seed, 'commit', '-q', '-m', 'inicial');
  sh(seed, 'push', '-q', bare, 'main');
  return bare;
}
function workClone(bare) {
  const w = path.join(dir('trabalho'), 'app');
  sh(tmp, 'clone', '-q', bare, w);
  return w;
}
const APP_FILES = { 'src/App.java': 'class App {\n  int limite() { return 500; }\n}\n', 'src/Antigo.java': 'class Antigo {}\n', 'pom.xml': '<project/>\n' };

const CODE = `## Descrição do PR

Título: limite noturno configurável
Permite configurar o limite noturno (HU-01).

## Código de produção

### \`src/App.java\` (alterar)
${F}java
class App {
  int limite() { return new Limite().valor(); }
}
${F}

### \`src/Limite.java\` (criar)
${F}java
class Limite { int valor() { return 1000; } }
${F}

### \`src/Antigo.java\` (remover)
`;

const run = (s, a, p) => dispatch(s, a, p, makeCtx({ listings: MARKETPLACE }));
/** Demanda na v4, Implementação em revisão para o teste preparar aprovada. */
function atImplementation() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample').state;
  s = run(s, 'setup.complete').state;
  s.workspace.currentMemberId = 'mb-carla';
  const r = run(s, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  s = r.state;
  const d = s.demands.find((x) => x.id === r.result.demandId);
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  for (const f of wf.flatten(v.stages)) {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    inst.status = f.def.key === 'implementacao' ? 'approved' : 'locked';
  }
  const impl = wf.flatten(v.stages).find((f) => f.def.key === 'implementacao').def;
  return { s, d, impl };
}

/** Prepara a fase aprovada com o artefato e o pedido de PR; devolve o serviço e o que a interface recebeu. */
function setup({ content, provenance = { agent: 'x', skills: [] }, pr: prInit = {}, work, token, fetch, git: gitPort = git, onUnauthorized, clone } = {}) {
  const { s, d, impl } = atImplementation();
  const inst = lc.phaseOf(s, d.id, impl.id).inst;
  inst.artifacts = [{ id: 'a-impl', version: 1, fileName: '05-implementacao.md', state: 'approved', createdAt: '2026-12-14T00:00:00Z', content, provenance, decision: { by: 'Bruno', at: '2026-12-15T00:00:00Z', note: '' } }];
  inst.pr = Object.assign({ status: 'pending', artifactId: 'a-impl' }, prInit);
  const engine = { state: s, repo: null, internal: async (fn) => { fn(engine.state, makeCtx({})); } };
  const seen = { notify: [], status: [], opened: [], shown: [], logs: [], clones: [], api: [], unauth: 0 };
  const ui = {
    notify: (level, text, action) => seen.notify.push({ level, text, action }),
    status: (t) => seen.status.push(t),
    openExternal: (u) => seen.opened.push(u),
    showChanges: (p) => seen.shown.push(p),
  };
  const cloneWithFallback = clone || (async (url, parent) => {
    seen.clones.push({ url, parent });
    const name = path.basename(url).replace(/\.git$/, '');
    fs.mkdirSync(parent, { recursive: true });
    const r = await git(parent, ['clone', '--quiet', '--', url, path.join(parent, name)], { timeout: 60000 });
    return r.code === 0 ? { ok: true, dir: path.join(parent, name) } : { ok: false, error: r.stderr.trim() };
  });
  const storageDir = dir('armazem');
  const svc = createDeliveryService({
    engine, act: async () => ({ ok: true }), ui, log: (t) => seen.logs.push(t), storageDir,
    getToken: async () => token || null,
    onUnauthorized: () => { seen.unauth += 1; },
    workFolder: () => work || null,
    fetch: fetch || (async () => { throw new Error('sem rede'); }),
    git: gitPort, cloneWithFallback,
  });
  const pr = () => lc.phaseOf(engine.state, d.id, impl.id).inst.pr;
  return { svc, seen, d, impl, engine, pr, storageDir, label: `${d.key} · ${lc.phaseOf(s, d.id, impl.id).def.name}` };
}

/** git que finge o origin do GitHub (só o get-url); o resto vai para o remoto local. */
const githubGit = (cwd, args, opts) => (args[0] === 'remote' && args[1] === 'get-url'
  ? Promise.resolve({ code: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '', timedOut: false })
  : git(cwd, args, opts));

test('uma aplicação com origin local: envia a branch, avisa "outro host" e a pasta de trabalho fica limpa', async () => {
  const bare = remoteWith(APP_FILES);
  const work = workClone(bare);
  const { svc, seen, d, impl, pr, label } = setup({ content: `# Implementação\n\n${CODE}`, work });
  await svc.onEffect({ type: 'pr.open', demandId: d.id, phaseId: impl.id });
  const branches = sh(bare, 'branch', '--list', 'aidlc/*');
  assert.match(branches, /aidlc\/pix-\d+-limite-noturno-configuravel/);
  const branch = branches.replace('*', '').trim();
  assert.match(sh(bare, 'show', `${branch}:src/Limite.java`), /class Limite/);
  assert.equal(sh(work, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(sh(work, 'status', '--porcelain'), '');
  assert.equal(pr().status, 'pushed');
  assert.deepEqual(seen.notify, [{ level: 'info', text: `AI-DLC: branch ${branch} enviada para ${bare}. Abra o PR pela interface do seu Git.`, action: undefined }]);
  assert.match(seen.status[0], new RegExp(`abrindo o pull request de ${label}`));
});

test('uma aplicação sem pasta de trabalho Git: falha do Q7 no estado e no aviso', async () => {
  const semGit = dir('semgit');
  for (const work of [null, semGit]) {
    const { svc, seen, d, impl, pr, label } = setup({ content: `# Implementação\n\n${CODE}`, work });
    await svc.deliver(d.id, impl.id);
    const msg = 'a pasta de trabalho não é um repositório Git da aplicação; escolha a pasta em Configurações e clique em "Tentar de novo"';
    assert.equal(pr().status, 'failed');
    assert.equal(pr().error, msg);
    assert.deepEqual(seen.notify, [{ level: 'warn', text: `AI-DLC: não foi possível abrir o PR de ${label}: ${msg}. Use "Tentar de novo" na fase ou veja o log Git.`, action: undefined }]);
  }
});

test('a pasta de trabalho que é o clone da squad não serve como repositório da aplicação', async () => {
  const bare = remoteWith(APP_FILES);
  const work = workClone(bare);
  const { svc, engine } = setup({ content: '# x', work });
  assert.equal(svc.codeRoot(), work);
  engine.repo = { root: work };
  assert.equal(svc.codeRoot(), null);
});

test('GitHub sem login: branch enviada, compareUrl guardada e ação "Abrir página do PR"', async () => {
  const bare = remoteWith(APP_FILES);
  const work = workClone(bare);
  const { svc, seen, d, impl, pr } = setup({ content: `# Implementação\n\n${CODE}`, work, git: githubGit });
  await svc.deliver(d.id, impl.id);
  const branch = sh(bare, 'branch', '--list', 'aidlc/*').trim();
  assert.match(pr().compareUrl, /^https:\/\/github\.com\/acme\/app\/compare\/main\.\.\.aidlc%2F/);
  assert.equal(seen.notify.length, 1);
  assert.equal(seen.notify[0].level, 'info');
  assert.equal(seen.notify[0].text, `AI-DLC: branch ${branch} enviada para acme/app. Sem login do GitHub. Abra a página para criar o PR.`);
  assert.deepEqual(seen.notify[0].action, { label: 'Abrir página do PR', url: pr().compareUrl });
});

test('GitHub com login e API 201: PR aberto, url e number no estado, ação "Abrir PR"; o token só vai no cabeçalho da API', async () => {
  const bare = remoteWith(APP_FILES);
  const work = workClone(bare);
  const calls = [];
  const fetch = async (url, o) => { calls.push({ url, o }); return { status: 201, json: async () => ({ html_url: 'https://github.com/acme/app/pull/5', number: 5 }) }; };
  const { svc, seen, d, impl, pr } = setup({ content: `# Implementação\n\n${CODE}`, work, git: githubGit, token: TOKEN, fetch });
  await svc.deliver(d.id, impl.id);
  const branch = sh(bare, 'branch', '--list', 'aidlc/*').trim();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/app/pulls');
  assert.equal(calls[0].o.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(pr().status, 'open');
  assert.equal(pr().url, 'https://github.com/acme/app/pull/5');
  assert.equal(pr().number, 5);
  assert.equal(seen.notify[0].text, `AI-DLC: PR #5 aberto como rascunho em acme/app (${branch} → main).`);
  assert.deepEqual(seen.notify[0].action, { label: 'Abrir PR', url: 'https://github.com/acme/app/pull/5' });
  assert.ok(!seen.logs.join('\n').includes(TOKEN));
  assert.equal(seen.unauth, 0);
});

test('GitHub com API 401: aviso com o motivo, link de comparação e onUnauthorized uma vez', async () => {
  const bare = remoteWith(APP_FILES);
  const work = workClone(bare);
  const fetch = async () => ({ status: 401, json: async () => ({ message: 'Bad credentials' }) });
  const { svc, seen, d, impl, pr } = setup({ content: `# Implementação\n\n${CODE}`, work, git: githubGit, token: TOKEN, fetch });
  await svc.deliver(d.id, impl.id);
  const branch = sh(bare, 'branch', '--list', 'aidlc/*').trim();
  assert.equal(seen.unauth, 1);
  assert.equal(pr().status, 'pushed');
  assert.equal(seen.notify[0].text, `AI-DLC: branch ${branch} enviada para acme/app. A API do GitHub recusou o PR (Bad credentials). Abra a página para criar o PR.`);
  assert.equal(seen.notify[0].action.label, 'Abrir página do PR');
});

test('openPr só abre https://github.com vindo do estado; evil.test e http: não chamam openExternal', () => {
  const { svc, seen, d, impl, engine } = setup({ content: '# x' });
  const inst = () => lc.phaseOf(engine.state, d.id, impl.id).inst;
  for (const url of ['https://evil.test/x', 'http://github.com/acme/app/pull/1', 'https://github.com.evil.test/x', 'javascript:alert(1)']) {
    inst().pr = { status: 'open', url };
    svc.openPr(d.id, impl.id);
  }
  inst().pr = { status: 'failed', compareUrl: 'https://evil.test/c' };
  svc.openPr(d.id, impl.id);
  assert.deepEqual(seen.opened, []);
  inst().pr = { status: 'open', url: 'https://github.com/acme/app/pull/1' };
  svc.openPr(d.id, impl.id);
  inst().pr = { status: 'pushed', compareUrl: 'https://github.com/acme/app/compare/main...x?expand=1' };
  svc.openPr(d.id, impl.id);
  inst().pr = { status: 'open', apps: { 'acme/api': { url: 'https://github.com/acme/api/pull/2' } }, expected: ['acme/api'] };
  svc.openPr(d.id, impl.id, 'acme/api');
  assert.deepEqual(seen.opened, ['https://github.com/acme/app/pull/1', 'https://github.com/acme/app/compare/main...x?expand=1', 'https://github.com/acme/api/pull/2']);
});

/** Duas aplicações (remotos locais); o artefato tem uma parte por aplicação. */
function twoApps(extra = {}) {
  const apiBare = remoteWith({ 'pom.xml': '<project/>\n' });
  const appBare = remoteWith({ 'src/Tela.kt': 'class Tela { val limite = 500 }\n' });
  const part = (t, file) => `## Descrição do PR\n\nTítulo: ${t}\n\n## Código de produção\n\n### \`${file}\` (criar)\n${F}\nclass X {}\n${F}\n`;
  const content = appsMod.joinParts('Implementação', 'PIX-201', [{ repo: apiBare, content: part('limite na API', 'src/Limite.java') }, { repo: appBare, content: part('limite no app', 'src/Tela2.kt') }]);
  return Object.assign({ apiBare, appBare, content, provenance: { agent: 'x', skills: [], apps: [{ repo: apiBare }, { repo: appBare }] }, pr: { expected: [apiBare, appBare], apps: {} } }, extra);
}

test('por aplicação: a pasta de trabalho com outro origin não é usada; o clone vai para appCloneParent e o resumo sai certo', async () => {
  const t = twoApps();
  const outro = workClone(remoteWith({ 'x.txt': 'x\n' }));
  const { svc, seen, d, impl, pr, storageDir, label } = setup({ content: t.content, provenance: t.provenance, pr: t.pr, work: outro });
  await svc.deliver(d.id, impl.id);
  assert.deepEqual(seen.clones.map((c) => c.parent).sort(), [appCloneParent(t.apiBare, { storageDir }), appCloneParent(t.appBare, { storageDir })].sort());
  assert.equal(sh(outro, 'branch', '--list', 'aidlc/*'), '');
  assert.match(sh(t.apiBare, 'branch', '--list', 'aidlc/*'), /aidlc\/pix-/);
  assert.match(sh(t.appBare, 'branch', '--list', 'aidlc/*'), /aidlc\/pix-/);
  assert.equal(pr().status, 'pushed');
  assert.equal(seen.notify.length, 1);
  assert.equal(seen.notify[0].level, 'info');
  assert.equal(seen.notify[0].text, `AI-DLC: ${label}: 2 PR(s) abertos (${t.apiBare}, ${t.appBare}).`);

  // tentar de novo: o clone existente é reaproveitado, nunca se chama cloneWithFallback sobre ele
  seen.clones.length = 0;
  pr().apps = {};
  await svc.deliver(d.id, impl.id);
  assert.deepEqual(seen.clones, []);
});

test('por aplicação: a pasta de trabalho com o mesmo origin é usada e só a outra aplicação é clonada', async () => {
  const t = twoApps();
  const work = workClone(t.apiBare);
  const { svc, seen, d, impl, pr } = setup({ content: t.content, provenance: t.provenance, pr: t.pr, work });
  assert.deepEqual(await svc.resolveApp(t.apiBare, { artifacts: [] }), { root: work, source: 'aberta' });
  await svc.deliver(d.id, impl.id);
  assert.deepEqual(seen.clones.map((c) => c.url), [t.appBare]);
  assert.equal(pr().status, 'pushed');
  assert.equal(sh(work, 'status', '--porcelain'), '');
});

test('por aplicação: falha de uma aplicação vira aviso-resumo com até 300 caracteres e erro no estado', async () => {
  const t = twoApps();
  const clone = async (url, parent) => (url === t.appBare ? { ok: false, error: `Repository not found ${'x'.repeat(400)}` } : { ok: true, dir: await (async () => { const n = path.join(parent, 'api'); fs.mkdirSync(parent, { recursive: true }); sh(parent, 'clone', '-q', url, n); return n; })() });
  const { svc, seen, d, impl, pr, label } = setup({ content: t.content, provenance: t.provenance, pr: t.pr, work: null, clone });
  await svc.deliver(d.id, impl.id);
  assert.equal(pr().status, 'failed');
  assert.equal(pr().apps[t.apiBare].status, 'pushed');
  assert.equal(pr().apps[t.appBare].status, 'failed');
  assert.equal(seen.notify.length, 1);
  assert.equal(seen.notify[0].level, 'warn');
  assert.match(seen.notify[0].text, new RegExp(`^AI-DLC: ${label}: 1 de 2 PR\\(s\\) não abriram \\(`));
  assert.match(seen.notify[0].text, /Repository not found/);
  assert.ok(seen.notify[0].text.length <= `AI-DLC: ${label}: 1 de 2 PR(s) não abriram ().`.length + 300);
});

test('git de rede recusado por credencial: tenta de novo com o token só no ambiente, sem tocar argv nem log', async () => {
  const repo = 'acme/app';
  const calls = [];
  const fake = async (cwd, args, opts) => {
    calls.push({ args, env: opts && opts.env });
    if (args[0] === 'remote' && args[1] === 'get-url') return { code: 0, stdout: 'https://github.com/acme/app.git\n', stderr: '' };
    if (args[0] === 'fetch') return opts && opts.env ? { code: 0, stdout: '', stderr: '' } : { code: 128, stdout: '', stderr: 'fatal: Authentication failed for https://github.com/acme/app.git' };
    return git(cwd, args, opts);
  };
  const { svc, seen, storageDir } = setup({ content: '# x', token: TOKEN, git: fake });
  const clone = path.join(appCloneParent(repo, { storageDir }), 'app');
  fs.mkdirSync(clone, { recursive: true });
  sh(clone, 'init', '-q', '-b', 'main');
  const r = await svc.resolveApp(repo, { artifacts: [] });
  assert.deepEqual(r, { root: clone, source: 'clone' });
  assert.equal(seen.clones.length, 0);
  const fetches = calls.filter((c) => c.args[0] === 'fetch');
  assert.equal(fetches.length, 2);
  assert.equal(fetches[0].env, undefined);
  // R8: o cabeçalho entra no próximo índice depois dos GIT_CONFIG_* do gitEnv (no Windows, o 0 é o core.longpaths).
  const n = Number(gitEnv().GIT_CONFIG_COUNT) || 0;
  assert.equal(fetches[1].env[`GIT_CONFIG_KEY_${n}`], 'http.https://github.com/.extraheader');
  assert.equal(fetches[1].env[`GIT_CONFIG_VALUE_${n}`], `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`);
  assert.equal(fetches[1].env.GIT_CONFIG_COUNT, String(n + 1));
  const everything = JSON.stringify(calls.map((c) => c.args)) + seen.logs.join('\n');
  assert.ok(!everything.includes(TOKEN));
  assert.ok(!everything.includes(Buffer.from(`x-access-token:${TOKEN}`).toString('base64')));
});

test('changesOf: criar, alterar e remover trazem before e after certos', async () => {
  const work = workClone(remoteWith(APP_FILES));
  const { svc, seen, d, impl } = setup({ content: `# Implementação\n\n${CODE}`, work });
  const c = await svc.changesOf(d.id, impl.id);
  assert.match(c.title, new RegExp(`^${d.key} · .+ v1: 3 arquivos \\(1 criar, 1 alterar, 1 remover\\)$`));
  const by = Object.fromEntries(c.files.map((f) => [f.path, f]));
  assert.equal(by['src/Limite.java'].action, 'criar');
  assert.equal(by['src/Limite.java'].before, '');
  assert.match(by['src/Limite.java'].after, /class Limite/);
  assert.equal(by['src/App.java'].action, 'alterar');
  assert.equal(by['src/App.java'].before, APP_FILES['src/App.java']);
  assert.match(by['src/App.java'].after, /new Limite\(\)\.valor\(\)/);
  assert.equal(by['src/Antigo.java'].action, 'remover');
  assert.equal(by['src/Antigo.java'].before, 'class Antigo {}\n');
  assert.equal(by['src/Antigo.java'].after, '');
  assert.equal(by['src/App.java'].label, 'src/App.java');
  assert.deepEqual(seen.notify, []);
  await svc.showChanges(d.id, impl.id);
  assert.equal(seen.shown.length, 1);
  assert.deepEqual([seen.shown[0].demandId, seen.shown[0].phaseId], [d.id, impl.id]);
});

test('changesOf: com a base da branch aplicada, o antes vem do git show; sem pasta, compara com vazio e avisa no título', async () => {
  const work = workClone(remoteWith(APP_FILES));
  fs.writeFileSync(path.join(work, 'src', 'App.java'), 'class App { /* já alterado no disco */ }\n');
  const a = setup({ content: `# Implementação\n\n${CODE}`, work, provenance: { agent: 'x', skills: [], workspace: { branch: 'aidlc/x', base: 'main', files: [] } } });
  const c = await a.svc.changesOf(a.d.id, a.impl.id);
  assert.equal(c.files.find((f) => f.path === 'src/App.java').before, APP_FILES['src/App.java']);
  assert.doesNotMatch(c.title, /comparado com vazio/);
  const b = setup({ content: `# Implementação\n\n${CODE}`, work: null });
  const cb = await b.svc.changesOf(b.d.id, b.impl.id);
  assert.ok(cb.files.every((f) => f.before === ''));
  assert.match(cb.title, / \(sem a pasta de alguma aplicação: comparado com vazio\)$/);
});

test('changesOf sem arquivos de código: avisa e devolve null', async () => {
  const { svc, seen, d, impl } = setup({ content: '# Implementação\n\nSó texto.\n' });
  assert.equal(await svc.changesOf(d.id, impl.id), null);
  assert.deepEqual(seen.notify, [{ level: 'info', text: 'AI-DLC: o artefato desta fase ainda não tem arquivos de código.', action: undefined }]);
});

test('provenance.workspace com a branch existente e em uso na pasta de trabalho: o PR sai de worktree e a pasta fica intocada', async () => {
  const bare = remoteWith(APP_FILES);
  const work = workClone(bare);
  sh(work, 'checkout', '-q', '-b', 'aidlc/aplicada-local');
  fs.writeFileSync(path.join(work, 'src', 'Limite.java'), 'class Limite {}\n');
  const before = { head: sh(work, 'rev-parse', 'HEAD'), branch: sh(work, 'rev-parse', '--abbrev-ref', 'HEAD'), status: sh(work, 'status', '--porcelain') };
  assert.match(before.status, /Limite\.java/);
  const { svc, d, impl, pr } = setup({ content: `# Implementação\n\n${CODE}`, work, provenance: { agent: 'x', skills: [], workspace: { branch: 'aidlc/aplicada-local', base: 'main', files: ['src/Limite.java'] } } });
  await svc.deliver(d.id, impl.id);
  assert.equal(pr().status, 'pushed', pr().error);
  assert.deepEqual({ head: sh(work, 'rev-parse', 'HEAD'), branch: sh(work, 'rev-parse', '--abbrev-ref', 'HEAD'), status: sh(work, 'status', '--porcelain') }, before);
  assert.notEqual(pr().branch, 'aidlc/aplicada-local');
  assert.match(sh(bare, 'branch', '--list', 'aidlc/pix-*'), /aidlc\/pix-/);
  assert.equal(sh(bare, 'branch', '--list', 'aidlc/aplicada-local'), '');
});
