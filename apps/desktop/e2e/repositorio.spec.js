'use strict';
// Repositório da squad (Task 6): clone, conexão, sincronização na barra de status, itens não publicados e ação do aviso.
// O origin é um repositório bare local (caminho com acento); a identidade Git é fictícia e vem de um GIT_CONFIG_GLOBAL temporário.
// Nada acessa a rede.
const { test, expect, _electron } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { managedParents } = require('@aidlc/engine/src/git/repo');

const CWD = path.resolve(__dirname, '..');

test.describe.configure({ mode: 'serial' });

let base;
let origin;
let gitconfig;
let semente; // state.json de uma squad cadastrada, com repo = origin local
let app = null;

const envGit = () => ({ ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' });
const git = (args, cwd) => execFileSync('git', args, { cwd, env: envGit(), encoding: 'utf8' });
const achar = (a, sufixo) => a.windows().find((p) => p.url().endsWith(sufixo));
const commitsDoOrigin = () => git(['--git-dir', origin, 'log', '--format=%s', '--all']).split('\n').filter(Boolean);

// No Windows os clones gerenciados vão para %LOCALAPPDATA%\aidlc\r: aponta para uma pasta temporária, ao lado do userData, para não sujar a do usuário.
const pastasDoSistema = (userData) => ({ LOCALAPPDATA: `${userData}-local`, APPDATA: `${userData}-roaming` });

function ambiente(userData, extra = {}) {
  const env = { ...envGit(), AIDLC_USER_DATA: userData, ...pastasDoSistema(userData), ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function abrir(userData, extra) {
  app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData, extra) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  return { sidebar: achar(app, 'sidebar.html'), panel: achar(app, 'panel.html'), status: achar(app, 'status.html') };
}

async function fechar() {
  if (app) await app.close().catch(() => {});
  app = null;
}

// R10: troca as portas de saída; `resposta` é o botão que o diálogo nativo "aperta" (0 = o de ação).
const trocarPortas = (a, resposta = 0) => a.evaluate(({ shell, dialog }, r) => {
  globalThis.__abertos = [];
  globalThis.__dialogos = [];
  shell.openExternal = async (u) => { globalThis.__abertos.push(u); };
  dialog.showMessageBox = async (...args) => { globalThis.__dialogos.push(args.find((x) => x && x.message)); return { response: r }; };
}, resposta);

const lerGlobal = (a, nome) => a.evaluate((_e, n) => globalThis[n], nome);

// Manda uma ação do motor pela página e devolve a resposta (state ou error) com o mesmo requestId.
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
const titulos = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((w) => w.getTitle()));

function novoUserData(nome, ajustar) {
  const dir = path.join(base, nome);
  fs.mkdirSync(dir, { recursive: true });
  let texto = fs.readFileSync(semente, 'utf8');
  if (ajustar) texto = ajustar(texto);
  fs.writeFileSync(path.join(dir, 'state.json'), texto);
  return dir;
}

test.beforeAll(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-repo-'));
  const area = path.join(base, 'Repositório da Squad');
  fs.mkdirSync(area);
  origin = path.join(area, 'origin.git');
  gitconfig = path.join(base, 'gitconfig');
  fs.writeFileSync(gitconfig, '[user]\n\tname = Diego Reis\n\temail = diego.reis@exemplo.invalid\n[init]\n\tdefaultBranch = main\n');
  git(['init', '--bare', '-b', 'main', origin]);

  // Semente: cadastro pronto (exemplo), com o repositório apontando para o origin local.
  const ud = path.join(base, 'semente');
  fs.mkdirSync(ud);
  const ctx = await abrir(ud);
  await acao(ctx.panel, 'setup.fillExample');
  await acao(ctx.panel, 'setup.complete');
  await fechar();
  const estado = JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8'));
  estado.workspace.repo = origin;
  estado.workspace.branch = 'main';
  semente = path.join(base, 'estado-semente.json');
  fs.writeFileSync(semente, JSON.stringify(estado));
});

test.afterEach(async () => {
  // Cada teste que abriu o app o fecha; o origin pode ter sido renomeado por um teste que falhou.
  if (!fs.existsSync(origin) && fs.existsSync(`${origin}.off`)) fs.renameSync(`${origin}.off`, origin);
});

test.afterAll(async () => {
  await fechar();
  if (base) fs.rmSync(base, { recursive: true, force: true });
});

test('origin vazio: clonar abre o diálogo; criar a estrutura conecta, sincroniza e cada ação vira commit no origin', async () => {
  const ud = novoUserData('principal');
  const ctx = await abrir(ud);
  await trocarPortas(app);
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: só nesta máquina');
  await comando(ctx.panel, 'cloneRepo');
  const dlg = ctx.panel.locator('dialog[open]');
  await expect(dlg).toBeVisible({ timeout: 60_000 });
  await expect(dlg.locator('h2')).toHaveText('Criar estrutura padrão');
  await dlg.getByRole('button', { name: 'Criar estrutura e conectar' }).click();
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  const antes = commitsDoOrigin().length;
  expect(antes).toBeGreaterThan(0);
  const r = await acao(ctx.panel, 'demand.create', { title: 'Pix por biometria', workflowId: 'wf-padrao' });
  expect(r.type).toBe('state');
  await expect.poll(() => commitsDoOrigin().length, { timeout: 30_000 }).toBeGreaterThan(antes);
  // Q5: a tela Repositório fala a língua do app, sem "VS Code" nem "extensão".
  await ctx.sidebar.getByRole('button', { name: 'Configurações da squad' }).click();
  const tela = ctx.panel.locator('[data-tour="set-repo"]');
  await expect(tela).toBeVisible();
  await expect(tela).toContainText('Clone do app');
  const texto = await tela.innerText();
  expect(texto).not.toMatch(/VS Code/i);
  expect(texto).not.toMatch(/extensão/i);
  // Nenhum segredo nem cabeçalho de autenticação fica na configuração do clone.
  const raiz = r.view.repo.root;
  expect(() => git(['config', '--get-all', 'http.https://github.com/.extraheader'], raiz)).toThrow(); // sem entradas: o git sai com 1
  await fechar();
});

// Escolhe a demanda de título `titulo` num clone da equipe e troca o título no demand.json (uma mudança compartilhada de verdade).
function mudancaDaEquipe(titulo, novo) {
  const equipe = path.join(base, 'equipe');
  fs.rmSync(equipe, { recursive: true, force: true });
  git(['clone', '--quiet', origin, equipe]);
  const dir = path.join(equipe, '.aidlc', 'demands');
  const chave = fs.readdirSync(dir).find((k) => JSON.parse(fs.readFileSync(path.join(dir, k, 'demand.json'), 'utf8')).title === titulo);
  expect(chave).toBeTruthy();
  const f = path.join(dir, chave, 'demand.json');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(titulo, novo));
  git(['commit', '-a', '-q', '-m', 'equipe: renomeia a demanda'], equipe);
  git(['push', '-q', 'origin', 'main'], equipe);
}

