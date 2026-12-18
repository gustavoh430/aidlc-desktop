'use strict';
// Serviços do host (Task 4): barra de status, Configurações, log e pasta de trabalho. Roda com `npm run e2e -w @aidlc/desktop`.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CWD = path.resolve(__dirname, '..');
const RAIZ = path.resolve(CWD, '..', '..');

function ambiente(userData) {
  const env = { ...process.env, AIDLC_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

const achar = (app, sufixo) => app.windows().find((p) => p.url().endsWith(sufixo));

async function abrir(userData) {
  const app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  return { app, sidebar: achar(app, 'sidebar.html'), panel: achar(app, 'panel.html'), status: achar(app, 'status.html') };
}

// Registra a espera da janela ANTES de disparar a abertura.
async function abrirJanela(app, sufixo, disparar) {
  const espera = app.waitForEvent('window', { predicate: (p) => p.url().endsWith(sufixo), timeout: 20_000 });
  await disparar();
  return espera;
}

const clicarMenu = (app, id) => app.evaluate(({ Menu }, i) => Menu.getApplicationMenu().getMenuItemById(i).click(), id);
const janelas = (app) => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);

test.describe.configure({ mode: 'serial' });

let pasta;
let userData;
let ctx;

test.beforeAll(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-serv-'));
  userData = path.join(pasta, 'Área de Teste');
  fs.mkdirSync(userData, { recursive: true });
  // Foco 4: configuração inválida pré-gravada.
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ settings: { parallelApps: 99 } }));
  ctx = await abrir(userData);
});

test.afterAll(async () => {
  if (ctx) await ctx.app.close().catch(() => {});
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

test('a barra de status mostra "AI-DLC: só nesta máquina" e o tooltip', async () => {
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: só nesta máquina');
  await expect(ctx.status.locator('#status')).toHaveAttribute('title', /Sem repositório da squad/);
  await expect(ctx.status.locator('#pasta')).toBeHidden();
  const b = await ctx.app.evaluate(({ BaseWindow }) => {
    const w = BaseWindow.getAllWindows()[0];
    return { content: w.getContentSize(), status: w.contentView.children.map((v) => v.getBounds()) };
  });
  const barra = b.status.find((r) => r.height === 24);
  expect(barra).toMatchObject({ x: 0, width: b.content[0], y: b.content[1] - 24 });
});

test('o aviso de configuração inválida chega ao painel como toast (Foco 4)', async () => {
  await expect(ctx.panel.locator('#toast')).toContainText('Aplicações em paralelo', { timeout: 15_000 });
});

test('Configurações abre com 5 campos e mostra o problema do config.json (Foco 4)', async () => {
  const prefs = await abrirJanela(ctx.app, 'prefs.html', () => clicarMenu(ctx.app, 'prefs'));
  await expect(prefs.locator('[data-key]')).toHaveCount(5);
  await expect(prefs.locator('#problemas')).toContainText('Aplicações em paralelo: valor inválido');
  await expect(prefs.locator('#aviso')).toHaveText('Estas opções passam a valer quando a execução das fases chegar ao app.');
  await expect(prefs.locator('#campo-parallelApps')).toHaveValue('3');
  // Clicar de novo no atalho não cria outra janela.
  const antes = await janelas(ctx.app);
  await clicarMenu(ctx.app, 'prefs');
  expect(await janelas(ctx.app)).toBe(antes);
});

test('mudar parallelApps para 4 grava em config.json; valor inválido mostra o erro e não grava', async () => {
  const prefs = achar(ctx.app, 'prefs.html');
  const campo = prefs.locator('#campo-parallelApps');
  await campo.fill('4');
  await campo.dispatchEvent('change');
  await expect.poll(() => {
    try { return JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).settings.parallelApps; } catch { return null; }
  }).toBe(4);
  await expect(prefs.locator('#problemas')).not.toContainText('Aplicações em paralelo');
  await campo.fill('99');
  await campo.dispatchEvent('change');
  await expect(prefs.locator('.campo .erro').nth(2)).toContainText('de 1 a 6');
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).settings.parallelApps).toBe(4);
});

