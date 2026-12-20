'use strict';
// Atualizador privado (incremento 6, T6). Duas partes:
//  - createUpdates: o serviço, puro e injetável (estado, geração por conta, mensagens pt-BR predefinidas). Não conhece o
//    Electron nem a rede; recebe makeUpdater({ token }) que cria uma sessão do atualizador para a conta atual.
//  - createElectronUpdaterFactory: o makeUpdater de produção sobre o electron-updater 6.8.11, com o provedor GitHub privado
//    e o token do cofre só em memória. Nunca lê GH_TOKEN/GITHUB_TOKEN (o providerFactory do electron-updater os prefere ao
//    token; por isso o provedor é montado aqui, como "custom") e nunca manda a autorização para outra origem num redirect.
// Build interno (updatesEnabled ausente ou false no package.json empacotado): estado disabled, nenhuma sessão, nenhuma rede,
// e o electron-updater nem é carregado. Menu, diálogos, agenda de 6 h e reinício seguro ficam na T7.

// Repositório privado das releases; o mesmo de scripts/release.mjs (conferido em test/updates.test.js).
const REPO = Object.freeze({ owner: 'gustavoh430', repo: 'aidlc-desktop' });

const MENSAGENS = Object.freeze({
  disabled: 'Atualizações desligadas neste build interno.',
  signedOut: 'Entre com o GitHub para receber atualizações.',
  idle: 'Nenhuma verificação de atualização ainda.',
  checking: 'Verificando atualizações…',
  upToDate: 'O AI-DLC Workbench está atualizado.',
  downloading: 'Baixando a atualização…',
  unauthorized: 'Sua sessão do GitHub expirou. Entre de novo para receber atualizações.',
  forbidden: 'Sua conta do GitHub não tem acesso às atualizações.',
  notFound: 'Nenhuma atualização publicada foi encontrada para esta conta.',
  offline: 'Sem conexão. Tente verificar atualizações mais tarde.',
  checkFailed: 'Não foi possível verificar atualizações agora.',
  downloadFailed: 'Não foi possível baixar a atualização agora.',
  integrity: 'A atualização baixada não passou na verificação de integridade e foi descartada.',
});
const disponivel = (v) => `Atualização disponível: versão ${v}.`;
const pronta = (v) => `Atualização pronta: versão ${v}. Reinicie para instalar.`;

// Só versões estáveis X.Y.Z (as mesmas que release.mjs aceita); qualquer outra coisa vinda do servidor é recusada.
const VERSAO = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

const isUpdatesEnabled = (pkg) => !!pkg && pkg.updatesEnabled === true;

const REDE = /net::ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|NETWORK_CHANGED|NETWORK_ACCESS_DENIED|ADDRESS_UNREACHABLE|CONNECTION_[A-Z_]+|TIMED_OUT|PROXY_[A-Z_]+|TUNNEL_CONNECTION_FAILED)|Request timed out/;
const CODIGOS_REDE = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH']);

// Classifica um erro em uma chave de MENSAGENS. O texto do erro só é lido aqui, nunca exibido nem registrado.
function classificar(e, fase) {
  const status = e && (e.statusCode || e.httpStatus);
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notFound';
  const code = e && e.code;
  if (code === 'ERR_CHECKSUM_MISMATCH' || code === 'ERR_UPDATER_INVALID_SIGNATURE' || code === 'ERR_UPDATER_ZIP_FILE_NOT_FOUND') return 'integrity';
  const texto = String((e && e.message) || '');
  if (CODIGOS_REDE.has(code) || REDE.test(texto)) return 'offline';
  return fase === 'download' ? 'downloadFailed' : 'checkFailed';
}

