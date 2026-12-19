'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dispatch, ACTIONS } = require('../src/core/actions');
const { ACTION_KIND } = require('../src/core/permissions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const caps = require('../src/core/capabilities');
const { turnsFor } = require('../src/core/turns');

function run(state, action, payload, ctx) {
  const c = ctx || makeCtx({ listings: MARKETPLACE });
  const r = dispatch(state, action, payload, c);
  return { state: r.state, result: r.result, ctx: c };
}
function fails(state, action, payload, code, re) {
  assert.throws(() => run(state, action, payload), (e) => { assert.equal(e.code, code, e.message); if (re) assert.match(e.message, re); return true; });
}
/** Squad de exemplo pronta; Bruno (TL) é "você". */
function ready() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample').state;
  s = run(s, 'setup.complete').state;
  return s;
}
const as = (s, id) => { s.workspace.currentMemberId = id; return s; };
const dm = (s, key) => s.demands.find((d) => d.key === key);
const inst = (s, key, pid) => dm(s, key).phases.find((p) => p.phaseId === pid);
const KEY = 'dm-pix-123';
const SOL = 'ph-solution'; // pronta; executor TL, aprovador PO; tipo solution-design
const sectionsOf = (s) => caps.phaseCaps(s, lc.phaseOf(s, KEY, SOL).def).type.sections;
const DOC = (s, skip) => `# Solução\n\n${sectionsOf(s).filter((t) => t.title !== skip).map((t) => `## ${t.title}\n\nTexto suficiente para passar da validação do corpo.\n`).join('\n')}`;
const brief = (t) => t.map((x) => `${x.demandKey}/${x.phaseId}/${x.kind}/${x.mine ? 'mine' : x.open ? 'open' : 'other'}`);

test('turnsFor: pronta → execute do executor; em revisão → approve do aprovador; aprovada → sem vez', () => {
  const s = ready();
  const t = turnsFor(s);
  const sol = t.find((x) => x.demandKey === 'PIX-123' && x.phaseId === SOL);
  assert.deepEqual(sol, {
    demandId: KEY, demandKey: 'PIX-123', demandTitle: 'Pix por aproximação no app', phaseId: SOL, phaseKey: 'solution-design', phaseName: 'Solution Design',
    kind: 'execute', mine: true, open: false, roleKey: 'TL', people: ['Bruno'],
  });
  const q = t.find((x) => x.phaseId === 'ph-quality' && x.demandKey === 'PIX-200');
  assert.equal(q.kind, 'approve');
  assert.equal(q.roleKey, 'TL');
  assert.equal(t.some((x) => x.phaseId === 'ph-discovery'), false); // aprovada
  assert.equal(t.some((x) => x.phaseId === 'ph-engineering' && x.demandKey === 'PIX-123'), false); // bloqueada
  inst(s, 'PIX-123', SOL).status = 'running';
  assert.equal(turnsFor(s).find((x) => x.demandKey === 'PIX-123').kind, 'execute');
  inst(s, 'PIX-123', SOL).status = 'failed';
  assert.equal(turnsFor(s).some((x) => x.demandKey === 'PIX-123'), false);
});

test('turnsFor: mine segue o membro atual; papel sem ninguém → open e mine false', () => {
  const s = ready();
  as(s, 'mb-ana'); // PO
  let sol = turnsFor(s).find((x) => x.demandKey === 'PIX-123');
  assert.equal(sol.mine, false);
  assert.equal(sol.open, false);
  assert.deepEqual(sol.people, ['Bruno']);
  s.workspace.members = s.workspace.members.filter((m) => m.roleId !== 'role-tl');
  sol = turnsFor(s).find((x) => x.demandKey === 'PIX-123');
  assert.equal(sol.mine, false);
  assert.equal(sol.open, true);
  assert.deepEqual(sol.people, []);
});

test('turnsFor: demanda concluída ou cancelada fica de fora', () => {
  const s = ready();
  dm(s, 'PIX-123').status = 'done';
  assert.equal(turnsFor(s).some((x) => x.demandKey === 'PIX-123'), false);
  dm(s, 'PIX-200').status = 'canceled';
  assert.deepEqual(turnsFor(s), []);
});

