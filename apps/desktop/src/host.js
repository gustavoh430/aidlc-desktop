'use strict';
// Roteia mensagens das duas telas (sidebar e painel) para o Engine e o Tour. Equivale ao /msg da prévia da v2.
// Não importa o Electron: main.js liga send/confirm/log ao que o app tem.
const { Engine } = require('@aidlc/engine');
const { Tour } = require('@aidlc/engine/src/tour');
const { ACTIONS } = require('@aidlc/engine/src/core/actions');
const { createAct, createArtifactService, statusOf, createRepoService, createDeliveryService, createRunService, createDiscoveryService, createIntegrationService, checkPorts, messageOf } = require('@aidlc/engine/src/host');
const { createChatConfirm } = require('./conversa-decidir');
const { createChatStore } = require('@aidlc/engine/src/host/chat-store');
const { createChatService } = require('@aidlc/engine/src/host/chat-service');
const { asLlm } = require('@aidlc/providers');
const { AsyncLocalStorage } = require('node:async_hooks');
const { createTurnWatch } = require('@aidlc/engine/src/host/turn-watch');
const { turnsFor } = require('@aidlc/engine/src/core/turns');
const lc = require('@aidlc/engine/src/core/lifecycle');
const { dispatch } = require('@aidlc/engine/src/core/actions');
const { makeCtx } = require('@aidlc/engine/src/core/util');
const { squadKey } = require('./config');

const AVISO_FECHANDO = 'O PACO está fechando. Tente de novo se o fechamento for cancelado.';
// Durante o fechamento só passam o `ready` das telas e a navegação (não mudam o estado).
const UI_DURANTE_FECHAMENTO = new Set(['openPanel', 'openSidebar', 'focusDemand']);
const AVISO_DEMO = 'AI-DLC: no modo demo isso fica desligado (nada vai para o repositório, o chat ou o editor). Saia do tour para usar.';
// Comandos do repositório e da entrega (Ruling Q6); no demo, ficam desligados.
const REPOSITORIO = new Set(['cloneRepo', 'recloneRepo', 'syncNow', 'addToWorkspace', 'openConfigFolder', 'codeDiff', 'openPr']);
// Comandos atendidos pelos serviços do host (no demo, ficam desligados).
const SERVICOS = new Set(['editArtifact', 'openArtifactFile', 'publishArtifact', 'openFailureLog', 'showTeamsLog']);
// Ações do motor que cuidam do repositório (não passam pelo despachante puro): com clone, o desktop as atende.
// 'phase.deliver' só o serviço de integração chama (agente externo); as telas nunca a mandam.
const ACOES = new Set([...ACTIONS.filter((a) => a !== 'phase.deliver'), 'repo.check', 'repo.init', 'repo.connect', 'repo.sync']);

const simples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const strOuNull = (v) => (typeof v === 'string' ? v : null);

