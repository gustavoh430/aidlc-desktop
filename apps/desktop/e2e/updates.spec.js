'use strict';
// Incremento 6, T7: menu "Verificar atualizações…", diálogos e reinício seguro.
// AIDLC_E2E_UPDATER=falso (só fora do pacote) troca o electron-updater por um dublê que registra check, download e
// quitAndInstall em userData/e2e-updater.log. AIDLC_E2E_UI=1 (idem) expõe as portas `ui` para abrir editores editáveis.
// O cofre falso em arquivo guarda um token fictício; sem client id, o app não consulta o GitHub.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pastasDoSistema } = require('./pastas-do-sistema');

const CWD = path.resolve(__dirname, '..');
const TOKEN = 'gho_e2e_token_ficticio';

test.describe.configure({ mode: 'serial' });

let pasta;
let userData;
let app = null;

function ambiente(extra = {}) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData), AIDLC_E2E_SECRETS: 'arquivo-falso', AIDLC_E2E_GITHUB_CLIENT_ID: '', AIDLC_E2E_UI: '1', ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k];
  return env;
}

async function abrir(extra) {
  app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(extra) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  // espera o host ficar pronto (o canal de controle só liga depois dele)
  await expect.poll(() => fs.existsSync(path.join(userData, 'control.json')), { timeout: 30_000 }).toBe(true);
}

async function fechar() {
  if (!app) return;
  await app.close().catch(() => {});
  app = null;
}

// Os diálogos são nativos: um dublê guarda cada um e responde pela fila (ou cancela).
// Junto de cada diálogo, guarda quais janelas de editor estavam habilitadas naquele momento.
const trocarDialogos = (respostas) => app.evaluate(({ dialog, BaseWindow }, r) => {
  globalThis.__dialogos = [];
  globalThis.__editoresNoDialogo = [];
  globalThis.__respostas = r.slice();
  dialog.showMessageBox = async (...args) => {
    const o = args.find((x) => x && typeof x === 'object' && 'message' in x);
    globalThis.__dialogos.push({ message: o.message, buttons: o.buttons });
    globalThis.__editoresNoDialogo.push(BaseWindow.getAllWindows().filter((w) => /^Editor /.test(w.getTitle())).map((w) => w.isEnabled()).sort());
    const resposta = globalThis.__respostas.length ? globalThis.__respostas.shift() : (o.cancelId ?? o.buttons.length - 1);
    return { response: resposta };
  };
}, respostas);
const dialogos = () => app.evaluate(() => globalThis.__dialogos);
const habilitados = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter((w) => /^Editor /.test(w.getTitle())).map((w) => w.isEnabled()));
const clicarMenu = () => app.evaluate(({ Menu }) => { Menu.getApplicationMenu().getMenuItemById('updates').click(); });
const registro = () => { const f = path.join(userData, 'e2e-updater.log'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []; };

const editoresAbertos = () => app.windows().filter((p) => p.url().endsWith('editor.html'));
async function abrirEditores() {
  await app.evaluate(() => {
    globalThis.__aidlcUi.openDocument({ docId: 'dm-e2e-a|ph-a', title: 'Editor A', language: 'markdown', content: '# A', readOnly: false });
    globalThis.__aidlcUi.openDocument({ docId: 'dm-e2e-b|ph-b', title: 'Editor B', language: 'markdown', content: '# B', readOnly: false });
  });
  await expect.poll(() => editoresAbertos().length, { timeout: 30_000 }).toBe(2);
  const b = editoresAbertos().find((p) => p);
  // as janelas de editor mandam docReady; depois, uma delas fica com alteração pendente
  for (const p of editoresAbertos()) await p.waitForLoadState();
  await b.evaluate(() => window.aidlc.post({ type: 'host', command: 'docDirty', dirty: true }));
}

test.beforeAll(() => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-upd-'));
  userData = path.join(pasta, 'Área de Teste');
  fs.mkdirSync(userData, { recursive: true });
  // o mesmo formato do cofre falso de main.js (XOR 0x5a)
  fs.writeFileSync(path.join(userData, 'github.bin'), Buffer.from([...Buffer.from(TOKEN, 'utf8')].map((x) => x ^ 0x5a)));
});

test.afterAll(async () => {
  await fechar();
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

test('build interno: o menu existe e avisa que esta versão não se atualiza, sem rede', async () => {
  await abrir({ AIDLC_E2E_UPDATER: undefined });
  await trocarDialogos([]);
  const rotulo = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('updates').label);
  expect(rotulo).toBe('Verificar atualizações…');
  await clicarMenu();
  await expect.poll(dialogos).toEqual([{ message: 'Esta versão interna não se atualiza sozinha.', buttons: ['OK'] }]);
  expect(registro()).toEqual([]);
  await fechar();
});

test('atualização disponível: "Agora não" não baixa e o app segue', async () => {
  await abrir({ AIDLC_E2E_UPDATER: 'falso', AIDLC_E2E_UPDATER_VERSION: '9.9.9' });
  await trocarDialogos([1]);
  await clicarMenu();
  await expect.poll(dialogos).toEqual([{ message: 'Atualização disponível: versão 9.9.9.', buttons: ['Baixar', 'Agora não'] }]);
  expect(registro()).toEqual(['check']);
  expect(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)).toBeGreaterThan(0);
});

test('reiniciar com editor alterado: recusar o descarte mantém os dois editores e não instala', async () => {
  await abrirEditores();
  // Baixar → Reiniciar e instalar → "Cancelar" no descarte do editor alterado
  await trocarDialogos([0, 0, 1]);
  await clicarMenu();
  await expect.poll(async () => (await dialogos()).length, { timeout: 15_000 }).toBe(3);
  const ds = await dialogos();
  expect(ds[1]).toEqual({ message: 'Atualização pronta: versão 9.9.9. Reinicie para instalar.', buttons: ['Reiniciar e instalar', 'Agora não'] });
  expect(ds[2]).toEqual({ message: 'Descartar as alterações não salvas e liberar a trava?', buttons: ['Descartar e liberar', 'Cancelar'] });
  // durante a pergunta, só o editor perguntado fica livre; o outro está travado (setEnabled(false))
  expect((await app.evaluate(() => globalThis.__editoresNoDialogo))[2]).toEqual([false, true]);
  await new Promise((r) => setTimeout(r, 500));
  expect(editoresAbertos().length).toBe(2);
  expect(await habilitados()).toEqual([true, true]); // cancelar destrava todos
  expect(registro()).toEqual(['check', 'check', 'download']);
  // a operação normal voltou: o canal de controle segue de pé
  expect(fs.existsSync(path.join(userData, 'control.json'))).toBe(true);
});

test('reiniciar e instalar: libera os editores, grava o estado, fecha o canal e chama quitAndInstall', async () => {
  // a atualização já está pronta: o menu oferece reiniciar direto; desta vez a pessoa descarta
  await trocarDialogos([0, 0]);
  const saiu = app.waitForEvent('close', { timeout: 60_000 });
  await clicarMenu();
  await saiu;
  app = null;
  expect(registro()).toEqual(['check', 'check', 'download', 'quitAndInstall']);
  expect(fs.existsSync(path.join(userData, 'control.json'))).toBe(false);
  const estado = JSON.parse(fs.readFileSync(path.join(userData, 'state.json'), 'utf8'));
  expect(estado && typeof estado === 'object').toBe(true);
});
