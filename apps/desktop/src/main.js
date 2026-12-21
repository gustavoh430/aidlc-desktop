'use strict';
// Cola com o Electron: janela com três WebContentsView (barra lateral, painel, barra de status), janelas de log e de Configurações,
// protocolo app://, IPC validado por registro de páginas, segurança e instância única.
// A lógica (motor, tours, roteamento) fica em host.js, que não conhece o Electron.
const path = require('node:path');
const fs = require('node:fs');
const { utilityProcess, app, BaseWindow, WebContentsView, protocol, ipcMain, session, dialog, Menu, screen, webContents, safeStorage, shell, clipboard, net, Tray, nativeImage, Notification } = require('electron');

// 1º: pasta de dados (testes). Vem antes do lock, que vale por pasta de dados.
// Em desenvolvimento (não empacotado) sem AIDLC_USER_DATA, usa outra pasta: não divide estado nem trava com o app instalado.
if (process.env.AIDLC_USER_DATA) app.setPath('userData', path.resolve(process.env.AIDLC_USER_DATA));
else if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'AI-DLC Workbench (dev)'));
// Marca PACO (incremento 11): o productName mudou para PACO; a pasta de dados do app instalado continua a de antes.
else app.setPath('userData', path.join(app.getPath('appData'), 'AI-DLC Workbench'));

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
const { createPhaseBridge } = require('./phase-bridge');
const phases = createPhaseBridge({ fork: (...args) => utilityProcess.fork(...args) });
const { createHost } = require('./host');
const { createControlServer } = require('./control-server');
const { createTray } = require('./tray');
const { planTurnNotices } = require('./turn-notices');
const { parseDeepLink, createLinkQueue, linkDoArgv } = require('./deep-link');
const { createConfig } = require('./config');
const { createLogHub } = require('./log-hub');
const { createRunEventSink } = require('./run-events');
const { SETTINGS, createGithubAuth, safeGithubUrl, messageOf } = require('@aidlc/engine/src/host');
const { createSecretStore } = require('./secrets');
const { loginShellPath, mergePath } = require('./shell-env');
const cliInstall = require('./cli-install');
const { createProviderRegistry, cwdDoCodigo } = require('./providers');
const { normalizarAcao, executarAcao } = require('./notice-action');
const { checkGit } = require('./git-check');
const { validarConversa, commands: COMANDOS_CONVERSA } = require('./conversa-validar');
const { contextOptions } = require('@aidlc/engine/src/host/chat-context');
const { routeWorkbench, COMANDOS_WORKBENCH } = require('./workbench-routes');
const { readLayout, writeLayout, normalizeLayout } = require('./layout-store');
const { spawn } = require('node:child_process');
const oauth = require('./github-oauth.json');
const { parseE2eGithubBase } = require('./e2e-github');
const { createShutdown, BLOQUEADOS_NO_FECHAMENTO, respostaNoFechamento, confirmEditors, releaseConfirmed, exitBlocker, MENSAGENS: MSG_SAIDA } = require('./shutdown');
const { createUpdates, createElectronUpdaterFactory, isUpdatesEnabled } = require('./updates');
const elog = require('electron-log/main');
// O electron-log registra um canal IPC próprio ao ser importado; ele não passa pelo registro de páginas nem pela máscara.
ipcMain.removeAllListeners('__ELECTRON_LOG__');
try { ipcMain.removeHandler('__ELECTRON_LOG__'); } catch { /* sem handler */ }

const UI_ROOT = path.dirname(require.resolve('@aidlc/ui/package.json'));
// Ruling P9: a pasta `min` do monaco-editor (require.resolve de 'monaco-editor/package.json' falha: o `exports` não o expõe).
const MONACO_ROOT = path.dirname(path.dirname(require.resolve('monaco-editor', { paths: [UI_ROOT] })));
const RAIZES = { monaco: MONACO_ROOT };
const TITULO = 'PACO';
const FUNDO = '#F5F5F4'; // fundo PACO (--bg)
const SMOKE = process.argv.includes('--smoke');
const SMOKE_LIMITE_MS = (() => {
  const n = Number(process.env.AIDLC_SMOKE_TIMEOUT_MS);
  return Number.isInteger(n) && n > 0 ? n : 30_000;
})();
const KINDS = ['sidebar', 'panel'];
const CANAIS_LOG = ['app', 'git', 'execucao', 'teams', 'todos'];
// Ruling P11: cada tipo de página só manda os comandos desta tabela (msg.type === 'host', nunca `action`).
const COMANDOS = {
  status: new Set(['statusReady', 'openLog', 'openPrefs', 'chooseFolder', 'sync', 'noticeAction']),
  log: new Set(['logReady', 'logChannel']),
  teams: new Set(['teamsReady']),
  prefs: new Set(['prefsReady', 'prefsSave', 'chooseFolder', 'githubLogin', 'githubCancel', 'githubCopyCode', 'githubOpen', 'githubLogout', 'listModels']), // chooseFolder: o botão "Escolher…" da seção de pasta; githubOpen abre o verification_uri guardado aqui
  editor: new Set(['docReady', 'docPublish', 'docRelease', 'docDirty', 'docSelection']), // o docId vem do registro, nunca da mensagem
  changes: new Set(['changesReady']), // a chave da janela vem do registro
  pause: new Set(['pauseReady', 'pauseDecide']), // o id da pausa vem do registro
  chat: new Set(['chatReady', 'chatSend', 'chatComplete', 'chatReopen', 'chatGenerate']), // o demandId vem do registro; nenhum leva `action`
  conversa: COMANDOS_CONVERSA,
  workbench: COMANDOS_WORKBENCH, // incremento 12: layoutReady, layoutSave (a bancada em si)
};
const CHAT_TEXTO_MAX = 4000;
const PAUSE_ACOES = new Set(['continue', 'redo', 'stop']);
const NOTA_PAUSA_MAX = 2000;

// Nome interno do Electron (pasta de logs, chaves do sistema): o de antes; a marca visível é o TITULO.
app.setName('AI-DLC Workbench');
const dados = app.getPath('userData');
const stateStore = createJsonStore(path.join(dados, 'state.json'));
const prefsStore = createJsonStore(path.join(dados, 'prefs.json'));
const configStore = createJsonStore(path.join(dados, 'config.json'));
const windowStore = createJsonStore(path.join(dados, 'window.json')); // só writeSync

// Ruling P13: o arquivo de log fica na pasta de dados (o padrão do macOS, ~/Library/Logs, fugiria do isolamento do e2e).
elog.transports.file.resolvePathFn = () => path.join(dados, 'logs', 'main.log');
const hub = createLogHub({ write: (linha) => elog.info(linha) }); // o hub mascara segredos antes de gravar
const log = hub.log;

let win = null;
let host = null;
let config = null;
let hostPronto = null;
let controle = null;
let controlePronto = Promise.resolve();
let ui = null;
let registry = null; // provedor ativo (apps/desktop/src/providers.js)
let secrets = null;
let githubAuth = null;
let loginGithub = null; // { userCode, verificationUri, expiresAt, ctrl }: login por device flow em andamento (só no principal)
let erroConta = null;
let focarConta = false; // a próxima mensagem `account` pede à página que role até a seção
// Incremento 12: a janela principal tem uma view só, a bancada (workbench.html), com as áreas sidebar, panel, status, log e conversa.
const views = { workbench: null };
const painelLog = { pronta: false, canal: 'app' }; // o log no painel inferior da bancada (a janela de log continua separada)
const secundarias = { log: null, prefs: null, teams: null }; // { win, view, canal? }: uma janela de cada
const paginas = new Map(); // webContents.id -> { kind, docId? }: quem pode falar pelo IPC (Ruling P11)
const editores = new Map(); // docId -> { win, view, doc, pronto, dirty, liberado, perguntando, publicando, conflito }: uma janela de editor por documento
const mudancas = new Map(); // `demandId|phaseId` -> { win, view, payload, pronto }: uma janela de mudanças de código por fase
const pausas = new Map(); // pauseId -> { win, view, info, pronto, encerrada }: uma janela por pausa aberta
const conversas = new Map(); // demandId -> { win, view, pronto }: uma janela de conversa por demanda
let saindo = false; // a saída já foi decidida: nada mais a perguntar
const saida = createShutdown(); // uma saída (ou reinício para atualizar) por vez; recusa ou falha restauram o app
let updates = null; // atualizador privado (updates.js); build interno: estado disabled, sem rede
let fluxoAtualizacao = null; // verificação + diálogos em andamento: nunca dois ao mesmo tempo
let timerAtualizacao = null; // verificação periódica (6 h)
let contaAtualizacao; // último login visto pelo atualizador (undefined = ainda não leu)
let versaoOferecida = null; // a verificação automática oferece cada versão uma vez só
let saindoJa = false; // a saída começou (before-quit, fim da sessão): fechar a janela não pode virar "esconder"
let tray = null; // bandeja; sem ela (falha ao criar), fechar a janela encerra o app como antes
const APP_ID = 'com.aidlc.workbench'; // o appId do electron-builder.yml: as notificações do Windows saem com o nome do app
let paiDialogo = null; // janela que serve de pai do ui.confirm (a do editor que pergunta)
// sidebar/panel: a tela já mandou o primeiro `ready`; status/log/prefs: já mandaram o `*Ready`
const pronta = { sidebar: false, panel: false, status: false, log: false, prefs: false, teams: false };
let acaoAviso = null; // { label, url, timer }: ação do último aviso (R4); a URL nunca vai para a página
let transitorio = null; // texto temporário da barra de status (ui.status)
let timerStatus = null;
let statusAgendado = false;
const fila = { sidebar: [], panel: [] }; // mensagens guardadas até o `ready`
const smoke = { sidebar: false, panel: false }; // recebeu o primeiro `state` depois do `ready`

// ---------- Envio para as telas ----------
// Depois que a view é desmontada, `view.webContents` pode ser undefined: todo acesso passa por aqui.
function wcVivo(v) {
  const wc = v && v.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function fecharView(v) {
  const wc = wcVivo(v);
  if (wc) wc.close();
}

// Fumaça do pacote (T4): o utilityProcess das fases tem de subir e responder com os fusíveis desligados (sem RunAsNode).
// Uma tarefa inválida faz o worker carregar o engine e devolver `failure`: ida e volta pelo canal, sem rede nem provedor.
function smokeUtilitario() {
  const filho = utilityProcess.fork(path.join(__dirname, 'phase-worker.js'), [], { env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}, serviceName: 'AI-DLC Fase (fumaça)' });
  let respondeu = false;
  filho.on('message', (m) => {
    if (m && m.job === 'smoke' && (m.type === 'failure' || m.type === 'result')) {
      respondeu = true;
      log('app', 'smoke: o processo utilitário da fase respondeu');
      filho.kill();
      app.quit();
    }
  });
  filho.on('exit', () => {
    if (respondeu) return;
    process.stderr.write('[aidlc] smoke: o processo utilitário da fase saiu antes de responder\n');
    app.exit(1);
  });
  filho.postMessage({ type: 'start', job: 'smoke', input: {} });
}

