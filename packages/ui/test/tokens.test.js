'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../media/styles.css'), 'utf8');
const properties = block => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));
const original = properties(`
  --bg: #0F172A;
  --surface: #1B2336;
  --muted: #272F42;
  --border: #334155;
  --border-strong: #475569;
  --fg: #F8FAFC;
  --fg-muted: #94A3B8;
  --accent: #22C55E;
  --on-accent: #0F172A;
  --info: #60A5FA;
  --warning: #F59E0B;
  --danger: #EF4444;
  --focus: #60A5FA;
  --accent-soft: #14532D;
  --info-soft: #1E3A5F;
  --warning-soft: #422006;
  --danger-soft: #450A0A;
  --s4: 4px; --s8: 8px; --s12: 12px; --s16: 16px; --s24: 24px; --s32: 32px;
  --r4: 4px; --r6: 6px; --r8: 8px; --pill: 999px;
  --font: "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: "JetBrains Mono", ui-monospace, Menlo, monospace;
  --ok: var(--accent);
  --warn: var(--warning);
  --link: var(--info);
`);

test('contrato dos dois temas', () => {
  const blocks = [...css.matchAll(/:root\s*\{([^}]+)\}/g)];
  assert.equal(blocks.length, 2);
  const [dark, light] = blocks.map(([, block]) => properties(block));
  assert.deepEqual(dark, original);
  assert.deepEqual(Object.keys(light).sort(), Object.keys(dark).sort());
  assert.equal(light['--bg'], '#F8FAFC');
  assert.match(css, /@media \(prefers-color-scheme: light\)\s*\{\s*:root/);
});

for (const [name, mutate] of [
  ['alias com destino fora do manifesto', t => {
    t.component.light.extra = { ...t.component.light.accent };
    t.component.light.ok.$value = '{component.light.extra}';
  }],
  ['alias inválido', t => { t.component.dark.bg.$value = '{semantic.missing}'; }],
  ['ciclo', t => { t.component.dark.bg.$value = '{component.dark.fg}'; t.component.dark.fg.$value = '{component.dark.bg}'; }],
  ['fonte ausente', t => { delete t.component.dark.font; }],
  ['cor clara ausente', t => { delete t.semantic.light.bg; }],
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
  const stale = css.replace('#0F172A', '#000000');
  assert.notEqual(updateCss(stale, block), stale);
  assert.equal(updateCss('/* início */' + stale + '/* fim */', block), '/* início */' + css + '/* fim */');
  assert.throws(() => updateCss('', block));
});

if (process.env.AIDLC_TEST_THEMES === '1') {
  test('Playwright: painel, sidebar, diálogo e Monaco nos dois modos', async t => {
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
    const sidebar = await page('sidebar');
    const panel = await page('panel');
    for (const p of [sidebar, panel]) await p.locator('#app > *').first().waitFor({ state: 'attached' });
    await sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'openArtifactFile', demandId: 'dm-pix-200', phaseId: 'ph-quality' }));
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
    await panel.evaluate(() => { window.UI.confirm('Teste de tema', 'Documento de exemplo', 'Confirmar'); });
    const dialog = panel.locator('dialog[open]');
    await dialog.waitFor();
    for (const [colorScheme, bg, surface, fg] of [
      ['dark', 'rgb(15, 23, 42)', 'rgb(27, 35, 54)', 'rgb(248, 250, 252)'],
      ['light', 'rgb(248, 250, 252)', 'rgb(255, 255, 255)', 'rgb(15, 23, 42)'],
    ]) {
      for (const p of [panel, sidebar, editor]) {
        await p.emulateMedia({ colorScheme });
        await expect(p.locator('body')).toHaveCSS('background-color', bg);
        await expect(p.locator('body')).toHaveCSS('color', fg);
      }
      await expect(dialog).toHaveCSS('background-color', surface);
      await expect(dialog).toHaveCSS('color', fg);
      await changes.emulateMedia({ colorScheme });
      const dark = colorScheme === 'dark';
      for (const p of [editor, changes]) {
        const monaco = p.locator('.monaco-editor:has(.view-lines)').first();
        await expect(monaco).toHaveCSS(
          'background-color', dark ? 'rgb(30, 30, 30)' : 'rgb(255, 255, 254)');
        await expect(monaco.locator('.view-lines').first()).toHaveCSS(
          'color', dark ? 'rgb(212, 212, 212)' : 'rgb(0, 0, 0)');
      }
      await expect(changes.locator('.view-lines').last()).toContainText('depois');
      await expect(editor.locator('.monaco-editor .view-lines').first()).toContainText('PIX-200');
    }
  });
}
