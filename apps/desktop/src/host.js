'use strict';
// Roteia mensagens das duas telas (sidebar e painel) para o Engine e o Tour. Equivale ao /msg da prévia da v2.
// Não importa o Electron: main.js liga send/confirm/log ao que o app tem.
const { Engine } = require('@aidlc/engine');
const { Tour } = require('@aidlc/engine/src/tour');
const { ACTIONS } = require('@aidlc/engine/src/core/actions');
const { createAct, createArtifactService, statusOf } = require('@aidlc/engine/src/host');
const { squadKey } = require('./config');

const AVISO_DEMO = 'AI-DLC: no modo demo isso fica desligado (nada vai para o repositório, o chat ou o editor). Saia do tour para usar.';
const AVISO_AINDA = 'AI-DLC: isso ainda não está disponível no app desktop.';
// Ruling P3: dependem dos incrementos 3 e 4.
const ADIADOS = new Set(['cloneRepo', 'recloneRepo', 'addToWorkspace', 'openConfigFolder', 'openChat', 'codeDiff', 'openPr']);
// Comandos atendidos pelos serviços do host (no demo, ficam desligados).
const SERVICOS = new Set(['editArtifact', 'openArtifactFile', 'publishArtifact', 'openFailureLog', 'showTeamsLog']);
const ACOES = new Set(ACTIONS);

const simples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const strOuNull = (v) => (typeof v === 'string' ? v : null);

