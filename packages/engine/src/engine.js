'use strict';
const { ensureArtifactTypes } = require('./core/artifacts');
// Autoridade do estado no host: fila de mutações, revisão, persistência local, repositório Git
// compartilhado (pull antes / commit + push depois, sincronização a cada 60 s) e simulador.
// Não depende de vscode, para ser reaproveitado pelo servidor de prévia e pelos testes.
const { ActionError, clone, makeCtx, nowIso, addEvent } = require('./core/util');
const { dispatch, LOCAL_ONLY, BEFORE_REPO } = require('./core/actions');
const { buildView } = require('./core/viewmodel');
const { buildFixture, MARKETPLACE, DISCOVERY_QUESTIONS, seedDefinitions, ensureBuiltinWorkflows } = require('./core/fixture');
const lc = require('./core/lifecycle');
const sim = require('./core/simulator');
const { serialize, cloneUrlOf } = require('./git/repo');

const TICK_MS = 250;             // protocolo: progresso no máximo a cada 250 ms
const SYNC_MS = 60 * 1000;       // RN-82: atualização de status a cada 60 s

function isValidState(s) {
  return !!(s && s.schemaVersion === 2 && s.workspace && Array.isArray(s.workspace.roles) && Array.isArray(s.workspace.members)
    && s.catalog && Array.isArray(s.catalog.agents) && Array.isArray(s.catalog.skills)
    && Array.isArray(s.workflows) && Array.isArray(s.demands) && Array.isArray(s.events));
}

/** Estado salvo pela 0.2: sem travas e sem conversa no discovery. */
function upgrade(s) {
  let changed = false;
  if (!Array.isArray(s.locks)) { s.locks = []; changed = true; }
  if (ensureArtifactTypes(s.catalog)) changed = true; // 2.9: tipos de artefato
  if (seedDefinitions(s.catalog)) changed = true; // 0.10.0: migração única; depois, as definições vêm só do repositório
  if (ensureBuiltinWorkflows(s.workflows)) changed = true; // 0.9.1: workflow AI-DLC MVP 1
  for (const w of s.workflows) {
    for (const v of w.versions.concat(w.draft ? [w.draft] : [])) {
      for (const st of v.stages || []) {
        for (const p of st.phases) {
          if (p.conversation) continue;
          p.conversation = p.key === 'discovery' ? { enabled: true, questions: DISCOVERY_QUESTIONS.slice() } : { enabled: false, questions: [] };
          changed = true;
        }
      }
    }
  }
  return changed;
}

const STATUS_PT = { locked: 'bloqueada', ready: 'pronta', running: 'executando', review: 'em revisão', approved: 'aprovada', skipped: 'pulada', failed: 'falhou' };

class Engine {
  /**
   * @param {object} o
   * @param {() => any} o.load / o.save           estado local (globalState)
   * @param {import('./git/repo').Repo|null} o.repo  repositório da pasta aberta (null = sem pasta)
   * @param {(view, revision, requestId?, result?) => void} o.onState
   * @param {(msg) => void} o.onProgress
   * @param {(events, state) => void} o.onNotices  Teams simulado (RN-62)
   * @param {(effect) => void} o.onEffect
   * @param {(lines: string[]) => void} [o.onRemote]  mudanças trazidas do repositório
   * @param {(state, demandId, phaseId, hooks) => Promise<{content, model, steps}>} [o.pipeline]
   *        execução real da fase (agente + skills no modelo da máquina). hooks: onStep(i, status, progress), isCanceled().
   *        Rejeitar = a execução falhou (a fase volta a pronta). Sem pipeline: progresso simulado + template.
   * @param {() => boolean} [o.realRuns]  liga/desliga o pipeline real em tempo de execução (configuração)
   * @param {boolean} [o.managed]  o repositório é um clone só da extensão (independe da pasta aberta)
   * @param {(items, reason) => void} [o.onSalvage]  edições guardadas antes de restaurar o clone gerenciado
   */
  constructor(o) {
    this.o = o;
    this.listings = MARKETPLACE;
    this.revision = 1;
    this.state = null;
    this.runs = new Map();
    this.timer = null;
    this.syncTimer = null;
    this.queue = Promise.resolve();
    this.repo = o.repo || null;
    this.connected = false;
    this.lastFiles = null;
    this.info = { mode: this.repo ? 'pending' : 'nofolder', lastSync: null, lastError: null, pendingPush: false, checking: false };
  }