test('turnsFor no estado de exemplo (buildFixture): a tabela de vezes esperada, escrita à mão a partir das regras de turnOf (ui.js:562)', () => {
  // PIX-200 (wf v2): Quality em revisão (aprovador TL), Security pronta (executor TL). PIX-123 (wf v1): Solution pronta (executor TL).
  const s = ready(); // você = Bruno, TL
  assert.deepEqual(brief(turnsFor(s)), [
    'PIX-200/ph-quality/approve/mine', 'PIX-200/ph-security/execute/mine', 'PIX-123/ph-solution/execute/mine',
  ]);
  as(s, 'mb-ana'); // PO: nenhuma das três é dela
  assert.deepEqual(brief(turnsFor(s)), [
    'PIX-200/ph-quality/approve/other', 'PIX-200/ph-security/execute/other', 'PIX-123/ph-solution/execute/other',
  ]);
});

test('phase.deliver: fase pronta vira "review" com o artefato externo, provenance.external.source e o evento "entregue por"', () => {
  const s0 = ready();
  const { state, result } = run(s0, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s0), source: 'Claude Code' });
  assert.deepEqual(result, { version: 1 });
  const i = inst(state, 'PIX-123', SOL);
  assert.equal(i.status, 'review');
  const a = i.artifacts[0];
  assert.equal(a.state, 'draft');
  assert.equal(a.version, 1);
  assert.equal(a.provenance.agent, 'externo');
  assert.equal(a.provenance.simulated, false);
  assert.deepEqual(a.provenance.skills, []);
  assert.deepEqual(a.provenance.external, { source: 'Claude Code' });
  assert.equal(a.provenance.produces, 'solution-design');
  assert.equal(a.content, DOC(s0));
  const ev = state.events[0];
  assert.equal(ev.type, 'phase.review');
  assert.equal(ev.text, `PIX-123 · Solution Design: artefato ${a.fileName} v1 entregue por Claude Code (agente externo) e pronto para revisão.`);
  // segunda entrega depois de devolvida: versão nova e a anterior vira superseded
  i.status = 'ready';
  const r2 = run(state, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s0) });
  assert.equal(r2.result.version, 2);
  const arts = inst(r2.state, 'PIX-123', SOL).artifacts;
  assert.deepEqual(arts.map((x) => x.state), ['superseded', 'draft']);
  assert.equal(arts[1].provenance.external.source, 'agente externo');
});

test('phase.deliver: aprovador recebe RN-86; fase bloqueada recebe INVALID_TRANSITION; conteúdo vazio e 200 KB + 1 recebem VALIDATION', () => {
  const s = ready();
  const c = DOC(s);
  fails(as(ready(), 'mb-ana'), 'phase.deliver', { demandId: KEY, phaseId: SOL, content: c }, 'FORBIDDEN', /RN-86/);
  fails(as(ready(), 'mb-carla'), 'phase.deliver', { demandId: KEY, phaseId: 'ph-engineering', content: c }, 'INVALID_TRANSITION');
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: '' }, 'VALIDATION', /de 1 byte a 200 KB/);
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: '   \n' }, 'VALIDATION');
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL }, 'VALIDATION');
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: 'a'.repeat(204801) }, 'VALIDATION', /de 1 byte a 200 KB\.$/);
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: 'é'.repeat(102401) }, 'VALIDATION'); // 2 bytes cada
  // 204 800 bytes exatos passam do limite de tamanho (e caem só na validação de seções)
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: 'a'.repeat(204800) }, 'VALIDATION', /Faltam seções obrigatórias/);
  assert.equal(inst(s, 'PIX-123', SOL).artifacts.length, 0); // nada foi gravado
});

test('phase.deliver: fase com tipo e sem seção obrigatória recebe "Faltam seções obrigatórias: …"; com as seções, passa', () => {
  const s = ready();
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s, 'Riscos') }, 'VALIDATION', /^Faltam seções obrigatórias: Riscos\.$/);
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: '# x\n\nsó texto' }, 'VALIDATION', /^Faltam seções obrigatórias: Visão geral, Arquitetura, Decisões \(ADR\), Requisitos não funcionais, Riscos\.$/);
  assert.equal(run(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s) }).state.demands.length, 2);
});

