'use strict';
// 0.9.0: módulos da pipe padrão do MVP 1 (agentes e skills, sem mudar o workflow) e cancelar demanda (RN-118).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const fixture = require('../src/core/fixture');
const art = require('../src/core/artifacts');
const { capsOf, instructionsOf } = require('../src/core/instructions');
const { dispatch } = require('../src/core/actions');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const { Engine } = require('../src/engine');
const { Repo } = require('../src/git/repo');

const g = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();
const clone = (x) => JSON.parse(JSON.stringify(x));

const PIPE = {
  discovery: ['discovery-analyst', ['mapear-problema', 'analisar-contexto', 'entrevistar-po']],
  inception: ['requirements-writer', ['quebrar-historias', 'escrever-historias', 'criterios-de-aceite']],
  'solution-design': ['solution-architect', ['architecture-md', 'desenhar-arquitetura', 'registrar-adr', 'avaliar-riscos']],
  'implementation-plan': ['implementation-planner', ['plano-passo-a-passo', 'quebrar-tarefas', 'indicar-o-que-e-onde']],
  implementation: ['software-engineer', ['implementar-mudanca', 'atualizar-libs-vulneraveis', 'aplicar-lib-observabilidade', 'escrever-testes', 'executar-testes', 'buildar-aplicacao', 'subir-aplicacao-local']],
  'automatized-tests': ['test-automation-engineer', ['ler-regras-de-negocio', 'planejar-testes-automatizados', 'implementar-testes-automatizados', 'executar-testes-automatizados']],
  documentation: ['documentation-writer', ['atualizar-tech-docs', 'atualizar-vault']],
  delivery: ['change-manager', ['criar-chg-servicenow']],
  observability: ['observability-engineer', ['criar-dashboard-dynatrace']],
};

test('pipe padrão do MVP 1: todo agente e skill existe, com definição válida e layout resolvido', () => {
  const cat = fixture.buildFixture().catalog;
  for (const [phase, [agentKey, skillKeys]] of Object.entries(PIPE)) {
    const a = cat.agents.find((x) => x.key === agentKey);
    assert.ok(a, `${phase}: agente ${agentKey}`);
    const am = capsOf('agent', a);
    assert.deepEqual(am.warnings, [], `${agentKey}: ${am.warnings.join('; ')}`);
    assert.ok(am.produces && art.BUILTIN.some((t) => t.key === am.produces), `${agentKey} produz um tipo existente`);
    for (const k of skillKeys) {
      const s = cat.skills.find((x) => x.key === k);
      assert.ok(s, `${phase}: skill ${k}`);
      const sm = capsOf('skill', s);
      assert.deepEqual(sm.warnings, [], `${k}: ${sm.warnings.join('; ')}`);
      assert.ok(sm.layout.length, `${k}: escreve ao menos uma seção`);
      // a seção que a skill escreve existe no tipo que o agente da fase produz
      const type = art.BUILTIN.find((t) => t.key === am.produces);
      assert.ok(sm.layout.some((sec) => type.sections.some((x) => x.key === sec.key)), `${k}: seção no tipo ${am.produces}`);
      assert.ok(instructionsOf('skill', s).length > 80, `${k}: tem instruções`);
    }
  }
  // capacidades que a pipe depende
  const caps = (k) => capsOf('skill', cat.skills.find((x) => x.key === k));
  assert.deepEqual(caps('implementar-testes-automatizados').actions, ['aplicar-no-workspace']);
  assert.equal(caps('implementar-testes-automatizados').pr, 'ao-aprovar');
  assert.equal(caps('atualizar-tech-docs').pr, 'ao-aprovar');
  assert.deepEqual(caps('atualizar-vault').actions, [], 'o Vault não vai para o repositório da aplicação');
  assert.ok(caps('subir-aplicacao-local').actions.includes('pausar-para-aprovacao'));
  assert.ok(caps('subir-aplicacao-local').commands.every((c) => /^docker(-| )compose /.test(c)));
  assert.ok(caps('buildar-aplicacao').commands.includes('npm run build'));
  assert.ok(!/\btoken\b.*:/i.test(instructionsOf('skill', cat.skills.find((x) => x.key === 'criar-chg-servicenow'))), 'sem credenciais');
});

