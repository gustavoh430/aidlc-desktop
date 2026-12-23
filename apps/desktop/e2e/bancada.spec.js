'use strict';
// Incremento 12: a bancada única (divisórias, atalhos, layout persistido, janela estreita, IDs únicos).
const { test, expect, _electron } = require('@playwright/test');
const { abrirBancada } = require('./bancada');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pastasDoSistema } = require('./pastas-do-sistema');

const CWD = path.resolve(__dirname, '..');
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

function ambiente(userData) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
async function abrir(userData) {
  const app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData) });
  const b = await abrirBancada(app);
  // A geometria do layout usa a área útil, que exclui a moldura nativa no Windows.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1440, 900));
  await expect.poll(() => b.page.evaluate(() => window.innerWidth)).toBe(1440);
  return { app, ...b };
}
const largura = (loc) => loc.evaluate((el) => el.getBoundingClientRect().width);

test.describe.configure({ mode: 'serial' });

let pasta;
let userData;
let ctx;

test.beforeAll(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-bancada-'));
  userData = path.join(pasta, 'dados');
  ctx = await abrir(userData);
});
test.afterAll(async () => {
  if (ctx) await ctx.app.close().catch(() => {});
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

test('IDs únicos com a squad cadastrada, as configurações abertas e o log visível', async () => {
  await ctx.panel.evaluate(() => new Promise((resolve) => {
    const passos = ['setup.fillExample', 'setup.complete'];
    window.aidlc.onMessage((m) => {
      if (!m || m.type !== 'state') return;
      if (passos.length) window.aidlc.post({ requestId: 'e2e-' + passos[0], action: passos.shift(), payload: {}, stateRevision: m.revision });
      else resolve();
    });
    window.aidlc.post({ requestId: 'e2e-rev', action: 'ready', payload: {}, stateRevision: 0 });
  }));
  await ctx.page.locator('[data-atividade="config"]').click();
  await ctx.page.keyboard.press(`${MOD}+J`);
  await expect(ctx.bottom.raiz).toBeVisible();
  await expect(ctx.bottom.locator('#canal')).toBeVisible();
  await expect(ctx.panel.locator('h1')).toContainText('Configurações', { timeout: 10_000 });
  const repetidos = await ctx.page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); });
  expect(repetidos).toEqual([]);
  await ctx.page.keyboard.press(`${MOD}+J`);
  await expect(ctx.bottom.raiz).toBeHidden();
});

test('arrastar a divisória da lateral', async () => {
  expect(Math.round(await largura(ctx.sidebar.raiz))).toBe(300);
  const sash = ctx.page.locator('.sash[data-area="sidebar"]');
  const r = await sash.boundingBox();
  await ctx.page.mouse.move(r.x + r.width / 2, r.y + 200);
  await ctx.page.mouse.down();
  await ctx.page.mouse.move(r.x + r.width / 2 + 50, r.y + 200, { steps: 3 });
  await ctx.page.mouse.move(r.x + r.width / 2 + 100, r.y + 200, { steps: 3 });
  await ctx.page.mouse.up();
  const w = await largura(ctx.sidebar.raiz);
  expect(Math.abs(w - 400)).toBeLessThanOrEqual(2);
});

test('recolher e mostrar a lateral pelo atalho', async () => {
  await ctx.page.locator('#area-panel').click({ position: { x: 5, y: 5 } });
  await ctx.page.keyboard.press(`${MOD}+B`);
  await expect(ctx.sidebar.raiz).toBeHidden();
  await ctx.page.keyboard.press(`${MOD}+B`);
  await expect(ctx.sidebar.raiz).toBeVisible();
});

test('teclado na divisória: seta para a direita soma 16 px', async () => {
  const sash = ctx.page.locator('.sash[data-area="sidebar"]');
  const antes = Number(await sash.getAttribute('aria-valuenow'));
  await sash.focus();
  await ctx.page.keyboard.press('ArrowRight');
  await expect(sash).toHaveAttribute('aria-valuenow', String(antes + 16));
  expect(Math.round(await largura(ctx.sidebar.raiz))).toBe(antes + 16);
  await ctx.page.keyboard.press('ArrowLeft');
  await expect(sash).toHaveAttribute('aria-valuenow', String(antes));
});

test('o layout persiste entre aberturas', async () => {
  await new Promise((r) => setTimeout(r, 600)); // o layoutSave espera 300 ms
  await ctx.app.close();
  ctx = await abrir(userData);
  await expect.poll(async () => Math.round(await largura(ctx.sidebar.raiz)), { timeout: 10_000 }).toBeGreaterThanOrEqual(398);
  expect(Math.abs((await largura(ctx.sidebar.raiz)) - 400)).toBeLessThanOrEqual(2);
  const salvo = JSON.parse(fs.readFileSync(path.join(userData, 'layout.json'), 'utf8'));
  expect(Math.abs(salvo.sidebar - 400)).toBeLessThanOrEqual(2);
});

test('janela estreita: o chat abre por cima do centro', async () => {
  await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(860, 700));
  await expect.poll(() => ctx.page.evaluate(() => window.innerWidth)).toBeLessThan(900);
  await expect(ctx.chat.raiz).toBeHidden();
  await ctx.page.locator('[data-atividade="chat"]').click();
  await expect(ctx.chat.raiz).toBeVisible();
  await expect(ctx.chat.raiz).toHaveClass(/is-overlay/);
  await ctx.page.keyboard.press('Escape');
  await expect(ctx.chat.raiz).toBeHidden();
});
