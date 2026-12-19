'use strict';
// Provedor ligado ao app (Task 7a): com o provedor falso (só fora do pacote), a janela de Configurações recebe a lista de modelos.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pastasDoSistema } = require('./pastas-do-sistema');

const CWD = path.resolve(__dirname, '..');
let userData;
let app = null;

test.beforeEach(() => { userData = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-prov-')); });
test.afterEach(async () => {
  if (app) await app.close().catch(() => {});
  app = null;
  fs.rmSync(userData, { recursive: true, force: true });
});

test('Configurações pede os modelos ao provedor ativo e mostra as sugestões', async () => {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData), AIDLC_E2E_PROVIDER: 'falso' };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ args: ['.'], cwd: CWD, env });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  const espera = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('prefs.html'), timeout: 20_000 });
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('github').click());
  const prefs = await espera;
  await expect(prefs.locator('#modelos option')).toHaveCount(1, { timeout: 15_000 });
  await expect(prefs.locator('#modelos option')).toHaveAttribute('value', 'simulado');
  await expect(prefs.locator('#aviso, .aviso, [id*="aviso"]').first()).toContainText('próximas execuções de fase');
});