function createHost({ stateStore, prefsStore, send, confirm, log, ui, config, secrets, github, openExternal, reveal, storageDir, platform, git, fetch, getProvider, acquireProvider, spawnCommand, runPhaseJob, onUnauthorized }) {
  // As portas novas da execução (Task 7a): a falta de uma delas aparece já na montagem, não no meio de uma fase.
  checkPorts({ ui, getProvider }, ['getProvider', 'ui.runEvent', 'ui.confirmCommand', 'ui.askPause', 'ui.closePause', 'ui.showWindow', 'ui.confirmDelivery', 'ui.turnsChanged', 'ui.openTeams', 'ui.confirmEdit']);
  let focusedDemand = null;
  let chatIdentityKey = '';
  let chatEpoch = 0;
  let chatService, chatConfirm;
  const chatIdentity = () => {
    const w = engine.state?.workspace;
    const key = JSON.stringify([w?.currentMemberId,w?.name,w?.repo,w?.branch,w?.setupCompletedAt,w?.members?.find(m=>m.id===w.currentMemberId)?.roleId]);
    if(key!==chatIdentityKey){chatIdentityKey=key;chatEpoch++;chatService?.invalidatePermissions();chatConfirm?.cancelAll();}
    return {id:w?.currentMemberId,epoch:chatEpoch};
  };
  let focusedPhase = null;
  let gitOk = false; // Q9: sem Git conferido, nenhum caminho abre o git
  let gitMessage = null;
  let syncing = false;
  // Fechamento seguro (T7): o que está em andamento impede reiniciar; durante o fechamento, nada novo começa.
  const ocupado = { runs: 0, deliveries: 0, providers: 0 };
  let fechando = false;
  const contar = (campo, p) => {
    ocupado[campo] += 1;
    return Promise.resolve(p).finally(() => { ocupado[campo] -= 1; });
  };
  const avisarSemConta = () => { try { if (onUnauthorized) onUnauthorized(); } catch (e) { log('app', `erro ao avisar a sessão expirada: ${e && e.message}`); } };
  // "Sua vez" (bandeja e notificações): a primeira leitura depois do init, ou depois de um tour, é só a base.
  const turnWatch = createTurnWatch();
  let turnsReady = false;
  let turnsBase = true;
  let turnsSig = null; // assinatura da última lista enviada (inclui mine/open): a bandeja acompanha troca de membro e de papel
  const direct = []; // mensagens diretas simuladas (até 100, mais novas primeiro); somem ao fechar o app
  const directFor = (t) => {
    const to = t.people.length ? t.people.join(', ') : `o papel ${t.roleKey}`;
    const text = `Sua vez: ${t.demandKey} · ${t.phaseName} (${t.kind === 'execute' ? 'executar' : 'revisar'}).`;
    direct.unshift({ at: new Date().toISOString(), to, text });
    if (direct.length > 100) direct.length = 100;
    log('teams', `[Teams simulado → mensagem direta para ${to}] ${text}`);
  };
  const watchTurns = () => {
    const st = engine.state;
    if (!turnsReady || !st || !st.workspace || tour.active) { turnWatch.reset(); turnsBase = true; turnsSig = null; return; }
    try {
      const turns = turnsFor(st);
      const { added, removed } = turnWatch.update(turns);
      added.forEach(directFor);
      const sig = turns.map((t) => `${t.demandId}|${t.phaseId}|${t.kind}|${t.mine ? 1 : 0}|${t.open ? 1 : 0}`).join(',');
      if (turnsBase || added.length || removed.length || sig !== turnsSig) { turnsBase = false; turnsSig = sig; ui.turnsChanged({ added, removed, turns }); }
    } catch (e) { log('app', `erro ao ler as vezes: ${e && e.message}`); }
  };
  const aviso = (kind, message) => send(kind, { type: 'error', requestId: null, message });

  const engine = new Engine({
    managed: true,
    load: () => stateStore.read(),
    save: (s) => stateStore.write(s),
    onState: (view, revision, requestId, result) => {
      if (!tour.demo) send(null, { type: 'state', view, revision, requestId: requestId || null, result: result || null });
      tour.onRealState();
      chatIdentity();
      watchTurns();
    },
    onProgress: (m) => { if (!tour.demo) send(null, m); },
    onNotices: (evs, st) => {
      if (st.workspace.teamsSimulation) evs.forEach((e) => log('teams', `[Teams simulado → ${st.workspace.channel}] ${e.text}`));
    },
    onEffect: (ef) => {
      if (ef && ef.type === 'pr.open') { if (semGit()) return; contar('deliveries', delivery.onEffect(ef)).catch(() => {}); return; }
      if (ef && ef.type === 'doc.open') {
        log('app', `[abrir documento] ${ef.title}`);
        artifacts.onDocEffect(ef).catch((e) => log('app', `erro ao abrir documento: ${e.message}`));
      }
    },
    onRemote: (lines) => {
      const l = [].concat(lines);
      const msg = l.length === 1 ? l[0] : `${l.length} atualizações: ${l.slice(0, 3).join(' · ')}${l.length > 3 ? '…' : ''}`;
      log('git', `[equipe] ${l.join(' | ')}`);
      ui.notify('info', `AI-DLC · equipe: ${msg}`);
    },
    onSalvage: (items, reason) => repoService.onSalvage(items, reason),
    // Ligação tardia: o serviço de execução precisa do motor e do serviço de entrega, que vêm depois.
    // `run` rejeita de propósito (provedor indisponível, falhas): o motor leva a rejeição à fase "Falhou", nunca ao principal.
    // O contador liga antes da checagem de disponibilidade (dentro de runService.run) e desliga no finally.
    pipeline: async (...a) => {
      ocupado.runs += 1;
      const holder = { lease: null };
      try { return await leases.run(holder, () => runService.run(...a)); } finally {
        try { if (holder.lease) holder.lease.release(); } finally { ocupado.runs -= 1; }
      }
    },
    realRuns: () => runService.realRuns(),
  });

  const act = createAct(engine);
  const artifacts = createArtifactService({ engine, act, ui });
  const getToken = () => (secrets ? secrets.get() : null);
  const workspaceNow = () => (engine.state && engine.state.workspace) || null;
  const squadKeyNow = () => { const ws = workspaceNow(); return ws ? squadKey(ws) : null; };
  const folderNow = () => { const k = squadKeyNow(); return k ? config.folderFor(k) : null; };
  const repoService = createRepoService({ engine, act, ui, log: (l) => log('git', l), storageDir, platform, getToken, git });
  const delivery = createDeliveryService({
    engine, act, ui, log: (l) => log('git', l), storageDir, platform, getToken, git, fetch,
    onUnauthorized: () => { if (secrets) secrets.clear(); login = null; avisarSemConta(); ui.notify('warn', messageOf('UNAUTHORIZED')); if (ui.accountChanged) ui.accountChanged(); },
    workFolder: () => { const f = folderNow(); return f && f.exists ? f.path : null; },
    cloneWithFallback: repoService.cloneWithFallback,
  });
  // Cada execução empresta o provedor (acquireProvider) e o devolve ao fim: trocar o provedor em Configurações não derruba a que está rodando.
  const leases = new AsyncLocalStorage();
  // Todo empréstimo do provedor conta até o release (uma resposta do agente em curso impede reiniciar).
  const leaseProvider = () => {
    const l = acquireProvider ? acquireProvider() : { provider: getProvider(), release() {} };
    ocupado.providers += 1;
    let solto = false;
    return { provider: l.provider, release() { if (solto) return; solto = true; ocupado.providers -= 1; l.release(); } };
  };
  const providerForRun = () => {
    const h = leases.getStore();
    if (!h || !acquireProvider) return getProvider();
    if (!h.lease) h.lease = leaseProvider();
    return h.lease.provider;
  };
  const runService = createRunService({
    engine, asLlm, getProvider: providerForRun, ui, log, git, delivery, platform, spawnCommand, runPhaseJob,
    settings: { get: (k) => config.settings()[k] },
  });
  // A conversa de discovery pega o provedor emprestado a cada pergunta (e o solta): trocar o provedor não a derruba.
  const discovery = createDiscoveryService({
    engine, act, asLlm,
    getProvider: leaseProvider,
    log: (l) => log('execucao', l),
    model: () => config.settings().model,
  });
  // Pedidos do MCP e do comando `aidlc` (canal de controle). `isDemo` vale no demo e em qualquer tour ativo.
  const integracao = createIntegrationService({
    engine, act, dispatch, makeCtx: () => makeCtx({ listings: engine.listings }),
    confirmDelivery: (req) => ui.confirmDelivery(req),
    isDemo: () => tour.active,
    focus: (demandId) => {
      ui.showWindow();
      if (demandId) send('sidebar', { type: 'navigate', screen: 'lifecycle', params: { demandId } });
    },
    log: (l) => log('app', `[integração] ${l}`),
  });
  // Entregas externas também contam e são recusadas durante o fechamento.
  const integration = {
    ...integracao,
    deliver: (p) => (fechando ? Promise.resolve({ ok: false, code: 'CLOSING', message: AVISO_FECHANDO }) : contar('deliveries', integracao.deliver(p))),
  };
  const chatStore = createChatStore({ file: require('node:path').join(storageDir, 'chats.json') });
  chatConfirm = createChatConfirm({ send: event => ui.chatEvent?.(event) });
  const chatLocks = new Map();
  const allowedChatActions = new Set(['phase.run','phase.cancel','artifact.lock','artifact.saveVersion','artifact.unlock','phase.deliver','demand.create']);
  async function dispatchAs(member, action, args, signal) {
    const state = engine.state;
    if(action==='artifact.unlock'){
      const acquisition=chatLocks.get(args.lockId);
      if(!acquisition || acquisition.memberId!==member?.id)return {ok:false,code:'LOCKED',message:'Aquisição do chat não encontrada.'};
      const result=await engine.releaseChatLock(acquisition);
      if(result.ok)chatLocks.delete(args.lockId);
      return result;
    }
    if ((fechando && action !== 'artifact.unlock') || (tour.active && action !== 'artifact.unlock') || (signal?.aborted && action !== 'artifact.unlock') || !member?.id || state.workspace.currentMemberId !== member.id || member.epoch !== chatIdentity().epoch || !allowedChatActions.has(action)) return {ok:false,code:'FORBIDDEN',message:'A ação não é permitida nesta sessão.'};
    let payload;
    if(action==='demand.create'){
      const workflow=state.workflows.find(w=>w.id===args.workflow||w.name===args.workflow);
      if(!workflow)return {ok:false,code:'NOT_FOUND',message:'Workflow não encontrado.'};
      payload={title:args.titulo,workflowId:workflow.id};
    }else{
      const demand=state.demands.find(d=>d.key===args.demanda||d.id===args.demanda);
      if(!demand)return {ok:false,code:'NOT_FOUND',message:'Demanda não encontrada.'};
      const phase=lc.context(state,demand).flat.find(f=>f.def.key===args.fase||f.def.id===args.fase);
      if(!phase)return {ok:false,code:'NOT_FOUND',message:'Fase não encontrada.'};
      payload={demandId:demand.id,phaseId:phase.def.id};
      if(action==='artifact.lock'&&state.locks?.some(l=>l.demandId===demand.id&&l.phaseId===phase.def.id&&Date.parse(l.expiresAt)>Date.now())) return {ok:false,code:'LOCKED',message:'O artefato já está com uma trava ativa.'};
      if(['artifact.saveVersion','artifact.unlock'].includes(action)){
        const lock=state.locks?.find(l=>l.demandId===demand.id&&l.phaseId===phase.def.id);
        if(!lock && action==='artifact.unlock')return {ok:true};
        if(!args.lockId||lock?.id!==args.lockId)return {ok:false,code:'LOCKED',message:'A trava mudou.'};
      }
      if(action==='artifact.saveVersion')Object.assign(payload,{content:args.conteudo,baseVersion:args.baseVersion});
      if(action==='phase.deliver')Object.assign(payload,{content:args.conteudo,source:'Chat PACO'});
    }
    const authorized = () => {
      if (chatIdentity().epoch !== member.epoch || engine.state?.workspace?.currentMemberId !== member.id) return false;
      if(action !== 'artifact.unlock' && (fechando || tour.active || signal?.aborted)) return false;
      if(action==='artifact.lock')return !engine.state.locks?.some(l=>l.demandId===payload.demandId&&l.phaseId===payload.phaseId&&Date.parse(l.expiresAt)>Date.now());
      if(['artifact.saveVersion','artifact.unlock'].includes(action))return engine.state.locks?.some(l=>l.demandId===payload.demandId&&l.phaseId===payload.phaseId&&l.id===args.lockId);
      return true;
    };
    let r=await engine.handle({requestId:'chat-agent',action,payload,stateRevision:engine.revision},{guard:authorized});
    if(action==='artifact.unlock'&&!r.ok&&r.error?.code==='STALE_STATE'&&authorized())r=await engine.handle({requestId:'chat-agent',action,payload,stateRevision:engine.revision},{guard:authorized});
    if(action==='artifact.unlock'&&!engine.state.locks?.some(l=>l.id===args.lockId))return {ok:true};
    if(r.ok&&action==='artifact.lock'&&r.result?.lock)chatLocks.set(r.result.lock.id,r.result.lock);
    if(r.ok&&action==='artifact.saveVersion')chatLocks.delete(args.lockId);
    return r.ok?r:{ok:false,code:r.error?.code,message:r.error?.message};
  }
  chatService = createChatService({ store: chatStore, integration, leaseProvider, asLlm, model: () => config.settings().model, log: line => log('app', line), member: chatIdentity, confirm:chatConfirm.confirm, dispatchAs });
  let login = null;
  let background = Promise.resolve();
  const emitState = () => { try { engine.o.onState(engine.view(), engine.revision); } catch (e) { log('app', `erro ao atualizar a tela: ${e.message}`); } };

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

  /** Sem Git conferido: avisa e devolve true (quem chama não deve abrir o git). */
  function semGit() {
    if (gitOk) return false;
    ui.notify('warn', gitMessage || 'AI-DLC: o Git não foi encontrado neste computador.');
    return true;
  }

  async function init(opts = {}) {
    gitOk = !!opts.gitOk;
    gitMessage = opts.gitMessage || null;
    if ((await engine.init()) === 'invalid') {
      // JSON válido, mas que não é um estado do app: guarda o original e recomeça pelo exemplo.
      stateStore.quarantine('.invalido');
      log('app', 'state.json inválido: guardado como state.json.invalido; recomeçando pelo exemplo.');
      ui.notify('warn', 'Os dados salvos estavam inválidos. Guardei uma cópia (state.json.invalido) e recomecei pelo exemplo.');
      await engine.init(); // sem arquivo, o motor grava o estado de exemplo
    }
    // Configuração inválida: avisa uma vez e segue com o padrão da chave.
    for (const p of config.problems()) { log('app', `config.json: ${p}`); ui.notify('warn', p); }
    if (gitOk) repoService.bindFromState(); // sem Git, nenhum repositório é ligado: modo local, o git nunca é aberto (Q9)
    if (secrets) secrets.get(); // decifra agora: um cofre ilegível só é detectado na primeira leitura
    if (secrets && secrets.takeLost()) ui.notify('warn', 'Sessão do GitHub perdida neste computador. Entre de novo.');
    if (!gitOk) {
      if (gitMessage) ui.notify('warn', gitMessage);
    } else {
      // Em segundo plano: a tela não espera a rede.
      background = connectInBackground().catch((e) => log('app', `erro ao conectar o repositório: ${e && e.message}`));
    }
    turnsReady = true;
    watchTurns(); // a base: nada é notificado ao abrir
    refreshAccount().catch(() => {});
  }

  async function connectInBackground() {
    if (engine.repo) await repoService.autoConnect();
    emitState();
    promptConnect();
  }

  /** Aviso de quem tem a squad cadastrada mas não está conectado (v2: promptConnect). */
  function promptConnect() {
    const st = engine.state;
    if (!st || !st.workspace.setupCompletedAt || engine.connected || !st.workspace.repo) return; // sem repositório cadastrado: modo local, quieto
    const repo = st.workspace.repo;
    ui.notify('warn', engine.repo
      ? `AI-DLC: o repositório${repo ? ` ${repo}` : ''} ainda não está conectado. Demandas e artefatos não estão sendo versionados no Git.`
      : `AI-DLC: o app ainda não tem o clone do repositório ${repo}. Ele guarda o clone numa pasta própria; a pasta de trabalho continua livre.`);
  }

  /** Confere o token guardado: 401 limpa a sessão; erro de rede mantém (R6). */
  async function refreshAccount() {
    const token = secrets ? secrets.get() : null;
    if (!token || !github || !github.configured) { login = null; return; }
    try {
      login = (await github.whoami(token)).login;
    } catch (e) {
      if (e && e.code === 'UNAUTHORIZED') {
        secrets.clear();
        login = null;
        avisarSemConta();
        ui.notify('warn', messageOf('UNAUTHORIZED'));
      }
    }
    if (ui.accountChanged) ui.accountChanged();
  }

  function account() {
    return { configured: !!(github && github.configured), persistent: !!(secrets && secrets.persistent), login };
  }

  /** Q2 (b): antes de conectar com demandas só locais, guarda uma cópia do estado e abre os artefatos delas. */
  async function guardLocalDemands() {
    const keys = new Set(repoService.localOnlyKeys());
    if (!keys.size) return;
    await stateStore.flush();
    if (stateStore.copyTo('state.antes-da-conexao.json')) log('app', 'state.antes-da-conexao.json guardado antes de conectar.');
    const items = [];
    for (const d of engine.state.demands) {
      if (!keys.has(d.key)) continue;
      for (const ph of d.phases || []) {
        const art = (ph.artifacts || []).slice(-1)[0];
        if (art && art.content) items.push({ name: `${d.key} · ${art.fileName} v${art.version}`, content: art.content, language: 'markdown' });
      }
    }
    if (items.length) ui.openSalvaged(items, 'demandas só desta máquina, antes de conectar');
  }

  async function syncNow() {
    if (syncing) return undefined; // já há uma sincronização em andamento
    syncing = true;
    try { return await syncNowInner(); } finally { syncing = false; }
  }

  async function syncNowInner() {
    const p = repoService.syncNow(); // liga engine.info.checking de forma síncrona
    emitState();
    try { return await p; } finally { emitState(); }
  }

  async function reveals() {
    const root = repoService.cloneRoot();
    if (root) { if (reveal) await reveal(root); return; }
    await repoService.clone();
    emitState();
  }

  async function repositorio(msg) {
    if (['recloneRepo','cloneRepo'].includes(msg.command)) {
      if(chatService.isActing())return ui.notify('info','Aguarde a ação do chat terminar.');
      chatEpoch++;chatService.invalidatePermissions();chatConfirm.cancelAll();
    }
    if (msg.command !== 'openPr' && semGit()) return; // openPr só abre um link guardado
    switch (msg.command) {
      case 'cloneRepo': await repoService.clone(); emitState(); break;
      case 'recloneRepo': await repoService.reclone(); emitState(); break;
      case 'syncNow': await syncNow(); break;
      case 'addToWorkspace': case 'openConfigFolder': await reveals(); break;
      case 'codeDiff':
        if (typeof msg.demandId === 'string' && typeof msg.phaseId === 'string') await delivery.showChanges(msg.demandId, msg.phaseId);
        break;
      case 'openPr':
        if (typeof msg.demandId === 'string' && typeof msg.phaseId === 'string') delivery.openPr(msg.demandId, msg.phaseId, strOuNull(msg.repo));
        break;
      default: break;
    }
  }

  /** "Conversar com o agente": acha a demanda pela chave da consulta (ou pelo foco) e pede à casca a janela dela. */
  function abrirChat(msg) {
    const r = discovery.resolve(typeof msg.query === 'string' ? msg.query : '', focusedDemand);
    if (r.message) { ui.notify('info', r.message); return undefined; }
    if (typeof ui.openChat === 'function') ui.openChat({ demandId: r.demandId });
    else log('app', 'openChat: a casca não abre janelas de conversa');
    return undefined;
  }

  async function servico(msg) {
    if (msg.command === 'showTeamsLog') { ui.openTeams(); return undefined; }
    if (typeof msg.demandId !== 'string' || typeof msg.phaseId !== 'string') {
      log('app', `comando ui sem demandId/phaseId: ${msg.command}`);
      return undefined;
    }
    if (msg.command === 'openArtifactFile') await artifacts.open(msg.demandId, msg.phaseId);
    else if (msg.command === 'openFailureLog') await artifacts.openFailureLog(msg.demandId, msg.phaseId);
    else { focusedDemand = msg.demandId; focusedPhase = msg.phaseId; await artifacts.edit(msg.demandId, msg.phaseId); } // editArtifact e publishArtifact
    return undefined;
  }

  /** Conteúdo da janela do Teams simulado: eventos do canal (do estado) e mensagens diretas guardadas. */
  function teamsNow() {
    const st = engine.state;
    const messages = ((st && st.events) || []).filter((e) => e.simulatedTeams).slice(0, 100).map((e) => ({ at: e.at, text: String(e.text) }));
    return { type: 'teams', channel: (st && st.workspace && st.workspace.channel) || '', messages, direct: direct.slice() };
  }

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
    if (fechando && !(msg.type === 'ui' ? UI_DURANTE_FECHAMENTO.has(msg.command) : msg.action === 'ready')) {
      return send(kind, { type: 'error', requestId: msg.requestId ?? null, message: AVISO_FECHANDO });
    }
    if (msg.type === 'ui' && msg.command === 'tour') {
      if(chatService.isActing())return aviso(kind,'Aguarde a ação do chat terminar.');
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
      if (msg.command === 'focusDemand') { focusedDemand = strOuNull(msg.demandId); focusedPhase = strOuNull(msg.phaseId); return undefined; }
      if (SERVICOS.has(msg.command)) {
        if (tour.demo) return aviso(kind, AVISO_DEMO);
        return servico(msg);
      }
      if (REPOSITORIO.has(msg.command)) {
        if (tour.demo) return aviso(kind, AVISO_DEMO);
        return repositorio(msg);
      }
      if (msg.command === 'openChat') {
        if (tour.demo) return aviso(kind, AVISO_DEMO);
        return abrirChat(msg);
      }
      log('app', `comando ui ignorado: ${String(msg.command)}`);
      return undefined;
    }
    if (chatService.isActing() && /^(reset$|setup\.|settings\.|member\.|role\.|repo\.connect)/.test(msg.action || '')) return send(kind,{type:'error',requestId:msg.requestId??null,message:'Aguarde a ação do chat terminar.'});
    if (msg.action === 'reset') {
      chatEpoch++; chatService.invalidatePermissions();
      if (!(await confirm('Restaurar o exemplo? O app volta ao primeiro uso e o estado local é apagado.'))) {
        return send(kind, { type: 'error', requestId: msg.requestId ?? null, message: 'Restauração cancelada.' });
      }
      msg.stateRevision = engine.revision;
    }
    if (msg.action.startsWith('repo.') && semGit()) return undefined; // Q9: repo.* abriria o git
    if (msg.action === 'repo.connect') await guardLocalDemands();
    const r = await engine.handle(msg);
    if (!r.ok) send(kind, r.error);
    if (r.ok && msg.action === 'settings.save') { if (gitOk) { await repoService.rebind(); emitState(); } } // o repositório da squad pode ter mudado
    if (msg.action === 'repo.connect' || msg.action === 'repo.sync') emitState();
    if (msg.action === 'ready') send(kind, tour.status());
    return undefined;
  }

  function dispose() {
    chatConfirm.cancelAll();
    chatService.cancelAll();
    tour.dispose();
    engine.dispose();
  }

  const busy = () => ({ ...ocupado });
  const setClosing = (v) => { fechando = v === true; };
  const isClosing = () => fechando;

  return { busy, setClosing, isClosing, leaseProvider, chatStore, chatService, chatConfirm, chatDemo: () => tour.active, engine, runService, discovery, init, handle, dispose, statusNow, teamsNow, account, refreshAccount, settled: () => background, repoService, delivery, integration, squadKeyNow, folderNow, onDocument, get focusedDemand() { return focusedDemand; }, get focusedPhase() { return focusedPhase; } };
}

module.exports = { createHost };