test('phase.deliver: trava de outra pessoa recebe o erro da trava', () => {
  const s = ready();
  s.locks.push({ id: 'l1', demandId: KEY, phaseId: SOL, memberId: 'mb-ana', memberName: 'Ana Lima', at: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600e3).toISOString() });
  fails(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s) }, 'CONFLICT', /Ana Lima está editando/);
});

test('phase.deliver: fase ao-concluir não gera o efeito pr.open; aprovar depois gera', () => {
  const s0 = ready();
  const ag = s0.catalog.agents.find((a) => a.id === 'ag-solution-architect');
  ag.instructions = '---\npull-request: ao-concluir\n---\nTexto do agente';
  assert.equal(caps.phaseCaps(s0, lc.phaseOf(s0, KEY, SOL).def).pr, 'ao-concluir');
  const d = run(s0, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s0) });
  assert.deepEqual(d.ctx.effects.filter((e) => e.type === 'pr.open'), []);
  assert.equal(inst(d.state, 'PIX-123', SOL).pr, undefined);
  const a = run(as(d.state, 'mb-ana'), 'phase.approve', { demandId: KEY, phaseId: SOL });
  assert.deepEqual(a.ctx.effects.filter((e) => e.type === 'pr.open'), [{ type: 'pr.open', demandId: KEY, phaseId: SOL }]);
});

test('phase.deliver: a partir de "falhou", o resultado não tem failure, resume nem run; toFix vira provenance.fixes; produces copiado', () => {
  const s = ready();
  const i = inst(s, 'PIX-123', SOL);
  i.status = 'failed';
  i.failure = { step: 'x', reason: 'quebrou' };
  i.resume = { stepName: 'x', fromStep: 0 };
  i.run = { startedAt: new Date().toISOString(), steps: [] };
  i.toFix = [{ id: 'r1', phaseName: 'Quality', step: 'Teste', reason: 'falhou o teste' }];
  i.returns = [{ id: 'ret' }];
  const r = inst(run(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s) }).state, 'PIX-123', SOL);
  assert.equal(r.status, 'review');
  assert.equal('failure' in r, false);
  assert.equal('resume' in r, false);
  assert.equal('run' in r, false);
  assert.equal('toFix' in r, false);
  assert.equal('returns' in r, false);
  assert.deepEqual(r.artifacts[0].provenance.fixes, [{ id: 'r1', phaseName: 'Quality', step: 'Teste', reason: 'falhou o teste' }]);
  assert.equal(r.artifacts[0].provenance.produces, 'solution-design');
});

test('phase.deliver: source com quebra de linha e 100 caracteres vira uma linha de 60', () => {
  const s = ready();
  const source = `Cliente\r\nmal\tcomportado ${'x'.repeat(100)}`;
  const { state } = run(s, 'phase.deliver', { demandId: KEY, phaseId: SOL, content: DOC(s), source });
  const got = inst(state, 'PIX-123', SOL).artifacts[0].provenance.external.source;
  assert.equal(got.length, 60);
  assert.equal(/[\u0000-\u001f]/.test(got), false);
  assert.equal(got, `Cliente mal comportado ${'x'.repeat(100)}`.slice(0, 60));
  assert.equal(state.events[0].text.includes('\n'), false);
});

test('phase.deliver: é ação de execução e fica fora de LOCAL_ONLY', () => {
  assert.equal(ACTION_KIND['phase.deliver'], 'execute');
  assert.ok(ACTIONS.includes('phase.deliver'));
  assert.equal(require('../src/core/actions').LOCAL_ONLY.has('phase.deliver'), false);
});

test('cleanSource: remove formatação Unicode (bidi, largura zero) e corta em 60 pontos de código sem partir emoji', () => {
  assert.equal(lc.cleanSource('Cla\u202Eude\u200B Code'), 'Claude Code');
  assert.equal(lc.cleanSource('\u202E\u200B'), 'agente externo');
  const cut = lc.cleanSource(`${'a'.repeat(59)}😀😀`);
  assert.equal(cut, `${'a'.repeat(59)}😀`);
  assert.equal(Array.from(cut).length, 60);
  assert.doesNotMatch(cut, /[\ud800-\udbff](?![\udc00-\udfff])/);
});
