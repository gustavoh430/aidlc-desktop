'use strict';
// Despachante puro: (estado, ação) → novo estado + efeitos. Sem vscode e sem DOM.
const { ActionError, clone, isStr, addEvent } = require('./util');
const catalog = require('./catalog');
const wf = require('./workflow');
const lc = require('./lifecycle');
const mg = require('./migration');
const ws = require('./workspace');
const { buildFixture } = require('./fixture');
const co = require('./collab');
const perm = require('./permissions');
const artifacts = require('./artifacts');

const OPEN_WHEN_PENDING = new Set(['ready', 'setup.save', 'setup.fillExample', 'setup.complete', 'reset']);
/** Ações que não vão para o Git: rascunhos são locais, leituras não mudam nada (RN-80). */
/** Antes de conectar o repositório, só configuração da squad pode mudar localmente (vai junto no primeiro commit). */
const BEFORE_REPO = new Set(['settings.save', 'member.save', 'member.remove', 'role.save', 'role.remove', 'setup.complete']);
const LOCAL_ONLY = new Set(['ready', 'setup.save', 'setup.fillExample', 'reset', 'draft.open', 'draft.example', 'draft.update', 'draft.discard', 'draft.validate',
  'marketplace.search', 'artifact.open', 'teams.test']);

const P = (payload, key) => {
  const v = payload && payload[key];
  if (!isStr(v) || v.length > 200) throw new ActionError('VALIDATION', `Campo ${key} inválido.`);
  return v;
};
const kindOf = (payload) => {
  const k = payload && payload.kind;
  if (k !== 'agent' && k !== 'skill' && k !== 'artifactType') throw new ActionError('VALIDATION', 'Tipo de item inválido.');
  return k;
};

