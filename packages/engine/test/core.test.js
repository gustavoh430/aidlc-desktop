'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dispatch } = require('../src/core/actions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const { validateWorkflow } = require('../src/core/workflow');
const { previewMigration } = require('../src/core/migration');
const lc = require('../src/core/lifecycle');
const sim = require('../src/core/simulator');
const { buildView } = require('../src/core/viewmodel');

function run(state, action, payload) {
  const ctx = makeCtx({ listings: MARKETPLACE });
  const r = dispatch(state, action, payload, ctx);
  return { state: r.state, result: r.result, ctx };
}
function fails(state, action, payload, code) {
  assert.throws(() => run(state, action, payload), (e) => { assert.equal(e.code, code, e.message); return true; });
}
function ready() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample').state;
  s = run(s, 'setup.complete').state;
  return s;
}
function finishRun(s, demandId, phaseId) {
  const ctx = makeCtx({ listings: MARKETPLACE });
  lc.completeRun(s, demandId, phaseId, ctx);
  return s;
}
const inst = (s, key, pid) => s.demands.find((d) => d.key === key).phases.find((p) => p.phaseId === pid);
const dm = (s, key) => s.demands.find((d) => d.key === key);
/** Troca "quem é você" (Ana PO, Bruno TL, Carla Dev, Diego QA). */
const as = (s, memberId) => { s.workspace.currentMemberId = memberId; return s; };

test('RN-65: com a squad pendente, só onboarding passa', () => {
  const s = buildFixture();
  fails(s, 'demand.create', { title: 'abc', workflowId: 'wf-padrao' }, 'SETUP_REQUIRED');
  fails(s, 'workflow.create', { name: 'X' }, 'SETUP_REQUIRED');
  assert.equal(buildView(s, MARKETPLACE).state.demands.length, 0);
  run(s, 'ready');
});

test('RN-66/67: concluir exige TL e você', () => {
  let s = buildFixture();
  fails(s, 'setup.complete', {}, 'VALIDATION');
  s = run(s, 'setup.save', { step: 1, data: { name: 'Squad X', repo: 'org/repo', defaultWorkflowId: 'wf-padrao' } }).state;
  assert.equal(s.workspace.setupStep, 2);
  fails(s, 'setup.save', { step: 2, data: { members: [{ id: 'm1', name: 'Ana', roleId: 'role-po', git: 'ana', email: 'a@x.test' }], currentMemberId: 'm1' } }, 'VALIDATION');
  s = run(s, 'setup.save', { step: 2, data: { members: [{ id: 'm1', name: 'Ana', roleId: 'role-tl', git: 'ana', email: 'a@x.test' }], currentMemberId: 'm1' } }).state;
  s = run(s, 'setup.complete').state;
  assert.ok(s.workspace.setupCompletedAt);
});

test('RN-68: não remove o único TL nem você', () => {
  const s = ready();
  fails(s, 'member.remove', { id: 'mb-bruno' }, 'VALIDATION');
  run(s, 'member.remove', { id: 'mb-ana' });
  fails(s, 'settings.save', { ...s.workspace, name: '' }, 'VALIDATION');
});