// Mensagem para uma área da bancada: a página recebe { pane, data } e entrega à área.
function paraBancada(pane, data) {
  const wc = wcVivo(views.workbench);
  if (wc) wc.send('aidlc:message', { pane, data });
  return !!wc;
}

function entregar(kind, msg) {
  if (!paraBancada(kind, msg)) return;
  if (SMOKE && msg && msg.type === 'state' && !smoke[kind]) {
    smoke[kind] = true;
    if (KINDS.every((k) => smoke[k])) {
      log('app', 'smoke: as duas telas estão prontas e receberam o estado');
      smokeUtilitario();
    }
  }
}

function send(kind, msg) {
  if (msg && (msg.type === 'state' || msg.type === 'tour')) agendarStatus(); // onState e saída do tour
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

// ui.confirm: o botão de ação vem primeiro e o padrão é "Cancelar".
function confirmarUi(message, button = 'Confirmar') {
  const opcoes = { type: 'warning', title: TITULO, message, buttons: [button, 'Cancelar'], defaultId: 1, cancelId: 1 };
  const pai = paiDialogo && !paiDialogo.isDestroyed() ? paiDialogo : win && !win.isDestroyed() ? win : null;
  const p = pai ? dialog.showMessageBox(pai, opcoes) : dialog.showMessageBox(opcoes);
  return p.then((r) => r.response === 0);
}

// ui.confirmCommand: o comando vem da definição da skill/agente; só roda se a pessoa confirmar. Cancelar a execução fecha a caixa (signal).
// livre (modo agente, incremento 8): o comando foi escrito pelo modelo, não pela definição da skill.
function confirmarComando({ label, command, root, signal, livre }) {
  const opcoes = {
    type: 'warning', title: TITULO, buttons: ['Executar', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true, signal,
    message: livre ? `AI-DLC · ${label} quer executar um comando escrito pelo agente (modo agente).` : `AI-DLC · ${label} quer executar um comando na pasta da aplicação.`,
    detail: livre
      ? `Comando: ${command}\nPasta: ${root}\n\nO comando foi escrito pelo modelo de IA. Confira antes de executar: ele roda com as permissões do seu usuário, na pasta da aplicação.`
      : `Comando: ${command}\nPasta: ${root}\n\nO comando foi declarado na definição da skill/agente (chave "comandos"). Ele roda com as permissões do seu usuário.`,
  };
  const pai = paiDialogo && !paiDialogo.isDestroyed() ? paiDialogo : win && !win.isDestroyed() ? win : null;
  const p = pai ? dialog.showMessageBox(pai, opcoes) : dialog.showMessageBox(opcoes);
  return p.then((r) => r.response === 0, () => false);
}

// ui.confirmEdit (modo agente, incremento 7): o agente quer mudar um arquivo. Padrão "Recusar"; fechar a caixa ou
// cancelar a execução (signal) valem como recusa. "Permitir todos" vale para o resto desta execução.
// Só no e2e e fora do pacote: AIDLC_E2E_CONFIRM=gravar responde "Permitir" sozinho (registrado no log).
const VERBO_EDICAO = { criar: 'criar', alterar: 'alterar', remover: 'remover' };
function confirmarEdicao({ label, path: arquivo, action, lines, bytes, root, signal }) {
  if (!app.isPackaged && process.env.AIDLC_E2E_CONFIRM === 'gravar') {
    log('app', `[e2e] AIDLC_E2E_CONFIRM=gravar: edição ${action} ${arquivo} permitida sem diálogo`);
    return Promise.resolve('permitir');
  }
  const ci = /^\.github\/workflows\//i.test(String(arquivo)) ? '\n\nAtenção: este arquivo roda no CI do repositório.' : '';
  const tamanho = action === 'remover' ? '' : `\nTamanho: ${lines} linha(s), ${Math.max(1, Math.round(bytes / 1024))} KB`;
  const opcoes = {
    type: 'warning', title: TITULO, buttons: ['Permitir', 'Permitir todos nesta execução', 'Recusar'], defaultId: 2, cancelId: 2, noLink: true, signal,
    message: `AI-DLC · ${label} quer ${VERBO_EDICAO[action] || 'mudar'} um arquivo (modo agente).`,
    detail: `Arquivo: ${arquivo}\nPasta: ${root}${tamanho}\n\nA mudança fica pendente e, no fim do passo, entra no artefato e é gravada numa branch aidlc/…, como as demais mudanças da fase.${ci}`,
  };
  const pai = paiDialogo && !paiDialogo.isDestroyed() ? paiDialogo : win && !win.isDestroyed() ? win : null;
  const p = pai ? dialog.showMessageBox(pai, opcoes) : dialog.showMessageBox(opcoes);
  return p.then((r) => (r.response === 0 ? 'permitir' : r.response === 1 ? 'todos' : 'recusar'), () => 'recusar');
}

// ui.showWindow: mostra e foca a janela principal (a que o pedido do canal de controle quer ver).
function mostrarJanela() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (process.platform === 'darwin') app.focus({ steal: true });
}

// ui.confirmDelivery: um agente externo quer gravar um artefato. Padrão "Cancelar"; fechar a caixa ou o prazo (signal) valem como recusa.
// Só no e2e e fora do pacote: AIDLC_E2E_CONFIRM=gravar responde "Gravar" sozinho (registrado no log).
function confirmarEntrega({ message, detail, signal }) {
  if (!app.isPackaged && process.env.AIDLC_E2E_CONFIRM === 'gravar') {
    log('app', '[e2e] AIDLC_E2E_CONFIRM=gravar: entrega externa confirmada sem diálogo');
    return Promise.resolve(true);
  }
  mostrarJanela();
  const opcoes = { type: 'warning', title: TITULO, buttons: ['Gravar', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true, signal, message: `AI-DLC · ${message}`, detail };
  const pai = paiDialogo && !paiDialogo.isDestroyed() ? paiDialogo : win && !win.isDestroyed() ? win : null;
  const p = pai ? dialog.showMessageBox(pai, opcoes) : dialog.showMessageBox(opcoes);
  return p.then((r) => r.response === 0, () => false);
}

// ---------- Barra de status ----------
function mensagemStatus() {
  const s = host.statusNow();
  const f = host.folderNow();
  return { type: 'status', text: s.text, tooltip: s.tooltip, kind: s.kind, transient: false, folderMissing: !!(f && f.exists === false) };
}

function enviarPara(kind, msg) {
  if (kind === 'status') { paraBancada('status', msg); return; }
  const v = kind === 'log' || kind === 'prefs' || kind === 'teams' ? secundarias[kind] && secundarias[kind].view : null;
  const wc = wcVivo(v);
  if (wc) wc.send('aidlc:message', msg);
}

function atualizarStatus() {
  if (transitorio || !pronta.status || !host) return;
  try {
    enviarPara('status', mensagemStatus());
  } catch (e) {
    log('app', `não foi possível atualizar a barra de status: ${e.message}`);
  }
}

function agendarStatus() {
  if (statusAgendado) return;
  statusAgendado = true;
  setImmediate(() => { statusAgendado = false; atualizarStatus(); });
}

const DURACAO_ACAO_MS = 15_000;

// R4: o botão da barra mostra só o rótulo; a URL fica aqui e vale 15 s.
function mostrarAcao(action) {
  if (acaoAviso) clearTimeout(acaoAviso.timer);
  acaoAviso = null;
  const guardada = normalizarAcao(action, safeGithubUrl); // { label, url } ou { label, command: 'openFailureLog', demandId, phaseId }
  if (guardada) {
    const timer = setTimeout(() => { acaoAviso = null; enviarPara('status', { type: 'statusAction', label: null }); }, DURACAO_ACAO_MS);
    timer.unref();
    acaoAviso = { ...guardada, timer };
  }
  enviarPara('status', { type: 'statusAction', label: acaoAviso ? acaoAviso.label : null });
}

function usarAcaoAviso() {
  const a = acaoAviso;
  if (!a) return;
  clearTimeout(a.timer);
  acaoAviso = null;
  enviarPara('status', { type: 'statusAction', label: null });
  executarAcao(a, { host, openExternal: (u) => shell.openExternal(u), safeUrl: safeGithubUrl })
    .catch((e) => log('app', `erro na ação do aviso: ${e && e.message ? e.message : e}`));
}

// Itens não publicados: cada um abre numa janela só leitura própria (docId novo por item).
let seqSalvo = 0;
function abrirSalvos(items, reason) {
  for (const it of items || []) {
    if (!it || typeof it.content !== 'string') continue;
    abrirDocumento({
      docId: `salvo|${Date.now()}-${++seqSalvo}`,
      title: `${String(it.name || 'item')} (não publicado: ${reason})`,
      language: it.language || 'markdown',
      content: it.content,
      readOnly: true,
    });
  }
}

function statusTemporario(text, ms) {
  clearTimeout(timerStatus);
  const dur = Number.isFinite(ms) && ms > 0 ? Math.min(ms, 60_000) : 3000;
  transitorio = { type: 'status', text: String(text), tooltip: '', kind: 'info', transient: true, folderMissing: false };
  enviarPara('status', transitorio);
  timerStatus = setTimeout(() => { transitorio = null; atualizarStatus(); }, dur);
}

// ---------- Janela de log e de Configurações ----------
function mensagemLog(alvo = secundarias.log) {
  const s = alvo;
  const lines = hub.lines(s.canal === 'todos' ? undefined : s.canal).slice(-2000);
  return { type: 'log', lines, channel: s.canal };
}

function mensagemPrefs() {
  return { type: 'prefs', schema: SETTINGS, values: config.settings(), problems: config.problems(), folder: host.folderNow() };
}

// Estado da conta para a página de Configurações: nunca leva o token (só o login e o que a tela precisa mostrar).
function mensagemConta() {
  const a = host.account();
  const m = { type: 'account', configured: a.configured, persistent: a.persistent, login: a.login || null };
  if (loginGithub && loginGithub.userCode) m.pending = { userCode: loginGithub.userCode, verificationUri: loginGithub.verificationUri, expiresAt: loginGithub.expiresAt };
  if (erroConta) m.error = erroConta;
  else if (!a.configured) m.error = messageOf('NOT_CONFIGURED');
  if (focarConta) { m.focus = true; focarConta = false; }
  return m;
}

function enviarConta() {
  if (secundarias.prefs && pronta.prefs && host) enviarPara('prefs', mensagemConta());
}

// Linhas novas do log chegam ao vivo à janela de log, se ela está pronta e o canal combina.
hub.subscribe((line) => {
  if (painelLog.pronta && (painelLog.canal === 'todos' || painelLog.canal === line.channel)) paraBancada('log', { type: 'log.line', line });
  const s = secundarias.log;
  if (!s || !pronta.log || s.win.isDestroyed()) return;
  if (s.canal === 'todos' || s.canal === line.channel) enviarPara('log', { type: 'log.line', line });
});

function mostrar(w) {
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

function criarShell(kind, { width, height, title }) {
  const w = new BaseWindow({ width, height, title, parent: win || undefined, backgroundColor: FUNDO, minimizable: false, show: false });
  const v = criarView(kind);
  w.contentView.addChildView(v);
  const ajustar = () => {
    if (w.isDestroyed()) return;
    const [cw, ch] = w.getContentSize();
    v.setBounds({ x: 0, y: 0, width: cw, height: ch });
  };
  ajustar();
  w.on('resize', ajustar);
  w.on('closed', () => {
    pronta[kind] = false;
    secundarias[kind] = null;
    if (kind === 'prefs' && loginGithub) { loginGithub.ctrl.abort(); loginGithub = null; } // fechar Configurações cancela o login
    fecharView(v);
  });
  secundarias[kind] = { win: w, view: v, canal: 'app' };
  w.show();
  return secundarias[kind];
}

function abrirLog(canal) {
  const c = CANAIS_LOG.includes(canal) ? canal : 'app';
  const atual = secundarias.log;
  if (atual && !atual.win.isDestroyed()) {
    atual.canal = c;
    mostrar(atual.win);
    if (pronta.log) enviarPara('log', mensagemLog());
    return;
  }
  criarShell('log', { width: 900, height: 600, title: `${TITULO}: log` }).canal = c;
}

// Teams simulado: a janela recebe o canal e as mensagens diretas e é atualizada quando chega uma linha nova no log `teams`.
function enviarTeams() {
  if (secundarias.teams && pronta.teams && host) enviarPara('teams', host.teamsNow());
}
hub.subscribe((line) => {
  if (line.channel === 'teams') setImmediate(enviarTeams); // depois que o estado do motor já traz o evento
});

function abrirTeams() {
  const atual = secundarias.teams;
  if (atual && !atual.win.isDestroyed()) {
    mostrar(atual.win);
    enviarTeams();
    return;
  }
  criarShell('teams', { width: 720, height: 560, title: `${TITULO}: Teams simulado` });
}

function abrirPrefs(secao) {
  focarConta = secao === 'conta';
  const atual = secundarias.prefs;
  if (atual && !atual.win.isDestroyed()) {
    mostrar(atual.win);
    if (pronta.prefs) { enviarPara('prefs', mensagemPrefs()); enviarConta(); }
    return;
  }
  criarShell('prefs', { width: 640, height: 560, title: `${TITULO}: Configurações` });
}

// ---------- Conta do GitHub (device flow; o token fica só aqui no principal e no cofre) ----------
async function entrarGithub() {
  if (loginGithub || host.account().login) return;
  erroConta = null;
  const a = host.account();
  if (!a.configured) { enviarConta(); return; }
  const ctrl = new AbortController();
  const atual = { userCode: null, verificationUri: null, expiresAt: null, ctrl }; // o guarda vale já durante o `start`
  loginGithub = atual;
  try {
    const s = await githubAuth.start();
    if (ctrl.signal.aborted) return;
    Object.assign(atual, { userCode: s.userCode, verificationUri: s.verificationUri, expiresAt: s.expiresAt });
    enviarConta();
    const r = await s.poll(ctrl.signal);
    secrets.set(r.token); // o token nunca é registrado nem enviado a página nenhuma
    log('app', 'login do GitHub concluído');
    await host.refreshAccount();
  } catch (e) {
    const code = e && e.code;
    erroConta = code === 'CANCELED' ? null : (e && e.code ? e.message : 'Não foi possível concluir o login do GitHub.');
    log('app', `login do GitHub não concluído: ${code || 'erro'}`);
  } finally {
    if (loginGithub === atual) loginGithub = null;
    enviarConta();
  }
}

async function sairGithub() {
  const pai = secundarias.prefs && !secundarias.prefs.win.isDestroyed() ? secundarias.prefs.win : null;
  paiDialogo = pai;
  let ok;
  try { ok = await confirmarUi('Sair do GitHub neste computador? O app volta a usar só as credenciais Git da máquina.', 'Sair'); } finally { if (paiDialogo === pai) paiDialogo = null; }
  if (!ok) return;
  secrets.clear();
  erroConta = null;
  log('app', 'login do GitHub removido deste computador');
  await host.refreshAccount();
  enviarConta();
}

async function escolherPasta() {
  const chave = host.squadKeyNow();
  if (!chave) { ui.notify('warn', 'Ainda não há uma squad configurada para escolher a pasta de trabalho.'); return; }
  const opcoes = { title: 'Pasta de trabalho', properties: ['openDirectory', 'createDirectory'] };
  const r = win && !win.isDestroyed() ? await dialog.showOpenDialog(win, opcoes) : await dialog.showOpenDialog(opcoes);
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return;
  const erro = config.setFolder(chave, r.filePaths[0]);
  if (erro) { ui.notify('warn', erro); return; }
  log('app', `pasta de trabalho: ${r.filePaths[0]}`);
  atualizarStatus();
  if (secundarias.prefs && pronta.prefs) enviarPara('prefs', mensagemPrefs());
}

// ---------- Editor de documentos (leitura e edição com trava) ----------
const editavel = (ed) => ed.doc.readOnly === false;

function enviarDoc(ed) {
  const d = ed.doc;
  const msg = { type: 'doc', docId: d.docId, title: d.title, language: d.language || 'markdown', content: d.content, readOnly: d.readOnly !== false, lock: d.lock || null };
  const wc = wcVivo(ed.view);
  if (wc) wc.send('aidlc:message', msg);
}

function enviarConflito(ed) {
  const wc = wcVivo(ed.view);
  if (wc && ed.conflito) wc.send('aidlc:message', { type: 'conflict', ...ed.conflito });
}

function abrirDocumento(doc) {
  if (!doc || typeof doc.docId !== 'string' || !doc.docId) return;
  const atual = editores.get(doc.docId);
  if (atual && !atual.win.isDestroyed()) {
    // Um documento editável nunca é trocado por um só de leitura (a trava vazaria), e uma janela editável já pronta
    // só é focada: reenviar o documento apagaria o que a pessoa digitou.
    if (!(editavel(atual) && (doc.readOnly !== false || atual.pronto))) {
      atual.doc = doc;
      atual.versao += 1;
      atual.win.setTitle(String(doc.title || 'Documento'));
      if (atual.pronto) enviarDoc(atual);
    }
    mostrar(atual.win);
    return;
  }
  const title = String(doc.title || 'Documento');
  const w = new BaseWindow({ width: 1000, height: 720, title, parent: win || undefined, backgroundColor: FUNDO, minimizable: false, show: false });
  const v = criarView('editor', { docId: doc.docId });
  w.contentView.addChildView(v);
  const ajustar = () => {
    if (w.isDestroyed()) return;
    const [cw, ch] = w.getContentSize();
    v.setBounds({ x: 0, y: 0, width: cw, height: ch });
  };
  ajustar();
  w.on('resize', ajustar);
  // versao: sobe a cada mudança que o principal enxerga (documento trocado, alteração, conflito, publicação); o fechamento a confere.
  // congelado: travado pelo fechamento do app (do consentimento até liberar ou restaurar); teclas não chegam à página.
  const ed = { win: w, view: v, doc, pronto: false, dirty: false, liberado: false, perguntando: false, publicando: false, conflito: null, versao: 0, congelado: false };
  editores.set(doc.docId, ed);
  v.webContents.on('before-input-event', (e) => { if (ed.congelado) e.preventDefault(); });
  // Ruling P10: fechar um editor editável passa sempre pela liberação da trava (pergunta antes se há alterações).
  w.on('close', (e) => {
    if (!editavel(ed) || ed.liberado) return;
    e.preventDefault();
    if (ed.perguntando) return;
    liberarEditor(ed).catch((err) => log('app', `erro ao liberar a trava de ${doc.docId}: ${err && err.message ? err.message : err}`));
  });
  w.on('closed', () => {
    if (editores.get(doc.docId) === ed) editores.delete(doc.docId);
    fecharView(v);
  });
  w.show();
}

// ---------- Mudanças de código (só leitura) ----------
function enviarMudancas(m) {
  const wc = wcVivo(m.view);
  if (wc) wc.send('aidlc:message', { type: 'changes', title: m.payload.title, files: m.payload.files });
}

function abrirMudancas(c) {
  if (!c || typeof c.demandId !== 'string' || typeof c.phaseId !== 'string' || !Array.isArray(c.files)) return;
  const chave = `${c.demandId}|${c.phaseId}`;
  const payload = {
    title: String(c.title || 'Mudanças de código'),
    files: c.files.map((f) => ({ path: String(f.path || ''), label: String(f.label || f.path || ''), before: String(f.before || ''), after: String(f.after || ''), action: String(f.action || '') })),
  };
  const atual = mudancas.get(chave);
  if (atual && !atual.win.isDestroyed()) {
    atual.payload = payload;
    atual.win.setTitle(payload.title);
    if (atual.pronto) enviarMudancas(atual);
    mostrar(atual.win);
    return;
  }
  const w = new BaseWindow({ width: 1100, height: 760, title: payload.title, parent: win || undefined, backgroundColor: FUNDO, minimizable: false, show: false });
  const v = criarView('changes', { chave });
  w.contentView.addChildView(v);
  const ajustar = () => {
    if (w.isDestroyed()) return;
    const [cw, ch] = w.getContentSize();
    v.setBounds({ x: 0, y: 0, width: cw, height: ch });
  };
  ajustar();
  w.on('resize', ajustar);
  const m = { win: w, view: v, payload, pronto: false };
  mudancas.set(chave, m);
  w.on('closed', () => {
    if (mudancas.get(chave) === m) mudancas.delete(chave);
    fecharView(v);
  });
  w.show();
}

// ---------- Pausa para aprovação ----------
function enviarPausa(p) {
  const wc = wcVivo(p.view);
  if (wc) wc.send('aidlc:message', { type: 'pause', label: p.info.label, name: p.info.name, applied: p.info.applied });
}

// ui.askPause: uma janela por pausa. Fechada sem decisão, a pausa volta (como na v2); só decidir ou cancelar a execução a encerra.
function abrirPausa(info) {
  if (!info || typeof info.id !== 'string' || !info.id) return;
  const id = info.id;
  const dados = {
    id,
    label: String(info.label || ''),
    name: String(info.name || 'passo'),
    applied: (Array.isArray(info.applied) ? info.applied : []).map((x) => String(x)),
  };
  const atual = pausas.get(id);
  if (atual && !atual.win.isDestroyed()) { mostrar(atual.win); return; }
  const w = new BaseWindow({ width: 640, height: 520, title: `${TITULO}: pausa em ${dados.name}`, parent: win || undefined, backgroundColor: FUNDO, minimizable: false, show: false });
  const v = criarView('pause', { pauseId: id });
  w.contentView.addChildView(v);
  const ajustar = () => {
    if (w.isDestroyed()) return;
    const [cw, ch] = w.getContentSize();
    v.setBounds({ x: 0, y: 0, width: cw, height: ch });
  };
  ajustar();
  w.on('resize', ajustar);
  const p = { win: w, view: v, info: dados, pronto: false, encerrada: false };
  pausas.set(id, p);
  w.on('closed', () => {
    fecharView(v);
    if (pausas.get(id) !== p) return;
    pausas.delete(id);
    // Fechou sem decidir e a execução ainda espera: reabre.
    if (!p.encerrada && !saindo && win && !win.isDestroyed()) {
      log('execucao', `[pausa] janela fechada sem decisão em ${dados.name}: reaberta`);
      abrirPausa(dados);
    }
  });
  w.show();
}

// ui.closePause (cancelamento da execução) e decisão registrada: fecha a janela sem reabrir.
function fecharPausa(id) {
  const p = pausas.get(id);
  if (!p) return;
  p.encerrada = true;
  if (!p.win.isDestroyed()) p.win.close();
  else pausas.delete(id);
}

// ---------- Conversa de discovery com o PO ----------
function enviarChat(c, v) {
  const wc = wcVivo(c.view);
  if (wc) wc.send('aidlc:message', { type: 'chat', view: v });
}

// ui.openChat: uma janela por demanda; o demandId só existe aqui, no registro (Ruling P11).
function abrirChat(info) {
  if (!info || typeof info.demandId !== 'string' || !info.demandId) return;
  const demandId = info.demandId;
  const atual = conversas.get(demandId);
  if (atual && !atual.win.isDestroyed()) { mostrar(atual.win); return; }
  const v0 = host.discovery.view(demandId);
  const w = new BaseWindow({ width: 760, height: 640, title: `${TITULO}: conversa de ${v0.demandKey || 'discovery'}`, parent: win || undefined, backgroundColor: FUNDO, minimizable: false, show: false });
  const v = criarView('chat', { demandId });
  w.contentView.addChildView(v);
  const ajustar = () => {
    if (w.isDestroyed()) return;
    const [cw, ch] = w.getContentSize();
    v.setBounds({ x: 0, y: 0, width: cw, height: ch });
  };
  ajustar();
  w.on('resize', ajustar);
  const c = { win: w, view: v, pronto: false };
  conversas.set(demandId, c);
  w.on('closed', () => {
    fecharView(v);
    if (conversas.get(demandId) === c) conversas.delete(demandId);
  });
  w.show();
}

/** Executa um comando da conversa e devolve a visão nova; `busy` liga a espera enquanto o agente pensa. */
async function tratarChat(cmd, msg, info) {
  const c = info && info.demandId ? conversas.get(info.demandId) : null; // o id vem do registro, nunca da mensagem
  if (!c || !wcVivo(c.view)) return;
  const id = info.demandId;
  const busy = (b) => { const wc = wcVivo(c.view); if (wc) wc.send('aidlc:message', { type: 'chat.busy', busy: b }); };
  const d = host.discovery;
  if (cmd === 'chatReady') {
    c.pronto = true;
    const v = d.view(id);
    enviarChat(c, v);
    // Conversa aberta e vazia: o agente faz a primeira pergunta.
    if (v.status === 'open' && !v.readOnly && !v.messages.length) {
      busy(true);
      try { enviarChat(c, await d.send(id, '')); } finally { busy(false); }
    }
    return;
  }
  if (cmd === 'chatSend') {
    if (typeof msg.text !== 'string' || !msg.text.trim() || msg.text.length > CHAT_TEXTO_MAX) { log('app', 'chatSend: texto inválido'); return; }
    busy(true);
    try { enviarChat(c, await d.send(id, msg.text)); } finally { busy(false); }
    return;
  }
  if (cmd === 'chatComplete') { enviarChat(c, await d.complete(id)); return; }
  if (cmd === 'chatReopen') {
    const v = await d.reopen(id);
    enviarChat(c, v);
    if (v.status === 'open' && !v.readOnly && !v.messages.length) {
      busy(true);
      try { enviarChat(c, await d.send(id, '')); } finally { busy(false); }
    }
    return;
  }
  if (cmd === 'chatGenerate') {
    const phaseId = d.phaseId(id);
    if (phaseId) await host.handle('panel', { requestId: 'chat', action: 'phase.run', payload: { demandId: id, phaseId }, stateRevision: host.engine.revision });
    enviarChat(c, d.view(id));
  }
}

// Pede ao motor para liberar a trava. Com alterações, o motor pergunta (ui.confirm) com a janela do editor como pai.
// Devolve true se liberou (o motor já fechou o documento por ui.closeDocument) e false se a pessoa cancelou.
// semPerguntar: a pessoa já consentiu (fechamento do app), então a trava sai sem nova pergunta.
async function liberarEditor(ed, dirtyExtra = false, semPerguntar = false) {
  if (ed.perguntando) return false;
  ed.perguntando = true;
  paiDialogo = ed.win;
  try {
    await hostPronto;
    const ok = await host.onDocument(ed.doc.docId, 'release', { dirty: semPerguntar ? false : ed.dirty || dirtyExtra });
    if (ok && !ed.win.isDestroyed()) { ed.liberado = true; ed.win.close(); }
    return !!ok;
  } finally {
    ed.perguntando = false;
    if (paiDialogo === ed.win) paiDialogo = null;
  }
}

// ui.closeDocument: publicar ou liberar já resolveu a trava, então a janela fecha sem perguntar.
function fecharDocumento(docId) {
  const ed = editores.get(docId);
  if (ed && !ed.win.isDestroyed()) {
    ed.liberado = true;
    ed.win.close();
  }
}

// ui.showConflict: o editor troca para o diff (versão atual à esquerda, edição da pessoa à direita).
function mostrarConflito(c) {
  const ed = c && editores.get(c.docId);
  if (!ed || ed.win.isDestroyed()) return;
  ed.conflito = { docId: c.docId, title: c.title, theirs: c.theirs, mine: c.mine, message: c.message };
  ed.dirty = true; // o texto só existe na janela até ser publicado
  ed.versao += 1;
  if (ed.pronto) enviarConflito(ed);
  mostrar(ed.win);
}

function temEditorEditavel() {
  return [...editores.values()].some((ed) => !ed.win.isDestroyed() && editavel(ed) && !ed.liberado);
}

// ---------- Saída e reinício seguros (T7) ----------
// liberarEditores foi dividido em duas partes (shutdown.js): primeiro a pessoa confirma cada editor com alterações
// (nada é liberado antes); depois, se o conjunto e o conteúdo não mudaram, as travas saem sem nova pergunta.
const editoresAbertos = () => [...editores.values()].filter((ed) => !ed.win.isDestroyed() && editavel(ed) && !ed.liberado);
const listaEditores = () => editoresAbertos().map((ed) => ({ id: ed.doc.docId, dirty: ed.dirty, version: ed.versao }));

// Travar um editor durante o fechamento: a janela fica desabilitada (mouse) e as teclas são descartadas (before-input-event).
const congelados = new Set();
function congelar({ id }) {
  const ed = editores.get(id);
  if (!ed || ed.win.isDestroyed()) return;
  ed.congelado = true;
  congelados.add(ed);
  ed.win.setEnabled(false);
}
function descongelar({ id }) {
  const ed = editores.get(id);
  if (!ed) return;
  ed.congelado = false;
  if (!ed.win.isDestroyed()) ed.win.setEnabled(true);
}
function descongelarTodos() {
  for (const ed of congelados) {
    ed.congelado = false;
    if (!ed.win.isDestroyed()) ed.win.setEnabled(true);
  }
  congelados.clear();
}

async function confirmarEditor({ id }) {
  const ed = editores.get(id);
  if (!ed || ed.win.isDestroyed()) return false;
  mostrar(ed.win);
  paiDialogo = ed.win;
  try {
    return await confirmarUi('Descartar as alterações não salvas e liberar a trava?', 'Descartar e liberar');
  } finally { if (paiDialogo === ed.win) paiDialogo = null; }
}

async function liberarConfirmado({ id }) {
  const ed = editores.get(id);
  if (!ed || ed.win.isDestroyed() || ed.liberado) return false;
  return liberarEditor(ed, false, true);
}

// Os três stores: depois de uma falha, regrava o valor atual (uma falha passageira some na próxima tentativa de sair);
// então aguarda a fila e propaga a falha da última gravação (store.flushChecked). Falha que continua aborta com o aviso.
const checarStores = () => Promise.all([... [stateStore, prefsStore, configStore].map(async (s) => { await s.retryFailed(); await s.flushChecked(); }), (async () => { if (host?.chatStore) { await host.chatStore.retryFailed(); await host.chatStore.flush(); } })()]);

// Execuções do host (antes da disponibilidade até o finally), processos de fase da T3, entregas e o provedor.
const bloqueio = (mode) => (host ? exitBlocker({ ...host.busy(), phaseJobs: phases.activeCount() }, mode) : null);

// A página que espera resposta recebe a recusa (pausa reabilita os botões, Configurações mostram o erro, a conversa também).
function responderNoFechamento(kind, cmd, msg, info) {
  let wc = null;
  const ctx = {};
  if (kind === 'pause') { const p = info && info.pauseId ? pausas.get(info.pauseId) : null; wc = p && wcVivo(p.view); }
  else if (kind === 'chat') {
    const c = info && info.demandId ? conversas.get(info.demandId) : null;
    wc = c && wcVivo(c.view);
    try { ctx.chatView = host.discovery.view(info.demandId); } catch { ctx.chatView = null; }
  } else if (kind === 'prefs') {
    wc = secundarias.prefs && wcVivo(secundarias.prefs.view);
    ctx.key = typeof msg.key === 'string' ? msg.key : null;
    try { ctx.account = mensagemConta(); } catch { ctx.account = null; }
  }
  const resposta = respostaNoFechamento(cmd, ctx);
  if (wc && resposta) wc.send('aidlc:message', resposta);
}

function avisoSaida(message) {
  const opcoes = { type: 'warning', title: TITULO, message, buttons: ['OK'], defaultId: 0, noLink: true };
  const p = win && !win.isDestroyed() ? dialog.showMessageBox(win, opcoes) : dialog.showMessageBox(opcoes);
  return p.catch(() => {});
}

async function prepararSaida(mode) {
  saindoJa = true;
  if (host) host.setClosing(true); // nada novo começa enquanto o app fecha
  if (!host) return true; // antes do `ready`: não há motor nem editores
  await Promise.resolve(hostPronto).catch(() => {});
  if (mode === 'normal') { host.chatConfirm.cancelAll(); await host.chatService.cancelAll(); }
  const motivo = bloqueio(mode);
  if (motivo) { await avisoSaida(motivo); return false; }
  if (mode === 'update' && (!updates || updates.state().status !== 'ready')) return false;
  // Do consentimento até liberar (ou restaurar), os editores ficam travados: nada digitado depois se perde.
  const retrato = await confirmEditors(listaEditores(), confirmarEditor, { freeze: congelar, unfreeze: descongelar });
  if (!retrato) return false;
  const depois = bloqueio(mode); // as perguntas podem ter demorado: confere de novo antes de liberar
  if (depois) { await avisoSaida(depois); return false; }
  await checarStores(); // antes de liberar qualquer trava
  if (!(await releaseConfirmed(retrato, listaEditores, liberarConfirmado))) { await avisoSaida(MSG_SAIDA.changed); return false; }
  return true;
}

async function gravarSaida(mode) {
  salvarJanela(); // app.exit não emite `close` na janela
  await checarStores(); // depois de salvar o estado (a liberação das travas grava)
  const ultimo = bloqueio(mode); // logo antes do passo irreversível (fechar controle e bandeja, instalar)
  if (ultimo) { await avisoSaida(ultimo); return false; }
  return true;
}

let controleFechado = false;
function fecharControleEBandeja() {
  if (controleFechado) return Promise.resolve();
  controleFechado = true;
  if (tray) { tray.dispose(); tray = null; }
  // O canal de controle fecha (e apaga o control.json) antes da saída.
  return controlePronto.then(() => controle && controle.stop());
}

async function concluirSaida(mode) {
  saindo = true;
  pararVerificacoes();
  try {
    phases.dispose();
    if (host) host.dispose();
  } catch (err) {
    log('app', `erro ao encerrar o motor: ${err.message}`);
  }
  try {
    if (registry) registry.dispose(); // o runtime do Copilot, compartilhado entre execuções, só para aqui
  } catch (err) {
    log('app', `erro ao encerrar o provedor: ${err.message}`);
  }
  await Promise.allSettled([stateStore.flush(), prefsStore.flush(), configStore.flush(), host?.chatStore.flush(), fecharControleEBandeja()]);
  if (mode === 'update' && updates) {
    // quitAndInstall encerra o app sozinho (sem app.exit antes). Se o atualizador recusar (outra conta, sessão nova), reinicia sem instalar.
    if (updates.install()) {
      log('app', 'reiniciando para instalar a atualização');
      setTimeout(() => app.exit(0), 120_000).unref(); // rede de segurança: o instalador nunca deixa o app preso
      return;
    }
    log('app', 'atualização recusada na hora de instalar: reiniciando sem instalar');
    updates.dispose();
    app.relaunch();
    app.exit(0);
    return;
  }
  if (updates) updates.dispose();
  app.exit(0);
}

function restaurarSaida(erro) {
  saindoJa = false;
  descongelarTodos();
  if (host) host.setClosing(false);
  if (!erro) return undefined;
  log('app', `saída cancelada: ${erro && erro.code ? erro.code : 'erro'} ${erro && erro.message ? erro.message : ''}`.trim());
  return avisoSaida(MSG_SAIDA.writeFailed);
}

function sair(mode) {
  return saida.requestExit({ mode, prepare: prepararSaida, flush: gravarSaida, finish: concluirSaida, restore: restaurarSaida })
    .catch((e) => { log('app', `erro ao sair: ${e && e.message ? e.message : e}`); return false; });
}

// ---------- Atualizações (T6 + T7) ----------
const SEIS_HORAS = 6 * 60 * 60 * 1000;
const SEM_ATUALIZACAO = 'Esta versão interna não se atualiza sozinha.';

// Só no e2e e fora do pacote: um atualizador falso que registra as chamadas em userData/e2e-updater.log.
function updaterFalso() {
  const marca = (l) => { try { fs.appendFileSync(path.join(dados, 'e2e-updater.log'), `${l}\n`); } catch { /* melhor esforço */ } };
  const versao = /^\d+\.\d+\.\d+$/.test(process.env.AIDLC_E2E_UPDATER_VERSION || '') ? process.env.AIDLC_E2E_UPDATER_VERSION : '9.9.9';
  return {
    async check() { marca('check'); return { version: versao }; },
    async download({ onProgress } = {}) { marca('download'); if (onProgress) onProgress({ percent: 100 }); },
    cancel() {},
    dispose() {},
    quitAndInstall() { marca('quitAndInstall'); app.quit(); },
  };
}

function criarAtualizador() {
  const falso = !app.isPackaged && process.env.AIDLC_E2E_UPDATER === 'falso';
  if (falso) log('app', '[e2e] AIDLC_E2E_UPDATER=falso: atualizador falso');
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')); } catch { pkg = null; }
  const enabled = falso || (app.isPackaged && isUpdatesEnabled(pkg)); // build interno e desenvolvimento: desligado, sem rede
  return createUpdates({
    enabled,
    makeUpdater: falso ? updaterFalso : enabled ? createElectronUpdaterFactory().makeUpdater : undefined,
    getToken: () => (secrets ? secrets.get() : null), // o mesmo cofre do host
    log: (l) => log('app', l),
  });
}

function caixaAtualizacao(opcoes) {
  const o = { type: 'info', title: TITULO, noLink: true, ...opcoes };
  const p = win && !win.isDestroyed() ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o);
  return p.then((r) => r.response, () => -1);
}

async function oferecerReinicio(st) {
  const r = await caixaAtualizacao({ message: st.message, buttons: ['Reiniciar e instalar', 'Agora não'], defaultId: 0, cancelId: 1 });
  if (r === 0) await sair('update');
}

async function oferecerDownload(st) {
  const r = await caixaAtualizacao({ message: st.message, buttons: ['Baixar', 'Agora não'], defaultId: 0, cancelId: 1 });
  if (r !== 0) return;
  const fim = await updates.download();
  if (fim && fim.status === 'ready') await oferecerReinicio(fim);
  else if (fim && fim.status === 'error') await caixaAtualizacao({ type: 'warning', message: fim.message, buttons: ['OK'] });
}

async function fluxoVerificar(manual) {
  const st0 = updates.state();
  if (st0.status === 'disabled') { if (manual) await caixaAtualizacao({ message: SEM_ATUALIZACAO, buttons: ['OK'] }); return; }
  if (st0.status === 'ready') { if (manual || st0.version !== versaoOferecida) { versaoOferecida = st0.version; await oferecerReinicio(st0); } return; }
  if (st0.status === 'downloading') { if (manual) await caixaAtualizacao({ message: st0.message, buttons: ['OK'] }); return; }
  const st = await updates.check();
  if (!st) return;
  if (st.status === 'available' || st.status === 'ready') {
    if (!manual && st.version === versaoOferecida) return; // a automática não insiste na mesma versão
    versaoOferecida = st.version;
    if (st.status === 'ready') await oferecerReinicio(st); else await oferecerDownload(st);
    return;
  }
  if (manual) await caixaAtualizacao({ type: st.status === 'error' ? 'warning' : 'info', message: st.message, buttons: ['OK'] });
}

// Uma verificação por vez (com os diálogos): pedidos durante uma em andamento esperam a mesma.
function verificarAtualizacoes(manual) {
  if (!updates || saida.closing() || saindo) return Promise.resolve();
  if (fluxoAtualizacao) return fluxoAtualizacao;
  fluxoAtualizacao = fluxoVerificar(manual)
    .catch((e) => log('app', `erro ao verificar atualizações: ${e && e.message ? e.message : e}`))
    .finally(() => { fluxoAtualizacao = null; });
  return fluxoAtualizacao;
}

const logado = () => !!(host && host.account().login);
const atualizacoesLigadas = () => !!updates && updates.state().status !== 'disabled';

function agendarVerificacoes() {
  if (timerAtualizacao || !atualizacoesLigadas()) return;
  timerAtualizacao = setInterval(() => { if (atualizacoesLigadas() && logado()) verificarAtualizacoes(false); }, SEIS_HORAS);
  timerAtualizacao.unref();
}

function pararVerificacoes() {
  if (timerAtualizacao) { clearInterval(timerAtualizacao); timerAtualizacao = null; }
}

// Ao entrar ou restaurar a sessão: invalida a sessão antiga do atualizador e verifica; ao sair: só invalida.
function aoMudarConta() {
  if (!updates || !host) return;
  const login = host.account().login || null;
  if (login === contaAtualizacao) return;
  const antes = contaAtualizacao;
  contaAtualizacao = login;
  if (antes !== undefined) updates.invalidate();
  if (login && atualizacoesLigadas()) verificarAtualizacoes(false);
}

// ---------- IPC: um canal da tela para o principal ----------
const simples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

// `action` é proibida nas mensagens `host` (não pode se passar por ação do motor); só `pauseDecide` a leva, como a decisão da pausa.
async function tratarConversa(msg) {
  const parsed = validarConversa(msg);
  if (!parsed.ok) return;
  const { cmd, args } = parsed;
  const { chatStore: store, chatService: service } = host;
  const emit = (type, data = {}) => paraBancada('conversa', { type, requestId: args.requestId, ...data });
  const list = () => emit('conversa.lista', { items: store.list() });
  const show = conversation => emit('conversa.aberta', { conversation });
  const fail = (message, code = 'CHAT_ERROR') => emit('conversa.erro', { conversationId: args.conversationId, code, message });
  if (host.isClosing() || host.chatDemo()) return fail('O chat está indisponível neste momento.');
  try {
    if (cmd === 'conversaReady') list();
    else if (cmd === 'conversaNova') { show(store.create()); list(); }
    else if (cmd === 'conversaAbrir') show(store.get(args.conversationId));
    else if (cmd === 'conversaRenomear') { show(store.rename(args.conversationId,args.title)); list(); }
    else if (cmd === 'conversaApagar') {
      if (service.busy(args.conversationId)) return fail('Pare a resposta antes de apagar.', 'BUSY');
      store.remove(args.conversationId); list(); show(null);
    } else if (cmd === 'conversaOpcoes') {
      const status = await host.integration.status({});
      const focused = host.engine.state?.demands?.find(d => d.id === host.focusedDemand)?.key;
      const options = contextOptions(status,focused);
      const target = editores.get(host.focusedDemand + '|' + host.focusedPhase);
      if(target?.selection && !target.win.isDestroyed()) options.unshift({kind:'selecao',label:'Seleção no editor',text:target.selection,fileName:target.doc.title});
      emit('conversa.opcoes', { context: options, ...await service.capabilities() });
    } else if (cmd === 'conversaParar') { host.chatConfirm.cancelAll(args.conversationId); service.cancel(args.conversationId); }
    else if (cmd === 'conversaDecidir') host.chatConfirm.decide(args.conversationId,args.requestId,args.decision);
    else if (cmd === 'conversaEnviar') {
      const conversationId = args.conversationId || store.create().id;
      if (service.busy(conversationId)) return emit('conversa.erro',{conversationId,turn:true,code:'BUSY',message:'A conversa já está respondendo.'});
      if (!args.conversationId) show(store.get(conversationId));
      await service.send({ ...args, conversationId }, {
        onDelta: chunk => emit('conversa.delta', { conversationId, chunk }),
        onTool: card => emit('conversa.ferramenta', { conversationId, card }),
        onNotice: message => emit('conversa.aviso', { conversationId, message }),
        onEnd: () => { emit('conversa.fim', { conversationId }); show(store.get(conversationId)); list(); },
        onError: error => { emit('conversa.erro', { conversationId, turn: true, ...error }); list(); },
      });
      host.chatConfirm.cancelAll(conversationId);
    } else if (cmd === 'conversaInserir') {
      const matching = editoresAbertos().filter(ed => ed.pronto && !ed.congelado && !ed.conflito && ed.doc.docId === host.focusedDemand + '|' + host.focusedPhase);
      if (matching.length !== 1) return fail('Abra o artefato para inserir');
      const editor = matching[0];
      const wc = wcVivo(editor.view);
      if (!wc) return fail('Abra o artefato para inserir');
      wc.send('aidlc:message', { type: 'doc.insert', text: args.text });
      mostrar(editor.win);
    } else if (cmd === 'openPrefs') abrirPrefs();
    else if (cmd === 'openExternal' && await confirmarUi('Abrir este endereço no navegador?\n' + args.url, 'Abrir')) await shell.openExternal(args.url);
  } catch { fail('Não foi possível concluir a operação da conversa.'); }
}

async function tratarShell(kind, msg, info) {
  const cmd = simples(msg) && typeof msg.command === 'string' ? msg.command : null;
  if (!simples(msg) || msg.type !== 'host' || ('action' in msg && cmd !== 'pauseDecide') || !cmd || !(COMANDOS[kind] || new Set()).has(cmd)) {
    log('app', `mensagem ignorada da página ${kind}: ${String(cmd).slice(0, 40)}`);
    return;
  }
  await hostPronto;
  if (BLOQUEADOS_NO_FECHAMENTO.has(cmd) && saida.closing()) {
    log('app', `comando ignorado durante o fechamento: ${cmd}`);
    statusTemporario('O PACO está fechando.', 3000);
    responderNoFechamento(kind, cmd, msg, info);
    return;
  }
  if (kind === 'conversa') { await tratarConversa(msg); return; }
  if (kind === 'chat') { await tratarChat(cmd, msg, info); return; }
  if (cmd === 'changesReady') {
    const m = info && info.chave ? mudancas.get(info.chave) : null;
    if (!m || !wcVivo(m.view)) return;
    m.pronto = true;
    enviarMudancas(m);
    return;
  }
  if (cmd === 'pauseReady') {
    const p = info && info.pauseId ? pausas.get(info.pauseId) : null;
    if (!p || !wcVivo(p.view)) return;
    p.pronto = true;
    enviarPausa(p);
    return;
  }
  if (cmd === 'pauseDecide') {
    const p = info && info.pauseId ? pausas.get(info.pauseId) : null; // o id vem do registro, nunca da mensagem
    if (!p || !wcVivo(p.view)) return;
    const resposta = (r) => { const wc = wcVivo(p.view); if (wc) wc.send('aidlc:message', { type: 'pause.result', ok: r.ok, motivo: r.motivo || '' }); };
    const nota = msg.note === undefined ? '' : msg.note;
    if (typeof msg.action !== 'string' || !PAUSE_ACOES.has(msg.action) || typeof nota !== 'string' || nota.length > NOTA_PAUSA_MAX) {
      log('app', 'pauseDecide: decisão inválida');
      resposta({ ok: false, motivo: 'decisão inválida' });
      return;
    }
    if (msg.action === 'redo' && !nota.trim()) { resposta({ ok: false, motivo: 'diga o que ajustar para refazer o passo' }); return; }
    const r = host.runService.decidePause(info.pauseId, msg.action, nota);
    if (r && r.ok) fecharPausa(info.pauseId);
    else if (r && r.motivo === 'esta pausa já foi decidida') fecharPausa(info.pauseId);
    else resposta(r || { ok: false, motivo: 'não foi possível registrar a decisão' });
    return;
  }
  if (cmd === 'docReady') {
    // O docId vem do registro, nunca da mensagem (Ruling P11).
    const ed = info && info.docId ? editores.get(info.docId) : null;
    if (!ed || !wcVivo(ed.view)) return;
    ed.pronto = true;
    enviarDoc(ed);
    enviarConflito(ed);
  } else if (cmd === 'docSelection') {
    const ed = info?.docId ? editores.get(info.docId) : null;
    if(ed && typeof msg.text === 'string') ed.selection=msg.text.slice(0,61440);
  } else if (cmd === 'docDirty') {
    const ed = info && info.docId ? editores.get(info.docId) : null;
    if (ed && editavel(ed) && typeof msg.dirty === 'boolean') { ed.dirty = ed.conflito ? true : msg.dirty; ed.versao += 1; }
  } else if (cmd === 'docPublish') {
    const ed = info && info.docId ? editores.get(info.docId) : null;
    if (!ed || !wcVivo(ed.view) || !editavel(ed) || typeof msg.content !== 'string' || ed.publicando || ed.perguntando) return;
    ed.publicando = true;
    ed.versao += 1;
    try {
      await host.onDocument(info.docId, 'publish', { content: msg.content });
    } finally {
      ed.publicando = false;
    }
  } else if (cmd === 'docRelease') {
    const ed = info && info.docId ? editores.get(info.docId) : null;
    if (!ed || !wcVivo(ed.view) || !editavel(ed)) return;
    await liberarEditor(ed, msg.dirty === true);
  } else if (cmd === 'statusReady') {
    pronta.status = true;
    arranjar();
    enviarPara('status', transitorio || mensagemStatus());
    if (acaoAviso) enviarPara('status', { type: 'statusAction', label: acaoAviso.label });
  } else if (cmd === 'sync') await host.handle('panel', { type: 'ui', command: 'syncNow' });
  else if (cmd === 'noticeAction') usarAcaoAviso();
  else if (cmd === 'openLog') abrirLog('app');
  else if (cmd === 'openPrefs') abrirPrefs();
  else if (cmd === 'chooseFolder') await escolherPasta();
  else if (cmd === 'listModels') {
    if (!secundarias.prefs) return;
    const models = await registry.listModels(); // erro vira lista vazia
    enviarPara('prefs', { type: 'models', models });
  }
  else if (cmd === 'logReady' && info && info.bancada) {
    painelLog.pronta = true;
    paraBancada('log', mensagemLog(painelLog));
  } else if (cmd === 'logChannel' && info && info.bancada) {
    if (!CANAIS_LOG.includes(msg.channel)) { log('app', 'logChannel: canal desconhecido'); return; }
    painelLog.canal = msg.channel;
    paraBancada('log', mensagemLog(painelLog));
  } else if (cmd === 'logReady') {
    if (!secundarias.log) return;
    pronta.log = true;
    enviarPara('log', mensagemLog());
  } else if (cmd === 'teamsReady') {
    if (!secundarias.teams) return;
    pronta.teams = true;
    enviarTeams();
  } else if (cmd === 'logChannel') {
    if (!secundarias.log || !CANAIS_LOG.includes(msg.channel)) { log('app', 'logChannel: canal desconhecido'); return; }
    secundarias.log.canal = msg.channel;
    enviarPara('log', mensagemLog());
  } else if (cmd === 'prefsReady') {
    if (!secundarias.prefs) return;
    pronta.prefs = true;
    enviarPara('prefs', mensagemPrefs());
    enviarConta();
  } else if (cmd === 'githubLogin') {
    if (secundarias.prefs) await entrarGithub();
  } else if (cmd === 'githubCancel') {
    if (loginGithub) loginGithub.ctrl.abort();
  } else if (cmd === 'githubCopyCode') {
    if (loginGithub && loginGithub.userCode) clipboard.writeText(loginGithub.userCode); // as permissões das páginas estão negadas (R7)
  } else if (cmd === 'githubOpen') {
    if (loginGithub && loginGithub.verificationUri) ui.openExternal(loginGithub.verificationUri);
  } else if (cmd === 'githubLogout') {
    if (secundarias.prefs && !loginGithub) await sairGithub();
  } else if (cmd === 'prefsSave') {
    if (typeof msg.key !== 'string') { log('app', 'prefsSave: chave inválida'); return; }
    const erro = config.setSetting(msg.key, msg.value);
    if (!erro) log('app', `configuração salva: ${msg.key}`);
    enviarPara('prefs', { type: 'prefs.saved', key: msg.key, error: erro });
  }
}
// Registro de páginas: a página é identificada pelo webContents e a URL do quadro tem de ser exatamente a dela.
function remetente(event) {
  const info = paginas.get(event.sender.id);
  const frame = event.senderFrame;
  if (!info || !frame || frame !== event.sender.mainFrame) return null;
  if (frame.url !== `app://ui/shell/${info.kind}.html`) return null;
  return info;
}

// Comandos da bancada em si: layout.json na pasta de dados (incremento 12).
const arquivoLayout = () => path.join(dados, 'layout.json');
function tratarBancada(msg) {
  const cmd = simples(msg) && msg.type === 'host' && typeof msg.command === 'string' ? msg.command : null;
  if (!cmd || !COMANDOS.workbench.has(cmd) || 'action' in msg) { log('app', `mensagem ignorada da bancada: ${String(cmd).slice(0, 40)}`); return; }
  if (cmd === 'layoutReady') paraBancada('workbench', { type: 'layout', layout: readLayout(arquivoLayout()) });
  else if (cmd === 'layoutSave') {
    try {
      writeLayout(arquivoLayout(), normalizeLayout(msg.layout));
    } catch (e) {
      log('app', `não foi possível gravar layout.json: ${e.message}`);
    }
  }
}

ipcMain.on('aidlc:post', (event, post) => {
  const info = remetente(event);
  if (!info) { log('app', 'mensagem recusada: remetente desconhecido'); return; }
  let kind = info.kind;
  let msg = post;
  let infoTela = info;
  if (kind === 'workbench') {
    const r = routeWorkbench(post);
    if (!r) { log('app', 'mensagem recusada: forma inválida da bancada'); return; }
    if (r.pane === 'workbench') { tratarBancada(r.msg); return; }
    kind = r.pane;
    msg = r.msg;
    infoTela = { ...info, kind, bancada: true };
  }
  if (!KINDS.includes(kind)) {
    tratarShell(kind, msg, infoTela).catch((e) => log('app', `erro ao tratar mensagem de ${kind}: ${e && e.message ? e.message : e}`));
    return;
  }
  // Só a barra lateral e o painel chegam ao host.handle, e nunca com type 'host'.
  if (msg && typeof msg === 'object' && msg.type === 'host') { log('app', `mensagem recusada: ${kind} não aceita type host`); return; }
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
  const arquivo = resolveAppUrl(request.url, UI_ROOT, RAIZES);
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
// Endurecimento de todo webContents (navegação, window.open, <webview>). As permissões são negadas na sessão (whenReady).
function endurecer(wc) {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('will-frame-navigate', (e) => e.preventDefault());
  wc.on('will-redirect', (e) => e.preventDefault());
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
}
app.on('web-contents-created', (_e, wc) => endurecer(wc));

// ---------- Janela ----------
function salvarJanela() {
  if (!win || win.isDestroyed()) return;
  try {
    windowStore.writeSync(win.getNormalBounds());
  } catch (e) {
    log('app', `não foi possível gravar window.json: ${e.message}`);
  }
}

// Incremento 12: a bancada ocupa a janela inteira; as áreas e as divisórias são da página (workbench.js).
function arranjar() {
  if (!win || win.isDestroyed() || !views.workbench) return;
  const [w, h] = win.getContentSize();
  views.workbench.setBounds({ x: 0, y: 0, width: w, height: h });
}

// Cria a view de uma página (registrada em `paginas`); quem chama a coloca numa janela.
function criarView(kind, extra = {}) {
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
  const id = v.webContents.id;
  paginas.set(id, { kind, ...extra });
  v.webContents.once('destroyed', () => paginas.delete(id));
  v.webContents.loadURL(`app://ui/shell/${kind}.html`).catch((e) => log('app', `falha ao carregar ${kind}: ${e.message}`));
  return v;
}

function criarViewPrincipal(kind) {
  const v = criarView(kind);
  win.contentView.addChildView(v);
  views[kind] = v;
}

function criarJanela() {
  const wa = screen.getPrimaryDisplay().workArea;
  const padrao = { width: Math.min(1280, wa.width), height: Math.min(800, wa.height) };
  const b = fitBounds(windowStore.read(), screen.getAllDisplays(), padrao);
  win = new BaseWindow({
    ...b,
    center: b.x === undefined,
    minWidth: 720, // incremento 12: abaixo de 900 as laterais viram sobreposição
    minHeight: 600,
    title: TITULO,
    backgroundColor: FUNDO,
  });
  criarViewPrincipal('workbench');
  arranjar();
  // No Windows a barra de menu entra depois da criação e encolhe a área útil sem emitir 'resize';
  // por isso o layout é refeito também nesses eventos e quando a barra de status termina de carregar.
  for (const ev of ['resize', 'resized', 'show', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, arranjar);
  setImmediate(arranjar);
  win.on('close', salvarJanela);
  // Com um editor editável aberto, fechar a janela principal é "sair": passa pelo fluxo que pergunta e libera as travas.
  win.on('close', (e) => {
    if (!saindo && temEditorEditavel()) { e.preventDefault(); app.quit(); }
  });
  // Manter na bandeja ao fechar: com a bandeja viva e a saída não iniciada, fechar só esconde (depois da regra do editor).
  win.on('close', (e) => {
    if (e.defaultPrevented || saindoJa || saindo || !tray || !config || !config.settings().closeToTray) return;
    e.preventDefault();
    win.hide();
  });
  win.on('focus', agendarStatus); // a pasta de trabalho pode ter sumido (Foco 5)
  win.on('closed', () => {
    fecharView(views.workbench);
    views.workbench = null;
    pronta.status = false;
    painelLog.pronta = false;
    win = null;
    app.quit(); // fechar a janela principal encerra o app (Ruling P10)
  });
}

// ---------- Comando aidlc e MCP ----------
function opcoesCli() {
  return {
    platform: process.platform, env: process.env, exec: execP,
    cliPath: cliInstall.resolveCliPath(), controlFile: path.join(dados, 'control.json'), dev: !app.isPackaged,
  };
}

async function instalarComando() {
  await Promise.resolve(hostPronto).catch(() => {}); // o PATH do shell de login só entra depois do aplicarPath
  const pai = win && !win.isDestroyed() ? win : undefined;
  const caixa = (o) => (pai ? dialog.showMessageBox(pai, o) : dialog.showMessageBox(o));
  try {
    const r = await cliInstall.installCli({ ...opcoesCli(), homedir: require('node:os').homedir(), fs, execPath: process.execPath });
    const partes = [`Comando instalado em ${r.file}.`, `Ele usa o Node de ${r.nodePath}.`];
    if (r.pathHint) partes.push(r.pathHint);
    else partes.push('Abra um novo terminal e rode: aidlc status');
    await caixa({ type: 'info', title: TITULO, message: 'Comando aidlc instalado', detail: partes.join('\n\n'), buttons: ['OK'] });
  } catch (e) {
    await caixa({ type: 'error', title: TITULO, message: 'Não foi possível instalar o comando aidlc', detail: e && e.message ? e.message : String(e), buttons: ['OK'] });
  }
}

async function copiarMcp(flavor) {
  await Promise.resolve(hostPronto).catch(() => {});
  const pai = win && !win.isDestroyed() ? win : undefined;
  const caixa = (o) => (pai ? dialog.showMessageBox(pai, o) : dialog.showMessageBox(o));
  try {
    await cliInstall.copyMcpConfig({ ...opcoesCli(), flavor, fs, clipboard });
    await caixa({ type: 'info', title: TITULO, message: 'Configuração do MCP copiada. Cole no arquivo de MCP do seu agente.', buttons: ['OK'] });
  } catch (e) {
    await caixa({ type: 'error', title: TITULO, message: 'Não foi possível copiar a configuração do MCP', detail: e && e.message ? e.message : String(e), buttons: ['OK'] });
  }
}

// ---------- Menu ----------
function montarMenu() {
  const mac = process.platform === 'darwin';
  const modelo = [];
  const itens = (acelPrefs) => [
    { id: 'prefs', label: 'Configurações…', accelerator: acelPrefs, click: () => abrirPrefs() },
    { id: 'github', label: 'Entrar no GitHub…', click: () => abrirPrefs('conta') },
    { id: 'updates', label: 'Verificar atualizações…', click: () => { verificarAtualizacoes(true); } },
    { id: 'log', label: 'Mostrar log', click: () => abrirLog('app') },
    { id: 'teams', label: 'Mostrar Teams simulado', click: () => abrirTeams() },
    { id: 'folder', label: 'Escolher pasta de trabalho…', click: () => { escolherPasta().catch((e) => log('app', `erro ao escolher a pasta: ${e.message}`)); } },
    { type: 'separator' },
    { id: 'cli', label: 'Instalar o comando aidlc no terminal…', click: () => { instalarComando().catch((e) => log('app', `erro ao instalar o comando: ${e && e.message}`)); } },
    { id: 'mcp', label: 'Copiar configuração do MCP (Claude Code e Cursor)', click: () => { copiarMcp('mcpServers').catch((e) => log('app', `erro ao copiar o MCP: ${e && e.message}`)); } },
    { id: 'mcp-vscode', label: 'Copiar configuração do MCP (VS Code)', click: () => { copiarMcp('servers').catch((e) => log('app', `erro ao copiar o MCP: ${e && e.message}`)); } },
  ];
  if (mac) {
    // `{ role: 'appMenu' }` não aceita itens extras: o submenu é montado à mão.
    modelo.push({
      label: TITULO,
      submenu: [
        { role: 'about', label: `Sobre o ${TITULO}` },
        { type: 'separator' },
        ...itens('Cmd+,'),
        { type: 'separator' },
        { role: 'services', label: 'Serviços' },
        { type: 'separator' },
        { role: 'hide', label: `Ocultar o ${TITULO}` },
        { role: 'hideOthers', label: 'Ocultar outros' },
        { role: 'unhide', label: 'Mostrar tudo' },
        { type: 'separator' },
        { role: 'quit', label: `Sair do ${TITULO}` },
      ],
    });
  } else {
    modelo.push({ label: 'Arquivo', submenu: [...itens('Ctrl+,'), { type: 'separator' }, { role: 'quit', label: 'Sair' }] });
  }
  modelo.push({ role: 'editMenu' });
  if (!app.isPackaged) {
    modelo.push({
      label: 'Desenvolvedor',
      submenu: [
        {
          label: 'Recarregar',
          accelerator: 'CmdOrCtrl+R',
          click: () => { if (wcVivo(views.workbench)) views.workbench.webContents.reload(); },
        },
        {
          label: 'Ferramentas do desenvolvedor',
          accelerator: mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
          click: () => {
            const wc = webContents.getFocusedWebContents() || wcVivo(views.workbench);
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
// Links aidlc:// (só navegam dentro do app). Ficam guardados até o host estar pronto (`linkFila.ready()` depois de hostPronto).
async function aplicarLink(raw) {
  const link = parseDeepLink(raw);
  mostrarJanela();
  if (!link) {
    log('app', `link aidlc:// inválido ignorado: ${String(raw).slice(0, 80)}`);
    if (ui) ui.notify('warn', 'Link do AI-DLC inválido.');
    return;
  }
  if (link.kind === 'open') return;
  const r = await host.integration.open({ demanda: link.key });
  if (r && r.ok) return;
  const texto = r && r.code === 'NOT_FOUND' ? `Link do AI-DLC: a demanda ${link.key} não existe nesta squad.` : `Link do AI-DLC: ${(r && r.message) || 'não foi possível abrir.'}`;
  log('app', `link aidlc://demanda/${link.key} não aplicado: ${r && r.code}`);
  ui.notify('warn', texto);
}
const linkFila = createLinkQueue({ apply: aplicarLink });

// macOS entrega o link por `open-url` (também antes de `ready`); Windows e Linux, pelo argv da abertura.
app.on('open-url', (e, url) => { e.preventDefault(); linkFila.push(url); });
const linkInicial = linkDoArgv(process.argv);
if (linkInicial) linkFila.push(linkInicial);

app.on('second-instance', (_e, argv) => {
  const l = linkDoArgv(argv);
  if (l) linkFila.push(l); // o aplicar já mostra a janela
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// Com a bandeja viva a janela só se esconde; sem ela, fechar tudo encerra o app.
app.on('window-all-closed', () => { if (!tray) app.quit(); });
// macOS: clique no Dock traz a janela de volta.
app.on('activate', () => mostrarJanela());
// Windows: desligar o computador ou sair da sessão não pode ficar preso na janela escondida.
app.on('session-end', () => { saindoJa = true; });

// Ruling P10 + T7: a saída passa por requestExit (shutdown.js). Editores com alterações pedem confirmação antes de qualquer
// trava sair; "Cancelar" em qualquer um, ou falha ao gravar, cancela a saída e o app volta ao normal.
// Depois de decidida (saindo), o quit do quitAndInstall passa direto.
app.on('before-quit', (e) => {
  if (saindo) return;
  e.preventDefault();
  sair('normal');
});

const execP = (file, args, opts) => new Promise((resolve, reject) => {
  // spawn (e não execFile): stdin fechado e conclusão no 'exit', sem esperar um daemon que herdou a saída.
  const filho = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, ...(opts && opts.env ? { env: opts.env } : {}) });
  let stdout = '';
  let fim = false;
  const encerrar = (fn, v) => { if (fim) return; fim = true; clearTimeout(t); fn(v); };
  const t = setTimeout(() => { try { filho.kill('SIGKILL'); } catch (e) { /* já saiu */ } encerrar(reject, new Error('tempo esgotado')); }, (opts && opts.timeout) || 5000);
  filho.stdout.setEncoding('utf8');
  filho.stdout.on('data', (d) => { stdout += d; });
  filho.on('error', (e) => encerrar(reject, e));
  filho.on('exit', (code) => {
    const pronto = () => encerrar(code === 0 ? resolve : reject, code === 0 ? { stdout } : new Error(`saiu com ${code}`));
    if (filho.stdout.readableEnded) pronto(); else { filho.stdout.once('end', pronto); setTimeout(pronto, 300); } // dá um instante para esvaziar o cano
  });
});

/** Ruling Q9: no macOS, o PATH do shell de login entra na frente do atual. */
async function aplicarPath() {
  const login = await loginShellPath({ platform: process.platform, env: process.env, exec: execP });
  if (login) process.env.PATH = mergePath(login, process.env.PATH, ':');
}

// Ruling Q4: cofre sobre o safeStorage; no e2e (só fora do pacote), uma transformação reversível no mesmo arquivo.
function criarCofre() {
  const file = path.join(dados, 'github.bin');
  const falso = !app.isPackaged && process.env.AIDLC_E2E_SECRETS === 'arquivo-falso';
  const xor = (b) => Buffer.from(b.map((x) => x ^ 0x5a));
  const cofre = falso
    ? { isEncryptionAvailable: () => true, encryptString: (t) => xor(Buffer.from(String(t), 'utf8')), decryptString: (b) => xor(b).toString('utf8') }
    : safeStorage;
  return createSecretStore({ safeStorage: cofre, file });
}

// Ruling R5: net.fetch (proxy e certificados do sistema), 15 s por requisição; `web` e `api` só mudam no e2e.
function criarGithub() {
  const fetch = (url, opts = {}) => {
    const limite = AbortSignal.timeout(15_000);
    return net.fetch(url, { ...opts, signal: opts.signal ? AbortSignal.any([opts.signal, limite]) : limite });
  };
  const teste = !app.isPackaged;
  const base = teste ? parseE2eGithubBase(process.env.AIDLC_E2E_GITHUB) : null;
  if (teste && process.env.AIDLC_E2E_GITHUB && !base) log('app', 'AIDLC_E2E_GITHUB ignorado: só vale http://127.0.0.1:<porta>');
  const clientId = (teste && process.env.AIDLC_E2E_GITHUB_CLIENT_ID !== undefined ? process.env.AIDLC_E2E_GITHUB_CLIENT_ID : oauth.clientId) || '';
  return { fetch, github: createGithubAuth({ fetch, clientId, ...(base ? { web: base, api: base } : {}) }) };
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  protocol.handle('app', servir);

  config = createConfig(configStore, { onError: (e) => log('app', `não foi possível gravar config.json: ${e.message}`) });
  // Portas `ui` reais.
  ui = {
    notify: (level, text, action) => {
      log('app', `[aviso ${level}] ${text}`);
      send('panel', { type: 'notice', level, text });
      if (action) mostrarAcao(action);
    },
    confirm: (message, button) => confirmarUi(message, button),
    status: statusTemporario,
    openDocument: abrirDocumento,
    showConflict: mostrarConflito,
    closeDocument: fecharDocumento,
    openLog: abrirLog,
    openTeams: abrirTeams,
    openExternal: (url) => { const u = safeGithubUrl(url); if (u) shell.openExternal(u); },
    openSalvaged: abrirSalvos,
    showRepoFlow: () => send('panel', { type: 'repoFlow' }),
    showChanges: abrirMudancas,
    accountChanged: () => { enviarConta(); aoMudarConta(); },
    chatEvent: event => paraBancada('conversa',event),
    confirmCommand: confirmarComando,
    confirmEdit: confirmarEdicao,
    runEvent: createRunEventSink({ log, openLog: abrirLog, runInChat: () => config.settings().runInChat }),
    openChat: abrirChat,
    askPause: abrirPausa,
    closePause: fecharPausa,
    showWindow: mostrarJanela,
    confirmDelivery: confirmarEntrega,
    // "Sua vez": a bandeja mostra as vezes minhas e as novas viram notificação (planejadas em turn-notices.js).
    turnsChanged: ({ added, turns }) => {
      if (!tray) return;
      tray.update(turns);
      tray.notify(planTurnNotices(added));
    },
  };
  try {
    tray = createTray({
      Tray, Menu, nativeImage, Notification, platform: process.platform,
      iconDir: path.join(__dirname, '..', 'assets', 'tray'),
      enabled: () => config.settings().notifyTurn,
      onOpen: mostrarJanela,
      onDemand: (demandId) => { Promise.resolve(host.integration.open({ demanda: demandId })).catch((e) => log('app', `erro ao abrir a demanda: ${e && e.message}`)); },
      onQuit: () => app.quit(),
    });
  } catch (e) {
    tray = null; // sem bandeja (por exemplo, Linux sem suporte): fechar a janela encerra o app
    log('app', `bandeja indisponível: ${e && e.message}`);
  }
  // Só no e2e e fora do pacote: deixa o teste chamar as portas `ui` (por exemplo, um aviso com ação) sem montar uma entrega inteira.
  if (!app.isPackaged && process.env.AIDLC_E2E_UI === '1') globalThis.__aidlcUi = ui;
  secrets = criarCofre();
  updates = criarAtualizador();
  const { github, fetch } = criarGithub();
  githubAuth = github;
  // O provedor escolhido em Configurações; o env é lido ao criá-lo, com o PATH do shell de login já mesclado (aplicarPath).
  registry = createProviderRegistry({
    settings: { get: (k) => config.settings()[k] },
    env: () => process.env,
    cwdFor: () => cwdDoCodigo(() => host && host.delivery.codeRoot()), // raiz do código da fase; sem ela, a CLI usa uma pasta temporária
    net,
    log: (l) => log('execucao', l),
    e2e: !app.isPackaged && process.env.AIDLC_E2E_PROVIDER === 'falso' ? 'falso' : null,
  });
  host = createHost({
    runPhaseJob: phases.runPhaseJob,
    getProvider: () => registry.current(),
    acquireProvider: () => registry.acquire(),
    stateStore, prefsStore, send, confirm, log, ui, config, secrets, github, fetch,
    openExternal: ui.openExternal, reveal: (p) => shell.openPath(p), storageDir: dados, platform: process.platform,
    onUnauthorized: () => { if (updates) updates.invalidate(); }, // 401 do GitHub: a sessão do atualizador cai junto
  });
  hostPronto = (async () => {
    await aplicarPath();
    const gitBin = !app.isPackaged && process.env.AIDLC_E2E_GIT_BIN ? process.env.AIDLC_E2E_GIT_BIN : undefined; // só fora do pacote
    const g = await checkGit({ platform: process.platform, env: process.env, exec: execP, gitBin });
    return host.init({ gitOk: g.ok, gitMessage: g.ok ? null : g.message });
  })();
  // Canal de controle (comando `aidlc` e MCP): só liga depois que o motor está pronto; sem ele o app segue normal.
  controle = createControlServer({
    userData: dados,
    log: (l) => log('app', l),
    handler: (method, params) => host.integration[method](params),
  });
  // Só o app instalado (ou o dev com AIDLC_DEV_PROTOCOL=1) vira o cliente do esquema aidlc://: o e2e e o CI não mexem no registro.
  if (app.isPackaged) app.setAsDefaultProtocolClient('aidlc');
  else if (process.env.AIDLC_DEV_PROTOCOL === '1' && process.argv[1]) app.setAsDefaultProtocolClient('aidlc', process.execPath, [path.resolve(process.argv[1])]);
  hostPronto.then(() => linkFila.ready(), () => {});
  hostPronto.then(() => agendarVerificacoes(), () => {});
  controlePronto = hostPronto.then(() => controle.start()).catch((e) => { log('app', `canal de controle desligado: ${e && e.message}`); });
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
