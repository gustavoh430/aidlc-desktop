'use strict';
// Pipeline até o PR (RN-105..109): leitura do código, blocos de arquivo, validação contra o repositório,
// aprovação que dispara o PR e criação da branch/commit/push num repositório Git local (sem rede).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { dispatch } = require('../src/core/actions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const wf = require('../src/core/workflow');
const changes = require('../src/core/changes');
const codebase = require('../src/codebase');
const pipeline = require('../src/pipeline');
const delivery = require('../src/delivery');
const { git } = require('../src/git/repo');
const { buildView } = require('../src/core/viewmodel');
const workspace = require('../src/workspace');

const F = '```';
function run(state, action, payload, ctx) { return dispatch(state, action, payload, ctx || makeCtx({ listings: MARKETPLACE })); }
function ready() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample').state;
  s = run(s, 'setup.complete').state;
  s.workspace.currentMemberId = 'mb-bruno';
  return s;
}
function tmp(name) { return fs.mkdtempSync(path.join(os.tmpdir(), `aidlc-${name}-`)); }
function sh(cwd, ...args) { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }

/** Repositório da aplicação de teste: um arquivo Java, um teste, um segredo e dependências que devem ser ignorados. */
function appRepo() {
  const root = tmp('app');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'App.java'), 'class App {\n  int limite() { return 500; }\n}\n');
  fs.writeFileSync(path.join(root, 'src', 'Antigo.java'), 'class Antigo {}\n');
  fs.writeFileSync(path.join(root, '.env'), 'TOKEN=nao-pode-vazar\n');
  fs.writeFileSync(path.join(root, 'node_modules', 'lib', 'x.js'), 'x');
  fs.writeFileSync(path.join(root, 'pom.xml'), '<project/>\n');
  return root;
}

/** Repositório da aplicação com Git (commit inicial na main), como a pasta aberta no VS Code. */
function gitApp() {
  const root = appRepo();
  fs.writeFileSync(path.join(root, '.gitignore'), '.env\nnode_modules/\n');
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'config', 'user.name', 'Teste');
  sh(root, 'config', 'user.email', 'teste@exemplo.test');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-q', '-m', 'inicial');
  return root;
}

const PR_DOC = (codeExtra) => `# Implementação (PR) · PIX-201

## Descrição do PR

Título: limite noturno configurável
Permite configurar o limite noturno (HU-01, RN-2) e mantém 500 como padrão.

## Rastreabilidade

| T-01 | HU-01 / CA-01.1 | src/App.java, src/Limite.java | AppTest |

## Código de produção

### \`src/App.java\` (alterar)
${F}java
class App {
  int limite() { return new Limite().valor(); }
}
${F}

### \`src/Limite.java\` (criar)
${F}java
class Limite { int valor() { return 1000; } }
${F}
${codeExtra || ''}
### \`src/Antigo.java\` (remover)

## Testes automatizados

### \`test/AppTest.java\` (criar)
${F}java
class AppTest { /* CA-01.1 limite de 1000 */ }
${F}

## Como validar

Rode mvn test; roteiro manual do CA-01.1 no app.
`;

test('parseChanges: criar, alterar, remover, 4 crases e erros', () => {
  const md = `${PR_DOC()}\n### \`docs/LEIA.md\` (criar)\n\`\`\`\`markdown\n# Leia\n${F}bash\nmvn test\n${F}\n\`\`\`\`\n`;
  const r = changes.parseChanges(md);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.files.map((f) => `${f.action}:${f.path}`), ['alterar:src/App.java', 'criar:src/Limite.java', 'remover:src/Antigo.java', 'criar:test/AppTest.java', 'criar:docs/LEIA.md']);
  assert.match(r.files[4].content, /```bash\nmvn test\n```/);
  assert.equal(changes.summary(r.files), '5 arquivos (3 criar, 1 alterar, 1 remover)');
  const bad = changes.parseChanges(`### \`../fora.txt\` (criar)\n${F}\nx\n${F}\n### \`a.txt\` (criar)\nsem bloco\n### \`b.txt\` (alterar)\n${F}\nnunca fecha`);
  assert.equal(bad.files.length, 0);
  assert.equal(bad.errors.length, 3);
  // cabeçalhos dentro de um bloco qualquer não viram arquivo
  assert.equal(changes.parseChanges(`${F}\n### \`x.js\` (criar)\n${F}`).files.length, 0);
});

test('0.14.2: arquivo repetido vale o último bloco; criar/alterar saem do repositório; remover inexistente é problema', () => {
  const md = `### \`a.java\` (criar)\n${F}java\nv1\n${F}\n### \`b.java\` (criar)\n${F}java\nb\n${F}\n### \`a.java\` (criar)\n${F}java\nv2\n${F}\n### \`c.java\` (alterar)\n${F}java\nc\n${F}\n### \`z.java\` (remover)\n`;
  const r = changes.parseChanges(md);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.files.map((f) => f.path), ['b.java', 'a.java', 'c.java', 'z.java']);
  assert.equal(r.files[1].content, 'v2\n');
  const existing = new Set(['b.java']);
  const problems = changes.checkAgainst(r, (p) => existing.has(p));
  assert.deepEqual(r.files.map((f) => `${f.action}:${f.path}`), ['alterar:b.java', 'criar:a.java', 'criar:c.java', 'remover:z.java']);
  assert.deepEqual(problems, ['z.java: marcado como remover, mas não existe no repositório']);
});

test('codebase: ferramentas somente leitura, sem segredos, sem sair da raiz', () => {
  const root = appRepo();
  const tree = codebase.tree(root);
  assert.match(tree, /src\/App\.java/);
  assert.doesNotMatch(tree, /\.env|node_modules/);
  const tools = codebase.toolsFor(root);
  assert.match(tools.invoke('ler_arquivo', { caminho: 'src/App.java' }), /return 500/);
  assert.match(tools.invoke('ler_arquivo', { caminho: '.env' }), /^Erro: arquivo protegido/);
  assert.match(tools.invoke('ler_arquivo', { caminho: '../../etc/passwd' }), /^Erro: caminho fora/);
  assert.match(tools.invoke('buscar_no_codigo', { texto: 'limite' }), /src\/App\.java:2:/);
  assert.match(tools.invoke('listar_arquivos', { padrao: '**/*.java' }), /src\/Antigo\.java/);
  assert.equal(tools.calls.length, 5);
});