test('a equipe publicou: a próxima ação avisa "Chegaram mudanças da equipe" e a tela é atualizada (Foco 3)', async () => {
  const ctx = await abrir(path.join(base, 'principal'));
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  mudancaDaEquipe('Pix por biometria', 'Pix por biometria (equipe)');
  const erro = await acao(ctx.panel, 'demand.create', { title: 'Cartão virtual', workflowId: 'wf-padrao' });
  expect(erro.type).toBe('error');
  expect(erro.code).toBe('STALE_STATE');
  expect(erro.message).toContain('Chegaram mudanças da equipe');
  const ok = await acao(ctx.panel, 'demand.create', { title: 'Cartão virtual', workflowId: 'wf-padrao' });
  expect(ok.type).toBe('state');
  expect(ok.view.state.demands.map((d) => d.title)).toContain('Pix por biometria (equipe)');
  await fechar();
});

test('push falhando mostra "envio pendente"; ao voltar, clicar na barra sincroniza (Foco 3)', async () => {
  const ctx = await abrir(path.join(base, 'principal'));
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  const antesPush = commitsDoOrigin().length;
  fs.renameSync(origin, `${origin}.off`);
  const r = await acao(ctx.panel, 'demand.create', { title: 'Boleto parcelado', workflowId: 'wf-padrao' });
  expect(r.type).toBe('state');
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: envio pendente', { timeout: 30_000 });
  fs.renameSync(`${origin}.off`, origin);
  await ctx.status.locator('#status').click();
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  await expect.poll(() => commitsDoOrigin().length, { timeout: 30_000 }).toBeGreaterThan(antesPush);
  await fechar();
});

test('clonar de novo com arquivo alterado no clone abre a janela "(não publicado: …)" (Foco 2)', async () => {
  const ctx = await abrir(path.join(base, 'principal'));
  await trocarPortas(app, 0);
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  const raiz = (await acao(ctx.panel, 'ready')).view.repo.root;
  fs.writeFileSync(path.join(raiz, '.aidlc', 'rascunho-local.md'), '# Rascunho que nunca foi publicado\n');
  await comando(ctx.panel, 'recloneRepo');
  await expect.poll(async () => (await titulos()).some((t) => /^\.aidlc\/rascunho-local\.md \(não publicado: clone refeito a pedido\)$/.test(t)), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => app.windows().filter((p) => p.url().endsWith('editor.html')).length).toBeGreaterThan(0);
  await expect(ctx.panel.locator('#toast')).toContainText('restaurado a partir do remoto', { timeout: 30_000 });
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  expect((await lerGlobal(app, '__dialogos')).length).toBeGreaterThan(0);
  await fechar();
});

