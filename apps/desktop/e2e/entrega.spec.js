'use strict';
// Entrega (Task 7): PR a partir de uma worktree temporária, janela "Mudanças de código" e link do PR.
// Os remotos são repositórios bare locais (caminho com acento); a identidade Git é fictícia (GIT_CONFIG_GLOBAL temporário).
// Nada acessa a rede. Os caminhos não têm espaço: o marcador de aplicação do artefato (`aidlc:aplicacao <repo>`) usa \S+.
const { test, expect, _electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../../../packages/engine/src/core/workflow');
const appsMod = require('../../../packages/engine/src/core/apps');
const { appCloneParent } = require('../../../packages/engine/src/git/repo');

const CWD = path.resolve(__dirname, '..');
const F = '```';

test.describe.configure({ mode: 'serial' });

let base;
let gitconfig;
let semente; // state.json de uma squad cadastrada com uma demanda
let app = null;
let seq = 0;

const envGit = () => ({ ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' });
const git = (args, cwd) => execFileSync('git', args, { cwd, env: envGit(), encoding: 'utf8' }).trim();
const achar = (a, sufixo) => a.windows().find((p) => p.url().endsWith(sufixo));
const dir = (n) => { const d = path.join(base, 'Entrega-Ação', `${n}-${++seq}`); fs.mkdirSync(d, { recursive: true }); return d; };

// No Windows os clones gerenciados vão para %LOCALAPPDATA%\aidlc\r: aponta para uma pasta temporária, ao lado do userData, para não sujar a do usuário.
const pastasDoSistema = (userData) => ({ LOCALAPPDATA: `${userData}-local`, APPDATA: `${userData}-roaming` });

function ambiente(userData) {
  const env = { ...envGit(), AIDLC_USER_DATA: userData, ...pastasDoSistema(userData) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function abrir(userData) {
  app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  return { sidebar: achar(app, 'sidebar.html'), panel: achar(app, 'panel.html'), status: achar(app, 'status.html') };
}

async function fechar() {
  if (app) await app.close().catch(() => {});
  app = null;
}

// R10: troca as portas de saída pelo e2e.
const trocarPortas = (a) => a.evaluate(({ shell }) => {
  globalThis.__abertos = [];
  shell.openExternal = async (u) => { globalThis.__abertos.push(u); };
});
const lerGlobal = (a, nome) => a.evaluate((_e, n) => globalThis[n], nome);

const acao = (pagina, action, payload = {}) => pagina.evaluate(({ action: a, payload: p }) => new Promise((resolve) => {
  const E = (window.__e2e = window.__e2e || { rev: 0, n: 0, espera: {}, pronto: null });
  const postar = (act, pay) => new Promise((ok) => {
    const id = `e2e-${++E.n}`;
    E.espera[id] = ok;
    window.aidlc.post({ requestId: id, action: act, payload: pay, stateRevision: E.rev });
  });
  if (!E.pronto) {
    window.aidlc.onMessage((m) => {
      if (!m) return;
      if (m.type === 'state') E.rev = m.revision;
      if (m.requestId && E.espera[m.requestId]) { const f = E.espera[m.requestId]; delete E.espera[m.requestId]; f(m); }
    });
    E.pronto = postar('ready', {});
  }
  E.pronto.then(() => postar(a, p)).then(resolve);
}), { action, payload });

const comando = (pagina, command, extra = {}) => pagina.evaluate((m) => window.aidlc.post({ type: 'ui', ...m }), { command, ...extra });

/** Remoto bare com um commit inicial. */
function remoteWith(files) {
  const bare = path.join(dir('remoto'), 'app.git');
  fs.mkdirSync(bare);
  git(['init', '-q', '--bare', '-b', 'main'], bare);
  const seed = dir('semente');
  git(['init', '-q', '-b', 'main'], seed);
  for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(seed, p)), { recursive: true }); fs.writeFileSync(path.join(seed, p), c); }
  git(['add', '-A'], seed);
  git(['commit', '-q', '-m', 'inicial'], seed);
  git(['push', '-q', bare, 'main'], seed);
  return bare;
}
function workClone(bare) {
  const w = path.join(dir('trabalho'), 'app');
  git(['clone', '-q', bare, w], base);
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

/**
 * Novo userData com a demanda na fase de Implementação em revisão (artefato em rascunho), pronta para aprovar.
 * `pasta` vira a pasta de trabalho da squad (config.json); `pr` é gravado em inst.pr quando a fase já tem PR.
 */
function semear(nome, { content, provenance = { agent: 'x', skills: [] }, pasta, pr }) {
  const ud = path.join(base, nome);
  fs.mkdirSync(ud, { recursive: true });
  const estado = JSON.parse(fs.readFileSync(semente, 'utf8'));
  const d = estado.demands[0];
  const v = estado.workflows.find((w) => w.id === d.workflow.workflowId || w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  const alvo = wf.flatten(v.stages).find((f) => f.def.key === 'implementacao').def;
  for (const f of wf.flatten(v.stages)) {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    if (['discovery', 'inception', 'solution-design', 'planejamento'].includes(f.def.key)) {
      inst.status = 'approved';
      inst.artifacts = [{ id: `a-${f.def.key}`, version: 1, fileName: f.def.artifact.fileName, state: 'approved', createdAt: '2026-12-14T00:00:00Z', content: `# ${f.def.name}\n`, provenance: { agent: 'x', skills: [] } }];
    } else inst.status = f.def.id === alvo.id ? 'review' : 'locked';
  }
  d.currentStageId = 'st-engineering';
  const impl = d.phases.find((p) => p.phaseId === alvo.id);
  impl.artifacts = [{ id: 'a-impl', version: 1, fileName: '05-implementacao.md', state: 'draft', createdAt: '2026-12-14T00:00:00Z', content, provenance }];
  if (pr) impl.pr = pr;
  estado.workspace.currentMemberId = 'mb-bruno';
  fs.writeFileSync(path.join(ud, 'state.json'), JSON.stringify(estado));
  if (pasta) {
    const chave = estado.workspace.repo ? String(estado.workspace.repo).toLowerCase().replace(/\.git$/, '') : `squad:${estado.workspace.name}`;
    fs.writeFileSync(path.join(ud, 'config.json'), JSON.stringify({ settings: {}, folders: { [chave]: pasta } }));
  }
  return { ud, demandId: d.id, phaseId: alvo.id };
}

test.beforeAll(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-entrega-'));
  gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '[user]\n\tname = Diego Reis\n\temail = diego.reis@exemplo.invalid\n[init]\n\tdefaultBranch = main\n');
  const ud = path.join(base, 'semente-ud');
  fs.mkdirSync(ud);
  const ctx = await abrir(ud);
  await acao(ctx.panel, 'setup.fillExample');
  await acao(ctx.panel, 'setup.complete');
  await acao(ctx.panel, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  await fechar();
  semente = path.join(base, 'estado-semente.json');
  fs.copyFileSync(path.join(ud, 'state.json'), semente);
});

test.afterAll(async () => {
  await fechar();
  if (base) fs.rmSync(base, { recursive: true, force: true });
});

test('uma aplicação: aprovar envia a branch ao origin; a pasta de trabalho segue na mesma branch, limpa; "Ver mudanças" abre o diff', async () => {
  const origem = remoteWith(APP_FILES);
  const work = workClone(origem);
  const s = semear('um-app', { content: `# Implementação\n\n${CODE}`, pasta: work });
  const antes = git(['rev-parse', 'HEAD'], work);
  const ctx = await abrir(s.ud);
  await trocarPortas(app);

  // "Ver mudanças" (antes de aprovar): a janela mostra os arquivos certos e o `after` no diff.
  await comando(ctx.panel, 'codeDiff', { demandId: s.demandId, phaseId: s.phaseId });
  await expect.poll(() => app.windows().filter((p) => p.url().endsWith('changes.html')).length, { timeout: 30_000 }).toBe(1);
  const mud = achar(app, 'changes.html');
  await expect(mud.locator('#arquivos button')).toHaveCount(3);
  const nomes = await mud.locator('#arquivos .nome').allTextContents();
  expect(nomes.sort()).toEqual(['src/Antigo.java', 'src/App.java', 'src/Limite.java']);
  await mud.locator('#arquivos button', { hasText: 'src/App.java' }).click();
  await expect.poll(() => mud.evaluate(() => window.monaco.editor.getModels().map((m) => m.getValue()).join('\n----\n')), { timeout: 15_000 }).toContain('new Limite().valor()');
  const modelos = await mud.evaluate(() => window.monaco.editor.getModels().map((m) => m.getValue()));
  expect(modelos.some((m) => m.includes('return 500'))).toBe(true); // antes
  // Uma janela só por demanda e fase: pedir de novo só foca.
  await comando(ctx.panel, 'codeDiff', { demandId: s.demandId, phaseId: s.phaseId });
  await new Promise((r) => setTimeout(r, 800));
  expect(app.windows().filter((p) => p.url().endsWith('changes.html')).length).toBe(1);

  // Aprova: a branch chega ao origin, a pasta de trabalho não é tocada.
  const r = await acao(ctx.panel, 'phase.approve', { demandId: s.demandId, phaseId: s.phaseId });
  expect(r.type).toBe('state');
  await expect.poll(() => git(['branch', '--list', 'aidlc/*'], origem), { timeout: 60_000 }).toMatch(/aidlc\//);
  const branch = git(['branch', '--list', 'aidlc/*'], origem).replace('*', '').trim();
  expect(git(['show', `${branch}:src/Limite.java`], origem)).toContain('class Limite');
  expect(git(['rev-parse', '--abbrev-ref', 'HEAD'], work)).toBe('main');
  expect(git(['rev-parse', 'HEAD'], work)).toBe(antes);
  expect(git(['status', '--porcelain'], work)).toBe('');
  await fechar();
});

test('por aplicação, com a pasta de trabalho em outro repositório: o PR sai do clone da aplicação', async () => {
  const apiBare = remoteWith({ 'pom.xml': '<project/>\n' });
  const appBare = remoteWith({ 'src/Tela.kt': 'class Tela { val limite = 500 }\n' });
  const outro = workClone(remoteWith({ 'x.txt': 'x\n' }));
  const parte = (t, file) => `## Descrição do PR\n\nTítulo: ${t}\n\n## Código de produção\n\n### \`${file}\` (criar)\n${F}\nclass X {}\n${F}\n`;
  const content = appsMod.joinParts('Implementação', 'PIX-201', [{ repo: apiBare, content: parte('limite na API', 'src/Limite.java') }, { repo: appBare, content: parte('limite no app', 'src/Tela2.kt') }]);
  const s = semear('por-app', { content, provenance: { agent: 'x', skills: [], apps: [{ repo: apiBare }, { repo: appBare }] }, pasta: outro });
  const ctx = await abrir(s.ud);
  await trocarPortas(app);
  const r = await acao(ctx.panel, 'phase.approve', { demandId: s.demandId, phaseId: s.phaseId });
  expect(r.type).toBe('state');
  await expect.poll(() => git(['branch', '--list', 'aidlc/*'], apiBare) && git(['branch', '--list', 'aidlc/*'], appBare), { timeout: 90_000 }).toMatch(/aidlc\//);
  expect(git(['branch', '--list', 'aidlc/*'], apiBare)).toMatch(/aidlc\//);
  expect(git(['show', `${git(['branch', '--list', 'aidlc/*'], apiBare).replace('*', '').trim()}:src/Limite.java`], apiBare)).toContain('class X');
  // A pasta de trabalho (outro repositório) não foi tocada, e os clones gerenciados ficam em userData.
  expect(git(['branch', '--list'], outro)).not.toMatch(/aidlc/);
  expect(git(['status', '--porcelain'], outro)).toBe('');
  for (const r of [apiBare, appBare]) expect(fs.existsSync(appCloneParent(r, { storageDir: s.ud, platform: process.platform }))).toBe(true);
  await fechar();
});

test('openPr: só abre link https do github.com guardado no estado', async () => {
  const bom = 'https://github.com/acme/app/compare/main...aidlc/x';
  const s = semear('link', { content: `# Implementação\n\n${CODE}`, pr: { status: 'pushed', compareUrl: bom } });
  const ctx = await abrir(s.ud);
  await trocarPortas(app);
  await comando(ctx.panel, 'openPr', { demandId: s.demandId, phaseId: s.phaseId });
  await expect.poll(() => lerGlobal(app, '__abertos')).toEqual([bom]);
  await fechar();

  const s2 = semear('link-ruim', { content: `# Implementação\n\n${CODE}`, pr: { status: 'pushed', compareUrl: 'https://evil.test/x' } });
  const ctx2 = await abrir(s2.ud);
  await trocarPortas(app);
  await comando(ctx2.panel, 'openPr', { demandId: s2.demandId, phaseId: s2.phaseId });
  await new Promise((r) => setTimeout(r, 1000));
  expect(await lerGlobal(app, '__abertos')).toEqual([]);
  await fechar();
});