test('AI-DLC Padrão v3 e v4: validam sem erros e o rascunho modular chega a quem está na v3 (PR fixo na fase)', () => {
  const s = ready();
  const w = s.workflows.find((x) => x.id === 'wf-padrao');
  const v3 = w.versions.find((v) => v.number === 3);
  const val = wf.validateWorkflow(v3.stages, s.catalog, s.workspace);
  assert.deepEqual(val.errors, []);
  assert.equal(val.warnings.filter((x) => x.rule === 'RN-107').length, 0); // Software Engineer lê o código
  const impl = wf.flatten(v3.stages).find((f) => f.def.key === 'implementacao').def;
  assert.equal(impl.pullRequest.enabled, true);
  assert.equal(impl.artifact.typeKey, 'pull-request');
  // squad existente: só v1 e v2 publicadas, sem os itens novos no catálogo
  const old = ready();
  const ow = old.workflows.find((x) => x.id === 'wf-padrao');
  ow.versions.pop();
  old.catalog.agents = old.catalog.agents.filter((a) => a.key !== 'software-engineer');
  assert.equal(buildView(old, MARKETPLACE).exampleDraft['wf-padrao'], true);
  const r = run(old, 'draft.example', { workflowId: 'wf-padrao' });
  const d = r.state.workflows.find((x) => x.id === 'wf-padrao').draft;
  assert.equal(d.basedOn, 3);
  const impl4 = wf.flatten(d.stages).find((f) => f.def.key === 'implementacao').def;
  assert.equal(impl4.pullRequest, undefined); // sem campo fixo: o PR vem da skill Descrever PR
  assert.equal(impl4.artifact.typeKey, undefined);
  assert.deepEqual(impl4.inputs, []); // o que consome vem do agente
  assert.ok(r.state.catalog.agents.some((a) => a.key === 'software-engineer'));
  assert.deepEqual(wf.validateWorkflow(d.stages, r.state.catalog, r.state.workspace).errors, []);
  assert.throws(() => run(r.state, 'draft.example', { workflowId: 'wf-padrao' }), /já tem um rascunho/);
});

