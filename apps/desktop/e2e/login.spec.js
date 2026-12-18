'use strict';
// Login do GitHub (Task 5): device flow contra um servidor falso em 127.0.0.1, cofre falso em arquivo e nenhum segredo em disco.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { iniciarGithubFalso, TOKEN, USER_CODE } = require('./fake-github');

const CWD = path.resolve(__dirname, '..');

test.describe.configure({ mode: 'serial' });

let pasta;
let userData;
let github;
let app = null;

// No Windows os clones gerenciados vão para %LOCALAPPDATA%\aidlc\r: aponta para uma pasta temporária, ao lado do userData, para não sujar a do usuário.
const pastasDoSistema = (userData) => ({ LOCALAPPDATA: `${userData}-local`, APPDATA: `${userData}-roaming` });

function ambiente(extra = {}) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData), AIDLC_E2E_SECRETS: 'arquivo-falso', AIDLC_E2E_GITHUB: github.url, AIDLC_E2E_GITHUB_CLIENT_ID: 'Iv1.cliente-fictício', ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

const achar = (a, sufixo) => a.windows().find((p) => p.url().endsWith(sufixo));

async function abrir(extra) {
  app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(extra) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  return { panel: achar(app, 'panel.html') };
}

async function abrirConfig() {
  const espera = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('prefs.html'), timeout: 20_000 });
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('github').click());
  const prefs = await espera;
  await expect(prefs.locator('#conta-corpo')).not.toBeEmpty();
  return prefs;
}

// R10: troca as portas de saída pelo e2e, sem caminho de produção só para teste.
const trocarPortas = (a, resposta) => a.evaluate(({ shell, clipboard, dialog }, r) => {
  globalThis.__abertos = [];
  globalThis.__copiados = [];
  globalThis.__dialogos = [];
  shell.openExternal = async (u) => { globalThis.__abertos.push(u); };
  clipboard.writeText = (t) => { globalThis.__copiados.push(t); };
  dialog.showMessageBox = async (...args) => { globalThis.__dialogos.push(args.find((x) => x && x.message)); return { response: r }; };
}, resposta);

const lerGlobal = (a, nome) => a.evaluate((_e, n) => globalThis[n], nome);
const arquivo = (nome) => path.join(userData, nome);
const bytes = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0));

// Os polls do servidor falso (1 por segundo) não podem continuar crescendo depois de cancelar.
async function esperarPollsParados() {
  await new Promise((r) => setTimeout(r, 1500)); // deixa um poll em voo terminar
  const antes = github.estado.polls;
  await new Promise((r) => setTimeout(r, 2500));
  expect(github.estado.polls).toBe(antes);
}

async function fechar() {
  if (app) await app.close().catch(() => {});
  app = null;
}

test.beforeAll(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-login-'));
  userData = path.join(pasta, 'Área de Teste');
  fs.mkdirSync(userData, { recursive: true });
  github = await iniciarGithubFalso();
});

