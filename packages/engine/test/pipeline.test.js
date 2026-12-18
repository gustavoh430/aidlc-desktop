'use strict';
// Pipeline real das fases (agente + skills no modelo) e instruções de agentes/skills, com um modelo falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/engine');
const { dispatch } = require('../src/core/actions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const pipeline = require('../src/pipeline');
const { instructionsOf } = require('../src/core/instructions');

function run(state, action, payload) { return dispatch(state, action, payload, makeCtx({ listings: MARKETPLACE })).state; }
function ready() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample');
  s = run(s, 'setup.complete');
  s.workspace.currentMemberId = 'mb-bruno';
  return s;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Modelo falso: devolve o artefato em pedaços e registra os prompts recebidos. */
function fakeLlm(opts) {
  const o = opts || {};
  const calls = [];
  return {
    calls,
    pickModel: async (family) => (o.noModel ? null : { name: family || 'modelo-falso' }),
    stream: async (model, messages, onChars) => {
      calls.push(messages);
      if (o.failAt === calls.length) throw new Error('o Copilot recusou o pedido');
      const out = `# Solution Design · PIX-123\n\npasso ${calls.length}\n`;
      for (let i = 1; i <= out.length; i += 10) onChars(i);
      await sleep(300); // mais lento que o relógio de progresso (250 ms)
      return o.fence ? `\`\`\`markdown\n${out}\n\`\`\`` : out;
    },
  };
}

function makeEngine(state, llm) {
  let stored = state;
  const progress = [];
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); },
    onState: () => {}, onProgress: (m) => progress.push(m), onNotices: () => {}, onEffect: () => {},
    pipeline: (st, d, p, hooks) => pipeline.runPhase(llm, st, d, p, hooks),
  });
  e.progress = progress;
  return e;
}
async function waitPhase(e, demandId, phaseId, status) {
  for (let i = 0; i < 80; i++) {
    const inst = e.state.demands.find((d) => d.id === demandId).phases.find((p) => p.phaseId === phaseId);
    if (inst.status === status) return inst;
    await sleep(50);
  }
  throw new Error(`fase não chegou a ${status}`);
}

test('instruções: sem o limite de 300 caracteres e com prompt próprio', () => {
  let s = ready();
  const long = 'Regra. '.repeat(3000); // 21.000 caracteres
  s = run(s, 'agent.save', { key: 'agente-pix', name: 'Agente Pix', description: 'd'.repeat(1500), instructions: long, compatibleSkillTags: ['security'], model: 'gpt-4.1' });
  const a = s.catalog.agents.find((x) => x.key === 'agente-pix');
  assert.equal(a.instructions, long.trim());
  assert.equal(a.model, 'gpt-4.1');
  assert.equal(a.description.length, 1500);
  assert.throws(() => run(s, 'agent.save', { key: 'outro', name: 'Outro', instructions: 'x'.repeat(100001), compatibleSkillTags: ['security'] }), (e) => !!e.fields.instructions);
  assert.throws(() => run(s, 'agent.save', { key: 'outro', name: 'Outro', model: 'gpt 4 com espaço', compatibleSkillTags: ['security'] }), (e) => !!e.fields.model);
  // itens de exemplo têm instruções reais; a cópia local as leva para edição
  const sa = s.catalog.agents.find((x) => x.key === 'solution-architect');
  assert.ok(instructionsOf('agent', sa).length > 200);
  s = run(s, 'item.duplicateAsLocal', { kind: 'agent', id: sa.id });
  assert.equal(s.catalog.agents.find((x) => x.key === 'solution-architect-local').instructions, instructionsOf('agent', sa));
});

test('pipeline: agente e depois cada skill, em ordem, com rascunho encadeado', () => {
  const s = ready();
  const x = lc.phaseOf(s, 'dm-pix-123', 'ph-solution');
  const { steps } = pipeline.buildSteps(s, x);
  assert.equal(steps.length, 1 + x.def.skills.length);
  assert.equal(steps[0].kind, 'agent');
  const m0 = steps[0].messages('');
  assert.match(m0[0], /Solution Architect/);
  assert.match(m0[0], /arquiteto de soluções/); // instruções reais, não só a descrição
  assert.match(m0[1], /PIX-123/);
  const m1 = steps[1].messages('RASCUNHO-ANTERIOR');
  assert.match(m1[1], /RASCUNHO-ANTERIOR/);
  assert.match(m1[1], /Skill a aplicar agora/);
});