  async init() {
    const raw = this.o.load();
    let status = 'ok';
    if (raw === undefined || raw === null) {
      this.state = buildFixture();
      await this.o.save(this.state);
      status = 'fresh';
    } else if (!isValidState(raw)) {
      this.raw = raw;
      this.state = null;
      return 'invalid';
    } else {
      this.state = clone(raw);
      if (upgrade(this.state)) await this.o.save(this.state);
      const ctx = makeCtx({ listings: this.listings });
      if (lc.interruptRuns(this.state, ctx) > 0) await this.o.save(this.state);
    }
    return status;
  }

  /** Troca o repositório (clone gerenciado criado, trocado ou removido). Desconecta até validar de novo. */
  setRepo(repo) {
    if (this.syncTimer) { clearInterval(this.syncTimer); this.syncTimer = null; }
    this.repo = repo || null;
    this.connected = false;
    this.lastFiles = null;
    this.lastCheck = null;
    this.info = Object.assign({}, this.info, { mode: this.repo ? 'pending' : 'nofolder', lastError: null, pendingPush: false });
  }

  /** Clone gerenciado danificado ou em conflito: guarda o que não foi publicado e volta ao remoto. */
  async recover(reason) {
    if (!this.o.managed || !this.repo) return false;
    const items = await this.repo.salvageAndReset();
    if (this.o.onSalvage) this.o.onSalvage(items, reason);
    return true;
  }

  /** Conecta sozinho quando a pasta já tem a estrutura .aidlc/ (reutilizar, RN-81). Chamado depois do init. */
  async autoConnect() {
    if (!this.repo || !this.state) return;
    await this.enqueue(async () => {
      try {
        if (this.o.managed) {
          const h = await this.repo.health();
          if (!h.ok) await this.recover(h.reason);
        }
        const chk = await this.checkRepo();
        if (chk.ok && chk.hasStructure) await this.connectNow({ includeLocal: false });
      } catch (e) { this.info.lastError = e.message; }
      this.o.onState(this.view(), this.revision);
    });
  }

  view() {
    const v = buildView(this.state, this.listings);
    v.repo = Object.assign({}, this.info, {
      connected: this.connected, root: this.repo ? this.repo.root : null,
      hasRemote: this.repo ? this.repo.hasRemote : false, branch: this.repo ? this.repo.branch : null,
      remoteUrl: this.lastCheck ? this.lastCheck.remoteUrl : '', check: this.lastCheck || null, syncSeconds: SYNC_MS / 1000,
    });
    return v;
  }

