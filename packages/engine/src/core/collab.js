'use strict';
// Colaboração: devolver fase (voltar passos), travas de edição de artefato, novas versões editadas
// e conversa de discovery com o PO. Regras RN-70..79 (planejamento v2.4).
const { ActionError, uid, len, throwIf, addEvent } = require('./util');
const lc = require('./lifecycle');

const LOCK_MS = 2 * 60 * 60 * 1000; // RN-76: trava expira em 2 h
const MAX_ARTIFACT = 200 * 1024;

function me(state) {
  const m = state.workspace.members.find((x) => x.id === state.workspace.currentMemberId);
  return m || { id: 'local', name: 'Usuário local', roleId: '' };
}

// ---------- Travas (RN-75..77) ----------

function locksOf(state) { if (!Array.isArray(state.locks)) state.locks = []; return state.locks; }

function activeLock(state, demandId, phaseId, nowIso) {
  const now = Date.parse(nowIso || new Date().toISOString());
  return locksOf(state).find((l) => l.demandId === demandId && l.phaseId === phaseId && Date.parse(l.expiresAt) > now) || null;
}

/** Bloqueia ações de decisão enquanto outra pessoa edita o artefato. */
function assertNotLockedByOther(state, demandId, phaseId, ctx) {
  const l = activeLock(state, demandId, phaseId, ctx.now());
  if (l && l.memberId !== me(state).id) {
    throw new ActionError('CONFLICT', `${l.memberName} está editando este artefato até ${new Date(l.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (RN-76).`);
  }
  return l;
}

function lockArtifact(state, demandId, phaseId, ctx) {
  const x = lc.phaseOf(state, demandId, phaseId);
  if (x.demand.status === 'done') throw new ActionError('INVALID_TRANSITION', 'Demanda concluída: devolva uma fase antes de editar.');
  if (!['review', 'ready'].includes(x.inst.status) || !x.inst.artifacts.length) {
    throw new ActionError('INVALID_TRANSITION', 'Só é possível editar o artefato de uma fase em revisão ou devolvida (com artefato).');
  }
  const existing = assertNotLockedByOther(state, demandId, phaseId, ctx);
  const who = me(state);
  const last = x.inst.artifacts[x.inst.artifacts.length - 1];
  const now = Date.parse(ctx.now());
  state.locks = locksOf(state).filter((l) => !(l.demandId === demandId && l.phaseId === phaseId));
  const lock = {
    id: existing ? existing.id : uid(), demandId, phaseId, demandKey: x.demand.key, phaseKey: x.def.key,
    memberId: who.id, memberName: who.name, at: ctx.now(), expiresAt: new Date(now + LOCK_MS).toISOString(),
    baseVersion: last.version,
  };
  state.locks.push(lock);
  if (!existing) addEvent(state, ctx, { type: 'artifact.locked', demandId, text: `${x.demand.key} · ${x.def.name}: ${who.name} começou a editar ${last.fileName} (trava até ${new Date(lock.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}).` });
  return lock;
}

function unlockArtifact(state, demandId, phaseId, ctx) {
  const l = activeLock(state, demandId, phaseId, ctx.now());
  const who = me(state);
  if (l && l.memberId !== who.id) throw new ActionError('CONFLICT', `A trava é de ${l.memberName}; só ela/ele pode liberar antes de expirar.`);
  const before = locksOf(state).length;
  state.locks = locksOf(state).filter((x) => !(x.demandId === demandId && x.phaseId === phaseId));
  if (before !== state.locks.length) {
    const d = lc.findDemand(state, demandId);
    addEvent(state, ctx, { type: 'artifact.unlocked', demandId, text: `${d.key}: trava de edição liberada por ${who.name}.` });
  }
  return true;
}