test('engine: execução real gera o artefato com o modelo e registra os passos', async (t) => {
  const llm = fakeLlm({ fence: true });
  const e = makeEngine(ready(), llm);
  t.after(() => e.dispose());
  await e.init();
  const r = await e.handle({ requestId: 't', action: 'phase.run', payload: { demandId: 'dm-pix-123', phaseId: 'ph-solution' }, stateRevision: e.revision });
  assert.ok(r.ok, r.error && r.error.message);
  const inst = await waitPhase(e, 'dm-pix-123', 'ph-solution', 'review');
  const art = inst.artifacts[inst.artifacts.length - 1];
  const nSteps = 1 + lc.phaseOf(e.state, 'dm-pix-123', 'ph-solution').def.skills.length;
  // o modelo falso não escreve as seções do tipo: as skills donas de seção não acham onde mesclar e há 1 rodada de correção
  assert.equal(llm.calls.length, nSteps + 1);
  assert.ok(!art.content.includes('```'), 'sem a cerca ```markdown');
  assert.equal(art.provenance.validation.typeKey, 'solution-design');
  assert.equal(art.provenance.validation.ok, false);
  assert.equal(art.provenance.simulated, false);
  assert.equal(art.provenance.model, 'copilot');
  assert.equal(art.provenance.modelName, 'modelo-falso');
  assert.equal(art.provenance.pipeline.length, nSteps + 1);
  assert.ok(e.progress.some((m) => m.run.steps[0].status === 'done' && m.run.progress < 100), 'progresso por passo');
});

test('engine: falha do modelo deixa a fase "Falhou" (0.11.0), sem artefato, com o motivo no histórico e na fase', async (t) => {
  const e = makeEngine(ready(), fakeLlm({ failAt: 2 }));
  t.after(() => e.dispose());
  await e.init();
  await e.handle({ requestId: 't', action: 'phase.run', payload: { demandId: 'dm-pix-123', phaseId: 'ph-solution' }, stateRevision: e.revision });
  const inst = await waitPhase(e, 'dm-pix-123', 'ph-solution', 'failed');
  assert.equal(inst.artifacts.filter((a) => a.state === 'draft').length, 0);
  assert.match(inst.failure.reason, /recusou/);
  assert.equal(inst.failure.cause, 'execucao');
  assert.equal(inst.toFix.length, 1, 'a próxima execução recebe o relatório');
  assert.ok(e.state.events.some((ev) => ev.type === 'phase.failed' && /recusou/.test(ev.text)));
});

test('engine: sem modelo disponível, explica o motivo', async (t) => {
  const e = makeEngine(ready(), fakeLlm({ noModel: true }));
  t.after(() => e.dispose());
  await e.init();
  await e.handle({ requestId: 't', action: 'phase.run', payload: { demandId: 'dm-pix-123', phaseId: 'ph-solution' }, stateRevision: e.revision });
  await waitPhase(e, 'dm-pix-123', 'ph-solution', 'failed');
  assert.ok(e.state.events.some((ev) => ev.type === 'phase.failed' && /nenhum modelo do Copilot/.test(ev.text)));
});

// ------------------------------------------------------------------ tipos de artefato (2.9)
const A = require('../src/core/artifacts');
const { validateWorkflow } = require('../src/core/workflow');

test('seções: lê, mescla na ordem do tipo e valida as obrigatórias', () => {
  const type = A.BUILTIN.find((t) => t.key === 'solution-design');
  const draft = '# SD · PIX-1\n\n## Visão geral\n\nResumo da solução proposta aqui.\n\n## Riscos\n\nRisco antigo.\n\n```\n## isto é código\n```\n';
  const merged = A.mergeSections(draft, '## Riscos\n\nRisco novo, com mitigação definida.\n\n## Arquitetura\n\nComponentes A e B conversando por fila.', type);
  const doc = A.parse(merged);
  assert.deepEqual(doc.sections.map((x) => x.key), ['visao-geral', 'arquitetura', 'riscos']); // arquitetura entrou na ordem do tipo
  assert.match(doc.sections[2].body, /Risco novo/);
  assert.ok(!doc.sections.some((x) => x.title.includes('isto é código')), 'título dentro de bloco de código não é seção');
  const v = A.validate(merged, type);
  assert.equal(v.ok, false);
  assert.deepEqual(v.missing, ['Decisões (ADR)', 'Requisitos não funcionais', 'Riscos'].filter((t) => t !== 'Riscos'));
});