const HANDLERS = {
  ready: () => ({ readOnly: true }),

  'setup.save': (s, p, c) => { ws.setupSave(s, p && p.step, p && p.data, c); return {}; },
  'setup.fillExample': (s) => { ws.setupFillExample(s); return {}; },
  'setup.complete': (s, p, c) => { ws.setupComplete(s, c); return {}; },
  reset: () => ({ replace: buildFixture() }),

  'demand.create': (s, p, c) => ({ demandId: lc.createDemand(s, p, c).id }),
  'demand.migrate': (s, p, c) => { mg.migrate(s, P(p, 'demandId'), Number(p.toVersion), c); return {}; },
  'demand.cancel': (s, p, c) => { const d = lc.cancelDemand(s, p, c); c.effects.push({ type: 'demand.removed', demandId: d.id, demandKey: d.key }); return { demandKey: d.key }; },

  'phase.run': (s, p, c) => { lc.startRun(s, P(p, 'demandId'), P(p, 'phaseId'), c, { resume: !!(p && p.resume), note: p && typeof p.note === 'string' ? p.note : '' }); return {}; },
  'phase.deliver': (s, p, c) => {
    co.assertNotLockedByOther(s, P(p, 'demandId'), P(p, 'phaseId'), c);
    return { version: lc.deliverExternal(s, p.demandId, p.phaseId, { content: p.content, source: p.source }, c).version };
  },
  'phase.cancel': (s, p, c) => { lc.cancelRun(s, P(p, 'demandId'), P(p, 'phaseId'), c); return {}; },
  'phase.approve': (s, p, c) => { co.assertNotLockedByOther(s, P(p, 'demandId'), P(p, 'phaseId'), c); lc.approve(s, p.demandId, p.phaseId, c); return {}; },
  'phase.reject': (s, p, c) => { co.assertNotLockedByOther(s, P(p, 'demandId'), P(p, 'phaseId'), c); lc.reject(s, p.demandId, p.phaseId, p.note, c); return {}; },
  'phase.reopen': (s, p, c) => { co.reopenPhase(s, P(p, 'demandId'), P(p, 'phaseId'), p.reason, c); return {}; },

  'artifact.lock': (s, p, c) => ({ lock: co.lockArtifact(s, P(p, 'demandId'), P(p, 'phaseId'), c) }),
  'artifact.unlock': (s, p, c) => { co.unlockArtifact(s, P(p, 'demandId'), P(p, 'phaseId'), c); return {}; },
  'artifact.saveVersion': (s, p, c) => ({ version: co.saveArtifactVersion(s, P(p, 'demandId'), P(p, 'phaseId'), p, c).version }),

  'discovery.ask': (s, p, c) => { co.discoveryAsk(s, P(p, 'demandId'), P(p, 'phaseId'), p.text, c); return {}; },
  'discovery.answer': (s, p, c) => { co.discoveryAnswer(s, P(p, 'demandId'), P(p, 'phaseId'), p.text, c); return {}; },
  'discovery.answers': (s, p, c) => { co.discoveryAnswers(s, P(p, 'demandId'), P(p, 'phaseId'), p.answers, c); return {}; },
  'discovery.complete': (s, p, c) => { co.discoveryComplete(s, P(p, 'demandId'), P(p, 'phaseId'), c); return {}; },
  'discovery.reopen': (s, p, c) => { co.discoveryReopen(s, P(p, 'demandId'), P(p, 'phaseId'), c); return {}; },
  'pr.retry': (s, p, c) => { lc.retryPullRequest(s, P(p, 'demandId'), P(p, 'phaseId'), c); return {}; },
  'phase.skip': (s, p, c) => { lc.skip(s, P(p, 'demandId'), P(p, 'phaseId'), p.reason, c); return {}; },

  'artifact.open': (s, p, c) => {
    const { demand, artifact } = lc.findArtifact(s, P(p, 'demandId'), P(p, 'artifactId'));
    const inst = demand.phases.find((i) => i.artifacts.some((a) => a.id === artifact.id));
    const isLatest = inst.artifacts[inst.artifacts.length - 1].id === artifact.id;
    c.effects.push({ type: 'doc.open', content: artifact.content, title: `${demand.key}-${artifact.fileName}`, demandKey: demand.key, fileName: artifact.fileName, isLatest, demandId: demand.id, phaseId: inst.phaseId });
    return { readOnly: true };
  },

  'workflow.create': (s, p, c) => ({ workflowId: wf.createWorkflow(s, p || {}, c).id }),
  'workflow.duplicate': (s, p, c) => {
    const src = wf.getWorkflow(s, P(p, 'workflowId'));
    return { workflowId: wf.createWorkflow(s, { name: p.name || `${src.name} (derivado)`, description: `Derivado de ${src.name}.`, templateWorkflowId: src.id }, c).id };
  },
  'workflow.archive': (s, p, c) => { wf.toggleArchive(s, P(p, 'workflowId'), p.publisherId, c); return {}; },
  'draft.open': (s, p, c) => { wf.openDraft(s, P(p, 'workflowId'), c); return {}; },
  'draft.example': (s, p, c) => { wf.openExampleDraft(s, P(p, 'workflowId'), c); return {}; },
  'draft.update': (s, p, c) => { wf.updateDraft(s, P(p, 'workflowId'), p.stages, c); return { silent: true }; },
  'draft.discard': (s, p, c) => { wf.discardDraft(s, P(p, 'workflowId'), c); return {}; },
  'draft.validate': (s, p) => {
    const w = wf.getWorkflow(s, P(p, 'workflowId'));
    if (!w.draft) throw new ActionError('INVALID_TRANSITION', 'Não há rascunho.');
    return { readOnly: true, validation: wf.validateWorkflow(w.draft.stages, s.catalog, s.workspace) };
  },
  'draft.publish': (s, p, c) => ({ version: wf.publishDraft(s, P(p, 'workflowId'), p || {}, c).number }),

  'agent.save': (s, p, c) => ({ itemId: catalog.saveItem(s, 'agent', p, c).id }),
  'skill.save': (s, p, c) => ({ itemId: catalog.saveItem(s, 'skill', p, c).id }),
  'artifactType.save': (s, p, c) => ({ itemId: artifacts.saveArtifactType(s, p, c).id }),
  'item.deprecate': (s, p, c) => { catalog.toggleDeprecated(s, kindOf(p), P(p, 'id'), c); return {}; },
  'item.remove': (s, p, c) => { catalog.removeItem(s, kindOf(p), P(p, 'id'), c); return {}; },
  'item.duplicateAsLocal': (s, p, c) => ({ itemId: catalog.duplicateAsLocal(s, kindOf(p), P(p, 'id'), c).id }),
  'marketplace.search': (s, p, c) => ({ readOnly: true, results: catalog.searchMarketplace(c.listings, p || {}).map((l) => l.id) }),
  'marketplace.install': (s, p, c) => {
    const r = catalog.install(s, P(p, 'listingId'), Array.isArray(p.recommendedSkillIds) ? p.recommendedSkillIds : [], c);
    return { itemId: r.added[0].id, added: r.added.map((a) => a.name), skipped: r.skipped };
  },
  'marketplace.update': (s, p, c) => { catalog.updateItem(s, kindOf(p), P(p, 'id'), c); return {}; },

  'settings.save': (s, p, c) => { ws.settingsSave(s, p, c); return {}; },
  'member.save': (s, p, c) => { ws.memberSave(s, p, c); return {}; },
  'member.remove': (s, p, c) => { ws.memberRemove(s, P(p, 'id'), c); return {}; },
  'role.save': (s, p, c) => { ws.roleSave(s, p, c); return {}; },
  'role.remove': (s, p, c) => { ws.roleRemove(s, P(p, 'id'), c); return {}; },
  'teams.test': (s, p, c) => {
    addEvent(s, c, { type: 'teams.test', teams: true, text: `Mensagem de teste para o canal "${s.workspace.channel || 'sem canal'}" (simulada).` });
    return {};
  },
};

/**
 * Aplica uma ação. Nunca altera `state` diretamente: trabalha numa cópia e devolve a cópia.
 * Lança ActionError com code do protocolo (seção 6).
 */
function dispatch(state, action, payload, ctx) {
  const handler = Object.prototype.hasOwnProperty.call(HANDLERS, action) ? HANDLERS[action] : null;
  if (!handler) throw new ActionError('UNKNOWN_ACTION', `Ação desconhecida: ${action}.`);
  if (!state.workspace.setupCompletedAt && !OPEN_WHEN_PENDING.has(action)) {
    throw new ActionError('SETUP_REQUIRED', 'Cadastre a squad para liberar esta funcionalidade (RN-65).');
  }
  perm.assertAction(state, action, payload); // RN-86..88: papel executor / aprovador da fase
  const next = clone(state);
  if (!Array.isArray(next.locks)) next.locks = [];
  const result = handler(next, payload || {}, ctx) || {};
  if (result.replace) return { state: result.replace, result: {}, changed: true };
  return { state: next, result, changed: !result.readOnly };
}

module.exports = { dispatch, OPEN_WHEN_PENDING, LOCAL_ONLY, BEFORE_REPO, ACTIONS: Object.keys(HANDLERS) };