/** RN-77: salva a edição como nova versão em rascunho; exige trava própria e versão base atual. */
function saveArtifactVersion(state, demandId, phaseId, data, ctx) {
  const x = lc.phaseOf(state, demandId, phaseId);
  const who = me(state);
  const l = activeLock(state, demandId, phaseId, ctx.now());
  if (!l || l.memberId !== who.id) throw new ActionError('CONFLICT', 'Você não tem a trava deste artefato (expirou ou é de outra pessoa). Pegue a trava antes de salvar.');
  const last = x.inst.artifacts[x.inst.artifacts.length - 1];
  if (!last || Number(data.baseVersion) !== last.version) {
    throw new ActionError('CONFLICT', `O artefato mudou desde que você começou (v${data.baseVersion} → v${last ? last.version : '?'}). Compare e refaça a edição.`);
  }
  const content = typeof data.content === 'string' ? data.content : '';
  if (!content.trim()) throw new ActionError('VALIDATION', 'O artefato não pode ficar vazio.');
  if (content.length > MAX_ARTIFACT) throw new ActionError('VALIDATION', 'Artefato maior que 200 KB.');
  if (content === last.content) throw new ActionError('VALIDATION', 'Nada mudou no arquivo desde a última versão.');
  for (const a of x.inst.artifacts) if (a.state === 'draft') a.state = 'superseded';
  const art = {
    id: uid(), version: last.version + 1, fileName: last.fileName, content, createdAt: ctx.now(), state: 'draft',
    provenance: Object.assign({}, last.provenance, { edited: true, editedBy: who.name, via: data.via === 'copilot' ? 'copilot' : 'editor', simulated: false }),
  };
  x.inst.artifacts.push(art);
  x.inst.status = 'review';
  state.locks = locksOf(state).filter((k) => k !== l);
  addEvent(state, ctx, { type: 'artifact.edited', demandId, teams: true, text: `Nova versão: ${x.demand.key} · ${x.def.name} v${art.version} editada por ${who.name}${art.provenance.via === 'copilot' ? ' com o Copilot' : ''}. Para revisão de ${lc.roleLabel(state, x.def.approverRoleId)}.` });
  return art;
}

// ---------- Devolver fase / voltar passos (RN-70..72) ----------

function reopenPhase(state, demandId, phaseId, reason, ctx) {
  const x = lc.phaseOf(state, demandId, phaseId);
  const errs = {};
  const text = len(errs, 'reason', reason, 3, 500, 'Motivo da devolução');
  throwIf(errs);
  if (!['approved', 'skipped'].includes(x.inst.status)) throw new ActionError('INVALID_TRANSITION', 'Só fases aprovadas ou puladas podem ser devolvidas (para uma fase em revisão, use Rejeitar).');
  const curIdx = x.demand.status === 'done' ? Infinity : x.version.stages.findIndex((st) => st.id === x.demand.currentStageId);
  if (x.stageIndex > curIdx) throw new ActionError('INVALID_TRANSITION', 'Só é possível devolver fases do estágio atual ou de estágios anteriores.');
  const later = x.flat.filter((f) => f.stageIndex > x.stageIndex);
  const runningLater = later.map((f) => x.demand.phases.find((i) => i.phaseId === f.def.id)).filter((i) => i.status === 'running');
  for (const f of later) {
    const inst = x.demand.phases.find((i) => i.phaseId === f.def.id);
    if (inst.status === 'running') ctx.effects.push({ type: 'run.stop', demandId, phaseId: inst.phaseId });
    inst.status = 'locked';
    delete inst.run;
    delete inst.skippedReason;
    for (const a of inst.artifacts) if (a.state === 'approved' || a.state === 'draft') a.state = 'superseded';
    state.locks = locksOf(state).filter((l) => !(l.demandId === demandId && l.phaseId === inst.phaseId));
  }
  const who = me(state);
  const last = x.inst.artifacts[x.inst.artifacts.length - 1];
  if (last && last.state === 'approved') { last.state = 'returned'; last.decision = { by: who.name, at: ctx.now(), note: text }; }
  x.inst.status = 'ready';
  delete x.inst.skippedReason;
  delete x.inst.run;
  if (x.inst.conversation) x.inst.conversation.status = 'open'; // RN-72: o PO pode complementar a conversa
  x.demand.status = 'active';
  x.demand.currentStageId = x.stage.id;
  addEvent(state, ctx, {
    type: 'phase.reopened', demandId, teams: true,
    text: `Devolução: ${x.demand.key} · ${x.def.name} devolvida por ${who.name}: "${text}". Volta ao estágio ${x.stage.name}${later.length ? `; ${later.length} fase(s) posteriores voltaram a bloqueadas` : ''}${runningLater.length ? ' (execuções em andamento canceladas)' : ''}. Para ${lc.roleLabel(state, x.def.executorRoleId)}.`,
  });
  return x;
}