test('tipos: fase usa o tipo pela chave, skill sabe as próprias seções, catálogo cria e protege', () => {
  let s = ready();
  const x = lc.phaseOf(s, 'dm-pix-123', 'ph-solution');
  assert.equal(A.typeForPhase(s.catalog, x.def).key, 'solution-design');
  const adr = s.catalog.skills.find((k) => k.key === 'registrar-adr');
  assert.deepEqual(A.skillSectionsFor(adr, A.typeForPhase(s.catalog, x.def)).map((t) => t.key), ['decisoes-adr']);
  s = run(s, 'artifactType.save', { key: 'contrato-de-api', name: 'Contrato de API', sections: [{ title: 'Endpoints', required: true }, { title: 'Erros' }] });
  const t = s.catalog.artifactTypes.find((y) => y.key === 'contrato-de-api');
  assert.equal(t.origin, 'local');
  assert.deepEqual(t.sections.map((y) => y.key), ['endpoints', 'erros']);
  assert.throws(() => run(s, 'artifactType.save', { key: 'vazio', name: 'Vazio', sections: [] }), (e) => !!e.fields.sections);
  assert.throws(() => run(s, 'artifactType.save', { id: 'at-solution-design', key: 'solution-design', name: 'X', sections: [{ title: 'A' }] }), /somente leitura/);
  assert.throws(() => run(s, 'item.remove', { kind: 'artifactType', id: 'at-solution-design' }), (e) => e.code === 'IN_USE');
  s = run(s, 'item.duplicateAsLocal', { kind: 'artifactType', id: 'at-solution-design' });
  assert.ok(s.catalog.artifactTypes.some((y) => y.key === 'solution-design-local' && y.origin === 'local'));
  // skill local com seções
  s = run(s, 'skill.save', { key: 'listar-endpoints', name: 'Listar endpoints', tags: ['architecture'], sections: ['contrato-de-api/endpoints'] });
  assert.deepEqual(s.catalog.skills.find((k) => k.key === 'listar-endpoints').sections, ['contrato-de-api/endpoints']);
  assert.throws(() => run(s, 'skill.save', { key: 'ruim', name: 'Ruim', tags: ['architecture'], sections: ['sem barra'] }), (e) => !!e.fields.sections);
});

test('workflow: tipo inexistente é erro (RN-100); "-" desliga o tipo', () => {
  const s = ready();
  const stages = JSON.parse(JSON.stringify(s.workflows[0].versions[1].stages));
  stages[0].phases[0].artifact.typeKey = 'nao-existe';
  const v = validateWorkflow(stages, s.catalog, s.workspace);
  assert.ok(v.errors.some((e) => e.rule === 'RN-100'));
  stages[0].phases[0].artifact.typeKey = '-';
  assert.equal(A.typeForPhase(s.catalog, stages[0].phases[0]), null);
});

test('pipeline com tipo: skills reescrevem só as próprias seções e o contrato fecha sem correção', async () => {
  const s = ready();
  const type = A.BUILTIN.find((t) => t.key === 'solution-design');
  const full = `# Solution Design · PIX-123\n\n${type.sections.map((t) => `## ${t.title}\n\nTexto do agente para ${t.title}, suficiente.`).join('\n\n')}`;
  const calls = [];
  const llm = {
    pickModel: async () => ({ name: 'falso' }),
    stream: async (model, messages) => {
      calls.push(messages[1]);
      if (calls.length === 1) return full;
      const tail = messages[1].split('# O que devolver')[1] || '';
      const mine = [...tail.matchAll(/^- "## (.+?)"/gm)].map((m) => m[1]);
      assert.ok(mine.length > 0 && mine.length < type.sections.length, 'a skill recebe só as próprias seções');
      return mine.map((t) => `## ${t}\n\nReescrito pela skill ${calls.length}.`).join('\n\n');
    },
  };
  const hooks = { onStep: () => {}, isCanceled: () => false };
  const r = await pipeline.runPhase(llm, s, 'dm-pix-123', 'ph-solution', hooks);
  assert.equal(calls.length, 4); // agente + 3 skills, sem correção
  const doc = A.parse(r.content);
  assert.match(doc.sections.find((x) => x.key === 'visao-geral').body, /Texto do agente/); // nenhuma skill é dona
  assert.match(doc.sections.find((x) => x.key === 'decisoes-adr').body, /Reescrito pela skill 3/); // registrar-adr é a 2ª skill
  assert.match(doc.sections.find((x) => x.key === 'riscos').body, /Reescrito pela skill 4/);
  assert.equal(r.validation.ok, true);
});

test('modo simulado com tipo: o esqueleto segue as seções', () => {
  let s = ready();
  s = run(s, 'phase.run', { demandId: 'dm-pix-123', phaseId: 'ph-solution' });
  const art = lc.completeRun(s, 'dm-pix-123', 'ph-solution', makeCtx({ listings: MARKETPLACE }), null);
  assert.match(art.content, /## Decisões \(ADR\)/);
});