function createHost({ stateStore, prefsStore, send, confirm, log, ui, config }) {
  let focusedDemand = null;
  const aviso = (kind, message) => send(kind, { type: 'error', requestId: null, message });

  const engine = new Engine({
    managed: true,
    load: () => stateStore.read(),
    save: (s) => stateStore.write(s),
    onState: (view, revision, requestId, result) => {
      if (!tour.demo) send(null, { type: 'state', view, revision, requestId: requestId || null, result: result || null });
      tour.onRealState();
    },
    onProgress: (m) => { if (!tour.demo) send(null, m); },
    onNotices: (evs, st) => {
      if (st.workspace.teamsSimulation) evs.forEach((e) => log('teams', `[Teams simulado → ${st.workspace.channel}] ${e.text}`));
    },
    onEffect: (ef) => {
      if (ef && ef.type === 'doc.open') {
        log('app', `[abrir documento] ${ef.title}`);
        artifacts.onDocEffect(ef).catch((e) => log('app', `erro ao abrir documento: ${e.message}`));
      }
    },
    onRemote: (lines) => log('git', `[equipe] ${[].concat(lines).join(' | ')}`),
  });

  const act = createAct(engine);
  const artifacts = createArtifactService({ engine, act, ui });

  const tour = new Tour({
    prefs: { get: () => prefsStore.read(), set: (v) => prefsStore.write(v) },
    post: (m) => send(null, m),
    navigate: (view, screen, params) => send(view, { type: 'navigate', screen, params: params || null }),
    onDemoState: (view, revision, requestId, result) => send(null, { type: 'state', view, revision, requestId: requestId || null, result: result || null }),
    realState: () => engine.state,
    onExit: ({ demo, switching }) => {
      if (demo) send(null, { type: 'state', view: engine.view(), revision: engine.revision, requestId: null, result: null });
      if (!switching) send('sidebar', { type: 'navigate', screen: 'demands', params: null });
    },
  });

  async function init() {
    if ((await engine.init()) === 'invalid') {
      // JSON válido, mas que não é um estado do app: guarda o original e recomeça pelo exemplo.
      stateStore.quarantine('.invalido');
      log('app', 'state.json inválido: guardado como state.json.invalido; recomeçando pelo exemplo.');
      ui.notify('warn', 'Os dados salvos estavam inválidos. Guardei uma cópia (state.json.invalido) e recomecei pelo exemplo.');
      await engine.init(); // sem arquivo, o motor grava o estado de exemplo
    }
    // Configuração inválida: avisa uma vez e segue com o padrão da chave.
    for (const p of config.problems()) { log('app', `config.json: ${p}`); ui.notify('warn', p); }
    await engine.autoConnect();
  }

  async function servico(msg) {
    if (msg.command === 'showTeamsLog') { ui.openLog('teams'); return undefined; }
    if (typeof msg.demandId !== 'string' || typeof msg.phaseId !== 'string') {
      log('app', `comando ui sem demandId/phaseId: ${msg.command}`);
      return undefined;
    }
    if (msg.command === 'openArtifactFile') await artifacts.open(msg.demandId, msg.phaseId);
    else if (msg.command === 'openFailureLog') await artifacts.openFailureLog(msg.demandId, msg.phaseId);
    else await artifacts.edit(msg.demandId, msg.phaseId); // editArtifact e publishArtifact
    return undefined;
  }

  const workspaceNow = () => (engine.state && engine.state.workspace) || null;
  const squadKeyNow = () => { const ws = workspaceNow(); return ws ? squadKey(ws) : null; };
  const folderNow = () => { const k = squadKeyNow(); return k ? config.folderFor(k) : null; };

  function statusNow() {
    return statusOf(engine, { demo: tour.demo, folder: folderNow() });
  }

  async function onDocument(docId, op, payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    if (op === 'publish') return artifacts.publish(docId, typeof payload === 'string' ? payload : p.content);
    if (op === 'release') return artifacts.release(docId, { dirty: !!p.dirty });
    return undefined;
  }

  async function handle(kind, msg) {
    if (!simples(msg)) { log('app', 'mensagem ignorada: não é um objeto simples'); return; }
    if (msg.type === 'ui' && msg.command === 'tour') {
      await tour.command(strOuNull(msg.op) || '', strOuNull(msg.tourId), strOuNull(msg.chapterId));
      return;
    }
    if (msg.type !== 'ui' && (typeof msg.action !== 'string' || !ACOES.has(msg.action))) {
      return send(kind, { type: 'error', requestId: msg.requestId ?? null, message: 'Ação desconhecida.' });
    }
    if (tour.demo && msg.type !== 'ui') {
      const r = await tour.handle(msg);
      if (!r.ok) send(kind, r.error);
      if (msg.action === 'ready') send(kind, tour.status());
      return;
    }
    if (msg.type === 'ui') {
      const params = simples(msg.params) ? msg.params : null;
      if (msg.command === 'openPanel') return send('panel', { type: 'navigate', screen: msg.screen, params });
      if (msg.command === 'openSidebar') return send('sidebar', { type: 'navigate', screen: msg.screen, params });
      if (msg.command === 'focusDemand') { focusedDemand = strOuNull(msg.demandId); return undefined; }
      if (SERVICOS.has(msg.command)) {
        if (tour.demo) return aviso(kind, AVISO_DEMO);
        return servico(msg);
      }
      if (ADIADOS.has(msg.command)) return aviso(kind, tour.demo ? AVISO_DEMO : AVISO_AINDA);
      log('app', `comando ui ignorado: ${String(msg.command)}`);
      return undefined;
    }
    if (msg.action === 'reset') {
      if (!(await confirm('Restaurar o exemplo? O app volta ao primeiro uso e o estado local é apagado.'))) {
        return send(kind, { type: 'error', requestId: msg.requestId ?? null, message: 'Restauração cancelada.' });
      }
      msg.stateRevision = engine.revision;
    }
    const r = await engine.handle(msg);
    if (!r.ok) send(kind, r.error);
    if (msg.action === 'ready') send(kind, tour.status());
    return undefined;
  }

  function dispose() {
    tour.dispose();
    engine.dispose();
  }

  return { init, handle, dispose, statusNow, squadKeyNow, folderNow, onDocument, get focusedDemand() { return focusedDemand; } };
}

module.exports = { createHost };
