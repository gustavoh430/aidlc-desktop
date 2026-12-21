'use strict';
// Motor como serviço da squad (incremento 9): o mesmo motor do app, sem Electron, num processo Node.
// O estado vem do clone do repositório da squad (o mesmo que os apps sincronizam a cada 60 s) e de um arquivo
// local. Cada pedido chega em nome de um membro (pelo token) e passa pelas mesmas regras de papel e trava do app.
const fs = require('node:fs');
const { Engine } = require('@aidlc/engine/src/engine');
const { Repo } = require('@aidlc/engine/src/git/repo');
const { dispatch } = require('@aidlc/engine/src/core/actions');
const { makeCtx } = require('@aidlc/engine/src/core/util');
const { createAct, createIntegrationService } = require('@aidlc/engine/src/host');
const { writeJsonPrivate } = require('./config');

/** Métodos expostos, com o nome do protocolo do canal de controle. `open` (abrir o app) não existe no serviço. */
const METHODS = Object.freeze(['status', 'nextStep', 'readArtifact', 'deliver']);
const plain = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function createSquadService({ statePath, repoDir, config, log = () => {}, makeRepo = (dir) => new Repo(dir, { managed: false }), now = () => new Date().toISOString() }) {
  const say = (t) => { try { log(String(t)); } catch { /* log nunca derruba o serviço */ } };
  let queue = Promise.resolve();
  const engine = new Engine({
    managed: false,
    repo: repoDir ? makeRepo(repoDir) : null,
    load: () => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: async (s) => writeJsonPrivate(statePath, s),
    onState() {},
    onProgress() {},
    onNotices: (evs, st) => { if (st.workspace.teamsSimulation) evs.forEach((e) => say(`[Teams simulado → ${st.workspace.channel}] ${e.text}`)); },
    // O serviço não executa fases nem abre PR: isso continua no app de quem aprova.
    onEffect: (ef) => { if (ef && ef.type) say(`efeito ignorado no serviço: ${ef.type}`); },
  });
  const act = createAct(engine);
  const integration = createIntegrationService({
    engine, act, dispatch,
    makeCtx: () => makeCtx({ listings: engine.listings }),
    // Quem entrega pelo serviço é o dono do token; a política vem de "aceitarEntregas" (ver deliver abaixo).
    confirmDelivery: async () => true,
    isDemo: () => false,
    focus: () => {},
    log: say,
  });

  async function init() {
    const status = await engine.init();
    if (status === 'invalid') throw new Error(`o estado em ${statePath} é inválido; corrija ou apague o arquivo.`);
    if (engine.repo) {
      await engine.autoConnect();
      if (!engine.connected) throw new Error(`o clone em ${repoDir} não tem a estrutura do AI-DLC (.aidlc/squad.json) ou não pôde ser lido${engine.info.lastError ? `: ${engine.info.lastError}` : ''}.`);
      // O cadastro da squad vem do repositório: o serviço não tem tela de primeiro uso.
      if (!engine.state.workspace.setupCompletedAt) {
        engine.state.workspace.setupCompletedAt = now();
        await engine.o.save(engine.state);
      }
    }
    if (!engine.state.workspace.setupCompletedAt) throw new Error('a squad não está cadastrada: aponte --repo para o clone do repositório da squad ou --estado para o state.json de um app já configurado.');
    const missing = config.membros.filter((m) => !memberId(m.membro));
    for (const m of missing) say(`aviso: "${m.membro}" não é membro da squad; o token dele será recusado.`);
    say(`serviço pronto: squad ${engine.state.workspace.name}, ${engine.state.demands.length} demanda(s)${engine.connected ? `, repositório ${engine.repo.root}` : ', sem repositório (só o arquivo de estado)'}.`);
    return { squad: engine.state.workspace.name, connected: engine.connected };
  }

  function memberId(name) {
    const ms = (engine.state && engine.state.workspace.members) || [];
    const t = plain(name);
    const m = ms.find((x) => plain(x.id) === t) || ms.find((x) => plain(x.name) === t);
    return m ? m.id : null;
  }

  /** Um pedido por vez: o membro atual do motor é o dono do token durante o pedido. Nunca lança. */
  function call(member, method, params) {
    const run = async () => {
      if (!METHODS.includes(method)) return { ok: false, code: 'BAD_METHOD', message: 'Método desconhecido.' };
      const id = memberId(member);
      if (!id) return { ok: false, code: 'MEMBER_UNKNOWN', message: `"${member}" não é membro da squad.` };
      if (method === 'deliver' && !config.aceitarEntregas) return { ok: false, code: 'DELIVERY_DISABLED', message: 'Este serviço não aceita entregas (aceitarEntregas: false). Entregue pelo app.' };
      engine.state.workspace.currentMemberId = id;
      const p = Object.assign({}, params || {});
      if (method === 'deliver') p.cliente = `${typeof p.cliente === 'string' && p.cliente.trim() ? p.cliente.trim().slice(0, 60) : 'agente externo'} via serviço da squad`;
      const r = await integration[method](p);
      if (method === 'deliver' && r.ok) say(`entrega de ${member}: ${r.demanda} · ${r.fase} v${r.version}`);
      return r;
    };
    const next = queue.then(run, run).catch((e) => ({ ok: false, code: 'INTERNAL', message: (e && e.message) || 'Erro inesperado.' }));
    queue = next;
    return next;
  }

  return { init, call, engine, memberId, close() { engine.dispose(); } };
}

module.exports = { createSquadService, METHODS };