  enqueue(fn) {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  // ------------------------------------------------------------------ mensagens

  handle(msg, { guard } = {}) {
    return this.enqueue(async () => {
      const requestId = msg && typeof msg.requestId === 'string' ? msg.requestId.slice(0, 64) : '';
      try {
        if (guard && !guard()) throw new ActionError('CANCELED', 'Operação cancelada ou contexto alterado.');
        if (!this.state) throw new ActionError('PERSISTENCE_FAILED', 'Estado inválido: restaure o exemplo ou exporte o estado bruto.');
        if (!msg || typeof msg.action !== 'string') throw new ActionError('UNKNOWN_ACTION', 'Mensagem inválida.');
        if (msg.action.startsWith('repo.')) {
          const result = await this.repoAction(msg.action, msg.payload || {});
          this.o.onState(this.view(), this.revision, requestId, result);
          return { ok: true, result };
        }
        if (msg.action !== 'ready' && msg.stateRevision !== this.revision) {
          throw new ActionError('STALE_STATE', 'O estado mudou desde a última atualização da tela. Ela foi atualizada; tente de novo.');
        }
        const shared = this.connected && !LOCAL_ONLY.has(msg.action);
        if (shared) {
          const changed = await this.pullAndReload();
          if (changed) {
            throw new ActionError('STALE_STATE', this.movedByOther
              ? 'Outra cópia do app gravou neste repositório da squad. A tela foi atualizada com o que está lá; confira e tente de novo. Evite usar o app em duas janelas ao mesmo tempo.'
              : 'Chegaram mudanças da equipe pelo repositório. A tela foi atualizada; confira e tente de novo (RN-78).');
          }
        }
        // RN-81: o estado compartilhado só muda com o repositório conectado (nada fica só nesta máquina).
        if (!this.connected && this.o.requireRepo && this.state.workspace.setupCompletedAt
          && !LOCAL_ONLY.has(msg.action) && !BEFORE_REPO.has(msg.action)) {
          const chk = await this.checkRepo();
          throw new ActionError('REPO_REQUIRED', chk.noFolder
            ? (this.o.managed
              ? 'Demandas, artefatos e workflows são salvos no repositório Git da squad. Clone o repositório: o app guarda o clone numa pasta dele, sem mudar a pasta de trabalho.'
              : 'Demandas, artefatos e workflows são salvos no repositório Git da squad. Abra a pasta do clone ou clone o repositório.')
            : chk.ok
              ? (chk.hasStructure ? 'Repositório validado e estrutura .aidlc/ encontrada: confirme para reutilizá-la.' : 'Repositório validado. A estrutura .aidlc/ não existe: confirme para criá-la.')
              : 'O repositório Git não passou na validação. Veja os itens abaixo.', null, { check: chk });
        }
        if (guard && !guard()) throw new ActionError('CANCELED', 'Operação cancelada ou contexto alterado.');
        const ctx = makeCtx({ listings: this.listings });
        let { state, result, changed } = dispatch(this.state, msg.action, msg.payload, ctx);
        if (msg.action === 'reset') {
          this.stopAllRuns();
          if (this.connected) state = this.resetFromRepo(state);
        }
        if (changed) await this.commit(state, ctx, msg.action, shared, msg.payload);
        this.applyEffects(ctx.effects);
        this.o.onState(this.view(), this.revision, requestId, result);
        return { ok: true, result };
      } catch (e) {
        const code = e instanceof ActionError ? e.code : 'PERSISTENCE_FAILED';
        const err = { type: 'error', requestId, code, message: e.message || 'Erro inesperado.', fields: e.fields || null, extra: e.extra || null };
        if (code === 'STALE_STATE' || code === 'CONFLICT' || code === 'REPO_REQUIRED') this.o.onState(this.view(), this.revision);
        return { ok: false, error: err };
      }
    });
  }

  async repoAction(action, p) {
    if (action === 'repo.check' && !this.repo) return { check: await this.checkRepo() };
    if (!this.repo) throw new ActionError('REPO_REQUIRED', this.o.managed ? 'Clone o repositório da squad para conectar.' : 'Clone o repositório da squad em Configurações e equipe.', null, { check: await this.checkRepo() });
    if (action === 'repo.check') {
      return { check: await this.checkRepo() };
    }
    if (action === 'repo.init') {
      await this.repo.init();
      return { check: await this.checkRepo() };
    }
    if (action === 'repo.connect') {
      if (!this.state.workspace.setupCompletedAt) throw new ActionError('SETUP_REQUIRED', 'Cadastre a squad antes de conectar o repositório.');
      if (p.adopt && this.lastCheck && this.lastCheck.remoteSlug) {
        // Usar a pasta aberta: o cadastro da squad passa a apontar para o remoto dela.
        this.state = clone(this.state);
        this.state.workspace.repo = this.lastCheck.remoteSlug;
      }
      const chk = await this.checkRepo();
      if (!chk.ok) throw new ActionError('REPO_REQUIRED', 'O repositório não passou na validação.', null, { check: chk });
      const created = await this.connectNow({ includeLocal: p.includeLocal !== false });
      return { connected: true, created };
    }
    if (action === 'repo.sync') {
      if (!this.connected) throw new ActionError('INVALID_TRANSITION', 'O repositório ainda não está conectado.');
      const changed = await this.pullAndReload();
      return { changed };
    }
    throw new ActionError('UNKNOWN_ACTION', `Ação desconhecida: ${action}.`);
  }

  // ------------------------------------------------------------------ Git

  /** Reutiliza a estrutura existente ou cria a estrutura padrão (commit + push). Devolve true se criou. */
  async checkRepo() {
    const ws = this.state.workspace;
    let chk;
    if (!this.repo) {
      chk = { ok: false, isRepo: false, hasStructure: false, noFolder: true, managed: !!this.o.managed,
        checks: [this.o.managed
          ? { key: 'folder', label: 'Clone do repositório da squad', status: 'error', detail: ws.repo ? `O app ainda não clonou ${ws.repo}. A pasta de trabalho pode ser qualquer uma (ex.: o repositório do código).` : 'Cadastre o repositório de artefatos da squad.' }
          : { key: 'folder', label: 'Pasta de trabalho do repositório', status: 'error', detail: ws.repo ? `Clone ${ws.repo} e abra a pasta.` : 'Clone o repositório da squad em Configurações e equipe.' }] };
    } else {
      chk = await this.repo.check(ws.repo, ws.branch);
      this.info.mode = chk.isRepo ? 'git' : 'norepo';
    }
    chk.managed = !!this.o.managed;
    chk.expectedRepo = ws.repo || '';
    chk.cloneUrl = cloneUrlOf(ws.repo);
    chk.localDemands = this.state.demands.map((d) => d.key);
    this.lastCheck = chk;
    return chk;
  }

  async connectNow({ includeLocal }) {
    const repo = this.repo;
    let created = false;
    if (repo.hasRemote) await repo.pull();
    if (repo.hasStructure()) {
      const merged = this.mergeShared(this.state, repo.read());
      this.state = merged;
    } else {
      const seed = clone(this.state);
      if (!includeLocal) seed.demands = [];
      seed.locks = [];
      this.state = seed;
      const files = serialize(seed);
      repo.write(null, files);
      await repo.commit('aidlc: estrutura padrão do AI-DLC');
      const pushed = await repo.push();
      if (!pushed.ok) { this.info.lastError = pushed.error; this.info.pendingPush = true; }
      created = true;
    }
    this.connected = true;
    this.info.mode = 'git';
    this.info.lastSync = nowIso();
    this.lastFiles = serialize(this.state);
    this.lastHead = await this.repo.head();
    await this.o.save(this.state);
    this.revision += 1;
    this.startSyncLoop();
    return created;
  }

  mergeShared(local, shared) {
    if (!shared) return local;
    const ws = Object.assign({}, local.workspace, shared.squad);
    ws.currentMemberId = shared.squad.members.some((m) => m.id === local.workspace.currentMemberId) ? local.workspace.currentMemberId : null;
    ws.setupStep = local.workspace.setupStep;
    ws.setupCompletedAt = local.workspace.setupCompletedAt;
    const workflows = shared.workflows.map((w) => {
      const lw = local.workflows.find((x) => x.id === w.id);
      return Object.assign({}, w, { draft: lw ? lw.draft : null });
    }).concat(local.workflows.filter((w) => !w.versions.length && !shared.workflows.some((x) => x.id === w.id)));
    ensureBuiltinWorkflows(workflows); // chega ao repositório da squad no próximo commit
    ensureArtifactTypes(shared.catalog);
    // repositório anterior à 0.10.0: grava as definições nos arquivos uma única vez (o próximo commit reescreve tudo)
    if (seedDefinitions(shared.catalog)) this.rewriteAll = true;
    const merged = {
      schemaVersion: 2, workspace: ws, catalog: shared.catalog, workflows, demands: shared.demands,
      events: local.events, locks: shared.locks || [],
    };
    for (const d of merged.demands) {
      const ld = local.demands.find((x) => x.id === d.id);
      if (ld) {
        for (const inst of d.phases) { // execução em andamento é local: mantém
          const li = ld.phases.find((p) => p.phaseId === inst.phaseId);
          if (li && li.status === 'running' && inst.status === 'ready') { inst.status = 'running'; inst.run = li.run; }
        }
      }
      lc.recompute(merged, d);
    }
    return merged;
  }

  resetFromRepo(fixture) {
    const merged = this.mergeShared(fixture, this.repo.read());
    merged.workspace.currentMemberId = null;
    merged.workspace.setupCompletedAt = null;
    merged.workspace.setupStep = 2;
    return merged;
  }

  describeChanges(before, after) {
    const lines = [];
    const name = (st, d, pid) => {
      const wf = st.workflows.find((w) => w.id === d.workflow.id);
      const v = wf && wf.versions.find((x) => x.number === d.workflow.version);
      const f = v && v.stages.flatMap((s) => s.phases).find((p) => p.id === pid);
      return f ? f.name : 'fase';
    };
    for (const d of after.demands) {
      const old = before.demands.find((x) => x.id === d.id);
      if (!old) { lines.push(`Nova demanda ${d.key}: ${d.title}`); continue; }
      if (old.workflow.version !== d.workflow.version) lines.push(`${d.key} migrada para v${d.workflow.version}`);
      for (const inst of d.phases) {
        const o = old.phases.find((p) => p.phaseId === inst.phaseId);
        if (o && o.status !== inst.status && !(o.status === 'running' && inst.status === 'ready')) lines.push(`${d.key} · ${name(after, d, inst.phaseId)}: ${STATUS_PT[o.status]} → ${STATUS_PT[inst.status]}`);
        else if (o && inst.artifacts.length > o.artifacts.length) lines.push(`${d.key} · ${name(after, d, inst.phaseId)}: nova versão do artefato`);
      }
    }
    const meId = after.workspace.currentMemberId;
    for (const l of after.locks || []) {
      if (l.memberId !== meId && !(before.locks || []).some((x) => x.id === l.id && x.expiresAt === l.expiresAt)) lines.push(`${l.memberName} começou a editar ${l.demandKey} · ${l.phaseKey}`);
    }
    for (const w of after.workflows) {
      const o = before.workflows.find((x) => x.id === w.id);
      if (w.versions.length && (!o || o.versions.length < w.versions.length)) lines.push(`${w.name} v${w.versions[w.versions.length - 1].number} publicado`);
    }
    return lines;
  }

  /** Busca o remoto; se houver novidades, integra e recarrega o estado. Devolve true se mudou algo. */
  async pullAndReload() {
    if (!this.connected || !this.repo.hasRemote) { this.info.lastSync = nowIso(); return false; }
    const f = await this.repo.fetch();
    if (!f.ok) { this.info.lastError = 'Sem acesso ao repositório remoto. Tentarei de novo no próximo ciclo.'; return false; }
    const ab = await this.repo.aheadBehind();
    const moved = !!this.lastHead && (await this.repo.head()) !== this.lastHead; // outra janela gravou no mesmo clone
    this.movedByOther = moved;
    if (ab.behind === 0 && !ab.noUpstream && !moved) {
      if (ab.ahead > 0) { const p = await this.repo.push(); this.info.pendingPush = !p.ok; }
      this.info.lastSync = nowIso();
      this.info.lastError = null;
      return false;
    }
    let pr = await this.repo.pull();
    if (!pr.ok && this.o.managed) {
      // Clone só da extensão: guarda o que não foi publicado e volta ao remoto, em vez de pedir para resolver no Git.
      await this.recover('conflito ao integrar mudanças da equipe');
      pr = { ok: true };
    }
    if (!pr.ok) { this.info.lastError = 'Conflito ao integrar mudanças do remoto; resolva no Git e sincronize de novo.'; return false; }
    if (ab.ahead > 0) { const p = await this.repo.push(); this.info.pendingPush = !p.ok; }
    this.lastHead = await this.repo.head();
    const shared = this.repo.read();
    if (!shared) return false;
    const before = this.state;
    const merged = this.mergeShared(before, shared);
    const lines = this.describeChanges(before, merged);
    const newFiles = serialize(merged);
    const sameShared = !!this.lastFiles && newFiles.size === this.lastFiles.size && [...newFiles].every(([k, v]) => this.lastFiles.get(k) === v);
    this.state = merged;
    this.lastFiles = newFiles;
    this.info.lastSync = nowIso();
    this.info.lastError = null;
    if (sameShared) return false;
    const ctx = makeCtx({ listings: this.listings });
    for (const line of lines.slice(0, 20)) {
      this.state.events.unshift({ id: `sync-${Date.now()}-${Math.random().toString(16).slice(2)}`, at: ctx.now(), type: 'repo.sync', text: `Atualização da equipe: ${line}`, simulatedTeams: false });
    }
    if (this.state.events.length > 500) this.state.events.length = 500;
    await this.o.save(this.state);
    this.revision += 1;
    if (lines.length && this.o.onRemote) this.o.onRemote(lines);
    this.o.onState(this.view(), this.revision);
    return true;
  }

  startSyncLoop() {
    if (this.syncTimer) return;
    this.syncTimer = setInterval(() => {
      this.enqueue(async () => {
        try { await this.pullAndReload(); } catch (e) { this.info.lastError = e.message; }
        this.o.onState(this.view(), this.revision);
      });
    }, SYNC_MS);
    if (this.syncTimer.unref) this.syncTimer.unref();
  }

  /** Grava o estado: local sempre; no Git quando a ação é compartilhada (commit + push, RN-78/80). */
  async commit(next, ctx, action, shared, payload) {
    let final = next;
    if (shared) {
      try {
        final = await this.pushState(next, ctx, action, this.commitMessage(next, action, payload));
      } catch (e) {
        if (e instanceof ActionError) throw e;
        throw new ActionError('PERSISTENCE_FAILED', `Não foi possível gravar no repositório: ${e.message}`);
      }
    }
    try {
      await this.o.save(final);
    } catch (e) {
      throw new ActionError('PERSISTENCE_FAILED', 'Não foi possível salvar o estado; nada foi alterado.');
    }
    this.state = final;
    this.revision += 1;
    if (ctx.notices.length && this.o.onNotices) this.o.onNotices(ctx.notices, this.state);
  }

  commitMessage(next, action, payload) {
    const prev = new Set(this.state.events.map((e) => e.id));
    const fresh = next.events.find((e) => !prev.has(e.id));
    if (fresh) return `aidlc(${action}): ${fresh.text}`;
    const d = payload && typeof payload.demandId === 'string' && next.demands.find((x) => x.id === payload.demandId);
    return `aidlc(${action})${d ? `: ${d.key}` : ''}`;
  }

  /** Executa algo no repositório sem concorrer com as ações em andamento (mesma fila). */
  exclusive(fn) { return this.enqueue(fn); }

  async pushState(next, ctx, action, message) {
    const repo = this.repo;
    const head = await repo.head();
    if (this.lastHead && head && head !== this.lastHead) {
      // Outra janela do VS Code (ou outra cópia da extensão) gravou no mesmo clone: o estado desta janela
      // está velho. Recarrega do repositório em vez de sobrescrever o que a outra gravou.
      const shared = repo.read();
      const merged = shared ? this.mergeShared(this.state, shared) : this.state;
      this.state = merged;
      this.lastFiles = serialize(merged);
      this.lastHead = head;
      await this.o.save(merged);
      this.revision += 1;
      throw new ActionError('CONFLICT', 'Outra cópia do app gravou neste repositório da squad enquanto esta estava aberta. Atualizei o estado com o que está no repositório; confira e tente de novo. Evite abrir o app em duas janelas ao mesmo tempo.');
    }
    const files = serialize(next);
    const changed = repo.write(this.rewriteAll ? null : this.lastFiles, files);
    this.rewriteAll = false;
    this.lastFiles = files;
    if (!changed.length) return next;
    if (!(await repo.commit((message || `aidlc(${action})`).slice(0, 180)))) return next;
    this.lastHead = await repo.head();
    const p = await repo.push();
    if (p.ok) { this.info.lastSync = nowIso(); this.info.pendingPush = false; this.info.lastError = null; return next; }
    if (!p.rejected) { this.info.pendingPush = true; this.info.lastError = 'Commit feito localmente; o push falhou e será tentado na próxima sincronização.'; return next; }
    const pr = await repo.pull();
    if (pr.conflict) {
      // RN-78: alguém alterou o mesmo arquivo ao mesmo tempo → descarta a ação local e recarrega do remoto
      await repo.discardLastCommit(changed);
      await repo.pull();
      this.lastHead = await repo.head();
      const merged = this.mergeShared(this.state, repo.read());
      this.state = merged;
      this.lastFiles = serialize(merged);
      await this.o.save(merged);
      this.revision += 1;
      throw new ActionError('CONFLICT', 'Outra pessoa alterou o mesmo item ao mesmo tempo. Sua ação não foi aplicada; o estado foi atualizado com o repositório. Confira e tente de novo (RN-78).');
    }
    const p2 = await repo.push();
    if (!p2.ok) { this.info.pendingPush = true; this.info.lastError = p2.error; }
    this.lastHead = await repo.head();
    const merged = this.mergeShared(next, repo.read());
    this.lastFiles = serialize(merged);
    this.info.lastSync = nowIso();
    return merged;
  }

  /** Limpa somente a aquisição exata feita pelo chat, mesmo após troca da pessoa atual.
   * Chamada interna do host; não é uma ação IPC nem uma ferramenta do modelo.
   */
  releaseChatLock(acquisition) {
    return this.enqueue(async () => {
      try {
        if (this.connected) await this.pullAndReload();
        const matches = lock => lock.id === acquisition.id && lock.memberId === acquisition.memberId &&
          lock.demandId === acquisition.demandId && lock.phaseId === acquisition.phaseId;
        if (!(this.state.locks || []).some(matches)) return { ok: true };
        const next = clone(this.state);
        const ctx = makeCtx({ listings: this.listings });
        next.locks = next.locks.filter(lock => !matches(lock));
        addEvent(next, ctx, { type: 'artifact.unlocked', demandId: acquisition.demandId, text: 'Trava da edição do chat liberada ao concluir a operação.' });
        await this.commit(next, ctx, 'artifact.unlock', this.connected, { demandId: acquisition.demandId, phaseId: acquisition.phaseId });
        this.o.onState(this.view(), this.revision);
        return { ok: true };
      } catch (err) {
        return { ok: false, code: err.code || 'PERSISTENCE_FAILED', message: err.message };
      }
    });
  }

  /** Mutação interna (conclusão de execução simulada). */
  internal(fn, action) {
    return this.enqueue(async () => {
      const ctx = makeCtx({ listings: this.listings });
      const next = clone(this.state);
      fn(next, ctx);
      await this.commit(next, ctx, action || 'internal', this.connected);
      this.o.onState(this.view(), this.revision);
    }).catch(() => { this.o.onState(this.view(), this.revision); });
  }

  async replaceState(next) {
    return this.enqueue(async () => {
      this.stopAllRuns();
      await this.o.save(next);
      this.state = next;
      this.raw = undefined;
      this.revision += 1;
      this.o.onState(this.view(), this.revision);
    });
  }

  // ------------------------------------------------------------------ simulador

  applyEffects(effects) {
    for (const ef of effects) {
      const key = `${ef.demandId}|${ef.phaseId}`;
      if (ef.type === 'run.start') {
        const real = !!this.o.pipeline && (!this.o.realRuns || this.o.realRuns());
        const r = { demandId: ef.demandId, phaseId: ef.phaseId, plan: sim.makePlan(ef.steps), started: Date.now(), real, live: [], done: false, result: null, error: null, canceled: false };
        if (real) {
          const hooks = {
            onStep: (i, status, progress) => { r.live[i] = { status, progress: Math.max(0, Math.min(100, Math.floor(progress || 0))) }; },
            isCanceled: () => r.canceled,
          };
          Promise.resolve()
            .then(() => this.o.pipeline(clone(this.state), ef.demandId, ef.phaseId, hooks))
            .then((res) => { r.result = res; r.done = true; }, (e) => { // 0.14.3: o erro leva o passo, os problemas, o log e o ponto de retomada
              r.error = e && typeof e === 'object' ? { message: e.message || String(e), step: e.step, kind: e.kind, itemKey: e.itemKey, stepIndex: e.stepIndex, problems: e.problems, excerpt: e.excerpt, log: e.log, checkpoint: e.checkpoint } : { message: String(e) };
              r.done = true;
            });
        }
        this.runs.set(key, r);
        this.ensureTimer();
      } else if (ef.type === 'demand.removed') {
        for (const [k, r] of this.runs) if (r.demandId === ef.demandId) { r.canceled = true; this.runs.delete(k); }
        if (this.o.onEffect) this.o.onEffect(ef);
      } else if (ef.type === 'run.stop') {
        const r = this.runs.get(key);
        if (r) r.canceled = true;
        this.runs.delete(key);
      } else if (this.o.onEffect) {
        this.o.onEffect(ef);
      }
    }
  }

  ensureTimer() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stopAllRuns() {
    for (const r of this.runs.values()) r.canceled = true;
    this.runs.clear();
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  tick() {
    if (!this.runs.size) { clearInterval(this.timer); this.timer = null; return; }
    for (const [key, r] of this.runs) {
      const demand = this.state.demands.find((d) => d.id === r.demandId);
      const inst = demand && demand.phases.find((p) => p.phaseId === r.phaseId);
      if (!inst || inst.status !== 'running' || !inst.run) { this.runs.delete(key); continue; }
      if (r.real) {
        // Progresso real: cada passo (agente, depois cada skill) informa o próprio andamento.
        inst.run.steps.forEach((st, i) => { const l = r.live[i]; if (l) { st.status = l.status; st.progress = l.progress; } });
        const avg = inst.run.steps.reduce((a, st) => a + (st.progress || 0), 0) / inst.run.steps.length;
        inst.run.progress = r.done && !r.error ? 100 : Math.min(99, Math.floor(avg));
        this.o.onProgress({ type: 'progress', demandId: r.demandId, phaseId: r.phaseId, run: clone(inst.run) });
        if (!r.done) continue;
        this.runs.delete(key);
        if (r.error) this.internal((s, ctx) => lc.failRun(s, r.demandId, r.phaseId, ctx, r.error), 'phase.fail');
        else this.internal((s, ctx) => lc.completeRun(s, r.demandId, r.phaseId, ctx, r.result), 'phase.complete');
        continue;
      }
      const done = sim.advance(inst.run, r.plan, Date.now() - r.started);
      this.o.onProgress({ type: 'progress', demandId: r.demandId, phaseId: r.phaseId, run: clone(inst.run) });
      if (done) {
        this.runs.delete(key);
        this.internal((s, ctx) => lc.completeRun(s, r.demandId, r.phaseId, ctx, null), 'phase.complete');
      }
    }
  }

  dispose() {
    this.stopAllRuns();
    if (this.syncTimer) { clearInterval(this.syncTimer); this.syncTimer = null; }
  }
}

module.exports = { Engine, isValidState, SYNC_MS, STATUS_PT };