// ---------- Conversa de discovery com o PO (RN-73, RN-74) ----------

function conv(x) {
  if (!x.def.conversation || !x.def.conversation.enabled) throw new ActionError('INVALID_TRANSITION', `${x.def.name} não é uma fase conversacional.`);
  if (!x.inst.conversation) x.inst.conversation = { status: 'open', messages: [] };
  return x.inst.conversation;
}
function openConv(state, demandId, phaseId) {
  const x = lc.phaseOf(state, demandId, phaseId);
  if (x.inst.status !== 'ready') throw new ActionError('INVALID_TRANSITION', 'A conversa só acontece com a fase pronta (antes de gerar o artefato).');
  const c = conv(x);
  if (c.status === 'complete') throw new ActionError('INVALID_TRANSITION', 'A conversa já foi concluída. Reabra para complementar.');
  return { x, c };
}
function msg(role, text, by, ctx) {
  const errs = {};
  const t = len(errs, 'text', text, 1, 4000, 'Mensagem');
  throwIf(errs);
  return { id: uid(), role, text: t, by, at: ctx.now() };
}

function discoveryAsk(state, demandId, phaseId, text, ctx) {
  const { c } = openConv(state, demandId, phaseId);
  c.messages.push(msg('agent', text, 'Agente de discovery', ctx));
  if (c.messages.length > 200) c.messages.splice(0, c.messages.length - 200);
  return c;
}

function discoveryAnswer(state, demandId, phaseId, text, ctx) {
  const { x, c } = openConv(state, demandId, phaseId);
  const who = me(state);
  c.messages.push(msg('po', text, who.name, ctx));
  if (c.messages.length > 200) c.messages.splice(0, c.messages.length - 200);
  if (c.messages.filter((m) => m.role === 'po').length === 1) {
    addEvent(state, ctx, { type: 'discovery.started', demandId, text: `${x.demand.key} · ${x.def.name}: conversa com o PO iniciada por ${who.name}.` });
  }
  return c;
}

/** Questionário (alternativa ao chat do Copilot): grava perguntas e respostas do roteiro de uma vez. */
function discoveryAnswers(state, demandId, phaseId, answers, ctx) {
  const { c } = openConv(state, demandId, phaseId);
  if (!Array.isArray(answers) || answers.length > 30) throw new ActionError('VALIDATION', 'Respostas inválidas.');
  const who = me(state);
  for (const a of answers) {
    if (!a || typeof a.answer !== 'string' || !a.answer.trim()) continue;
    c.messages.push(msg('agent', a.question, 'Roteiro', ctx));
    c.messages.push(msg('po', a.answer, who.name, ctx));
  }
  return c;
}

function minAnswers(def) { return Math.min(3, (def.conversation.questions || []).length || 3); }

function discoveryComplete(state, demandId, phaseId, ctx) {
  const { x, c } = openConv(state, demandId, phaseId);
  const n = c.messages.filter((m) => m.role === 'po').length;
  const min = minAnswers(x.def);
  if (n < min) throw new ActionError('VALIDATION', `O PO respondeu ${n} pergunta(s); são necessárias ao menos ${min} para concluir (RN-73).`);
  c.status = 'complete';
  c.completedAt = ctx.now();
  addEvent(state, ctx, { type: 'discovery.completed', demandId, text: `${x.demand.key} · ${x.def.name}: conversa com o PO concluída (${n} respostas). Já é possível gerar a história.` });
  return c;
}

function discoveryReopen(state, demandId, phaseId, ctx) {
  const x = lc.phaseOf(state, demandId, phaseId);
  if (x.inst.status !== 'ready') throw new ActionError('INVALID_TRANSITION', 'Só é possível reabrir a conversa com a fase pronta.');
  const c = conv(x);
  c.status = 'open';
  return c;
}

const transcript = lc.transcript;

module.exports = {
  LOCK_MS, activeLock, assertNotLockedByOther, lockArtifact, unlockArtifact, saveArtifactVersion, reopenPhase,
  discoveryAsk, discoveryAnswer, discoveryAnswers, discoveryComplete, discoveryReopen, transcript, minAnswers, me,
};
