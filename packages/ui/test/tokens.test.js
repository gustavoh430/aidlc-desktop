'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../media/styles.css'), 'utf8');
const properties = block => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));
// Incremento 11: tema único claro do PACO (design system em media/paco/).
const ESPERADO = {
  '--bg': '#F5F5F4', '--surface': '#FFFFFF', '--fg': '#14171B', '--fg-muted': '#6C7177', '--border': '#E2E2DF',
  '--accent': '#C7203F', '--ok': '#287957', '--warn': '#9B6B18', '--danger': '#B42318', '--on-accent': '#FFFFFF',
};

test('tema único claro', () => {
  const blocks = [...css.matchAll(/:root\s*\{([^}]+)\}/g)];
  assert.equal(blocks.length, 1);
  assert.doesNotMatch(css, /prefers-color-scheme/);
  const root = properties(blocks[0][1]);
  for (const [k, v] of Object.entries(ESPERADO)) assert.equal(root[k], v, k);
  assert.match(root['--font'], /^"IBM Plex Sans"/);
  assert.match(root['--mono'], /^"IBM Plex Mono"/);
  for (const k of ['--r7', '--r12', '--r26', '--shadow-composer', '--dur-hover', '--ease-out', '--t-base', '--accent-soft', '--inverse']) assert.ok(root[k], `falta ${k}`);
});

test('sem cor solta fora dos tokens', () => {
  const semTokens = (t) => t.replace(/\/\* tokens:start \*\/[\s\S]*?\/\* tokens:end \*\//, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const shell = fs.readFileSync(path.join(__dirname, '../shell/shell.css'), 'utf8');
  for (const [nome, texto] of [['styles.css', semTokens(css)], ['shell.css', semTokens(shell)]]) {
    const soltas = [...texto.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g)].map((m) => m[0]);
    assert.deepEqual(soltas, [], `cores soltas em ${nome}`);
  }
});

for (const [name, mutate] of [
  ['alias com destino fora do manifesto', t => {
    t.component.light.extra = { ...t.component.light.accent };
    t.component.light.ok.$value = '{component.light.extra}';
  }],
  ['alias inválido', t => { t.component.light.bg.$value = '{base.missing}'; }],
  ['ciclo', t => { t.component.light.bg.$value = '{component.light.fg}'; t.component.light.fg.$value = '{component.light.bg}'; }],
  ['fonte ausente', t => { delete t.component.light.font; }],
  ['cor base ausente', t => { delete t.base.color.bg; }],
]) {
  test(name, async () => {
    const { buildTokens } = await import('../scripts/tokens.mjs');
    const input = structuredClone(require('../tokens.json'));
    mutate(input);
    await assert.rejects(buildTokens(input), /bg|font|missing|extra/i);
  });
}

test('geração idempotente, preserva o entorno e detecta CSS desatualizado', async () => {
  const { buildTokens, updateCss } = await import('../scripts/tokens.mjs');
  const input = require('../tokens.json');
  const block = await buildTokens(input);
  assert.equal(await buildTokens(input), block);
  assert.equal(updateCss(css, block), css);
  const stale = css.replace('#F5F5F4', '#000000');
  assert.notEqual(updateCss(stale, block), stale);
  assert.equal(updateCss('/* início */' + stale + '/* fim */', block), '/* início */' + css + '/* fim */');
  assert.throws(() => updateCss('', block));
});

if (process.env.AIDLC_TEST_THEMES === '1') {
  test('Playwright: painel, sidebar, diálogo e Monaco em tema único claro', async t => {
    const { _electron, expect } = require('@playwright/test');
    const cwd = path.resolve(__dirname, '../../../apps/desktop');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'Área de temas '));
    const env = { ...process.env, AIDLC_USER_DATA: dir, LOCALAPPDATA: dir, APPDATA: dir };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await _electron.launch({ args: ['.'], cwd, env });
    t.after(async () => {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    async function page(name) {
      const find = () => app.windows().find(w => w.url().endsWith('/' + name + '.html'));
      await expect.poll(() => !!find(), { timeout: 30000 }).toBe(true);
      return find();
    }
    // Incremento 12: lateral e painel são áreas da bancada (workbench.html), uma página só.
    const bancada = await page('workbench');
    for (const area of ['#area-sidebar', '#area-panel']) await bancada.locator(`${area} .wb-root > *`).first().waitFor({ state: 'attached' });
    await bancada.evaluate(() => window.aidlc.post({ pane: 'sidebar', msg: { type: 'ui', command: 'openArtifactFile', demandId: 'dm-pix-200', phaseId: 'ph-quality' } }));
    const editor = await page('editor');
    // Alimenta a janela real com um diff local, sem repositório.
    await app.evaluate(async ({ BrowserWindow, ipcMain }, preload) => {
      const win = new BrowserWindow({
        width: 1100, show: false,
        webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
      });
      function ready(event, message) {
        if (event.sender !== win.webContents || message.command !== 'changesReady') return;
        ipcMain.off('aidlc:post', ready);
        event.sender.send('aidlc:message', {
          type: 'changes', files: [{ path: 'teste.txt', before: 'antes', after: 'depois' }],
        });
      }
      ipcMain.on('aidlc:post', ready);
      await win.loadURL('app://ui/shell/changes.html');
    }, path.join(cwd, 'src', 'preload.js'));
    const changes = await page('changes');
    await bancada.evaluate(() => { window.UI.panel.confirm('Teste de tema', 'Documento de exemplo', 'Confirmar'); });
    const dialog = bancada.locator('dialog[open]');
    await dialog.waitFor();
    // Incremento 11: tema único claro, mesmo com o sistema em modo escuro.
    for (const colorScheme of ['dark', 'light']) {
      // Texto corrido em --fg-body (#292B2F); no editor o documento usa --fg (#14171B).
      for (const [p, cor] of [[bancada, 'rgb(41, 43, 47)'], [editor, 'rgb(20, 23, 27)']]) {
        await p.emulateMedia({ colorScheme });
        await expect(p.locator('body')).toHaveCSS('background-color', 'rgb(245, 245, 244)');
        await expect(p.locator('body')).toHaveCSS('color', cor);
      }
      await expect(dialog).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await changes.emulateMedia({ colorScheme });
      for (const p of [editor, changes]) {
        const monaco = p.locator('.monaco-editor:has(.view-lines)').first();
        await expect(monaco).toHaveCSS('background-color', 'rgb(255, 255, 254)');
      }
      await expect(changes.locator('.view-lines').last()).toContainText('depois');
      await expect(editor.locator('.monaco-editor .view-lines').first()).toContainText('PIX-200');
    }
  });
}