test('pipe padrão do MVP 1: o workflow publicado não muda e instalações antigas recebem os itens novos', () => {
  const st = fixture.buildFixture();
  const wf = st.workflows.find((w) => w.id === 'wf-padrao');
  const last = wf.versions[wf.versions.length - 1];
  assert.equal(last.number, 4);
  assert.deepEqual(last.stages.flatMap((s) => s.phases.map((p) => p.key)),
    ['discovery', 'inception', 'solution-design', 'planejamento', 'implementacao', 'quality', 'security-review', 'delivery', 'observability']);
  const old = clone(st.catalog);
  old.agents = old.agents.filter((a) => a.key !== 'change-manager');
  old.skills = old.skills.filter((s) => !['criar-chg-servicenow', 'atualizar-vault'].includes(s.key));
  assert.equal(fixture.ensureBuiltinItems(old), true);
  for (const k of ['criar-chg-servicenow', 'atualizar-vault']) assert.ok(old.skills.some((s) => s.key === k));
  assert.ok(old.agents.some((a) => a.key === 'change-manager'));
});

test('cancelar demanda (RN-118): pede a chave, respeita o papel, apaga e não reutiliza a chave', () => {
  let s = fixture.buildFixture();
  s = dispatch(s, 'setup.fillExample', {}, makeCtx()).state;
  s = dispatch(s, 'setup.complete', {}, makeCtx()).state;
  const ctx = makeCtx();
  const r0 = dispatch(s, 'demand.create', { title: 'Demanda para cancelar', workflowId: 'wf-padrao' }, ctx);
  s = r0.state;
  const d = s.demands.find((x) => x.id === r0.result.demandId);
  const before = s.demands.length;

  assert.throws(() => dispatch(s, 'demand.cancel', { demandId: d.id, confirmKey: 'XYZ-1' }, makeCtx()), (e) => e.code === 'VALIDATION');
  assert.throws(() => dispatch(s, 'demand.cancel', { demandId: d.id }, makeCtx()), (e) => e.code === 'VALIDATION');
  const asDev = clone(s);
  asDev.workspace.currentMemberId = 'mb-carla'; // Dev
  assert.throws(() => dispatch(asDev, 'demand.cancel', { demandId: d.id, confirmKey: d.key }, makeCtx()), (e) => e.code === 'FORBIDDEN');
  assert.equal(lc.canCancel(asDev).ok, false);

  const c2 = makeCtx();
  const r = dispatch(s, 'demand.cancel', { demandId: d.id, confirmKey: d.key.toLowerCase(), reason: 'Prioridade mudou' }, c2);
  assert.equal(r.result.demandKey, d.key);
  assert.equal(r.state.demands.length, before - 1);
  assert.ok(!r.state.demands.some((x) => x.id === d.id));
  assert.equal(r.state.workspace.canceledDemands[0].key, d.key);
  assert.match(r.state.events[0].text, /cancelada.*Prioridade mudou/);
  assert.ok(c2.effects.some((e) => e.type === 'demand.removed' && e.demandId === d.id));
  const r2 = dispatch(r.state, 'demand.create', { title: 'Depois do cancelamento', workflowId: 'wf-padrao' }, makeCtx());
  const next = r2.state.demands.find((x) => x.id === r2.result.demandId);
  assert.notEqual(next.key, d.key, 'a chave cancelada não volta');
});