test('Execução com progresso e revisão (RN-42, RN-56)', () => {
  let s = ready();
  const d = dm(s, 'PIX-123');
  const r = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-solution' });
  s = r.state;
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'running');
  assert.equal(r.ctx.effects[0].type, 'run.start');
  fails(as(s, 'mb-ana'), 'phase.approve', { demandId: d.id, phaseId: 'ph-solution' }, 'INVALID_TRANSITION');
  as(s, 'mb-bruno');
  const runObj = inst(s, 'PIX-123', 'ph-solution').run;
  const plan = sim.makePlan(runObj.steps.length, () => 0.5);
  assert.equal(plan.length, 3);
  sim.advance(runObj, plan, 3000 * 1.5);
  assert.equal(runObj.steps[1].progress, 100);
  assert.equal(runObj.steps[2].progress, 50);
  assert.equal(runObj.steps[0].progress, 50);
  assert.equal(sim.advance(runObj, plan, 9000), true);
  s = finishRun(s, d.id, 'ph-solution');
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'review');
  // rejeitar (aprovador: PO) e reexecutar (executor: TL)
  fails(s, 'phase.reject', { demandId: d.id, phaseId: 'ph-solution', note: 'Faltou ADR' }, 'FORBIDDEN');
  s = run(as(s, 'mb-ana'), 'phase.reject', { demandId: d.id, phaseId: 'ph-solution', note: 'Faltou ADR' }).state;
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'ready');
  fails(s, 'phase.run', { demandId: d.id, phaseId: 'ph-solution' }, 'FORBIDDEN');
  s = run(as(s, 'mb-bruno'), 'phase.run', { demandId: d.id, phaseId: 'ph-solution' }).state;
  s = finishRun(s, d.id, 'ph-solution');
  const r2 = run(as(s, 'mb-ana'), 'phase.approve', { demandId: d.id, phaseId: 'ph-solution' });
  s = r2.state;
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'approved');
  assert.equal(inst(s, 'PIX-123', 'ph-engineering').status, 'ready');
  assert.equal(inst(s, 'PIX-123', 'ph-solution').artifacts.length, 2);
  assert.ok(r2.ctx.notices.some((n) => n.type === 'handoff'));
});

test('Cancelar e interromper voltam a ready (RN-57)', () => {
  let s = ready();
  const d = dm(s, 'PIX-123');
  s = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-solution' }).state;
  s = run(s, 'phase.cancel', { demandId: d.id, phaseId: 'ph-solution' }).state;
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'ready');
  s = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-solution' }).state;
  assert.equal(lc.interruptRuns(s, makeCtx()), 1);
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'ready');
});

test('Estágio paralelo: rejeição isolada, pular opcional libera (RN-44..46)', () => {
  let s = ready();
  const d = dm(s, 'PIX-200');
  s = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-security' }).state;
  s = finishRun(s, d.id, 'ph-security');
  s = run(as(s, 'mb-ana'), 'phase.reject', { demandId: d.id, phaseId: 'ph-security', note: 'Incompleto' }).state;
  assert.equal(inst(s, 'PIX-200', 'ph-quality').status, 'review');
  s = run(as(s, 'mb-bruno'), 'phase.approve', { demandId: d.id, phaseId: 'ph-quality' }).state;
  assert.equal(inst(s, 'PIX-200', 'ph-delivery').status, 'locked');
  fails(s, 'phase.skip', { demandId: d.id, phaseId: 'ph-quality', reason: 'x' }, 'INVALID_TRANSITION');
  s = run(s, 'phase.skip', { demandId: d.id, phaseId: 'ph-security', reason: 'Sem mudança de superfície' }).state;
  assert.equal(inst(s, 'PIX-200', 'ph-delivery').status, 'ready');
  assert.equal(dm(s, 'PIX-200').currentStageId, 'st-delivery');
});

test('Demanda nova fixa na última versão (RN-40, RN-41)', () => {
  const r = run(ready(), 'demand.create', { title: 'Nova demanda', workflowId: 'wf-padrao' });
  const d = r.state.demands.find((x) => x.id === r.result.demandId);
  assert.equal(d.key, 'PIX-201');
  assert.equal(d.workflow.version, 4);
  assert.equal(d.phases.length, 9); // v3: Planejamento e Implementação (PR) no lugar de Engineering
  assert.equal(d.phases.filter((p) => p.status === 'ready').length, 1);
});

test('Migração PIX-123 v1→v2 (RN-51..53)', () => {
  let s = ready();
  const d = dm(s, 'PIX-123');
  const pv = previewMigration(s, d, 2);
  assert.deepEqual(pv.blocked, []);
  assert.ok(pv.result.find((r) => r.phaseId === 'ph-security').isNew);
  s = run(s, 'demand.migrate', { demandId: d.id, toVersion: 2 }).state;
  assert.equal(dm(s, 'PIX-123').workflow.version, 2);
  assert.equal(inst(s, 'PIX-123', 'ph-solution').status, 'ready');
  assert.equal(inst(s, 'PIX-123', 'ph-security').status, 'locked');
  assert.equal(dm(s, 'PIX-123').currentStageId, 'st-solution');
});

