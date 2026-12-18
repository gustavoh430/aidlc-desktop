'use strict';
// Cola com o Electron: janela com duas WebContentsView, protocolo app://, IPC validado, segurança e instância única.
// A lógica (motor, tours, roteamento) fica em host.js, que não conhece o Electron.
const path = require('node:path');
const fs = require('node:fs');
const { app, BaseWindow, WebContentsView, protocol, ipcMain, session, dialog, Menu, screen, webContents } = require('electron');

// 1º: pasta de dados (testes). Vem antes do lock, que vale por pasta de dados.
// Em desenvolvimento (não empacotado) sem AIDLC_USER_DATA, usa outra pasta: não divide estado nem trava com o app instalado.
if (process.env.AIDLC_USER_DATA) app.setPath('userData', path.resolve(process.env.AIDLC_USER_DATA));
else if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'AI-DLC Workbench (dev)'));

// 2º: instância única. A segunda abertura sai sem criar nada; a primeira recebe `second-instance`.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// 3º: app:// privilegiado, obrigatoriamente antes de `ready`.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const { createJsonStore } = require('./store');
const { resolveAppUrl, contentType } = require('./app-protocol');
const { fitBounds } = require('./window-state');
const { createHost } = require('./host');
const { createConfig } = require('./config');

const UI_ROOT = path.dirname(require.resolve('@aidlc/ui/package.json'));
const TITULO = 'AI-DLC Workbench';
const FUNDO = '#0F172A';
const LARGURA_SIDEBAR = 360;
const SMOKE = process.argv.includes('--smoke');
const SMOKE_LIMITE_MS = (() => {
  const n = Number(process.env.AIDLC_SMOKE_TIMEOUT_MS);
  return Number.isInteger(n) && n > 0 ? n : 30_000;
})();
const KINDS = ['sidebar', 'panel'];

const dados = app.getPath('userData');
const stateStore = createJsonStore(path.join(dados, 'state.json'));
const prefsStore = createJsonStore(path.join(dados, 'prefs.json'));
const configStore = createJsonStore(path.join(dados, 'config.json'));
const windowStore = createJsonStore(path.join(dados, 'window.json')); // só writeSync

const log = (channel, text) => console.log('[aidlc]', `[${channel}]`, text);

let win = null;
let host = null;
let hostPronto = null;
const views = { sidebar: null, panel: null };
const pronta = { sidebar: false, panel: false }; // a tela já mandou o primeiro `ready`
const fila = { sidebar: [], panel: [] }; // mensagens guardadas até o `ready`
const smoke = { sidebar: false, panel: false }; // recebeu o primeiro `state` depois do `ready`

// ---------- Envio para as telas ----------
function entregar(kind, msg) {
  const v = views[kind];
  if (!v || v.webContents.isDestroyed()) return;
  v.webContents.send('aidlc:message', msg);
  if (SMOKE && msg && msg.type === 'state' && !smoke[kind]) {
    smoke[kind] = true;
    if (KINDS.every((k) => smoke[k])) {
      log('app', 'smoke: as duas telas estão prontas e receberam o estado');
      app.quit();
    }
  }
}

function send(kind, msg) {
  for (const k of kind ? [kind] : KINDS) {
    if (pronta[k]) entregar(k, msg);
    else fila[k].push(msg);
  }
}

function confirm(message, button = 'Restaurar') {
  const opcoes = { type: 'warning', title: TITULO, message, buttons: ['Cancelar', button], defaultId: 0, cancelId: 0 };
  const p = win && !win.isDestroyed() ? dialog.showMessageBox(win, opcoes) : dialog.showMessageBox(opcoes);
  return p.then((r) => r.response === 1);
}

// ---------- IPC: um canal da tela para o principal ----------
function remetente(event) {
  const kind = KINDS.find((k) => views[k] && views[k].webContents === event.sender);
  const frame = event.senderFrame;
  if (!kind || !frame || frame !== event.sender.mainFrame) return null;
  if (typeof frame.url !== 'string' || !frame.url.startsWith('app://ui/shell/')) return null;
  return kind;
}

ipcMain.on('aidlc:post', (event, msg) => {
  const kind = remetente(event);
  if (!kind) { log('app', 'mensagem recusada: remetente desconhecido'); return; }
  // Forma, ações (ACTIONS do motor) e comandos `ui` são validados em host.handle, que roda aqui no principal.
  if (msg && msg.action === 'ready' && !pronta[kind]) {
    pronta[kind] = true;
    const pendentes = fila[kind].splice(0);
    pendentes.forEach((m) => entregar(kind, m));
  }
  hostPronto
    .then(() => host.handle(kind, msg))
    .catch((e) => log('app', `erro ao tratar mensagem de ${kind}: ${e && e.message ? e.message : e}`));
});

