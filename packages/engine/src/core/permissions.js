'use strict';
// Permissão por papel (RN-86..91, planejamento 2.6, seção 5.8). Quem executa, edita e conversa é o papel executor da fase;
// quem aprova, rejeita e devolve é o papel aprovador; pular vale para os dois.
// Se ninguém da squad tem o papel exigido, qualquer membro pode agir (evita fase sem dono).
// A trava de edição (RN-75..77) continua valendo por cima disto.
const { ActionError } = require('./util');

/** Ação do protocolo → tipo de permissão. */
const ACTION_KIND = {
  'phase.run': 'execute',
  'phase.deliver': 'execute',
  'phase.cancel': 'execute',
  'artifact.lock': 'execute',
  'artifact.saveVersion': 'execute',
  'discovery.ask': 'execute',
  'discovery.answer': 'execute',
  'discovery.answers': 'execute',
  'discovery.complete': 'execute',
  'discovery.reopen': 'execute',
  'phase.approve': 'approve',
  'phase.reject': 'approve',
  'phase.reopen': 'approve',
  'pr.retry': 'approve',
  'phase.skip': 'skip',
};

const RULE = { execute: 'RN-86', approve: 'RN-87', skip: 'RN-88' };
const VERB = { execute: 'executar e editar', approve: 'aprovar, rejeitar e devolver', skip: 'pular' };

function currentMember(state) {
  return state.workspace.members.find((m) => m.id === state.workspace.currentMemberId) || null;
}
const roleOf = (state, id) => state.workspace.roles.find((r) => r.id === id) || null;
const keyOf = (state, id) => (roleOf(state, id) || { key: '?' }).key;
const staffed = (state, roleId) => state.workspace.members.some((m) => m.roleId === roleId);

function findDef(state, demandId, phaseId) {
  const d = state.demands.find((x) => x.id === demandId);
  if (!d) return null;
  const wf = state.workflows.find((w) => w.id === d.workflow.id);
  const v = wf && wf.versions.find((x) => x.number === d.workflow.version);
  if (!v) return null;
  for (const st of v.stages) for (const p of st.phases) if (p.id === phaseId) return p;
  return null;
}

/**
 * Pode o membro atual fazer `kind` na fase `def`?
 * Devolve { ok, reason, roles } — `reason` é a frase mostrada na UI quando não pode.
 */
function check(state, def, kind) {
  const roles = kind === 'execute' ? [def.executorRoleId]
    : kind === 'approve' ? [def.approverRoleId]
      : [def.executorRoleId, def.approverRoleId];
  const unique = [...new Set(roles)];
  const labels = unique.map((r) => keyOf(state, r)).join(' ou ');
  const me = currentMember(state);
  if (!me) return { ok: false, roles: unique, reason: 'Indique quem é você em Configurações.' };
  if (unique.includes(me.roleId)) return { ok: true, roles: unique, reason: '' };
  if (!unique.some((r) => staffed(state, r))) {
    return { ok: true, roles: unique, unstaffed: true, reason: `Ninguém da squad tem o papel ${labels}; qualquer membro pode ${VERB[kind]} esta fase.` };
  }
  return { ok: false, roles: unique, reason: `Fase do ${labels} para ${VERB[kind]} — você está como ${keyOf(state, me.roleId)} (${RULE[kind]}).` };
}

/** Lança FORBIDDEN se a ação exige papel e o membro atual não tem. */
function assertAction(state, action, payload) {
  const kind = ACTION_KIND[action];
  if (!kind) return;
  const def = payload && findDef(state, payload.demandId, payload.phaseId);
  if (!def) return; // a própria ação valida ids inexistentes
  const r = check(state, def, kind);
  if (!r.ok) throw new ActionError('FORBIDDEN', r.reason);
}

/** Resumo para a UI: o que o membro atual pode fazer em cada fase de cada demanda. */
function permissionsView(state) {
  const out = {};
  for (const d of state.demands) {
    const wf = state.workflows.find((w) => w.id === d.workflow.id);
    const v = wf && wf.versions.find((x) => x.number === d.workflow.version);
    if (!v) continue;
    out[d.id] = {};
    for (const st of v.stages) {
      for (const p of st.phases) {
        out[d.id][p.id] = { execute: check(state, p, 'execute'), approve: check(state, p, 'approve'), skip: check(state, p, 'skip') };
      }
    }
  }
  return out;
}

module.exports = { ACTION_KIND, check, assertAction, permissionsView, findDef };
