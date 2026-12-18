'use strict';
// 0.11.0 (RN-122 a RN-124): sinais de falha e atenção, fase "Falhou", volta para a fase indicada e "pode seguir se falhar".
const test = require('node:test');
const assert = require('node:assert/strict');
const { dispatch } = require('../src/core/actions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const wf = require('../src/core/workflow');
const mf = require('../src/core/manifest');
const sig = require('../src/core/signals');
const capsMod = require('../src/core/capabilities');
const pipeline = require('../src/pipeline');

function ready() {
  let s = buildFixture();
  const r = (a, p) => { s = dispatch(s, a, p, makeCtx({ listings: MARKETPLACE })).state; };
  r('setup.fillExample');
  r('setup.complete');
  s.workspace.currentMemberId = 'mb-bruno';
  return s;
}
const ctx = () => makeCtx({ listings: MARKETPLACE });

/** Demanda no wf-padrao v3 com tudo aprovado até `upTo` (inclusive); a fase seguinte fica em execução. */
function demandAt(upTo, running) {
  const s = ready();
  const { state, result } = dispatch(s, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' }, ctx());
  const d = state.demands.find((x) => x.id === result.demandId);
  const v = state.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  const flat = wf.flatten(v.stages);
  const stop = flat.findIndex((f) => f.def.key === upTo);
  flat.forEach((f, i) => {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    if (i <= stop) {
      inst.status = 'approved';
      inst.artifacts = [{ id: `a-${f.def.key}`, version: 1, fileName: f.def.artifact.fileName, state: 'approved', createdAt: '2026-12-14T00:00:00Z', content: `# ${f.def.name}\n`, provenance: { agent: 'x', skills: [] } }];
    } else inst.status = 'locked';
  });
  const run = flat.find((f) => f.def.key === running);
  const inst = d.phases.find((p) => p.phaseId === run.def.id);
  inst.status = 'running';
  inst.run = { startedAt: '2026-12-15T00:00:00Z', progress: 50, steps: [{ kind: 'agent', name: 'Agente', version: '1', status: 'running', progress: 50 }] };
  d.currentStageId = run.stage.id;
  return { s: state, d, phaseId: run.def.id, flat };
}

const BUILD_FAIL = {
  level: 'falha', cause: 'codigo', reason: '`./mvnw -q -B test` terminou com código 1', step: 'Validar build', kind: 'skill', itemKey: 'validar-build',
  failBack: 'implementacao', commands: [{ command: './mvnw -q -B test', code: 1, tail: '[ERROR] UsersService.java:[42,17] cannot find symbol' }], excerpt: 'O build falhou em UsersService.java:42.',
};

test('sinais: a linha SINAL sai do texto; comando com código ≠ 0, recusado ou sem tempo vira falha', () => {
  const a = sig.takeSignal('## Riscos\n\n| R-01 | … |\n\nSINAL: atencao | 3 riscos altos sem mitigação (R-02, R-04, R-05)');
  assert.equal(a.text, '## Riscos\n\n| R-01 | … |');
  assert.deepEqual(a.signal, { level: 'atencao', cause: null, reason: '3 riscos altos sem mitigação (R-02, R-04, R-05)' });
  assert.deepEqual(sig.takeSignal('x\n`SINAL: falha | causa: ambiente | sem JDK`').signal, { level: 'falha', cause: 'ambiente', reason: 'sem JDK' });
  assert.equal(sig.takeSignal('SINAL: Falha | erro de compilação').signal.cause, 'codigo', 'falha sem causa = código');
  assert.equal(sig.takeSignal('SINAL: ok').signal.level, 'ok');
  assert.equal(sig.takeSignal('sem sinal').signal, null);
  // a pipe decide pelos comandos, mesmo que o modelo diga ok
  const ok = { level: 'ok', cause: null, reason: '' };
  assert.equal(sig.stepOutcome(ok, [{ command: 'npm test', code: 0 }]), null);
  assert.deepEqual(sig.stepOutcome(ok, [{ command: 'npm test', code: 2 }]), { level: 'falha', cause: 'codigo', reason: '`npm test` terminou com código 2', forced: true });
  assert.equal(sig.stepOutcome(null, [{ command: 'npm test', code: null, refused: true }]).cause, 'ambiente');
  assert.equal(sig.stepOutcome(null, [{ command: 'npm test', code: 1, timedOut: true }]).cause, 'ambiente');
  assert.equal(sig.stepOutcome({ level: 'atencao', reason: 'x' }, []).level, 'atencao');
  // texto que a pipe acrescenta ao prompt
  assert.match(sig.signalSpec(['falha', 'atencao']), /SINAL: falha \| causa: codigo/);
  assert.doesNotMatch(sig.signalSpec(['atencao']), /falha \|/);
  assert.equal(sig.signalSpec([]), '');
});

test('cabeçalho: sinais e falha-volta-para; workflow avisa volta para fase inexistente', () => {
  const m = mf.parseManifest('---\nsinais: falha, atenção\nfalha-volta-para: Implementação\n---\ntexto');
  assert.deepEqual(m.signals, ['falha', 'atencao']);
  assert.equal(m.failBack, 'implementacao');
  assert.deepEqual(m.warnings, []);
  assert.match(mf.parseManifest('---\nsinais: talvez\nfalha-volta-para: x\n---\n').warnings.join(' '), /Sinal desconhecido.*sem o sinal falha/);
  // a skill Validar build de exemplo volta para a Implementação; a Avaliar riscos só adverte
  const s = ready();
  const vb = s.catalog.skills.find((k) => k.key === 'validar-build');
  const cv = mf.parseManifest(vb.instructions);
  assert.deepEqual([cv.signals, cv.failBack], [['falha', 'atencao'], 'implementacao']);
  assert.match(vb.instructions, /## Quando sinalizar/);
  assert.deepEqual(mf.parseManifest(s.catalog.skills.find((k) => k.key === 'avaliar-riscos').instructions).signals, ['atencao']);
  // uma skill que volta para uma fase que não existe antes dela gera aviso de publicação
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === 3);
  const stages = JSON.parse(JSON.stringify(v.stages));
  stages.find((st) => st.id === 'st-engineering').phases[0].skills.push({ id: 'sk-validar-build', version: '1.0.0' });
  vb.instructions = vb.instructions.replace('falha-volta-para: implementacao', 'falha-volta-para: delivery');
  assert.ok(capsMod.workflowWarnings(s, stages).some((w) => /volta para "delivery" se falhar/.test(w.message)));
});

test('pipeline: build que falha marca FALHA, não roda os passos seguintes e devolve o log', async () => {
  const { s, d } = demandAt('planejamento', 'implementacao');
  d.phases.find((p) => p.phaseId === 'ph-implementation').status = 'ready';
  const calls = [];
  const llm = {
    pickModel: async () => ({ name: 'falso' }),
    stream: async (model, messages, onChars, isCanceled, timeout, tools) => {
      const p = messages[1];
      calls.push(p);
      if (/Skill a aplicar agora: Validar build/.test(p)) {
        await tools.invoke('executar_comando', { comando: 'npm test' });
        return '## Resultado do build e testes\n\nFalhou: cannot find symbol em UsersService.java:42.\n\nSINAL: ok'; // o modelo diz ok; o código de saída manda
      }
      if (/Skill a aplicar agora: Implementar mudança/.test(p)) return '## Código de produção\n\n### `src/App.java` (alterar)\n```java\nclass App {}\n```\n\n## Rastreabilidade\n\n| T-01 | HU-01 | src/App.java | — |';
      if (/Skill a aplicar agora/.test(p)) return '## Testes automatizados\n\n### `test/AppTest.java` (criar)\n```java\nclass AppTest {}\n```';
      return '# Implementação\n\n## Descrição do PR\n\nTítulo: x';
    },
  };
  const hooks = {
    onStep: () => {}, isCanceled: () => false,
    code: { root: '/nao-existe', label: 'app', tree: 'pom.xml', exists: (p) => p === 'src/App.java', architecture: null,
      toolsFor: require('../src/codebase').toolsFor, runCommand: async () => ({ code: 1, output: '[ERROR] UsersService.java:[42,17] cannot find symbol' }) },
    applyLocal: async (o) => ({ branch: 'aidlc/x', base: 'main', files: o.files.map((f) => f.path) }),
    pause: async () => { throw new Error('não deveria pausar depois da falha'); },
  };
  const r = await pipeline.runPhase(llm, s, d.id, 'ph-implementation', hooks);
  assert.ok(r.failure);
  assert.deepEqual([r.failure.cause, r.failure.step, r.failure.failBack, r.failure.forced], ['codigo', 'Validar build', 'implementacao', true]);
  assert.match(r.failure.commands[0].tail, /cannot find symbol/);
  assert.ok(!calls.some((p) => /Skill a aplicar agora: Descrever PR/.test(p)), 'Descrever PR não roda');
  assert.match(calls.find((p) => /Skill a aplicar agora: Validar build/.test(p)), /## Sinal do resultado \(obrigatório\)/);
  assert.doesNotMatch(r.content, /SINAL:/);
});

test('falha que volta para a própria fase: "Falhou", segura o estágio, e a próxima execução recebe o log', () => {
  const { s, d, phaseId } = demandAt('planejamento', 'implementacao');
  const c = ctx();
  lc.completeRun(s, d.id, phaseId, c, { content: '# Implementação\n\nFalhou no build.', model: 'falso', failure: BUILD_FAIL });
  const inst = d.phases.find((p) => p.phaseId === phaseId);
  assert.equal(inst.status, 'failed');
  assert.equal(inst.artifacts[inst.artifacts.length - 1].state, 'failed');
  assert.equal(inst.failure.step, 'Validar build');
  assert.equal(inst.run.steps[0].status, 'done', '0.12.0: o agente rodou');
  assert.equal(d.currentStageId, 'st-engineering', 'o próximo estágio não é liberado');
  assert.equal(d.phases.find((p) => p.phaseId === 'ph-quality').status, 'locked');
  assert.ok(s.events.some((e) => e.type === 'phase.failed' && e.simulatedTeams && /não é liberado/.test(e.text)));
  assert.throws(() => lc.approve(s, d.id, phaseId, c), /Só é possível aprovar/);
  // executar de novo: o relatório entra no prompt
  lc.startRun(s, d.id, phaseId, c);
  const x = lc.phaseOf(s, d.id, phaseId);
  const prompt = pipeline.phaseContext(x, s);
  assert.match(prompt, /## Falha a corrigir \(prioridade\)[\s\S]*Validar build[\s\S]*cannot find symbol/);
  // a execução que passa limpa o relatório e registra a correção
  const art = lc.completeRun(s, d.id, phaseId, c, { content: '# Implementação\n\nok', model: 'falso' });
  assert.equal(inst.status, 'review');
  assert.equal(inst.toFix, undefined);
  assert.equal(art.provenance.fixes[0].step, 'Validar build');
});

test('falha que volta para uma fase anterior: leva o relatório, bloqueia as seguintes e para depois de 3 voltas', () => {
  const { s, d, phaseId } = demandAt('implementacao', 'quality');
  const c = ctx();
  const impl = d.phases.find((p) => p.phaseId === 'ph-implementation');
  const fail = Object.assign({}, BUILD_FAIL, { step: 'Executar testes automatizados', itemKey: 'qa-run' });
  lc.completeRun(s, d.id, phaseId, c, { content: '# QA', failure: fail });
  const qa = d.phases.find((p) => p.phaseId === phaseId);
  assert.equal(impl.status, 'ready');
  assert.equal(impl.toFix.length, 1);
  assert.equal(impl.artifacts[0].state, 'returned');
  assert.equal(qa.status, 'locked');
  assert.equal(qa.failure.returnedTo, 'implementacao');
  assert.equal(d.currentStageId, 'st-engineering');
  assert.ok(s.events.some((e) => e.type === 'phase.failback' && e.simulatedTeams && /voltou para Implementação.*volta 1 de 3/.test(e.text)));
  // mais duas voltas
  for (let n = 2; n <= 3; n++) {
    impl.status = 'approved';
    impl.artifacts.push({ id: `a${n}`, version: n, fileName: 'x.md', state: 'approved', createdAt: '', content: '', provenance: {} });
    qa.status = 'running'; qa.run = { steps: [{ status: 'running' }] };
    lc.completeRun(s, d.id, phaseId, c, { content: '# QA', failure: fail });
    assert.equal(impl.status, 'ready');
  }
  // a quarta não volta: fica "Falhou" na própria fase
  impl.status = 'approved';
  qa.status = 'running'; qa.run = { steps: [{ status: 'running' }] };
  d.currentStageId = 'st-quality';
  lc.completeRun(s, d.id, phaseId, c, { content: '# QA', failure: fail });
  assert.equal(qa.status, 'failed');
  assert.equal(impl.status, 'approved');
  assert.ok(s.events.some((e) => /volta automática parou/.test(e.text)));
});

test('"pode seguir se falhar" no workflow: a falha fica marcada, mas o estágio fecha', () => {
  const { s, d, phaseId } = demandAt('implementacao', 'quality');
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  wf.flatten(v.stages).find((f) => f.def.id === phaseId).def.onFail = 'seguir';
  d.phases.find((p) => p.phaseId === 'ph-security').status = 'skipped';
  lc.completeRun(s, d.id, phaseId, ctx(), { content: '# QA', failure: Object.assign({}, BUILD_FAIL, { failBack: null }) });
  const qa = d.phases.find((p) => p.phaseId === phaseId);
  assert.equal(qa.status, 'failed');
  assert.equal(qa.failure.passed, true);
  assert.equal(d.currentStageId, 'st-delivery');
  assert.equal(d.phases.find((p) => p.phaseId === 'ph-delivery').status, 'ready');
  // e o campo sobrevive à normalização do workflow, com a diferença entre versões
  const norm = wf.sanitizeStages(JSON.parse(JSON.stringify(v.stages)));
  assert.equal(wf.flatten(norm).find((f) => f.def.id === phaseId).def.onFail, 'seguir');
  assert.equal(wf.flatten(norm).find((f) => f.def.id === 'ph-delivery').def.onFail, undefined, 'bloquear é o padrão e não vai para o JSON');
  const diff = wf.diffStages(v.stages.map((st) => Object.assign({}, st, { phases: st.phases.map((p) => Object.assign({}, p, { onFail: undefined })) })), norm, s.catalog);
  assert.ok(diff.some((ch) => ch.details && ch.details.includes('passou a seguir mesmo se falhar')));
});

test('advertência: não bloqueia, fica no artefato com quem a gerou; erro da execução também deixa "Falhou"', () => {
  const { s, d, phaseId } = demandAt('inception', 'solution-design');
  const signals = [{ level: 'atencao', reason: '3 riscos altos sem mitigação (R-02, R-04, R-05)', step: 'Avaliar riscos', kind: 'skill', itemKey: 'avaliar-riscos' }];
  const art = lc.completeRun(s, d.id, phaseId, ctx(), { content: '# Solution Design', signals });
  const inst = d.phases.find((p) => p.phaseId === phaseId);
  assert.equal(inst.status, 'review');
  assert.equal(art.provenance.signals[0].step, 'Avaliar riscos');
  assert.equal(sig.signalLabel(art.provenance.signals[0]), 'skill Avaliar riscos: 3 riscos altos sem mitigação (R-02, R-04, R-05)');
  assert.ok(s.events.some((e) => e.type === 'phase.review' && /1 advertência/.test(e.text)));
  lc.approve(s, d.id, phaseId, ctx());
  assert.equal(inst.status, 'approved');
  // erro da própria execução (sem modelo, tempo esgotado…)
  const y = demandAt('inception', 'solution-design');
  lc.failRun(y.s, y.d.id, y.phaseId, ctx(), 'tempo esgotado no passo "Avaliar riscos"');
  const i2 = y.d.phases.find((p) => p.phaseId === y.phaseId);
  assert.equal(i2.status, 'failed');
  assert.equal(i2.failure.cause, 'execucao');
  assert.doesNotThrow(() => lc.startRun(y.s, y.d.id, y.phaseId, ctx()));
});

test('várias aplicações: a falha de uma faz a fase falhar; a volta só vale se todas pedem a mesma', () => {
  const { combine } = require('../src/multiapp');
  const { d, s, phaseId } = demandAt('planejamento', 'implementacao');
  const x = lc.phaseOf(s, d.id, phaseId);
  const apps = [{ repo: 'org/api' }, { repo: 'org/app' }];
  const okRes = { content: '# a', steps: [], signals: [{ level: 'atencao', reason: 'sem testes de CA', step: 'Validar build', kind: 'skill' }] };
  const failRes = { content: '# b', steps: [], failure: Object.assign({}, BUILD_FAIL) };
  const r = combine(x, apps, [Object.assign({ repo: 'org/api' }, okRes), Object.assign({ repo: 'org/app' }, failRes)], []);
  assert.equal(r.failure.repo, 'org/app');
  assert.equal(r.failure.failBack, 'implementacao');
  assert.equal(r.signals[0].repo, 'org/api');
  const r2 = combine(x, apps, [Object.assign({ repo: 'org/api' }, failRes), null], [{ repo: 'org/app', error: 'não foi possível clonar' }]);
  assert.equal(r2.failure.failBack, null, 'uma falha de ambiente/execução não devolve a demanda');
  assert.match(r2.failure.reason, /org\/app: não foi possível clonar/);
});