// ---------- Protocolo app:// ----------
function naoAchado() {
  return new Response('Não encontrado', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

async function servir(request) {
  const arquivo = resolveAppUrl(request.url, UI_ROOT);
  if (!arquivo) return naoAchado();
  try {
    const corpo = await fs.promises.readFile(arquivo);
    return new Response(corpo, {
      status: 200,
      headers: { 'content-type': contentType(arquivo), 'x-content-type-options': 'nosniff' },
    });
  } catch {
    return naoAchado();
  }
}

// ---------- Segurança em todo webContents ----------
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('will-redirect', (e) => e.preventDefault());
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});

// ---------- Janela ----------
function salvarJanela() {
  if (!win || win.isDestroyed()) return;
  try {
    windowStore.writeSync(win.getNormalBounds());
  } catch (e) {
    log('app', `não foi possível gravar window.json: ${e.message}`);
  }
}

function arranjar() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const ls = Math.min(LARGURA_SIDEBAR, w);
  views.sidebar.setBounds({ x: 0, y: 0, width: ls, height: h });
  views.panel.setBounds({ x: ls, y: 0, width: Math.max(0, w - ls), height: h });
}

function criarView(kind) {
  const v = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  v.setBackgroundColor(FUNDO);
  win.contentView.addChildView(v);
  views[kind] = v;
  v.webContents.loadURL(`app://ui/shell/${kind}.html`).catch((e) => log('app', `falha ao carregar ${kind}: ${e.message}`));
}

function criarJanela() {
  const wa = screen.getPrimaryDisplay().workArea;
  const padrao = { width: Math.min(1280, wa.width), height: Math.min(800, wa.height) };
  const b = fitBounds(windowStore.read(), screen.getAllDisplays(), padrao);
  win = new BaseWindow({
    ...b,
    center: b.x === undefined,
    minWidth: 960,
    minHeight: 600,
    title: TITULO,
    backgroundColor: FUNDO,
  });
  KINDS.forEach(criarView);
  arranjar();
  win.on('resize', arranjar);
  win.on('close', salvarJanela);
  win.on('closed', () => {
    for (const k of KINDS) {
      const v = views[k];
      if (v && !v.webContents.isDestroyed()) v.webContents.close();
      views[k] = null;
    }
    win = null;
  });
}

// ---------- Menu ----------
function montarMenu() {
  const mac = process.platform === 'darwin';
  const modelo = [];
  if (mac) modelo.push({ role: 'appMenu' });
  modelo.push({ role: 'editMenu' });
  if (!app.isPackaged) {
    modelo.push({
      label: 'Desenvolvedor',
      submenu: [
        {
          label: 'Recarregar',
          accelerator: 'CmdOrCtrl+R',
          click: () => KINDS.forEach((k) => views[k] && views[k].webContents.reload()),
        },
        {
          label: 'Ferramentas do desenvolvedor',
          accelerator: mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
          click: () => {
            const wc = webContents.getFocusedWebContents() || (views.panel && views.panel.webContents);
            if (wc) wc.toggleDevTools();
          },
        },
      ],
    });
  }
  modelo.push({ role: 'windowMenu' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(modelo));
}

// ---------- Ciclo de vida ----------
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

app.on('window-all-closed', () => app.quit());

let saindo = false;
app.on('before-quit', (e) => {
  if (saindo) return;
  e.preventDefault();
  saindo = true;
  salvarJanela(); // app.exit não emite `close` na janela
  try {
    if (host) host.dispose();
  } catch (err) {
    log('app', `erro ao encerrar o motor: ${err.message}`);
  }
  Promise.allSettled([stateStore.flush(), prefsStore.flush()]).then(() => app.exit(0));
});

app.whenReady().then(() => {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  protocol.handle('app', servir);

  // Portas provisórias: a Task 4 troca por janelas, barra de status e editor reais.
  const ui = {
    notify: (level, text) => log('app', `[aviso ${level}] ${text}`),
    confirm: (message, button) => confirm(message, button),
    status: (text) => log('app', `[status] ${text}`),
    openDocument: () => {},
    showConflict: () => {},
    closeDocument: () => {},
    openLog: () => {},
  };
  host = createHost({ stateStore, prefsStore, send, confirm, log, ui, config: createConfig(configStore) });
  hostPronto = host.init();
  hostPronto.catch((e) => {
    dialog.showErrorBox(TITULO, `Não foi possível ler os dados do app: ${e && e.message ? e.message : e}. Nada foi alterado.`);
    app.exit(1);
  });

  montarMenu();
  criarJanela();

  if (SMOKE) {
    setTimeout(() => {
      process.stderr.write(`[aidlc] smoke: as telas não ficaram prontas em ${SMOKE_LIMITE_MS / 1000} s (sidebar: ${smoke.sidebar}, painel: ${smoke.panel})\n`);
      app.exit(1);
    }, SMOKE_LIMITE_MS).unref();
  }
});