test('cancelar demanda com repositório conectado: os arquivos dela saem do Git num commit', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cancel-'));
  const origin = path.join(tmp, 'origin.git');
  fs.mkdirSync(origin);
  g(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = path.join(tmp, 'clone');
  g(tmp, 'clone', '-q', origin, dir);
  g(dir, 'config', 'user.name', 'Bruno');
  g(dir, 'config', 'user.email', 'bruno@exemplo.test');
  g(dir, 'checkout', '-q', '-B', 'main');
  let stored;
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = clone(s); },
    repo: new Repo(dir), requireRepo: true, onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {}, onRemote: () => {},
  });
  const call = (action, payload) => e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
  const ok = async (action, payload) => { const r = await call(action, payload); assert.ok(r.ok, `${action}: ${r.error && r.error.message}`); return r.result; };
  t.after(() => { e.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });

  await e.init();
  await ok('setup.fillExample');
  await ok('setup.complete');
  await ok('settings.save', Object.assign({}, e.state.workspace, { repo: 'gustavo/outro-repo' }));
  await call('repo.connect', {});
  await ok('repo.connect', { adopt: true });
  const { demandId } = await ok('demand.create', { title: 'Vai ser cancelada', workflowId: 'wf-padrao' });
  const key = e.state.demands.find((d) => d.id === demandId).key;
  assert.ok(g(dir, 'ls-files', `.aidlc/demands/${key}`).trim(), 'a demanda está no Git');
  assert.ok(g(dir, 'ls-files', '.aidlc/workflows/ai-dlc-mvp-1').includes('v1.json'), 'o workflow AI-DLC MVP 1 está no Git');

  const bad = await call('demand.cancel', { demandId, confirmKey: 'errado' });
  assert.equal(bad.error.code, 'VALIDATION');
  assert.ok(g(dir, 'ls-files', `.aidlc/demands/${key}`).trim(), 'confirmação errada não apaga nada');

  await ok('demand.cancel', { demandId, confirmKey: key, reason: 'teste' });
  assert.equal(g(dir, 'ls-files', `.aidlc/demands/${key}`).trim(), '', 'arquivos removidos do Git');
  assert.ok(!fs.existsSync(path.join(dir, '.aidlc', 'demands', key, 'demand.json')));
  assert.match(g(dir, 'log', '-1', '--pretty=%s'), new RegExp(`demand\\.cancel.*${key}`));
  assert.equal(g(dir, 'status', '--porcelain').trim(), '');
  assert.equal(g(origin, 'log', '-1', '--pretty=%s', 'main'), g(dir, 'log', '-1', '--pretty=%s'), 'push feito');
  assert.ok(!e.state.demands.some((d) => d.id === demandId));
});

test('seções novas só entram na fase que tem a skill delas; as fases do workflow de exemplo não mudam', () => {
  let s = fixture.buildFixture();
  s = dispatch(s, 'setup.fillExample', {}, makeCtx()).state;
  s = dispatch(s, 'setup.complete', {}, makeCtx()).state;
  const caps = require('../src/core/capabilities');
  const wfm = require('../src/core/workflow');
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.slice(-1)[0];
  const keys = (def) => caps.phaseCaps(s, def).type.sections.map((x) => x.key);
  const byKey = Object.fromEntries(wfm.flatten(v.stages).map((f) => [f.def.key, f.def]));
  assert.deepEqual(keys(byKey['solution-design']), ['visao-geral', 'arquitetura', 'integracoes', 'aplicacoes-impactadas', 'decisoes-adr', 'requisitos-nao-funcionais', 'riscos']);
  assert.deepEqual(keys(byKey.implementacao), ['descricao-do-pr', 'rastreabilidade', 'codigo-de-producao', 'testes-automatizados', 'como-validar', 'resultado-do-build-e-testes', 'riscos-e-pontos-de-revisao']);
  assert.deepEqual(keys(byKey.quality), ['casos-de-teste', 'cobertura-dos-criterios', 'riscos-de-qualidade', 'recomendacao']);
  const sd = clone(byKey['solution-design']);
  sd.skills.unshift({ id: 'sk-architecture-md', version: '1.0.0' });
  assert.deepEqual(keys(sd).slice(0, 3), ['visao-geral', 'architecture-md', 'arquitetura']);
  const impl = clone(byKey.implementacao);
  impl.skills.push({ id: 'sk-subir-aplicacao-local', version: '1.0.0' });
  assert.ok(keys(impl).includes('aplicacao-local'));
  assert.doesNotMatch(instructionsOf('agent', s.catalog.agents.find((a) => a.key === 'software-engineer')), /Aplicação local/);
});

