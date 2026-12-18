'use strict';
// Teste de fumaça da casca Electron (Task 4). Roda com `npm run e2e -w @aidlc/desktop`.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { TOURS } = require('@aidlc/engine/src/core/tour');

const CWD = path.resolve(__dirname, '..');
const RAIZ = path.resolve(CWD, '..', '..');
const BALAO = '.tour-pop:not([hidden])'; // de packages/ui/media/tour.js

// No Windows os clones gerenciados vão para %LOCALAPPDATA%\aidlc\r: aponta para uma pasta temporária, ao lado do userData, para não sujar a do usuário.
const pastasDoSistema = (userData) => ({ LOCALAPPDATA: `${userData}-local`, APPDATA: `${userData}-roaming` });

// O terminal do VS Code herda ELECTRON_RUN_AS_NODE, que faz o Electron subir como Node.
function ambiente(userData) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function abrir(userData) {
  const app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData) });
  const urls = () => app.windows().map((p) => p.url());
  await expect.poll(() => urls().filter((u) => /\/(sidebar|panel)\.html$/.test(u)).length, { timeout: 30_000 }).toBe(2); // a barra de status é a 3ª página
  const sidebar = app.windows().find((p) => p.url().endsWith('sidebar.html'));
  const panel = app.windows().find((p) => p.url().endsWith('panel.html'));
  return { app, sidebar, panel };
}

const limites = (app) => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((w) => w.getBounds()));

test.describe.configure({ mode: 'serial' });

let pasta;
let userData;
let ctx;

test.beforeAll(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-'));
  userData = path.join(pasta, 'Área de Teste');
  ctx = await abrir(userData);
});

test.afterAll(async () => {
  if (ctx) await ctx.app.close().catch(() => {});
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

test('janela nativa com o título do produto e as duas telas montadas', async () => {
  const titulos = await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((w) => w.getTitle()));
  expect(titulos).toEqual(['AI-DLC Workbench']);
  for (const p of [ctx.sidebar, ctx.panel]) {
    await expect.poll(() => p.evaluate(() => document.getElementById('app').childElementCount), { timeout: 15_000 }).toBeGreaterThan(0);
  }
});

test('cada tela fica isolada: sem Node, sem janelas novas, CSP bloqueia fetch', async () => {
  for (const p of [ctx.sidebar, ctx.panel]) {
    const r = await p.evaluate(async () => {
      let violada = null;
      document.addEventListener('securitypolicyviolation', (e) => { violada = e.effectiveDirective; }, { once: true });
      let fetchFalhou = false;
      try { await fetch('app://ui/media/ui.js'); } catch { fetchFalhou = true; }
      await new Promise((r) => setTimeout(r, 50));
      return {
        require: typeof require,
        process: typeof process,
        module: typeof module,
        aberta: window.open('https://example.com'),
        fetchFalhou,
        violada,
        ponte: typeof window.aidlc === 'object' && Object.keys(window.aidlc).sort().join(','),
      };
    });
    expect(r).toEqual({ require: 'undefined', process: 'undefined', module: 'undefined', aberta: null, fetchFalhou: true, violada: 'connect-src', ponte: 'onMessage,post' });
  }
});

test('protocolo app:// serve só shell/ e media/', async () => {
  const status = (url) => ctx.app.evaluate(({ net }, u) => net.fetch(u).then((r) => r.status), url);
  expect(await status('app://ui/shell/sidebar.html')).toBe(200);
  expect(await status('app://ui/shell/%2e%2e/%2e%2e/package.json')).toBe(404);
  expect(await status('app://ui/media/..%5cpackage.json')).toBe(404);
  expect(await status('app://ui/test/x.js')).toBe(404);
});

test('fonte IBM Plex Sans carrega pelo app://', async () => {
  const ok = await ctx.sidebar.evaluate(async () => {
    await document.fonts.load('12px "IBM Plex Sans"');
    return [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'IBM Plex Sans' && f.status === 'loaded');
  });
  expect(ok).toBe(true);
});

test('Node do Electron tem o mesmo major do .nvmrc', async () => {
  const node = await ctx.app.evaluate(() => process.versions.node);
  const nvmrc = fs.readFileSync(path.join(RAIZ, '.nvmrc'), 'utf8').trim();
  expect(node.split('.')[0]).toBe(nvmrc);
});

for (const tour of TOURS) {
  test(`tour "${tour.id}" abre o balão e sai`, async () => {
    const visiveis = () => Promise.all([ctx.sidebar, ctx.panel].map((p) => p.locator(BALAO).count())).then((c) => c[0] + c[1]);
    await ctx.sidebar.evaluate((id) => window.aidlc.post({ type: 'ui', command: 'tour', op: 'start', tourId: id }), tour.id);
    await expect.poll(visiveis, { timeout: 15_000 }).toBeGreaterThan(0);
    await ctx.sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'tour', op: 'exit' }));
    await expect.poll(visiveis, { timeout: 15_000 }).toBe(0);
  });
}

test('state.json gravado e válido depois de uma ação que muda o estado', async () => {
  const arquivo = path.join(userData, 'state.json');
  const ler = () => (fs.existsSync(arquivo) ? fs.readFileSync(arquivo, 'utf8') : null);
  const antes = ler();
  // A ação precisa da revisão atual (senão o motor responde STALE_STATE e não grava).
  const revisao = await ctx.panel.evaluate(() => new Promise((resolve) => {
    window.aidlc.onMessage((m) => { if (m && m.type === 'state') resolve(m.revision); });
    window.aidlc.post({ requestId: 'e2e-r', action: 'ready', payload: {}, stateRevision: 0 });
  }));
  await ctx.panel.evaluate((rev) => window.aidlc.post({ requestId: 'e2e-1', action: 'setup.fillExample', payload: {}, stateRevision: rev }), revisao);
  await expect.poll(() => ler() !== null && ler() !== antes).toBe(true);
  expect(() => JSON.parse(ler())).not.toThrow();
});

test('instância única: a segunda abertura sai com 0 e a primeira segue com uma janela', async () => {
  const electron = require('electron');
  const filho = spawn(electron, ['.'], { cwd: CWD, env: ambiente(userData), stdio: 'ignore' });
  const codigo = await new Promise((resolve, reject) => {
    const t = setTimeout(() => { filho.kill(); reject(new Error('a segunda instância não saiu em 10 s')); }, 10_000);
    filho.on('exit', (c) => { clearTimeout(t); resolve(c); });
  });
  expect(codigo).toBe(0);
  expect(await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)).toBe(1);
});

test('tamanho e posição da janela sobrevivem a fechar e abrir', async () => {
  const alvo = await ctx.app.evaluate(({ BaseWindow, screen }) => {
    const wa = screen.getPrimaryDisplay().workArea;
    const b = { x: wa.x + 20, y: wa.y + 20, width: Math.max(960, wa.width - 100), height: Math.max(600, wa.height - 100) };
    BaseWindow.getAllWindows()[0].setBounds(b);
    return b;
  });
  await expect.poll(async () => (await limites(ctx.app))[0].width).toBe(alvo.width);
  await ctx.app.close();
  ctx = await abrir(userData);
  const [b] = await limites(ctx.app);
  for (const k of ['x', 'y', 'width', 'height']) expect(Math.abs(b[k] - alvo[k]), k).toBeLessThanOrEqual(2);
});