test('Workflow: validação, publicação com TL e diff (RN-12..35)', () => {
  let s = ready();
  s = run(s, 'draft.open', { workflowId: 'wf-hotfix' }).state;
  const w = s.workflows.find((x) => x.id === 'wf-hotfix');
  assert.equal(validateWorkflow(w.draft.stages, s.catalog, s.workspace).errors.length, 0);
  const stages = JSON.parse(JSON.stringify(w.draft.stages));
  stages[1].phases[0].skills.push({ id: 'sk-checklist-owasp', version: '1.0.0' }); // incompatível com implementation-planner
  stages[0].phases[0].inputs.push({ phaseId: stages[1].phases[0].id, required: true }); // entrada para frente
  s = run(s, 'draft.update', { workflowId: 'wf-hotfix', stages }).state;
  const v = validateWorkflow(s.workflows.find((x) => x.id === 'wf-hotfix').draft.stages, s.catalog, s.workspace);
  assert.ok(v.errors.some((e) => e.rule === 'RN-15'));
  assert.ok(v.errors.some((e) => e.rule === 'RN-16'));
  fails(s, 'draft.publish', { workflowId: 'wf-hotfix', changelog: 'teste', publisherId: 'mb-bruno' }, 'VALIDATION');
  stages[1].phases[0].skills.pop();
  stages[0].phases[0].inputs.pop();
  s = run(s, 'draft.update', { workflowId: 'wf-hotfix', stages }).state;
  fails(s, 'draft.publish', { workflowId: 'wf-hotfix', changelog: 'teste', publisherId: 'mb-ana' }, 'VALIDATION');
  const r = run(s, 'draft.publish', { workflowId: 'wf-hotfix', changelog: 'sem mudanças', publisherId: 'mb-bruno', acknowledgeWarnings: true });
  assert.equal(r.result.version, 2);
});

test('Catálogo e marketplace (RN-01..09)', () => {
  let s = ready();
  fails(s, 'marketplace.install', { listingId: 'mk-threat-modeler' }, 'CONFLICT');
  const r = run(s, 'marketplace.install', { listingId: 'mk-privacy-reviewer', recommendedSkillIds: ['mk-checklist-lgpd'] });
  s = r.state;
  assert.ok(s.catalog.skills.some((x) => x.key === 'checklist-lgpd' && x.origin === 'marketplace'));
  assert.ok(buildView(s, MARKETPLACE).updates['ag-threat-modeler']);
  s = run(s, 'marketplace.update', { kind: 'agent', id: 'ag-threat-modeler' }).state;
  assert.equal(s.catalog.agents.find((a) => a.id === 'ag-threat-modeler').version, '1.1.0');
  fails(s, 'item.remove', { kind: 'agent', id: 'ag-threat-modeler' }, 'IN_USE');
  s = run(s, 'skill.save', { key: 'checklist-pix', name: 'Checklist Pix', description: '', tags: ['privacy'] }).state;
  fails(s, 'skill.save', { key: 'checklist-pix', name: 'Outra', tags: ['privacy'] }, 'VALIDATION');
  // 0.10.0: itens de exemplo moram no repositório da squad e podem ser editados; marketplace continua somente leitura
  const edited = run(s, 'agent.save', { id: 'ag-qa-engineer', key: 'qa-engineer', name: 'QA', compatibleSkillTags: ['quality'], instructions: 'Definição da squad.' }).state;
  assert.equal(edited.catalog.agents.find((a) => a.id === 'ag-qa-engineer').instructions, 'Definição da squad.');
  assert.equal(edited.catalog.agents.find((a) => a.id === 'ag-qa-engineer').origin, 'builtin');
  fails(s, 'agent.save', { id: 'ag-threat-modeler', key: 'threat-modeler', name: 'TM', compatibleSkillTags: ['security'] }, 'VALIDATION');
  const dup = run(s, 'item.duplicateAsLocal', { kind: 'agent', id: 'ag-qa-engineer' });
  assert.equal(dup.state.catalog.agents.find((a) => a.id === dup.result.itemId).origin, 'local');
});