test('"Log" na barra de status abre a janela de log com linhas do canal app', async () => {
  const log = await abrirJanela(ctx.app, 'log.html', () => ctx.status.locator('#btn-log').click());
  await expect.poll(() => log.locator('.linha').count()).toBeGreaterThan(0);
  await expect(log.locator('#linhas')).toContainText('[app]');
  // Linhas novas chegam ao vivo e abrir de novo reaproveita a janela.
  const antes = await janelas(ctx.app);
  await ctx.status.locator('#btn-log').click();
  await expect.poll(() => janelas(ctx.app)).toBe(antes);
  // Linha NOVA aparece com a janela aberta, sem reabrir (log.line ao vivo).
  await ctx.sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'linha-ao-vivo-e2e' }));
  await expect(log.locator('#linhas')).toContainText('linha-ao-vivo-e2e', { timeout: 10_000 });
  await log.locator('#canal').selectOption('teams');
  await expect(log.locator('#canal')).toHaveValue('teams');
});

test('segredos não aparecem no log nem no arquivo main.log', async () => {
  const segredo = 'ghp_' + 'a1B2'.repeat(8);
  await ctx.sidebar.evaluate((s) => window.aidlc.post({ type: 'ui', command: s }), segredo);
  const log = achar(ctx.app, 'log.html');
  await log.locator('#canal').selectOption('app');
  await expect(log.locator('#linhas')).toContainText('«segredo»', { timeout: 10_000 });
  expect(await log.locator('#linhas').innerText()).not.toContain(segredo);
  await expect.poll(() => {
    try { return fs.readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8'); } catch { return ''; }
  }).toContain('[app]');
  expect(fs.readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8')).not.toContain(segredo);
});

test('mensagem { type: "host" } da barra lateral é ignorada (nenhuma janela nova)', async () => {
  for (const p of [achar(ctx.app, 'prefs.html'), achar(ctx.app, 'log.html')]) await p.evaluate(() => window.close()).catch(() => {});
  await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter((w) => w.getTitle() !== 'AI-DLC Workbench').forEach((w) => w.close()));
  await expect.poll(() => janelas(ctx.app)).toBe(1);
  for (const origem of [ctx.sidebar, ctx.panel]) {
    await origem.evaluate(() => {
      window.aidlc.post({ type: 'host', command: 'openPrefs' });
      window.aidlc.post({ type: 'host', command: 'openLog' });
    });
  }
  await new Promise((r) => setTimeout(r, 1500));
  expect(await janelas(ctx.app)).toBe(1);
  // Página de status também não aceita `action` nem comandos de outras páginas.
  await ctx.status.evaluate(() => {
    window.aidlc.post({ type: 'host', command: 'prefsSave', key: 'parallelApps', value: 1 });
    window.aidlc.post({ type: 'host', command: 'openPrefs', action: 'ready' });
  });
  await new Promise((r) => setTimeout(r, 1000));
  expect(await janelas(ctx.app)).toBe(1);
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).settings.parallelApps).toBe(4);
});

test('pasta de trabalho: escolher mostra no tooltip; apagar e focar mostra "pasta não encontrada" (Foco 5)', async () => {
  const trabalho = path.join(pasta, 'Trabalho Pix');
  fs.mkdirSync(trabalho);
  await ctx.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, trabalho);
  await ctx.status.locator('#btn-pasta').click();
  await expect(ctx.status.locator('#status')).toHaveAttribute('title', new RegExp('Pasta de trabalho: ' + trabalho.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
  await expect(ctx.status.locator('#pasta')).toBeHidden();
  fs.rmdirSync(trabalho);
  await ctx.app.evaluate(({ BaseWindow }) => { const w = BaseWindow.getAllWindows()[0]; w.blur(); w.focus(); });
  await expect(ctx.status.locator('#pasta')).toBeVisible();
  await expect(ctx.status.locator('#pasta')).toContainText('pasta não encontrada');
  // "Escolher outra" oferece uma pasta nova.
  const outra = path.join(pasta, 'Outra');
  fs.mkdirSync(outra);
  await ctx.app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, outra);
  await ctx.status.locator('#btn-outra').click();
  await expect(ctx.status.locator('#pasta')).toBeHidden();
  await expect(ctx.status.locator('#status')).toHaveAttribute('title', /Outra/);
});

test('captura da janela com a barra de status', async () => {
  const dest = process.env.AIDLC_SHOT;
  test.skip(!dest, 'defina AIDLC_SHOT para gravar a captura');
  await ctx.status.screenshot({ path: dest.replace(/\.png$/, '-status.png') });
  await ctx.panel.screenshot({ path: dest });
});