function createUpdates({ makeUpdater, getToken, enabled, clock = Date.now, onState = () => {}, log = () => {} } = {}) {
  const ligado = enabled === true;
  if (ligado && typeof makeUpdater !== 'function') throw new TypeError('createUpdates: makeUpdater é obrigatório');
  if (ligado && typeof getToken !== 'function') throw new TypeError('createUpdates: getToken é obrigatório');

  let geracao = 0; // muda a cada troca de conta, invalidate ou dispose: respostas de gerações antigas são descartadas
  let sessao = null; // { updater, token, geracao }
  let estado = null;
  let verificando = null;
  let baixando = null;
  let instalado = false;
  let encerrado = false;

  const emitir = (s) => {
    estado = Object.freeze(s);
    if (encerrado) return;
    try { onState(estado); } catch { /* quem ouve não derruba o serviço */ }
  };
  const registrar = (codigo) => { try { log(`updates: ${codigo}`); } catch { /* idem */ } };
  const tokenAtual = () => { try { return getToken() || null; } catch { return null; } };

  function encerrarSessao() {
    const s = sessao;
    sessao = null;
    verificando = null;
    baixando = null;
    if (!s) return;
    try { s.updater.cancel(); } catch { /* já parado */ }
    try { s.updater.dispose(); } catch { /* idem */ }
  }

  function repouso() {
    emitir(tokenAtual() ? { status: 'idle', message: MENSAGENS.idle } : { status: 'signedOut', message: MENSAGENS.signedOut });
  }

  function invalidate() {
    if (!ligado || encerrado) return;
    geracao++;
    encerrarSessao();
    registrar('sessão invalidada');
    repouso();
  }

  // Sessão da conta atual; outra conta (ou cofre vazio) descarta a anterior.
  function sessaoAtual() {
    const token = tokenAtual();
    if (sessao && sessao.token !== token) { geracao++; encerrarSessao(); }
    if (!token) return null;
    if (!sessao) {
      sessao = { updater: makeUpdater({ token }), token, geracao };
      registrar('sessão criada');
    }
    return sessao;
  }

  function falha(e, fase) {
    const reason = classificar(e, fase);
    registrar(`falha ${fase} (${reason})`);
    emitir({ status: 'error', reason, message: MENSAGENS[reason] });
  }

  function check() {
    if (!ligado || encerrado) return Promise.resolve(estado);
    if (verificando) return verificando;
    if (estado && ['downloading', 'ready'].includes(estado.status) && sessao && sessao.token === tokenAtual()) return Promise.resolve(estado);
    let s;
    try { s = sessaoAtual(); } catch (e) { falha(e, 'check'); return Promise.resolve(estado); }
    if (!s) { emitir({ status: 'signedOut', message: MENSAGENS.signedOut }); return Promise.resolve(estado); }
    const g = s.geracao;
    emitir({ status: 'checking', message: MENSAGENS.checking });
    const p = (async () => {
      try {
        const r = await s.updater.check();
        if (g !== geracao || encerrado) return; // retorno tardio de outra conta ou sessão
        if (!r) { emitir({ status: 'idle', message: MENSAGENS.upToDate, checkedAt: clock() }); return; }
        if (typeof r.version !== 'string' || !VERSAO.test(r.version)) throw new Error('versão inválida');
        emitir({ status: 'available', version: r.version, message: disponivel(r.version), checkedAt: clock() });
      } catch (e) {
        if (g !== geracao || encerrado) return;
        falha(e, 'check');
      } finally {
        if (verificando === p) verificando = null;
      }
    })().then(() => estado);
    verificando = p;
    return p;
  }

  function download() {
    if (!ligado || encerrado) return Promise.resolve(estado);
    if (baixando) return baixando;
    if (!estado || estado.status !== 'available' || !sessao) return Promise.resolve(estado);
    const s = sessao;
    if (s.token !== tokenAtual()) { invalidate(); return Promise.resolve(estado); }
    const g = s.geracao;
    const version = estado.version;
    emitir({ status: 'downloading', version, percent: 0, message: MENSAGENS.downloading });
    const onProgress = (pr) => {
      if (g !== geracao || encerrado || !estado || estado.status !== 'downloading') return;
      const percent = Math.max(0, Math.min(100, Math.floor(Number(pr && pr.percent) || 0)));
      emitir({ status: 'downloading', version, percent, message: MENSAGENS.downloading });
    };
    const p = (async () => {
      try {
        await s.updater.download({ onProgress });
        if (g !== geracao || encerrado) return; // a conta mudou durante o download: resposta antiga descartada
        emitir({ status: 'ready', version, message: pronta(version) });
      } catch (e) {
        if (g !== geracao || encerrado) return;
        falha(e, 'download');
      } finally {
        if (baixando === p) baixando = null;
      }
    })().then(() => estado);
    baixando = p;
    return p;
  }

  // Síncrono: a T7 chama depois de preparar o reinício. Revalida a sessão (mesma conta, mesma geração) antes de instalar.
  function install() {
    if (!ligado || encerrado || instalado) return false;
    if (!estado || estado.status !== 'ready' || !sessao || sessao.geracao !== geracao) return false;
    if (sessao.token !== tokenAtual()) { invalidate(); return false; }
    instalado = true;
    registrar('instalar');
    try { sessao.updater.quitAndInstall(); } catch (e) { instalado = false; falha(e, 'download'); return false; }
    return true;
  }

  function dispose() {
    if (encerrado) return;
    geracao++;
    encerrarSessao();
    encerrado = true;
  }

  if (!ligado) estado = Object.freeze({ status: 'disabled', message: MENSAGENS.disabled });
  if (ligado) repouso(); else emitir(estado);

  return { check, download, invalidate, install, dispose, state: () => estado };
}