test('workflow AI-DLC MVP 1: 9 fases com os módulos novos, válido, padrão da squad de exemplo e levado a instalações antigas', async () => {
  let s = fixture.buildFixture();
  s = dispatch(s, 'setup.fillExample', {}, makeCtx()).state;
  s = dispatch(s, 'setup.complete', {}, makeCtx()).state;
  const wfm = require('../src/core/workflow');
  const caps = require('../src/core/capabilities');
  const w = s.workflows.find((x) => x.id === 'wf-mvp1');
  assert.equal(w.name, 'AI-DLC MVP 1');
  assert.equal(s.workspace.defaultWorkflowId, 'wf-mvp1');
  assert.deepEqual(w.versions.map((x) => x.number), [1, 2]);
  const v = w.versions[1];
  assert.deepEqual(wfm.validateWorkflow(w.versions[0].stages, s.catalog, s.workspace).errors, []);
  const val = wfm.validateWorkflow(v.stages, s.catalog, s.workspace);
  assert.deepEqual(val.errors, []);
  assert.deepEqual(val.warnings, []);
  const flat = wfm.flatten(v.stages);
  assert.deepEqual(flat.map((f) => f.def.name), ['Discovery', 'Inception', 'Solution Design', 'Implementation Plan', 'Implementation', 'Automatized tests', 'Documentation', 'Delivery', 'Observability']);
  const agentOf = (f) => s.catalog.agents.find((a) => a.id === f.def.agent.id).key;
  const skillsOf = (f) => f.def.skills.map((r) => s.catalog.skills.find((k) => k.id === r.id).key);
  for (const f of flat) {
    const want = Object.values(PIPE).find(([a]) => a === agentOf(f));
    assert.ok(want, `${f.def.name}: agente ${agentOf(f)}`);
    for (const k of want[1]) assert.ok(skillsOf(f).includes(k), `${f.def.name}: skill ${k}`);
    assert.deepEqual(caps.phaseCaps(s, f.def).warnings, [], f.def.name);
  }
  const pr = flat.filter((f) => caps.phaseCaps(s, f.def).pr).map((f) => f.def.name);
  assert.deepEqual(pr, ['Implementation', 'Automatized tests', 'Documentation']);
  assert.equal(flat[0].def.conversation.enabled, true);
  // uma demanda nasce no workflow padrão da squad
  const r = dispatch(s, 'demand.create', { title: 'Demanda na pipe do MVP 1' }, makeCtx());
  assert.deepEqual(r.state.demands.find((d) => d.id === r.result.demandId).workflow, { id: 'wf-mvp1', version: 2 });
  // instalação antiga: recebe o workflow ao carregar, sem mexer nos outros nem no padrão escolhido
  const old = clone(s);
  old.workflows = old.workflows.filter((x) => x.id !== 'wf-mvp1');
  old.workspace.defaultWorkflowId = 'wf-padrao';
  const padrao = JSON.stringify(old.workflows.find((x) => x.id === 'wf-padrao'));
  const e = new Engine({ load: () => clone(old), save: async () => {}, onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {}, onRemote: () => {} });
  await e.init();
  assert.ok(e.state.workflows.some((x) => x.id === 'wf-mvp1'));
  assert.equal(e.state.workspace.defaultWorkflowId, 'wf-padrao');
  assert.equal(JSON.stringify(e.state.workflows.find((x) => x.id === 'wf-padrao')), padrao);
  e.dispose();
  assert.equal(fixture.ensureBuiltinWorkflows(e.state.workflows), false, 'não duplica');
});

test('AI-DLC MVP 1 v2: chega a quem tem a v1 de exemplo, mas não por cima de uma versão publicada pela squad', () => {
  const base = fixture.buildFixture().workflows.find((w) => w.id === 'wf-mvp1');
  const onlyV1 = clone(base);
  onlyV1.versions = onlyV1.versions.slice(0, 1);
  const list = [onlyV1];
  assert.equal(fixture.ensureBuiltinWorkflows(list), true);
  assert.deepEqual(list[0].versions.map((v) => v.number), [1, 2]);
  assert.match(list[0].versions[1].changelog, /architecture\.md/);
  assert.equal(fixture.ensureBuiltinWorkflows(list), false);
  const own = clone(base);
  own.versions = own.versions.slice(0, 1);
  own.versions.push(Object.assign(clone(base.versions[0]), { number: 2, publishedBy: { memberId: 'mb-bruno', name: 'Bruno Demo' }, changelog: 'da squad' }));
  assert.equal(fixture.ensureBuiltinWorkflows([own]), false);
  assert.equal(own.versions[1].changelog, 'da squad');
  const impl = (v) => v.stages.flatMap((st) => st.phases).find((p) => p.key === 'implementacao').guidance;
  assert.match(impl(base.versions[1]), /TODAS as mudanças mapeadas/);
  assert.doesNotMatch(impl(base.versions[0]), /TODAS/);
});