test('demanda local e origin com estrutura: clonar não conecta sozinho; conectar guarda state.antes-da-conexao.json e abre o que não foi publicado (Foco 5)', async () => {
  const ud = novoUserData('conflito', (t) => t.replaceAll('PIX-200', 'LOC-900'));
  const ctx = await abrir(ud);
  await trocarPortas(app);
  await comando(ctx.panel, 'cloneRepo');
  const dlg = ctx.panel.locator('dialog[open]');
  await expect(dlg).toBeVisible({ timeout: 60_000 });
  await expect(dlg.locator('h2')).toHaveText('Estrutura encontrada');
  await expect(dlg).toContainText('LOC-900');
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: só nesta máquina');
  expect(fs.existsSync(path.join(ud, 'state.antes-da-conexao.json'))).toBe(false);
  await dlg.getByRole('button', { name: 'Reutilizar e conectar' }).click();
  await expect(ctx.status.locator('#status')).toHaveText(/^AI-DLC: sincronizado \d\d:\d\d$/, { timeout: 60_000 });
  expect(fs.existsSync(path.join(ud, 'state.antes-da-conexao.json'))).toBe(true);
  expect(fs.readFileSync(path.join(ud, 'state.antes-da-conexao.json'), 'utf8')).toContain('LOC-900');
  await expect.poll(async () => (await titulos()).some((t) => /^LOC-900 · .* \(não publicado: demandas só desta máquina, antes de conectar\)$/.test(t))).toBe(true);
  await fechar();
});

test('git ausente: o aviso aparece e o app abre no modo local', async () => {
  const ud = novoUserData('sem-git');
  const ctx = await abrir(ud, { AIDLC_E2E_GIT_BIN: 'nao-existe-git' });
  await expect(ctx.panel.locator('#toast')).toContainText('Instale', { timeout: 30_000 });
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: só nesta máquina');
  const r = await acao(ctx.panel, 'demand.create', { title: 'Extrato mensal', workflowId: 'wf-padrao' });
  expect(r.type).toBe('state');
  // Sem Git, nem o clique na barra nem "clonar" tocam o git: nenhuma pasta de clone aparece e o aviso é o do Git.
  await ctx.status.locator('#status').click();
  await comando(ctx.panel, 'cloneRepo');
  await expect(ctx.panel.locator('#toast')).toContainText('Instale');
  await new Promise((r2) => setTimeout(r2, 1500));
  const pais = managedParents(origin, { storageDir: ud, platform: process.platform, env: { LOCALAPPDATA: `${ud}-local` } });
  for (const pai of pais) expect(fs.existsSync(pai)).toBe(false);
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: só nesta máquina');
  await fechar();
});

test('ação do aviso: o botão da barra mostra o rótulo, o clique abre a URL guardada no principal e some', async () => {
  const ctx = await abrir(novoUserData('acao'), { AIDLC_E2E_UI: '1' });
  await trocarPortas(app);
  const url = 'https://github.com/org-exemplo/app-exemplo/pull/7';
  await app.evaluate((_e, u) => globalThis.__aidlcUi.notify('info', 'AI-DLC: PR #7 aberto.', { label: 'Abrir PR', url: u }), url);
  await expect(ctx.status.locator('#btn-acao')).toBeVisible();
  await expect(ctx.status.locator('#btn-acao')).toHaveText('Abrir PR');
  // A URL nunca chega à página.
  expect(await ctx.status.evaluate(() => document.documentElement.outerHTML)).not.toContain('app-exemplo');
  await ctx.status.locator('#btn-acao').click();
  await expect.poll(() => lerGlobal(app, '__abertos')).toEqual([url]);
  await expect(ctx.status.locator('#btn-acao')).toBeHidden();
  // Uma URL fora do github.com não vira ação.
  await app.evaluate(() => globalThis.__aidlcUi.notify('info', 'x', { label: 'Abrir', url: 'https://exemplo.invalid/pr/1' }));
  await new Promise((r) => setTimeout(r, 500));
  await expect(ctx.status.locator('#btn-acao')).toBeHidden();
  // A página não pode mandar a URL: `noticeAction` não aceita parâmetros e sem ação guardada não faz nada.
  await ctx.status.evaluate(() => window.aidlc.post({ type: 'host', command: 'noticeAction', url: 'https://github.com/x' }));
  await new Promise((r) => setTimeout(r, 500));
  expect(await lerGlobal(app, '__abertos')).toEqual([url]);
  await fechar();
});