// ---------- produção: electron-updater 6.8.11 ----------

// Cabeçalhos que não podem seguir para outra origem (mesma lista do builder-util-runtime 9.7.0, normalizada).
const SENSIVEIS = new Set(['authorization', 'proxyauthorization', 'privatetoken', 'xapikey', 'xauthtoken', 'xaccesstoken', 'xgitlabtoken', 'cookie', 'xcsrftoken']);
const norm = (n) => String(n).toLowerCase().replace(/[-_]/g, '');
const PORTA = { 'https:': '443', 'http:': '80' };
const origem = (o) => {
  const protocol = o.protocol || 'https:';
  return `${protocol}//${String(o.hostname || o.host || '').toLowerCase()}:${o.port || PORTA[protocol] || ''}`;
};

// Defesa própria além da do builder-util-runtime: num redirect para outra origem (host, protocolo ou porta), tira os
// cabeçalhos de credencial. Devolve um novo objeto; não altera os originais.
function semAutorizacaoEmOutraOrigem(de, para) {
  if (origem(de) === origem(para) || !para.headers) return para;
  const headers = {};
  for (const [k, v] of Object.entries(para.headers)) if (!SENSIVEIS.has(norm(k))) headers[k] = v;
  return { ...para, headers };
}

function createElectronUpdaterFactory({ loadUpdater, createRequest, repo = REPO } = {}) {
  let compartilhado = null;
  let vivas = 0;
  let checkEmCurso = Promise.resolve();
  let downloadEmCurso = Promise.resolve();

  const daqui = (m) => require(m);
  const doUpdater = (m) => require(require.resolve(m, { paths: [require('node:path').dirname(require.resolve('electron-updater'))] }));

  // Um só AppUpdater por processo (o MacUpdater registra ouvintes no autoUpdater nativo ao ser criado);
  // a sessão por conta é o provedor, trocado a cada makeUpdater.
  function updater() {
    if (compartilhado) return compartilhado;
    const u = loadUpdater ? loadUpdater() : daqui('electron-updater').autoUpdater;
    u.autoDownload = false;
    u.autoInstallOnAppQuit = false;
    u.allowPrerelease = false;
    u.allowDowngrade = false; // depois de allowPrerelease/channel, que podem religá-lo
    u.disableDifferentialDownload = true; // o downloader diferencial segue redirects com followRedirect e mantém os cabeçalhos
    u.disableWebInstaller = true;
    u.fullChangelog = false;
    // O logger do electron-updater registra URLs e pilhas de erro; nada disso sai daqui.
    u.logger = { info() {}, warn() {}, error() {}, debug() {} };
    const { ElectronHttpExecutor } = daqui('electron-updater/out/electronHttpExecutor');
    class ExecutorProtegido extends ElectronHttpExecutor {
      addRedirectHandlers(request, options, reject, redirectCount, handler) {
        super.addRedirectHandlers(request, options, reject, redirectCount, (proximo) => handler(semAutorizacaoEmOutraOrigem(options, proximo)));
      }
    }
    if (createRequest) ExecutorProtegido.prototype.createRequest = createRequest;
    u.httpExecutor = new ExecutorProtegido((authInfo, callback) => u.emit('login', authInfo, callback));
    compartilhado = u;
    return u;
  }

  function makeUpdater({ token }) {
    if (typeof token !== 'string' || !token) throw new TypeError('makeUpdater: token ausente');
    const u = updater();
    const { PrivateGitHubProvider } = daqui('electron-updater/out/providers/PrivateGitHubProvider');
    const { CancellationToken, newError } = doUpdater('builder-util-runtime');
    const sessao = { token, revogada: false, provedor: null };
    class ProvedorDaSessao extends PrivateGitHubProvider {
      constructor(options, appUpdater, runtimeOptions) {
        super({ provider: 'github', owner: options.owner, repo: options.repo, private: true, releaseType: 'release' }, appUpdater, sessao.token, runtimeOptions);
        sessao.provedor = this;
      }
      configureHeaders(accept) {
        if (sessao.revogada) throw newError('sessão de atualização encerrada', 'ERR_AIDLC_SESSION_REVOKED');
        return super.configureHeaders(accept);
      }
      async httpRequest(url, headers, cancellationToken) {
        try { return await super.httpRequest(url, headers, cancellationToken); } catch (e) {
          // getLatestVersionInfo embrulha o HttpError e perde o status; guardamos só o número.
          if (e && e.statusCode) sessao.status = e.statusCode;
          throw e;
        }
      }
    }
    u.setFeedURL({ provider: 'custom', updateProvider: ProvedorDaSessao, owner: repo.owner, repo: repo.repo });
    vivas++;
    let cancelamento = null;
    const ouvintes = [];
    const ouvir = (ev, fn) => { const par = [ev, fn]; u.on(ev, fn); ouvintes.push(par); return par; };
    const soltar = (par) => {
      const i = ouvintes.indexOf(par);
      if (i >= 0) { ouvintes.splice(i, 1); u.removeListener(par[0], par[1]); }
    };
    const comStatus = (e) => {
      if (e && !e.statusCode && sessao.status) { const x = new Error('falha'); x.httpStatus = sessao.status; x.code = e.code; return x; }
      return e;
    };
    return {
      async check() {
        await checkEmCurso.catch(() => {}); // não reaproveitar a verificação em curso de outra sessão
        if (sessao.revogada) throw newError('sessão encerrada', 'ERR_AIDLC_SESSION_REVOKED');
        sessao.status = null;
        const p = u.checkForUpdates();
        checkEmCurso = Promise.resolve(p).catch(() => {});
        try {
          const r = await p;
          if (!r || !r.isUpdateAvailable || !r.updateInfo) return null;
          return { version: r.updateInfo.version };
        } catch (e) { throw comStatus(e); }
      },
      async download({ onProgress } = {}) {
        await downloadEmCurso.catch(() => {});
        if (sessao.revogada) throw newError('sessão encerrada', 'ERR_AIDLC_SESSION_REVOKED');
        if (!u.updateInfoAndProvider || u.updateInfoAndProvider.provider !== sessao.provedor) throw newError('verifique antes de baixar', 'ERR_AIDLC_NO_CHECK');
        const ouvinte = onProgress ? ouvir('download-progress', onProgress) : null;
        cancelamento = new CancellationToken();
        sessao.status = null;
        const p = u.downloadUpdate(cancelamento);
        downloadEmCurso = Promise.resolve(p).catch(() => {});
        try { await p; } catch (e) { throw comStatus(e); } finally { if (ouvinte) soltar(ouvinte); }
      },
      cancel() { if (cancelamento) cancelamento.cancel(); },
      quitAndInstall() {
        if (sessao.revogada) throw newError('sessão encerrada', 'ERR_AIDLC_SESSION_REVOKED');
        u.quitAndInstall(false, true);
      },
      dispose() {
        if (sessao.revogada) return;
        sessao.revogada = true;
        if (cancelamento) cancelamento.cancel();
        for (const [ev, fn] of ouvintes.splice(0)) u.removeListener(ev, fn);
        // Solta a referência ao token: o provedor some do updater e a cópia da sessão é apagada.
        if (u.updateInfoAndProvider && u.updateInfoAndProvider.provider === sessao.provedor) u.updateInfoAndProvider = null;
        if (sessao.provedor) sessao.provedor.token = null;
        sessao.token = null;
        vivas--;
      },
    };
  }

  return { makeUpdater, sessoesVivas: () => vivas };
}

module.exports = { createUpdates, createElectronUpdaterFactory, semAutorizacaoEmOutraOrigem, isUpdatesEnabled, classificar, MENSAGENS, REPO };