test.afterAll(async () => {
  await fechar();
  if (github) await github.fechar();
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

test('entrar mostra o código; Abrir e Copiar usam as portas; fica "Conectado como @diego-reis"', async () => {
  await abrir();
  await trocarPortas(app, 0);
  const prefs = await abrirConfig();
  await expect(prefs.locator('#conta-corpo')).toContainText('Você não entrou no GitHub');
  await prefs.locator('#btn-entrar-github').click();
  await expect(prefs.locator('#conta-codigo')).toHaveText(USER_CODE);
  await expect(prefs.locator('#conta-aguardando')).toHaveText('Aguardando a confirmação no GitHub…');
  await prefs.locator('#btn-abrir-github').click();
  await expect.poll(() => lerGlobal(app, '__abertos')).toEqual(['https://github.com/login/device']);
  await prefs.locator('#btn-copiar-codigo').click();
  await expect.poll(() => lerGlobal(app, '__copiados')).toEqual([USER_CODE]);
  await expect(prefs.locator('#conta-estado')).toHaveText('Conectado como @diego-reis', { timeout: 30_000 });
  await expect(prefs.locator('#btn-sair-github')).toBeVisible();
  expect(github.estado.userAuth).toContain(`Bearer ${TOKEN}`);
});

test('o token não aparece em main.log, config.json nem github.bin (nem em base64 de x-access-token)', async () => {
  const b64 = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  expect(fs.existsSync(arquivo('github.bin'))).toBe(true);
  for (const nome of [path.join('logs', 'main.log'), 'config.json', 'github.bin']) {
    const b = bytes(arquivo(nome));
    expect(b.includes(TOKEN), `${nome} contém o token`).toBe(false);
    expect(b.includes(b64), `${nome} contém o base64 do token`).toBe(false);
    expect(b.includes(Buffer.from(TOKEN, 'utf16le')), `${nome} contém o token em UTF-16`).toBe(false);
  }
  expect(bytes(arquivo(path.join('logs', 'main.log'))).length).toBeGreaterThan(0);
});

test('Sair pede confirmação: Cancelar mantém a sessão; Sair apaga github.bin', async () => {
  const prefs = achar(app, 'prefs.html');
  await trocarPortas(app, 1); // 1 = "Cancelar" no ui.confirm
  await prefs.locator('#btn-sair-github').click();
  await expect.poll(async () => (await lerGlobal(app, '__dialogos')).length).toBe(1);
  expect((await lerGlobal(app, '__dialogos'))[0].message).toBe('Sair do GitHub neste computador? O app volta a usar só as credenciais Git da máquina.');
  expect((await lerGlobal(app, '__dialogos'))[0].buttons).toEqual(['Sair', 'Cancelar']);
  await expect(prefs.locator('#conta-estado')).toHaveText('Conectado como @diego-reis');
  expect(fs.existsSync(arquivo('github.bin'))).toBe(true);
  await trocarPortas(app, 0);
  await prefs.locator('#btn-sair-github').click();
  await expect(prefs.locator('#btn-entrar-github')).toBeVisible();
  expect(fs.existsSync(arquivo('github.bin'))).toBe(false);
});

test('Cancelar durante a espera volta ao botão de entrar', async () => {
  const prefs = achar(app, 'prefs.html');
  github.reiniciarPolls();
  github.estado.pendentes = 100;
  await prefs.locator('#btn-entrar-github').click();
  await expect(prefs.locator('#conta-codigo')).toHaveText(USER_CODE);
  await prefs.locator('#btn-cancelar-login').click();
  await expect(prefs.locator('#btn-entrar-github')).toBeVisible();
  await expect(prefs.locator('#conta-erro')).toHaveCount(0);
  await esperarPollsParados();
  github.estado.pendentes = 2;
});

test('fechar Configurações no meio da espera cancela o login (nada de polls nem de github.bin)', async () => {
  let prefs = achar(app, 'prefs.html');
  github.reiniciarPolls();
  github.estado.pendentes = 100;
  await prefs.locator('#btn-entrar-github').click();
  await expect(prefs.locator('#conta-codigo')).toHaveText(USER_CODE);
  await expect.poll(() => github.estado.polls).toBeGreaterThan(0);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find((w) => w.getTitle().includes('Configurações')).close());
  await expect.poll(() => app.windows().some((p) => p.url().endsWith('prefs.html'))).toBe(false);
  await esperarPollsParados();
  github.estado.pendentes = 0; // mesmo que o GitHub aprovasse agora, ninguém está esperando
  await new Promise((r) => setTimeout(r, 2500));
  expect(fs.existsSync(arquivo('github.bin'))).toBe(false);
  github.estado.pendentes = 2;
  prefs = await abrirConfig();
  await expect(prefs.locator('#btn-entrar-github')).toBeVisible();
});

test('reabrir com /user em 401 apaga github.bin e avisa que a sessão expirou (Foco 4)', async () => {
  const prefs = achar(app, 'prefs.html');
  github.reiniciarPolls();
  await prefs.locator('#btn-entrar-github').click();
  await expect(prefs.locator('#conta-estado')).toHaveText('Conectado como @diego-reis', { timeout: 30_000 });
  expect(fs.existsSync(arquivo('github.bin'))).toBe(true);
  await fechar();

  // Reabrir com o login válido mantém a sessão (o token sobrevive ao fechar o app).
  const ctx1 = await abrir();
  const prefs1 = await abrirConfig();
  await expect(prefs1.locator('#conta-estado')).toHaveText('Conectado como @diego-reis', { timeout: 30_000 });
  expect(ctx1.panel).toBeTruthy();
  await fechar();

  github.estado.userStatus = 401;
  const ctx2 = await abrir();
  await expect(ctx2.panel.locator('#toast')).toContainText('A sessão do GitHub expirou ou foi revogada. Entre de novo.', { timeout: 20_000 });
  await expect.poll(() => fs.existsSync(arquivo('github.bin'))).toBe(false);
  const prefs2 = await abrirConfig();
  await expect(prefs2.locator('#btn-entrar-github')).toBeVisible();
  await fechar();
  github.estado.userStatus = 200;
});

test('AIDLC_E2E_GITHUB fora de http://127.0.0.1:<porta> é ignorado e registrado (sem tocar a rede)', async () => {
  await fechar();
  await abrir({ AIDLC_E2E_GITHUB: 'http://localhost:1' });
  await expect.poll(() => fs.readFileSync(arquivo(path.join('logs', 'main.log')), 'utf8')).toContain('AIDLC_E2E_GITHUB ignorado');
  await fechar();
});

test('sem Client ID a seção mostra a mensagem NOT_CONFIGURED e nenhum botão', async () => {
  await abrir({ AIDLC_E2E_GITHUB_CLIENT_ID: '' });
  const prefs = await abrirConfig();
  await expect(prefs.locator('#conta-erro')).toHaveText('Login do GitHub ainda não configurado neste build.');
  await expect(prefs.locator('#conta-corpo button')).toHaveCount(0);
});