test('STALE e ações desconhecidas', () => {
  fails(ready(), 'nao.existe', {}, 'UNKNOWN_ACTION');
});

test('RN-70/73/74/76: devolver, conversa e travas (núcleo)', () => {
  const { dispatch } = require('../src/core/actions');
  const { makeCtx } = require('../src/core/util');
  const { buildFixture } = require('../src/core/fixture');
  const { validateWorkflow } = require('../src/core/workflow');
  let s = buildFixture();
  const run = (a, p) => { const ctx = makeCtx({ listings: [] }); const r = dispatch(s, a, p, ctx); s = r.state; return r; };
  const fail = (a, p) => { try { run(a, p); } catch (e) { return e.code; } return 'ok'; };
  run('setup.fillExample', {}); run('setup.complete', {});
  // PIX-123: discovery e inception aprovadas, solution pronta
  assert.equal(fail('phase.reopen', { demandId: 'dm-pix-123', phaseId: 'ph-discovery', reason: 'x' }), 'VALIDATION');
  assert.equal(fail('phase.reopen', { demandId: 'dm-pix-123', phaseId: 'ph-solution', reason: 'motivo ok' }), 'FORBIDDEN'); // aprovador de Solution é o PO
  s.workspace.currentMemberId = 'mb-ana';
  assert.equal(fail('phase.reopen', { demandId: 'dm-pix-123', phaseId: 'ph-solution', reason: 'motivo ok' }), 'INVALID_TRANSITION');
  s.workspace.currentMemberId = 'mb-bruno';
  run('phase.reopen', { demandId: 'dm-pix-123', phaseId: 'ph-inception', reason: 'PO pediu ajuste' });
  const d = s.demands.find((x) => x.id === 'dm-pix-123');
  assert.equal(d.phases.find((p) => p.phaseId === 'ph-inception').status, 'ready');
  assert.equal(d.phases.find((p) => p.phaseId === 'ph-solution').status, 'locked');
  assert.equal(d.phases.find((p) => p.phaseId === 'ph-discovery').status, 'approved');
  assert.equal(d.currentStageId, 'st-inception');
  // Devolver o discovery reabre a conversa e exige concluí-la antes de executar
  run('phase.reopen', { demandId: 'dm-pix-123', phaseId: 'ph-discovery', reason: 'Faltou limite por horário' });
  const disc = s.demands.find((x) => x.id === 'dm-pix-123').phases.find((p) => p.phaseId === 'ph-discovery');
  assert.equal(disc.artifacts[disc.artifacts.length - 1].state, 'returned');
  assert.equal(fail('phase.run', { demandId: 'dm-pix-123', phaseId: 'ph-discovery' }), 'FORBIDDEN'); // Bruno é TL; discovery é do PO
  s.workspace.currentMemberId = 'mb-ana';
  assert.equal(fail('phase.run', { demandId: 'dm-pix-123', phaseId: 'ph-discovery' }), 'INVALID_TRANSITION');
  run('discovery.answers', { demandId: 'dm-pix-123', phaseId: 'ph-discovery', answers: [{ question: 'Q1?', answer: 'A1' }, { question: 'Q2?', answer: 'A2' }] });
  assert.equal(fail('discovery.complete', { demandId: 'dm-pix-123', phaseId: 'ph-discovery' }), 'VALIDATION');
  run('discovery.answer', { demandId: 'dm-pix-123', phaseId: 'ph-discovery', text: 'A3' });
  run('discovery.complete', { demandId: 'dm-pix-123', phaseId: 'ph-discovery' });
  assert.equal(fail('phase.run', { demandId: 'dm-pix-123', phaseId: 'ph-discovery' }), 'ok');
  // Trava de outra pessoa bloqueia a decisão (PIX-200 quality em revisão)
  s.workspace.currentMemberId = 'mb-diego'; // QA executa Quality
  run('artifact.lock', { demandId: 'dm-pix-200', phaseId: 'ph-quality' });
  s.workspace.currentMemberId = 'mb-bruno'; // TL aprova Quality, mas a trava é do Diego
  assert.equal(fail('phase.approve', { demandId: 'dm-pix-200', phaseId: 'ph-quality' }), 'CONFLICT');
  s.locks[0].memberId = 'mb-ana'; s.locks[0].memberName = 'Ana';
  assert.equal(fail('phase.approve', { demandId: 'dm-pix-200', phaseId: 'ph-quality' }), 'CONFLICT');
  assert.equal(fail('artifact.unlock', { demandId: 'dm-pix-200', phaseId: 'ph-quality' }), 'CONFLICT');
  s.locks[0].expiresAt = new Date(Date.now() - 1000).toISOString(); // expirou
  assert.equal(fail('phase.approve', { demandId: 'dm-pix-200', phaseId: 'ph-quality' }), 'ok');
  // RN-74: roteiro vazio é erro de validação do workflow
  const wf = s.workflows.find((w) => w.id === 'wf-padrao');
  const stages = JSON.parse(JSON.stringify(wf.versions[wf.versions.length - 1].stages));
  stages[0].phases[0].conversation.questions = [];
  assert.ok(validateWorkflow(stages, s.catalog, s.workspace).errors.some((e) => e.rule === 'RN-74'));
});

