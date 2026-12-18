'use strict';
const { ActionError, addEvent } = require('./util');
const { flatten, getWorkflow, diffStages } = require('./workflow');
const { findDemand, DONE } = require('./lifecycle');

/** Pré-visualização da migração (RN-51..53). Pura: não altera o estado. */
function previewMigration(state, demand, toVersion) {
  const wf = getWorkflow(state, demand.workflow.id);
  const from = wf.versions.find((v) => v.number === demand.workflow.version);
  const to = wf.versions.find((v) => v.number === toVersion);
  if (!from || !to) throw new ActionError('NOT_FOUND', 'Versão não encontrada.');
  if (to.number <= from.number) throw new ActionError('VALIDATION', 'Só é possível migrar para uma versão mais nova.');
  const src = new Map(demand.phases.map((p) => [p.phaseId, p]));
  const srcDefs = new Map(flatten(from.stages).map((f) => [f.def.id, f]));
  const dst = flatten(to.stages);
  const dstById = new Map(dst.map((f) => [f.def.id, f]));
  const blocked = [];

  // (a) fases concluídas, em revisão ou executando precisam existir no destino
  for (const p of demand.phases) {
    if ((DONE(p.status) || p.status === 'review' || p.status === 'running') && !dstById.has(p.phaseId)) {
      blocked.push(`${srcDefs.get(p.phaseId).def.name} já foi iniciada/concluída e não existe na v${to.number}.`);
    }
  }
  if (demand.phases.some((p) => p.status === 'running')) blocked.push('Há uma execução em andamento; aguarde ou cancele antes de migrar.');

  const statusIn = (id) => (src.get(id) ? src.get(id).status : 'new');
  const firstOpen = dst.reduce((m, f) => (!DONE(statusIn(f.def.id)) ? Math.min(m, f.stageIndex) : m), Infinity);
  // (b) nada concluído ou em revisão depois do primeiro estágio em aberto
  for (const f of dst) {
    const st = statusIn(f.def.id);
    if ((DONE(st) || st === 'review') && f.stageIndex > firstOpen) {
      blocked.push(`${f.def.name} ficaria concluída num estágio posterior a fases ainda não feitas.`);
    }
  }
  // (c) fases concluídas não podem passar a exigir entrada obrigatória não aprovada
  for (const f of dst) {
    if (!DONE(statusIn(f.def.id))) continue;
    for (const i of f.def.inputs) {
      if (i.required && statusIn(i.phaseId) !== 'approved') {
        const nm = (dstById.get(i.phaseId) || { def: { name: 'fase' } }).def.name;
        blocked.push(`${f.def.name} passaria a exigir ${nm}, que não está aprovada.`);
      }
    }
  }

  const changes = diffStages(from.stages, to.stages, state.catalog);
  const currentStage = Number.isFinite(firstOpen) ? to.stages[firstOpen] : null;
  const result = dst.map((f) => {
    const old = src.get(f.def.id);
    let status = old ? old.status : 'new';
    if (!DONE(status) && status !== 'review') status = currentStage && f.stageIndex === firstOpen ? 'ready' : 'locked';
    return { stageId: f.stage.id, stageName: f.stage.name, phaseId: f.def.id, name: f.def.name, status, isNew: !old, optional: f.def.optional };
  });
  const removed = demand.phases.filter((p) => !dstById.has(p.phaseId)).map((p) => srcDefs.get(p.phaseId).def.name);
  return {
    fromVersion: from.number, toVersion: to.number, blocked: [...new Set(blocked)], changes, result, removed,
    currentStageName: currentStage ? currentStage.name : null,
    stages: to.stages.map((st) => ({ id: st.id, name: st.name })),
  };
}

function migrate(state, demandId, toVersion, ctx) {
  const demand = findDemand(state, demandId);
  if (demand.status === 'done') throw new ActionError('INVALID_TRANSITION', 'Demanda concluída não pode ser migrada.');
  const pv = previewMigration(state, demand, toVersion);
  if (pv.blocked.length) throw new ActionError('VALIDATION', `Migração bloqueada: ${pv.blocked[0]}`);
  const old = new Map(demand.phases.map((p) => [p.phaseId, p]));
  demand.phases = pv.result.map((r) => {
    const prev = old.get(r.phaseId);
    const inst = prev ? { ...prev } : { phaseId: r.phaseId, status: 'locked', artifacts: [] };
    inst.status = r.status === 'new' ? 'locked' : r.status;
    if (inst.status === 'ready' || inst.status === 'locked') delete inst.run;
    return inst;
  });
  const wf = getWorkflow(state, demand.workflow.id);
  const to = wf.versions.find((v) => v.number === toVersion);
  const firstOpenStage = to.stages.find((st) => st.phases.some((p) => !DONE(demand.phases.find((i) => i.phaseId === p.id).status)));
  demand.currentStageId = firstOpenStage ? firstOpenStage.id : null;
  demand.workflow.version = toVersion;
  const added = pv.result.filter((r) => r.isNew).map((r) => r.name);
  addEvent(state, ctx, {
    type: 'demand.migrated', demandId,
    text: `${demand.key} migrada de v${pv.fromVersion} para v${toVersion}.${added.length ? ` Fases novas: ${added.join(', ')}.` : ''}`,
  });
  return demand;
}

module.exports = { previewMigration, migrate };