test('architecture.md é lido antes de mapear: com ele, é o contexto e o agente não varre o repositório; sem ele, mapeia', () => {
  const codebase = require('../src/codebase');
  const pipeline = require('../src/pipeline');
  const wfm = require('../src/core/workflow');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-arch-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src', 'App.java'), 'class App {}\n');
  let s = fixture.buildFixture();
  s = dispatch(s, 'setup.fillExample', {}, makeCtx()).state;
  s = dispatch(s, 'setup.complete', {}, makeCtx()).state;
  const r = dispatch(s, 'demand.create', { title: 'Limite noturno', workflowId: 'wf-mvp1' }, makeCtx());
  s = r.state;
  const d = s.demands.find((x) => x.id === r.result.demandId);
  const v = s.workflows.find((w) => w.id === 'wf-mvp1').versions.find((x) => x.number === d.workflow.version);
  const sd = wfm.flatten(v.stages).find((f) => f.def.key === 'solution-design').def;
  const code = () => ({ root, label: 'app', tree: codebase.tree(root), exists: () => true, toolsFor: codebase.toolsFor });
  const prompt = () => pipeline.buildSteps(s, lc.phaseOf(s, d.id, sd.id), { code: code() }).steps.map((st) => st.messages('', '').join('\n')).join('\n');
  try {
    const without = prompt();
    assert.match(without, /Não há architecture\.md neste repositório\. Mapeie a aplicação/);
    fs.writeFileSync(path.join(root, 'architecture.md'), '# Arquitetura\n\nMódulo pix-limites: controla limites por horário.\n');
    assert.deepEqual(codebase.architectureDoc(root).path, 'architecture.md');
    const withArch = prompt();
    assert.match(withArch, /## Contexto da aplicação: `architecture\.md`/);
    assert.match(withArch, /NÃO mapeie o repositório/);
    assert.match(withArch, /Módulo pix-limites: controla limites por horário/);
    assert.match(withArch, /Skill a aplicar agora: Ler architecture\.md/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  // Implementation: tudo o que o plano mapeou, sem escrever o architecture.md; Documentation cria/atualiza
  const cat = s.catalog;
  assert.match(instructionsOf('skill', cat.skills.find((k) => k.key === 'implementar-mudanca')), /TODAS as mudanças mapeadas no Plano/);
  assert.match(instructionsOf('skill', cat.skills.find((k) => k.key === 'implementar-mudanca')), /Não escreva o architecture\.md/);
  assert.doesNotMatch(instructionsOf('skill', cat.skills.find((k) => k.key === 'architecture-md')), /\(criar\|alterar\)/);
  assert.match(instructionsOf('skill', cat.skills.find((k) => k.key === 'atualizar-tech-docs')), /architecture\.md \(na raiz\): se não existe, crie-o/);
});

test('definições no repositório (0.10.0): cada agente e skill é um .md; o catalog.json fica só com metadados', () => {
  const { serialize, readDefinitions } = require('../src/git/repo');
  const st = fixture.buildFixture();
  assert.equal(st.catalog.definitions, fixture.DEFINITIONS_FORMAT);
  const files = serialize(st);
  const cat = JSON.parse(files.get('.aidlc/catalog.json'));
  assert.ok(cat.agents.every((a) => a.instructions === undefined) && cat.skills.every((k) => k.instructions === undefined));
  assert.equal(cat.definitions, 'arquivos-v1');
  const se = files.get('.aidlc/agentes/software-engineer.md');
  assert.match(se, /^---\nconsome:/);
  assert.match(se, /Você é um engenheiro de software sênior/);
  assert.match(files.get('.aidlc/skills/implementar-mudanca.md'), /TODAS as mudanças mapeadas/);
  for (const a of st.catalog.agents) assert.ok(files.has(`.aidlc/agentes/${a.key}.md`), a.key);
  for (const k of st.catalog.skills) assert.ok(files.has(`.aidlc/skills/${k.key}.md`), k.key);
  assert.match(files.get('.aidlc/README.md'), /agentes\/<chave>\.md/);

  // leitura: o arquivo é a fonte; sem arquivo, sem definição (a extensão não completa); arquivo novo vira item
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-defs-'));
  try {
    for (const [rel, content] of files) {
      if (!rel.startsWith('.aidlc/agentes/') && !rel.startsWith('.aidlc/skills/')) continue;
      fs.mkdirSync(path.join(base, path.dirname(rel.slice(7))), { recursive: true });
      fs.writeFileSync(path.join(base, rel.slice(7)), content);
    }
    fs.writeFileSync(path.join(base, 'skills', 'implementar-mudanca.md'), 'Implemente do jeito da squad.\n');
    fs.rmSync(path.join(base, 'skills', 'atualizar-vault.md'));
    fs.writeFileSync(path.join(base, 'skills', 'mover-card-jira.md'), '---\nferramentas: ler-codigo\n---\nMova o card para Desenvolvido.\n');
    const read = readDefinitions(base, clone(cat));
    const sk = (k) => read.skills.find((x) => x.key === k);
    assert.equal(instructionsOf('skill', sk('implementar-mudanca')), 'Implemente do jeito da squad.');
    assert.equal(sk('atualizar-vault').instructions, '');
    assert.equal(instructionsOf('skill', sk('atualizar-vault')), sk('atualizar-vault').description, 'sem o texto da extensão');
    assert.equal(sk('mover-card-jira').origin, 'local');
    assert.equal(sk('mover-card-jira').name, 'Mover card jira');
    assert.deepEqual(capsOf('skill', sk('mover-card-jira')).tools, ['ler-codigo']);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('migração única: catálogo anterior à 0.10.0 recebe as definições uma vez; depois a extensão não mexe', () => {
  const cat = clone(fixture.buildFixture().catalog);
  delete cat.definitions;
  for (const it of cat.agents.concat(cat.skills)) delete it.instructions;
  cat.skills = cat.skills.filter((k) => k.key !== 'criar-chg-servicenow');
  const local = { id: 'sk-local-x', key: 'local-x', name: 'Local X', origin: 'local', instructions: 'minha skill', tags: [], inputs: [], outputs: [] };
  cat.skills.push(local);
  assert.equal(fixture.seedDefinitions(cat), true);
  assert.match(cat.agents.find((a) => a.key === 'software-engineer').instructions, /engenheiro de software/);
  assert.ok(cat.skills.some((k) => k.key === 'criar-chg-servicenow'), 'item de exemplo que faltava');
  assert.equal(cat.skills.find((k) => k.key === 'local-x').instructions, 'minha skill');
  // depois da migração: item sem definição continua sem, e item removido não volta
  cat.skills.find((k) => k.key === 'atualizar-vault').instructions = '';
  cat.skills = cat.skills.filter((k) => k.key !== 'criar-chg-servicenow');
  assert.equal(fixture.seedDefinitions(cat), false);
  assert.equal(cat.skills.find((k) => k.key === 'atualizar-vault').instructions, '');
  assert.ok(!cat.skills.some((k) => k.key === 'criar-chg-servicenow'));
});

test('editar o .md no Git muda o que a extensão usa, sem reiniciar', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-defgit-'));
  const origin = path.join(tmp, 'origin.git');
  fs.mkdirSync(origin);
  g(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = path.join(tmp, 'clone');
  g(tmp, 'clone', '-q', origin, dir);
  g(dir, 'config', 'user.name', 'Bruno');
  g(dir, 'config', 'user.email', 'bruno@exemplo.test');
  g(dir, 'checkout', '-q', '-B', 'main');
  let stored;
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = clone(s); },
    repo: new Repo(dir), requireRepo: true, onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {}, onRemote: () => {},
  });
  const call = (action, payload) => e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
  t.after(() => { e.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });
  await e.init();
  await call('setup.fillExample');
  await call('setup.complete');
  await call('settings.save', Object.assign({}, e.state.workspace, { repo: 'gustavo/outro-repo' }));
  await call('repo.connect', {});
  const c = await call('repo.connect', { adopt: true });
  assert.ok(c.ok, c.error && c.error.message);
  const file = path.join(dir, '.aidlc', 'skills', 'executar-testes.md');
  assert.ok(fs.existsSync(file));
  assert.ok(!/"instructions"/.test(fs.readFileSync(path.join(dir, '.aidlc', 'catalog.json'), 'utf8')));
  // alguém da squad muda os comandos permitidos da skill pelo Git
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/comandos: [^\n]+/, 'comandos: ./gradlew test --offline'));
  g(dir, 'commit', '-qam', 'squad: comando do gradle offline');
  const r = await call('repo.sync');
  assert.ok(r.ok, r.error && r.error.message);
  const k = e.state.catalog.skills.find((x) => x.key === 'executar-testes');
  assert.deepEqual(capsOf('skill', k).commands, ['./gradlew test --offline']);
});
