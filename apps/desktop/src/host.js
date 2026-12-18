'use strict';
// Roteia mensagens das duas telas (sidebar e painel) para o Engine e o Tour. Equivale ao /msg da prévia da v2.
// Não importa o Electron: main.js liga send/confirm/log ao que o app tem.
const { Engine } = require('@aidlc/engine');
const { Tour } = require('@aidlc/engine/src/tour');
const { ACTIONS } = require('@aidlc/engine/src/core/actions');

const AVISO_DEMO = 'AI-DLC: no modo demo isso fica desligado (nada vai para o repositório, o chat ou o editor). Saia do tour para usar.';
const AVISO_AINDA = 'AI-DLC: isso ainda não está disponível no app desktop.';
// Ruling P3: dependem dos incrementos 2 e 3.
const ADIADOS = new Set(['cloneRepo', 'recloneRepo', 'addToWorkspace', 'openConfigFolder', 'openChat', 'editArtifact',
  'publishArtifact', 'openArtifactFile', 'codeDiff', 'openFailureLog', 'openPr', 'showTeamsLog']);
const ACOES = new Set(ACTIONS);

const simples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const strOuNull = (v) => (typeof v === 'string' ? v : null);

function createHost({ stateStore, prefsStore, send, confirm, log }) {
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
    onNotices: (evs, st) => evs.forEach((e) => log(`[Teams simulado → ${st.workspace.channel}] ${e.text}`)),
    onEffect: (ef) => { if (ef && ef.type === 'doc.open') log(`[abrir documento não salvo] ${ef.title}`); },
    onRemote: (lines) => log(`[equipe] ${[].concat(lines).join(' | ')}`),
  });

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
      log('state.json inválido: guardado como state.json.invalido; recomeçando pelo exemplo.');
      await engine.init(); // sem arquivo, o motor grava o estado de exemplo
    }
    await engine.autoConnect();
  }

  async function handle(kind, msg) {
    if (!simples(msg)) { log('mensagem ignorada: não é um objeto simples'); return; }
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
      if (ADIADOS.has(msg.command)) return aviso(kind, tour.demo ? AVISO_DEMO : AVISO_AINDA);
      log(`comando ui ignorado: ${String(msg.command)}`);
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

  return { init, handle, dispose, get focusedDemand() { return focusedDemand; } };
}

module.exports = { createHost };