/** Demanda nova na v3 com tudo aprovado até o Planejamento; Implementação pronta. */
function atImplementation() {
  let { state: s, result } = run(ready(), 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  const d = s.demands.find((x) => x.id === result.demandId);
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  for (const f of wf.flatten(v.stages)) {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    if (['discovery', 'inception', 'solution-design', 'planejamento'].includes(f.def.key)) {
      inst.status = 'approved';
      inst.artifacts = [{ id: `a-${f.def.key}`, version: 1, fileName: f.def.artifact.fileName, state: 'approved', createdAt: '2026-12-14T00:00:00Z',
        content: `# ${f.def.name}\n\n## Tarefas\n\nT-01 altera src/App.java (HU-01, CA-01.1)\n`, provenance: { agent: 'x', skills: [] } }];
    } else inst.status = f.def.key === 'implementacao' ? 'ready' : 'locked';
  }
  d.currentStageId = 'st-engineering';
  return { s, d };
}

/** Modelo falso que usa as ferramentas e responde conforme o passo (agente escreve tudo; skills só as seções delas). */
function fakeLlm(doc, fixedCode) {
  const calls = [];
  return {
    calls,
    pickModel: async () => ({ name: 'modelo-falso' }),
    stream: async (model, messages, onChars, isCanceled, timeout, tools) => {
      calls.push({ prompt: messages.join('\n'), tools: !!tools });
      if (tools) tools.invoke('ler_arquivo', { caminho: 'src/App.java' });
      const p = messages[1];
      onChars(10);
      if (/# Correção das mudanças de código/.test(p)) return fixedCode;
      if (/Skill a aplicar agora: Implementar mudança/.test(p)) return doc.slice(doc.indexOf('## Rastreabilidade'), doc.indexOf('## Testes automatizados'));
      if (/Skill a aplicar agora: Escrever testes/.test(p)) return doc.slice(doc.indexOf('## Testes automatizados'), doc.indexOf('## Como validar'));
      if (/Skill a aplicar agora: Validar build/.test(p)) {
        const out = tools ? await tools.invoke('executar_comando', { comando: 'npm test' }) : 'sem ferramentas';
        return `## Resultado do build e testes\n\nRodei npm test: ${String(out).split('\n')[1]}. 1 teste passou.`;
      }
      if (/Skill a aplicar agora: Descrever PR/.test(p)) return `${doc.slice(doc.indexOf('## Descrição do PR'), doc.indexOf('## Rastreabilidade'))}\n${doc.slice(doc.indexOf('## Como validar'))}`;
      return doc;
    },
  };
}
const hooksFor = (root, extra) => {
  const seen = { pauses: [], commands: [] };
  return Object.assign({
    seen, onStep: () => {}, isCanceled: () => false,
    code: { root, label: 'app', tree: codebase.tree(root), exists: (p) => codebase.currentOf(root, p).exists, toolsFor: codebase.toolsFor,
      runCommand: async (cmd) => { seen.commands.push(cmd); return { code: 0, output: 'Tests: 1 passed' }; } },
    applyLocal: (o) => workspace.applyToWorkspace({ root, ...o }, { git }),
    pause: async (p) => { seen.pauses.push(p.name); return { action: 'continue', by: 'Carla' }; },
  }, extra || {});
};

test('pipeline modular da Implementação: lê o código, aplica no repositório da máquina, roda o build, pausa e confere', async () => {
  const root = gitApp();
  const { s, d } = atImplementation();
  const llm = fakeLlm(PR_DOC());
  const h = hooksFor(root);
  const r = await pipeline.runPhase(llm, s, d.id, 'ph-implementation', h);
  assert.equal(llm.calls.length, 5); // agente + 4 skills, sem correção
  assert.ok(llm.calls.every((c) => c.tools)); // o agente dá a leitura do código a todas as skills
  assert.match(llm.calls[0].prompt, /Formato obrigatório das mudanças de código/);
  assert.match(llm.calls[0].prompt, /src\/App\.java/); // árvore do repositório no contexto
  assert.doesNotMatch(llm.calls[0].prompt, /nao-pode-vazar/);
  assert.doesNotMatch(llm.calls[0].prompt, /^---\nconsome:/m); // o cabeçalho não vai para o modelo…
  assert.match(llm.calls[0].prompt, /## Seus acessos neste passo/); // …vira a frase dos acessos
  assert.match(llm.calls[3].prompt, /executar_comando: roda.*`npm test`/);
  assert.match(llm.calls[1].prompt, /serão GRAVADOS no repositório da máquina/);
  // aplicado no repositório da máquina, numa branch nova, sem commit
  assert.equal(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'aidlc/pix-201-limite-noturno-configuravel');
  assert.match(fs.readFileSync(path.join(root, 'src', 'App.java'), 'utf8'), /new Limite\(\)/);
  assert.ok(fs.existsSync(path.join(root, 'test', 'AppTest.java')));
  assert.ok(!fs.existsSync(path.join(root, 'src', 'Antigo.java')));
  assert.equal(sh(root, 'log', '--oneline').split('\n').length, 1);
  assert.deepEqual(r.workspace, { branch: 'aidlc/pix-201-limite-noturno-configuravel', base: 'main', files: ['src/App.java', 'src/Limite.java', 'src/Antigo.java', 'test/AppTest.java'] });
  // validar-build: comando permitido rodou; pausa aprovada
  // 0.14.4: a pipeline compila depois de Implementar mudança e de Escrever testes (pom.xml → mvn)
  assert.deepEqual(h.seen.commands, ['mvn -q -B -DskipTests compile', 'mvn -q -B -DskipTests test-compile', 'npm test']);
  assert.deepEqual(r.commands.map((c) => c.command).sort(), ['mvn -q -B -DskipTests compile', 'mvn -q -B -DskipTests test-compile', 'npm test']);
  assert.deepEqual(h.seen.pauses, ['Validar build']);
  assert.equal(r.pauses[0].by, 'Carla');
  assert.match(r.content, /## Resultado do build e testes[\s\S]*1 teste passou/);
  assert.equal(r.validation.ok, true);
  assert.equal(r.validation.code.files, 4);
  assert.deepEqual(r.validation.code.problems, []);
  assert.equal(r.produces, 'pull-request');
});

test('pausa para aprovação: refazer com nota roda o passo de novo; parar encerra a execução', async () => {
  const root = gitApp();
  const { s, d } = atImplementation();
  const llm = fakeLlm(PR_DOC());
  let n = 0;
  const r = await pipeline.runPhase(llm, s, d.id, 'ph-implementation', hooksFor(root, {
    pause: async () => (n++ === 0 ? { action: 'redo', note: 'Rode o build de novo com -B', by: 'Carla' } : { action: 'continue', by: 'Carla' }),
  }));
  assert.equal(llm.calls.length, 6);
  assert.match(llm.calls[4].prompt, /# Ajuste pedido na aprovação\nRode o build de novo com -B/);
  assert.ok(r.steps.some((t) => t.name === 'Validar build (refeito)'));
  const root2 = gitApp();
  const x2 = atImplementation();
  await assert.rejects(pipeline.runPhase(fakeLlm(PR_DOC()), x2.s, x2.d.id, 'ph-implementation', hooksFor(root2, { pause: async () => ({ action: 'stop', by: 'Carla', note: 'build quebrado' }) })),
    /parada na pausa de "Validar build" por Carla: build quebrado/);
});

test('aplicar no workspace recusa arquivos com mudanças não commitadas do Dev', async () => {
  const root = gitApp();
  fs.writeFileSync(path.join(root, 'src', 'App.java'), 'class App { /* trabalho do dev */ }\n');
  const { s, d } = atImplementation();
  await assert.rejects(pipeline.runPhase(fakeLlm(PR_DOC()), s, d.id, 'ph-implementation', hooksFor(root)), /mudanças não commitadas em arquivos que a fase vai gravar \(src\/App\.java/);
  assert.equal(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
});

test('pipeline da Implementação: arquivo inexistente dispara uma correção do código antes de aplicar', async () => {
  const root = gitApp();
  const { s, d } = atImplementation();
  const wrong = PR_DOC(`\n### \`src/Inventado.java\` (remover)\n`);
  const fixed = PR_DOC().slice(PR_DOC().indexOf('## Código de produção'), PR_DOC().indexOf('## Testes automatizados'));
  const llm = fakeLlm(wrong, fixed);
  const r = await pipeline.runPhase(llm, s, d.id, 'ph-implementation', hooksFor(root));
  assert.equal(llm.calls.length, 6);
  assert.match(llm.calls[2].prompt, /src\/Inventado\.java: marcado como remover, mas não existe/);
  assert.equal(r.validation.ok, true);
  assert.equal(r.steps[2].name, 'Correção do código');
  assert.ok(!fs.existsSync(path.join(root, 'src', 'Inventado.java')));
});

test('pipeline da Implementação sem pasta da aplicação: falha com motivo; Solution Design segue sem ler código', async () => {
  const { s, d } = atImplementation();
  await assert.rejects(pipeline.runPhase(fakeLlm(PR_DOC()), s, d.id, 'ph-implementation', { onStep: () => {}, isCanceled: () => false }), /aplica código ou abre um pull request.*nenhuma pasta/);
  const plan = pipeline.buildSteps(s, lc.phaseOf(s, d.id, 'ph-solution'), {});
  assert.equal(plan.tools, true);
  assert.equal(plan.steps[0].tools, false);
  assert.match(plan.steps[0].messages('').join('\n'), /Nenhum repositório da aplicação está aberto/);
});

test('aprovar a Implementação pede o PR; resultado e nova tentativa ficam na fase', () => {
  const { s, d } = atImplementation();
  let ctx = makeCtx({ listings: MARKETPLACE });
  lc.startRun(s, d.id, 'ph-implementation', ctx);
  lc.completeRun(s, d.id, 'ph-implementation', ctx, { content: PR_DOC(), model: 'falso', steps: [] });
  ctx = makeCtx({ listings: MARKETPLACE });
  const r = run(s, 'phase.approve', { demandId: d.id, phaseId: 'ph-implementation' }, ctx);
  const inst = () => r.state.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst().pr.status, 'pending');
  assert.ok(ctx.effects.some((e) => e.type === 'pr.open' && e.phaseId === 'ph-implementation'));
  const v = buildView(r.state, MARKETPLACE).codeChanges[d.id]['ph-implementation'];
  assert.equal(v.summary, '4 arquivos (2 criar, 1 alterar, 1 remover)');
  const c2 = makeCtx({ listings: MARKETPLACE });
  lc.setPullRequest(r.state, d.id, 'ph-implementation', c2, { error: 'push recusado' });
  assert.equal(inst().pr.status, 'failed');
  const c3 = makeCtx({ listings: MARKETPLACE });
  const r2 = run(r.state, 'pr.retry', { demandId: d.id, phaseId: 'ph-implementation' }, c3);
  assert.ok(c3.effects.some((e) => e.type === 'pr.open'));
  lc.setPullRequest(r2.state, d.id, 'ph-implementation', c3, { url: 'https://github.com/o/r/pull/7', number: 7, branch: 'aidlc/pix-201-x', base: 'main', repo: 'o/r', draft: true, files: 4 });
  const pr = r2.state.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation').pr;
  assert.equal(pr.status, 'open');
  assert.ok(r2.state.events.some((e) => e.type === 'pr.opened' && /PR #7 aberto como rascunho/.test(e.text)));
  // a fase seguinte recebe o link do PR na entrada
  assert.match(pipeline.phaseContext(lc.phaseOf(r2.state, d.id, 'ph-quality'), r2.state), /`pull-request` · Implementação[\s\S]*Pull request desta fase: https:\/\/github\.com\/o\/r\/pull\/7/);
  assert.throws(() => run(r2.state, 'pr.retry', { demandId: d.id, phaseId: 'ph-implementation' }), /já foi aberto/);
});

test('delivery: branch nova a partir da base, commit dos arquivos e push; a pasta do usuário não muda', async () => {
  const remote = tmp('remote');
  sh(remote, 'init', '-q', '--bare', '-b', 'main');
  const root = appRepo();
  fs.writeFileSync(path.join(root, '.gitignore'), '.env\nnode_modules/\n');
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'config', 'user.name', 'Teste');
  sh(root, 'config', 'user.email', 'teste@exemplo.test');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-q', '-m', 'inicial');
  sh(root, 'remote', 'add', 'origin', remote);
  sh(root, 'push', '-q', '-u', 'origin', 'main');
  sh(root, 'remote', 'set-head', 'origin', 'main');
  fs.writeFileSync(path.join(root, 'rascunho-local.txt'), 'trabalho em andamento do dev\n'); // não pode ir para o PR
  const { s, d } = atImplementation();
  const x = lc.phaseOf(s, d.id, 'ph-implementation');
  const artifact = { id: 'a', version: 2, fileName: '05-implementacao.md', content: PR_DOC(), decision: { by: 'Bruno Demo' } };
  const logs = [];
  const r = await delivery.openPullRequest({ root, workDir: path.join(tmp('wt'), 'w'), demand: d, phaseDef: x.def, artifact, approvedBy: 'Bruno Demo' },
    { git, fetch: () => { throw new Error('sem rede'); }, getToken: async () => null, log: (l) => logs.push(l) });
  assert.equal(r.base, 'main');
  assert.equal(r.branch, 'aidlc/pix-201-limite-noturno-configuravel');
  assert.equal(r.files, 4);
  assert.equal(r.url, undefined); // remoto não é GitHub: só a branch
  assert.match(sh(remote, 'show', `${r.branch}:src/Limite.java`), /return 1000/);
  assert.throws(() => sh(remote, 'show', `${r.branch}:src/Antigo.java`));
  assert.throws(() => sh(remote, 'show', `${r.branch}:rascunho-local.txt`));
  assert.match(sh(remote, 'log', '-1', '--format=%s%n%b', r.branch), /PIX-201: limite noturno configurável[\s\S]*Aprovado por: Bruno Demo/);
  // a pasta de trabalho do usuário continua na main, com o arquivo local e sem as mudanças
  assert.equal(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.match(fs.readFileSync(path.join(root, 'src', 'App.java'), 'utf8'), /return 500/);
  assert.ok(fs.existsSync(path.join(root, 'rascunho-local.txt')));
  assert.equal(sh(root, 'worktree', 'list').split('\n').length, 1);
  // de novo: o nome da branch não colide
  const r2 = await delivery.openPullRequest({ root, workDir: path.join(tmp('wt'), 'w'), demand: d, phaseDef: x.def, artifact, approvedBy: 'Bruno Demo' },
    { git, fetch: () => { throw new Error('sem rede'); }, getToken: async () => null });
  assert.equal(r2.branch, 'aidlc/pix-201-limite-noturno-configuravel-v2');
});

test('delivery na branch aplicada (RN-113/116): commita só os arquivos da fase como estão no disco, com o ajuste do Dev', async () => {
  const remote = tmp('remote');
  sh(remote, 'init', '-q', '--bare', '-b', 'main');
  const root = gitApp();
  sh(root, 'remote', 'add', 'origin', remote);
  sh(root, 'push', '-q', '-u', 'origin', 'main');
  sh(root, 'remote', 'set-head', 'origin', 'main');
  fs.writeFileSync(path.join(root, 'rascunho-local.txt'), 'trabalho em andamento do dev\n'); // não pode ir para o PR
  const { s, d } = atImplementation();
  const x = lc.phaseOf(s, d.id, 'ph-implementation');
  const parsed = changes.parseChanges(PR_DOC());
  const ws = await workspace.applyToWorkspace({ root, demand: d, files: parsed.files, previous: null }, { git });
  assert.equal(ws.created, true);
  assert.equal(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), ws.branch);
  // o Dev ajusta um arquivo à mão antes de aprovar
  fs.writeFileSync(path.join(root, 'src', 'Limite.java'), 'class Limite { int valor() { return 1500; } }\n');
  const artifact = { id: 'a', version: 1, fileName: '05-implementacao.md', content: PR_DOC(), decision: { by: 'Bruno Demo' }, provenance: { workspace: ws } };
  const opts = { root, workDir: path.join(tmp('wt'), 'w'), demand: d, phaseDef: x.def, artifact, approvedBy: 'Bruno Demo', inPlace: ws };
  const deps = { git, fetch: () => { throw new Error('sem rede'); }, getToken: async () => null };
  // em outra branch: recusa com instrução
  sh(root, 'stash', '-u', '-q'); sh(root, 'switch', '-q', 'main');
  await assert.rejects(delivery.openPullRequest(opts, deps), new RegExp(`está na branch main; as mudanças da fase estão em ${ws.branch}`));
  sh(root, 'switch', '-q', ws.branch); sh(root, 'stash', 'pop', '-q');
  const r = await delivery.openPullRequest(opts, deps);
  assert.equal(r.branch, ws.branch);
  assert.match(sh(remote, 'show', `${r.branch}:src/Limite.java`), /return 1500/); // o ajuste do Dev foi junto
  assert.match(sh(remote, 'show', `${r.branch}:test/AppTest.java`), /CA-01.1/);
  assert.throws(() => sh(remote, 'show', `${r.branch}:src/Antigo.java`));
  assert.throws(() => sh(remote, 'show', `${r.branch}:rascunho-local.txt`));
  assert.equal(sh(root, 'worktree', 'list').split('\n').length, 1); // sem worktree temporária
  assert.ok(fs.existsSync(path.join(root, 'rascunho-local.txt')));
  assert.equal(sh(root, 'status', '--porcelain', '--', 'src', 'test'), '');
});

test('delivery: GitHub com sessão cria o PR rascunho; sem sessão, devolve a página de comparação', async () => {
  assert.deepEqual(delivery.githubSlug('git@github.com:gustavoh430/loginproject.git'), { owner: 'gustavoh430', repo: 'loginproject', slug: 'gustavoh430/loginproject' });
  assert.equal(delivery.githubSlug('https://github.com/o/r').slug, 'o/r');
  assert.equal(delivery.githubSlug('https://gitlab.com/o/r.git'), null);
  const { s, d } = atImplementation();
  const x = lc.phaseOf(s, d.id, 'ph-implementation');
  const t = delivery.prText(d, x.def, { content: PR_DOC(), fileName: '05-implementacao.md', version: 2 }, 'Bruno Demo');
  assert.equal(t.title, 'PIX-201: limite noturno configurável');
  assert.match(t.body, /## Rastreabilidade[\s\S]*## Como validar/);
  assert.doesNotMatch(t.body, /class Limite/); // o código vai no commit, não na descrição
  // git falso com remoto do GitHub; API falsa que recusa rascunho e aceita o PR normal
  const fakeGit = async (cwd, args) => {
    const a = args.join(' ');
    if (a === 'rev-parse --show-toplevel') return { code: 0, stdout: cwd, stderr: '' };
    if (a === 'remote get-url origin') return { code: 0, stdout: 'https://github.com/o/r.git', stderr: '' };
    if (a.startsWith('symbolic-ref')) return { code: 0, stdout: 'origin/main', stderr: '' };
    if (a.startsWith('rev-parse --verify') || a.startsWith('ls-remote')) return { code: 1, stdout: '', stderr: '' };
    if (a.startsWith('worktree add')) { const dir = args[4]; fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.writeFileSync(path.join(dir, 'src', 'App.java'), 'x'); fs.writeFileSync(path.join(dir, 'src', 'Antigo.java'), 'x'); }
    if (a.startsWith('diff --cached')) return { code: 0, stdout: 'src/App.java', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
  const posted = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    posted.push({ url, auth: init.headers.Authorization, body });
    if (body.draft) return { status: 422, json: async () => ({ message: 'Validation Failed', errors: [{ message: 'Draft pull requests are not supported in this repository.' }] }) };
    return { status: 201, json: async () => ({ html_url: 'https://github.com/o/r/pull/12', number: 12, draft: false }) };
  };
  const opts = () => ({ root: '/app', workDir: path.join(tmp('wt'), 'w'), demand: d, phaseDef: x.def, artifact: { content: PR_DOC(), fileName: 'f.md', version: 1 }, approvedBy: 'Bruno' });
  const r = await delivery.openPullRequest(opts(), { git: fakeGit, fetch, getToken: async () => 'tok-falso' });
  assert.equal(r.url, 'https://github.com/o/r/pull/12');
  assert.equal(r.draft, false);
  assert.equal(posted.length, 2);
  assert.equal(posted[0].url, 'https://api.github.com/repos/o/r/pulls');
  assert.equal(posted[0].auth, 'Bearer tok-falso');
  assert.equal(posted[0].body.head, 'aidlc/pix-201-limite-noturno-configuravel');
  const r2 = await delivery.openPullRequest(opts(), { git: fakeGit, fetch, getToken: async () => null });
  assert.equal(r2.url, undefined);
  assert.match(r2.compareUrl, /^https:\/\/github\.com\/o\/r\/compare\/main\.\.\.aidlc%2Fpix-201/);
});

test('chat @aidlc /executar: roda a fase com o modelo do chat, mostra passos e leituras e resume o código', async () => {
  const Module = require('module');
  const orig = Module._load;
  Module._load = function (req, ...a) { return req === 'vscode' ? {} : orig.call(this, req, ...a); };
  let chat;
  try { chat = require('../src/chat'); } finally { Module._load = orig; }
  const { Engine } = require('../src/engine');
  const root = gitApp();
  const { s, d } = atImplementation();
  s.workspace.currentMemberId = 'mb-carla'; // Dev executa a Implementação
  let stored = JSON.parse(JSON.stringify(s));
  const host = { chatRuns: new Map(), realRuns: () => true, focusedDemandId: null };
  const llm = fakeLlm(PR_DOC());
  let usedModel = null;
  const engine = new Engine({
    load: () => stored, save: async (x) => { stored = x; }, onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {},
    realRuns: () => true,
    // mesmo encadeamento do runPipeline da extensão: eventos do pipeline → espelho do chat
    pipeline: async (state, demandId, phaseId, hooks) => {
      const emit = (ev) => { const sk = host.chatRuns.get(`${demandId}|${phaseId}`); if (sk) sk.emit(ev); };
      const sk0 = host.chatRuns.get(`${demandId}|${phaseId}`);
      const plan = pipeline.buildSteps(state, lc.phaseOf(state, demandId, phaseId));
      const names = plan.steps.map((st) => `${st.kind === 'agent' ? 'agente' : 'skill'} ${st.name}`);
      emit({ type: 'plan', label: 'X', names, reads: !!plan.tools, code: 'app', opensPr: !!plan.opensPr });
      const base = hooksFor(root);
      const code = { ...base.code, toolsFor: (r, o) => { const tl = codebase.toolsFor(r, o); tl.onCall = (n, inp) => emit({ type: 'tool', name: n, input: inp }); return tl; } };
      const fake = { pickModel: async () => { usedModel = sk0 && sk0.model; return usedModel || { name: 'outro' }; }, stream: async (m, msgs, onChars, ...rest) => { const tools = rest[2]; if (tools && tools.onCall) tools.onCall('ler_arquivo', { caminho: 'src/App.java' }); const t = await llm.stream(m, msgs, () => {}, ...rest); onChars(t.length, t); return t; } };
      const r = await pipeline.runPhase(fake, state, demandId, phaseId, { ...hooks, code, applyLocal: base.applyLocal, pause: base.pause,
        onStepStart: (i, st, m) => emit({ type: 'step', index: i, total: names.length, name: i >= 0 ? names[i] : st.name, model: m && m.name }),
        onText: (i, c) => emit({ type: 'text', index: i, chunk: c }),
        onStepDone: (i, st, tr) => emit({ type: 'stepDone', index: i, chars: tr.chars, ms: tr.ms }) });
      emit({ type: 'done', model: r.model, chars: r.content.length });
      return r;
    },
  });
  await engine.init();
  // o chat exige o repositório da squad conectado; aqui o estado fica só em memória
  host.engine = { get state() { return engine.state; }, connected: true, info: {} };
  host.act = async (action, payload) => engine.handle({ requestId: 'h', action, payload, stateRevision: engine.revision });
  // o participante registra o handler; capturamos para chamar como o VS Code faria
  let handler;
  const fakeVscode = { chat: { createChatParticipant: (id, h) => { handler = h; return {}; } }, Uri: { joinPath: () => ({}) } };
  Module._load = function (req, ...a) { return req === 'vscode' ? fakeVscode : orig.call(this, req, ...a); };
  delete require.cache[require.resolve('../src/chat')];
  try { require('../src/chat').register({ subscriptions: [], extensionUri: {} }, host); } finally { Module._load = orig; }
  const out = [];
  const buttons = [];
  const progress = [];
  const stream = { markdown: (x) => out.push(String(x)), progress: (x) => progress.push(String(x)), button: (b) => buttons.push(b), reference: () => {} };
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
  const res = await handler({ command: 'executar', prompt: `${d.key} implementacao`, model: { name: 'Modelo do chat' } }, {}, stream, token);
  engine.dispose();
  const all = out.join('');
  assert.equal(usedModel.name, 'Modelo do chat', 'usa o modelo escolhido no chat');
  assert.match(all, /no modelo \*\*Modelo do chat\*\*/);
  // modo resumo (padrão): uma linha por passo, sem o texto gerado pelo modelo
  assert.match(all, /- ✓ Passo 1\/5 · agente Software Engineer · 1 leitura\(s\) · [\d.]+ caracteres · \d+ s/);
  assert.match(all, /- ✓ Passo 5\/5 · skill Descrever PR/);
  assert.doesNotMatch(all, /####|class Limite|Título: limite noturno/);
  assert.ok(progress.some((x) => /Passo 1\/5 · agente Software Engineer · Lendo `src\/App.java`/.test(x)), 'as leituras vão para a linha de progresso');
  assert.match(all, /\*\*Resultado\*\*/);
  assert.match(all, /enviado para revisão/);
  assert.match(all, /- Leituras do código: 5/);
  assert.match(all, /- Código: 4 arquivos/);
  assert.match(all, /`src\/Limite.java` \(criar\)/);
  assert.match(all, /Aprovar e abrir PR/);
  assert.deepEqual(buttons.map((b) => b.title), ['Abrir artefato', 'Ver mudanças (diff)', 'Revisar na barra lateral']);
  assert.equal(res.metadata.kind, 'run');
  assert.equal(engine.state.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation').status, 'review');
  assert.equal(host.chatRuns.size, 0);
  void chat;
});

test('fase posterior que grava código (testes automatizados) continua na branch da Implementação, sem abrir outra', async () => {
  const root = gitApp();
  const { s, d } = atImplementation();
  const r1 = await pipeline.runPhase(fakeLlm(PR_DOC()), s, d.id, 'ph-implementation', hooksFor(root));
  const branch = r1.workspace.branch;
  // Implementação aprovada com o que foi aplicado na máquina
  const impl = d.phases.find((p) => p.phaseId === 'ph-implementation');
  impl.status = 'approved';
  impl.artifacts = [{ id: 'a-impl', version: 1, fileName: '05-implementacao.md', state: 'approved', createdAt: '2026-12-14T00:00:00Z', content: r1.content,
    provenance: { agent: 'software-engineer', skills: [], produces: 'pull-request', workspace: r1.workspace } }];
  // A squad monta a fase de testes automatizados com os módulos novos (o workflow de exemplo não muda)
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  const q = wf.flatten(v.stages).find((f) => f.def.id === 'ph-quality').def;
  q.agent = { id: 'ag-test-automation-engineer', version: '1.0.0' };
  q.skills = ['ler-regras-de-negocio', 'planejar-testes-automatizados', 'implementar-testes-automatizados', 'executar-testes-automatizados'].map((k) => ({ id: `sk-${k}`, version: '1.0.0' }));
  d.phases.find((p) => p.phaseId === 'ph-quality').status = 'ready';
  const TEST = `## Testes implementados\n\n### \`test/LimiteTest.java\` (criar)\n${F}java\nclass LimiteTest { /* TA-01 */ }\n${F}\n`;
  const llm = {
    calls: [],
    pickModel: async () => ({ name: 'modelo-falso' }),
    stream: async (model, messages, onChars, isCanceled, timeout, tools) => {
      const p = messages[1];
      llm.calls.push(p);
      if (/Skill a aplicar agora: Ler regras de negócio/.test(p)) return '## Regras de negócio cobertas\n\nRN-1 em src/Limite.java.';
      if (/Skill a aplicar agora: Planejar testes automatizados/.test(p)) return '## Plano de testes automatizados\n\nTA-01 cobre CA-01.1.';
      if (/Skill a aplicar agora: Implementar testes automatizados/.test(p)) return TEST;
      if (/Skill a aplicar agora: Executar testes automatizados/.test(p)) {
        await tools.invoke('executar_comando', { comando: 'npm test' });
        return '## Resultado da execução\n\nnpm test: 1 teste passou.';
      }
      return `# Testes automatizados\n\n## Regras de negócio cobertas\n\n-\n\n## Plano de testes automatizados\n\n-\n\n${TEST}`;
    },
  };
  const seenPrev = [];
  const h = hooksFor(root, { applyLocal: (o) => { seenPrev.push(o.previous); return workspace.applyToWorkspace({ root, ...o }, { git }); } });
  const r2 = await pipeline.runPhase(llm, s, d.id, 'ph-quality', h);
  assert.deepEqual(seenPrev[0], { branch, base: 'main' }, 'parte da branch da Implementação');
  assert.equal(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), branch);
  assert.equal(r2.workspace.branch, branch);
  assert.ok(fs.existsSync(path.join(root, 'test', 'LimiteTest.java')));
  assert.deepEqual(h.seen.pauses, ['Executar testes automatizados']);
  assert.equal(r2.produces, 'testes-automatizados');
  assert.match(r2.content, /## Resultado da execução/);
});

test('0.14.3: falha numa skill mostra a skill, guarda o ponto de retomada; retomar roda só dali em diante, com a orientação inteira', async () => {
  const root = gitApp();
  const { s: s0, d } = atImplementation();
  const ctx = makeCtx({ listings: MARKETPLACE });
  s0.workspace.currentMemberId = 'mb-carla'; // Dev executa a Implementação
  let s = run(s0, 'phase.run', { demandId: d.id, phaseId: 'ph-implementation' }, ctx).state;
  // 1ª execução: a skill "Escrever testes" estoura
  const base = fakeLlm(PR_DOC());
  const boom = { calls: base.calls, pickModel: base.pickModel, stream: async (m, msgs, ...rest) => {
    if (/Skill a aplicar agora: Escrever testes/.test(msgs[1])) throw new Error('o modelo não respondeu a tempo');
    return base.stream(m, msgs, ...rest);
  } };
  const err = await pipeline.runPhase(boom, s, d.id, 'ph-implementation', hooksFor(root)).then(() => null, (e) => e);
  assert.ok(err);
  assert.equal(err.step, 'Escrever testes');
  assert.equal(err.kind, 'skill');
  assert.equal(err.checkpoint.fromStep, 2);
  assert.match(err.checkpoint.draft, /## Código de produção/); // o rascunho de antes da skill
  assert.ok(Object.keys(err.checkpoint.local.applied).length > 0); // o que já foi gravado no repositório
  err.log = '[10:00] Implementação · passo 3: Escrever testes\n[10:01] falhou';
  lc.failRun(s, d.id, 'ph-implementation', ctx, err);
  let inst = s.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst.status, 'failed');
  assert.equal(inst.failure.step, 'Escrever testes'); // antes: vazio ("execução")
  assert.equal(inst.failure.kind, 'skill');
  assert.match(inst.failure.log, /falhou/);
  assert.deepEqual(inst.run.steps.map((x) => x.status), ['done', 'done', 'failed', 'skipped', 'skipped']);
  assert.equal(inst.resume.stepName, 'Escrever testes');
  const doc = require('../src/core/signals').failureLogDoc(d.key, 'Implementação', inst);
  assert.match(doc, /\*\*Onde:\*\* skill Escrever testes/);
  assert.match(doc, /Retomar:\*\* disponível a partir de Escrever testes/);
  assert.match(doc, /## Log da execução/);
  // 2ª execução: retomar, com uma orientação longa (sem limite)
  const note = `Use JUnit 5. ${'Detalhe importante. '.repeat(400)}FIM-DA-ORIENTACAO`;
  s = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-implementation', resume: true, note }, ctx).state;
  inst = s.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst.run.resume, true);
  assert.equal(inst.run.note, note);
  assert.deepEqual(inst.run.steps.map((x) => x.status), ['done', 'done', 'running', 'queued', 'queued']);
  const llm2 = fakeLlm(PR_DOC());
  const r = await pipeline.runPhase(llm2, s, d.id, 'ph-implementation', hooksFor(root));
  assert.equal(llm2.calls.length, 3); // Escrever testes, Validar build, Descrever PR
  assert.match(llm2.calls[0].prompt, /Skill a aplicar agora: Escrever testes/);
  assert.match(llm2.calls[0].prompt, /## Orientação de quem executou de novo \(prioridade\)\nUse JUnit 5\./);
  assert.match(llm2.calls[0].prompt, /FIM-DA-ORIENTACAO/);
  assert.equal(r.validation.ok, true);
  assert.match(r.content, /## Código de produção/);
  lc.completeRun(s, d.id, 'ph-implementation', ctx, r);
  inst = s.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst.status, 'review');
  assert.equal(inst.resume, undefined);
  const last = inst.artifacts[inst.artifacts.length - 1];
  assert.equal(last.provenance.retryNote, note);
  assert.equal(last.provenance.resumedFrom, 'Escrever testes');
});

test('0.14.3: erro antes dos passos não tem retomada; "do início" descarta o ponto; o problema de código vem inteiro', async () => {
  const { s: s0, d } = atImplementation();
  const ctx = makeCtx({ listings: MARKETPLACE });
  s0.workspace.currentMemberId = 'mb-carla'; // Dev executa a Implementação
  let s = run(s0, 'phase.run', { demandId: d.id, phaseId: 'ph-implementation' }, ctx).state;
  lc.failRun(s, d.id, 'ph-implementation', ctx, { message: 'nenhum modelo do Copilot disponível' });
  let inst = s.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst.failure.step, '');
  assert.equal(inst.run, undefined);
  assert.equal(inst.resume, undefined);
  // falha com ponto de retomada, depois executar do início: o ponto some
  s = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-implementation' }, ctx).state;
  const problems = Array.from({ length: 7 }, (_, i) => `src/F${i}.java: marcado como remover, mas não existe no repositório`);
  lc.failRun(s, d.id, 'ph-implementation', ctx, { message: 'x', step: 'Implementar mudança', kind: 'skill', stepIndex: 1, problems,
    checkpoint: { fromStep: 1, stepName: 'Implementar mudança', draft: '# d', local: { applied: {} }, signals: [], pauses: [], trace: [] } });
  inst = s.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst.failure.problems.length, 7); // antes: só 3
  assert.equal(inst.toFix[inst.toFix.length - 1].problems.length, 7);
  assert.match(require('../src/core/signals').reportsForPrompt(inst.toFix), /src\/F6\.java/);
  assert.ok(inst.resume);
  s = run(s, 'phase.run', { demandId: d.id, phaseId: 'ph-implementation', resume: false }, ctx).state;
  inst = s.demands.find((x) => x.id === d.id).phases.find((p) => p.phaseId === 'ph-implementation');
  assert.equal(inst.resume, undefined);
  assert.equal(inst.run.resume, undefined);
});


test('0.14.4: compilar depois de gravar; erro de assinatura volta ao modelo com o log, a correção é gravada e compila', async () => {
  const root = gitApp();
  fs.writeFileSync(path.join(root, 'mvnw'), '#!/bin/sh\n');
  const { s, d } = atImplementation();
  const base = fakeLlm(PR_DOC());
  const prompts = [];
  const llm = { calls: base.calls, pickModel: base.pickModel, stream: async (m, msgs, ...rest) => {
    if (/# Correção da compilação \(rodada 1/.test(msgs[1])) {
      prompts.push(msgs[1]);
      return `### \`src/App.java\` (alterar)\n${F}java\nclass App {\n  int limite() { return 1000; }\n}\n${F}\n`;
    }
    return base.stream(m, msgs, ...rest);
  } };
  let builds = 0;
  const h = hooksFor(root, {});
  h.code.runCommand = async (cmd) => {
    h.seen.commands.push(cmd);
    if (/compile$/.test(cmd) && builds++ === 0) {
      return { code: 1, output: '[INFO] Compiling 3 source files\n[ERROR] COMPILATION ERROR :\n[ERROR] /home/x/app/src/App.java:[2,7] getRoles() in com.project.loginproject.entities.Users cannot override getRoles() in com.project.loginproject.domain.model.UserAccount\n[ERROR]   return type java.util.Set<java.lang.String> is not compatible with java.util.List<com.project.Role>\n[ERROR] -> [Help 1]\n' };
    }
    return { code: 0, output: 'ok' };
  };
  const r = await pipeline.runPhase(llm, s, d.id, 'ph-implementation', h);
  assert.equal(r.failure, null);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /cannot override getRoles\(\)/);
  assert.match(prompts[0], /`src\/App\.java`/); // arquivo citado, relativo à raiz
  assert.match(prompts[0], /superclasses, interfaces/);
  assert.deepEqual(h.seen.commands.slice(0, 2), ['./mvnw -q -B -DskipTests compile', './mvnw -q -B -DskipTests compile']); // mvnw na raiz: usa o wrapper
  assert.match(fs.readFileSync(path.join(root, 'src', 'App.java'), 'utf8'), /return 1000/); // correção gravada
  assert.equal((r.content.match(/### `src\/App\.java`/g) || []).length, 1); // um bloco por arquivo no artefato
  assert.match(r.content, /return 1000/);
  assert.ok(r.steps.some((t) => t.name === 'Correção da compilação 1'));
});

test('0.14.4: continua sem compilar depois de 3 correções → falha com o log; sem JDK → falha de ambiente sem tentar corrigir', async () => {
  const run = async (output) => {
    const root = gitApp();
    const { s, d } = atImplementation();
    const base = fakeLlm(PR_DOC());
    let fixes = 0;
    const llm = { calls: base.calls, pickModel: base.pickModel, stream: async (m, msgs, ...rest) => {
      if (/# Correção da compilação/.test(msgs[1])) { fixes++; return `### \`src/App.java\` (alterar)\n${F}java\nclass App {}\n${F}\n`; }
      return base.stream(m, msgs, ...rest);
    } };
    const h = hooksFor(root, {});
    h.code.runCommand = async (cmd) => { h.seen.commands.push(cmd); return /compile$/.test(cmd) ? { code: 1, output } : { code: 0, output: 'ok' }; };
    const r = await pipeline.runPhase(llm, s, d.id, 'ph-implementation', h);
    return { r, fixes, h };
  };
  const a = await run('[ERROR] /w/src/App.java:[3,5] cannot find symbol\n[ERROR]   symbol:   class Limite\n');
  assert.equal(a.fixes, 3);
  assert.equal(a.r.failure.step, 'Implementar mudança');
  assert.equal(a.r.failure.cause, 'codigo');
  assert.match(a.r.failure.reason, /continua sem compilar depois de 3 correções.*cannot find symbol \| symbol: class Limite/);
  assert.match(a.r.failure.commands[0].tail, /cannot find symbol/);
  assert.ok(a.r.checkpoint); // dá para retomar de Implementar mudança
  assert.equal(a.h.seen.commands.filter((c) => /compile$/.test(c)).length, 4); // 1 + 3 correções; os passos seguintes não rodam
  const b = await run("'mvn' is not recognized as an internal or external command,\noperable program or batch file.\n");
  assert.equal(b.fixes, 0);
  assert.equal(b.r.failure.cause, 'ambiente');
});

test('0.14.4: build.js escolhe o comando pelo projeto, separa os erros, acha os arquivos e traduz ./mvnw no Windows', () => {
  const b = require('../src/core/build');
  const has = (set) => (p) => set.includes(p);
  const cmds = ['./mvnw -q compile', 'mvn -q compile', './gradlew compileJava', 'npm run build --if-present'];
  assert.equal(b.pickBuild(cmds, has(['mvnw', 'pom.xml'])), './mvnw -q compile');
  assert.equal(b.pickBuild(cmds, has(['pom.xml'])), 'mvn -q compile');
  assert.equal(b.pickBuild(cmds, has(['gradlew', 'build.gradle'])), './gradlew compileJava');
  assert.equal(b.pickBuild(cmds, has(['package.json'])), 'npm run build --if-present');
  assert.equal(b.pickBuild(['mvn compile'], has([])), null);
  assert.equal(b.shellCommand('./mvnw -q compile', 'win32'), 'mvnw.cmd -q compile');
  assert.equal(b.shellCommand('./gradlew build', 'win32'), 'gradlew.bat build');
  assert.equal(b.shellCommand('./mvnw -q compile', 'darwin'), './mvnw -q compile');
  const log = '[ERROR] C:\\dev\\loginproject\\src\\main\\java\\com\\p\\Users.java:[20,25] getRoles() in Users cannot override getRoles() in UserAccount\n[ERROR]   return type Set<String> is not compatible with List<Role>\n[ERROR] C:\\dev\\loginproject\\src\\main\\java\\com\\p\\Users.java:[20,25] getRoles() in Users cannot override getRoles() in UserAccount\n[ERROR] -> [Help 1]\n';
  const errs = b.buildErrors(log);
  assert.equal(errs.length, 2);
  assert.deepEqual(b.citedFiles(errs, 'C:\\dev\\loginproject'), ['src/main/java/com/p/Users.java']);
  assert.equal(b.looksEnvironment(log), false);
  assert.equal(b.looksEnvironment('Error: JAVA_HOME is not defined correctly.'), true);
  assert.equal(b.looksEnvironment("'mvnw.cmd' não é reconhecido como um comando interno"), true);
});

test('0.14.4: cabeçalho "compilar:" e aviso sem aplicar-no-workspace', () => {
  const mf = require('../src/core/manifest');
  const m = mf.parseManifest('---\nferramentas: ler-codigo\nao-concluir: aplicar-no-workspace\ncompilar: ./mvnw -q -B -DskipTests compile | mvn -q -B -DskipTests compile\n---\nx');
  assert.deepEqual(m.compile, ['./mvnw -q -B -DskipTests compile', 'mvn -q -B -DskipTests compile']);
  assert.deepEqual(m.warnings, []);
  assert.match(mf.parseManifest('---\ncompilar: mvn compile\n---\n').warnings.join(' '), /inclua "ao-concluir: aplicar-no-workspace"/);
  assert.match(mf.renderHeader({ compilar: ['mvn compile'] }), /compilar: mvn compile/);
});