test('RN-86..88: permissão por papel da fase', () => {
  const perm = require('../src/core/permissions');
  let s = ready(); // Bruno (TL)
  const d = dm(s, 'PIX-200'); // Quality (QA executa, TL aprova) em revisão; Security (TL executa, PO aprova) pronta
  // executar e editar: só o papel executor
  fails(s, 'artifact.lock', { demandId: d.id, phaseId: 'ph-quality' }, 'FORBIDDEN');
  run(as(s, 'mb-diego'), 'artifact.lock', { demandId: d.id, phaseId: 'ph-quality' });
  // aprovar e rejeitar: só o papel aprovador
  fails(as(s, 'mb-diego'), 'phase.approve', { demandId: d.id, phaseId: 'ph-quality' }, 'FORBIDDEN');
  fails(as(s, 'mb-carla'), 'phase.reject', { demandId: d.id, phaseId: 'ph-quality', note: 'xyz' }, 'FORBIDDEN');
  run(as(s, 'mb-bruno'), 'phase.approve', { demandId: d.id, phaseId: 'ph-quality' });
  // pular: executor ou aprovador
  fails(as(s, 'mb-carla'), 'phase.skip', { demandId: d.id, phaseId: 'ph-security', reason: 'Sem mudança' }, 'FORBIDDEN');
  run(as(s, 'mb-ana'), 'phase.skip', { demandId: d.id, phaseId: 'ph-security', reason: 'Sem mudança' });
  run(as(s, 'mb-bruno'), 'phase.skip', { demandId: d.id, phaseId: 'ph-security', reason: 'Sem mudança' });
  // devolver: aprovador da fase (Discovery: TL)
  fails(as(s, 'mb-ana'), 'phase.reopen', { demandId: d.id, phaseId: 'ph-discovery', reason: 'Ajuste' }, 'FORBIDDEN');
  run(as(s, 'mb-bruno'), 'phase.reopen', { demandId: d.id, phaseId: 'ph-discovery', reason: 'Ajuste' });
  // papel sem ninguém na squad: qualquer membro pode
  s = as(ready(), 'mb-carla');
  s.workspace.members = s.workspace.members.filter((m) => m.roleId !== 'role-qa');
  const c = perm.check(s, perm.findDef(s, d.id, 'ph-quality'), 'execute');
  assert.equal(c.ok, true);
  assert.ok(c.unstaffed);
  run(s, 'artifact.lock', { demandId: d.id, phaseId: 'ph-quality' });
  // a tela recebe o motivo
  const v = buildView(as(ready(), 'mb-carla'), MARKETPLACE).permissions[d.id]['ph-quality'];
  assert.equal(v.approve.ok, false);
  assert.match(v.approve.reason, /Fase do TL/);
});
