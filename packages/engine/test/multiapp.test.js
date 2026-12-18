'use strict';
// 0.8.0: várias aplicações na mesma demanda, identificadas no Solution Design ("Aplicações impactadas"),
// executadas em paralelo, uma parte por repositório no artefato e um PR por repositório.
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
const appsMod = require('../src/core/apps');
const codebase = require('../src/codebase');
const multiapp = require('../src/multiapp');
const workspace = require('../src/workspace');
const delivery = require('../src/delivery');
const { git } = require('../src/git/repo');

const F = '```';
const run = (s, a, p) => dispatch(s, a, p, makeCtx({ listings: MARKETPLACE }));
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `aidlc-${n}-`));
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function gitRepo(files) {
  const root = tmp('app');
  for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), c); }
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'config', 'user.name', 'Teste');
  sh(root, 'config', 'user.email', 'teste@exemplo.test');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-q', '-m', 'inicial');
  return root;
}

const SD = `# Solution Design · PIX-201

## Visão geral
Limite noturno na API e no app (HU-01).

## Aplicações impactadas

| Repositório | O que muda |
|---|---|
| \`org/api-pix\` | endpoint do limite |
| https://github.com/org/app-mobile.git | tela de configuração |
`;

/** Demanda na v4 com tudo aprovado até o Planejamento; o Solution Design lista duas aplicações. */
function atImplementation() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample').state;
  s = run(s, 'setup.complete').state;
  s.workspace.currentMemberId = 'mb-carla';
  const r = run(s, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  s = r.state;
  const d = s.demands.find((x) => x.id === r.result.demandId);
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  for (const f of wf.flatten(v.stages)) {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    if (['discovery', 'inception', 'solution-design', 'planejamento'].includes(f.def.key)) {
      inst.status = 'approved';
      inst.artifacts = [{ id: `a-${f.def.key}`, version: 1, fileName: f.def.artifact.fileName, state: 'approved', createdAt: '2026-12-14T00:00:00Z',
        content: f.def.key === 'solution-design' ? SD : `# ${f.def.name}\n\n## Tarefas\n\nT-01 api: src/Limite.java · T-02 app: src/Tela.kt\n`, provenance: { agent: 'x', skills: [] } }];
    } else inst.status = f.def.key === 'implementacao' ? 'ready' : 'locked';
  }
  d.currentStageId = 'st-engineering';
  const impl = wf.flatten(v.stages).find((f) => f.def.key === 'implementacao').def;
  return { s, d, impl };
}

/** Modelo falso: escreve o arquivo do repositório que o prompt indica. */
function fakeLlm() {
  const prompts = [];
  return {
    prompts,
    pickModel: async () => ({ name: 'modelo-falso' }),
    stream: async (model, messages, onChars, isCanceled, timeout, tools) => {
      const p = messages[1];
      prompts.push(p);
      if (tools) tools.invoke('listar_arquivos', {});
      onChars(10, 'x');
      await new Promise((r) => setTimeout(r, 5)); // dá a vez para a outra aplicação
      const api = /SOMENTE no repositório `org\/api-pix`/.test(p);
      const file = api ? `### \`src/Limite.java\` (criar)\n${F}java\nclass Limite { int valor() { return 1000; } }\n${F}` : `### \`src/Tela.kt\` (alterar)\n${F}kotlin\nclass Tela { val limite = 1000 }\n${F}`;
      const test = api ? `### \`test/LimiteTest.java\` (criar)\n${F}java\nclass LimiteTest {}\n${F}` : `### \`test/TelaTest.kt\` (criar)\n${F}kotlin\nclass TelaTest\n${F}`;
      const doc = `# Implementação · PIX-201\n\n## Descrição do PR\n\nTítulo: limite noturno ${api ? 'na API' : 'no app'}\nHU-01.\n\n## Rastreabilidade\n\n| T-0${api ? 1 : 2} | HU-01 / CA-01.1 | ${api ? 'src/Limite.java' : 'src/Tela.kt'} | testes da tarefa |\n\n## Código de produção\n\n${file}\n\n## Testes automatizados\n\n${test}\n\n## Como validar\n\nRode a suíte de testes do projeto e confira o roteiro manual do CA-01.1.\n`;
      if (/Skill a aplicar agora: Implementar mudança/.test(p)) return doc.slice(doc.indexOf('## Rastreabilidade'), doc.indexOf('## Testes automatizados'));
      if (/Skill a aplicar agora: Escrever testes/.test(p)) return doc.slice(doc.indexOf('## Testes automatizados'), doc.indexOf('## Como validar'));
      if (/Skill a aplicar agora: Validar build/.test(p)) { if (tools) await tools.invoke('executar_comando', { comando: 'npm test' }); return '## Resultado do build e testes\n\nPassou.'; }
      if (/Skill a aplicar agora: Descrever PR/.test(p)) return `${doc.slice(doc.indexOf('## Descrição do PR'), doc.indexOf('## Rastreabilidade'))}\n${doc.slice(doc.indexOf('## Como validar'))}`;
      return doc;
    },
  };
}

test('identificação: o Solution Design lista as aplicações; a Implementação do v4 roda por aplicação', () => {
  const { s, d, impl } = atImplementation();
  const x = lc.phaseOf(s, d.id, impl.id);
  const found = appsMod.appsFor(s, x);
  assert.deepEqual(found.apps.map((a) => a.repo), ['org/api-pix', 'org/app-mobile']);
  assert.equal(found.source.phase, 'Solution Design');
  assert.equal(require('../src/core/capabilities').phaseCaps(s, impl).perApp, true);
});

test('várias aplicações: cada repositório trabalha em paralelo, na própria branch; o artefato junta as partes', async () => {
  const { s, d, impl } = atImplementation();
  const roots = { 'org/api-pix': gitRepo({ 'pom.xml': '<project/>\n' }), 'org/app-mobile': gitRepo({ 'src/Tela.kt': 'class Tela { val limite = 500 }\n' }) };
  const llm = fakeLlm();
  const pauses = [];
  const events = [];
  let running = 0;
  let maxRunning = 0;
  const r = await multiapp.runPerApp(llm, s, d.id, impl.id, {
    apps: appsMod.appsFor(s, lc.phaseOf(s, d.id, impl.id)).apps,
    concurrency: 3,
    isCanceled: () => false,
    onStep: () => {},
    resolve: async (app) => ({ root: roots[app.repo], source: 'clone' }),
    onApp: (e) => { events.push(`${e.repo}:${e.status}`); if (e.status === 'running') maxRunning = Math.max(maxRunning, ++running); if (e.status === 'done') running--; },
    hooksFor: (app, root) => ({
      code: { root, label: app.repo, tree: codebase.tree(root), exists: (p) => codebase.currentOf(root, p).exists, toolsFor: codebase.toolsFor,
        runCommand: async () => ({ code: 0, output: 'ok' }) },
      applyLocal: (o) => workspace.applyToWorkspace({ root, ...o }, { git }),
      pause: async (p) => { pauses.push(`${app.repo} · ${p.name}`); return { action: 'continue', by: 'Carla' }; },
    }),
  });
  assert.equal(maxRunning, 2, 'as duas aplicações rodaram ao mesmo tempo');
  assert.ok(llm.prompts.some((p) => /As outras aplicações desta demanda \(`org\/app-mobile`\)/.test(p)));
  // cada repositório recebeu só os arquivos dele, numa branch aidlc/…, sem commit
  for (const [repo, root] of Object.entries(roots)) {
    assert.match(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), /^aidlc\/pix-\d+-limite-noturno-configuravel$/, repo);
    assert.equal(sh(root, 'log', '--oneline').split('\n').length, 1);
  }
  assert.ok(fs.existsSync(path.join(roots['org/api-pix'], 'src/Limite.java')));
  assert.ok(!fs.existsSync(path.join(roots['org/api-pix'], 'src/Tela.kt')));
  assert.match(fs.readFileSync(path.join(roots['org/app-mobile'], 'src/Tela.kt'), 'utf8'), /1000/);
  assert.deepEqual(pauses.sort(), ['org/api-pix · Validar build', 'org/app-mobile · Validar build']);
  // artefato: uma parte por aplicação; proveniência por aplicação
  const parts = appsMod.splitParts(r.content);
  assert.deepEqual(parts.map((p) => p.repo), ['org/api-pix', 'org/app-mobile']);
  assert.match(parts[0].content, /src\/Limite\.java/);
  assert.doesNotMatch(parts[0].content, /Tela\.kt/);
  assert.equal(r.apps.length, 2);
  assert.ok(r.apps.every((a) => a.workspace && a.workspace.files.length === 2));
  assert.equal(r.validation.ok, true, JSON.stringify(r.validation));
  assert.match(r.validation.code.summary, /api-pix: 2 arquivos .* · org\/app-mobile: 2 arquivos/);
  assert.ok(r.steps.some((st) => /^org\/app-mobile · Validar build$/.test(st.name)));

  // a fase guarda as aplicações; aprovar pede um PR por repositório; o estado do PR agrega os resultados
  const ctx = makeCtx({ listings: MARKETPLACE });
  lc.startRun(s, d.id, impl.id, ctx);
  const art = lc.completeRun(s, d.id, impl.id, ctx, r);
  assert.equal(art.provenance.apps.length, 2);
  s.workspace.currentMemberId = 'mb-bruno';
  lc.approve(s, d.id, impl.id, makeCtx({ listings: MARKETPLACE }));
  const inst = () => lc.phaseOf(s, d.id, impl.id).inst;
  assert.deepEqual(inst().pr.expected, ['org/api-pix', 'org/app-mobile']);
  lc.setPullRequest(s, d.id, impl.id, makeCtx({}), { app: 'org/api-pix', url: 'https://github.com/org/api-pix/pull/7', number: 7, branch: 'aidlc/x', base: 'main', repo: 'org/api-pix' });
  assert.equal(inst().pr.status, 'pending');
  lc.setPullRequest(s, d.id, impl.id, makeCtx({}), { app: 'org/app-mobile', error: 'push recusado' });
  assert.equal(inst().pr.status, 'failed');
  // tentar de novo mantém o PR que já abriu e pede só o que falta
  lc.retryPullRequest(s, d.id, impl.id, makeCtx({}));
  assert.equal(inst().pr.apps['org/api-pix'].number, 7);
  assert.equal(inst().pr.apps['org/app-mobile'], undefined);
  lc.setPullRequest(s, d.id, impl.id, makeCtx({}), { app: 'org/app-mobile', url: 'https://github.com/org/app-mobile/pull/3', number: 3, branch: 'aidlc/x', base: 'main', repo: 'org/app-mobile' });
  assert.equal(inst().pr.status, 'open');
  // a fase seguinte vê os dois PRs no contexto
  const q = wf.flatten(lc.phaseOf(s, d.id, impl.id).version.stages).find((f) => f.def.key === 'quality').def;
  const ctxText = require('../src/pipeline').phaseContext(lc.phaseOf(s, d.id, q.id), s);
  assert.match(ctxText, /`org\/api-pix`: https:\/\/github.com\/org\/api-pix\/pull\/7/);
  assert.match(ctxText, /`org\/app-mobile`: https:\/\/github.com\/org\/app-mobile\/pull\/3/);
});

test('várias aplicações: se uma falha, o artefato sai com a outra e a falha marcada; se todas falham, a execução falha', async () => {
  const { s, d, impl } = atImplementation();
  const root = gitRepo({ 'pom.xml': '<project/>\n' });
  const apps = appsMod.appsFor(s, lc.phaseOf(s, d.id, impl.id)).apps;
  const base = {
    apps, isCanceled: () => false, onStep: () => {},
    hooksFor: (app, r) => ({ code: { root: r, label: app.repo, tree: '', exists: (p) => codebase.currentOf(r, p).exists, toolsFor: codebase.toolsFor, runCommand: async () => ({ code: 0, output: '' }) },
      applyLocal: (o) => workspace.applyToWorkspace({ root: r, ...o }, { git }), pause: async () => ({ action: 'continue' }) }),
  };
  const r = await multiapp.runPerApp(fakeLlm(), s, d.id, impl.id, Object.assign({}, base, {
    resolve: async (app) => { if (app.repo === 'org/app-mobile') throw new Error('não foi possível clonar org/app-mobile: Repository not found'); return { root, source: 'clone' }; },
  }));
  assert.equal(r.validation.ok, false);
  assert.ok(r.validation.missing.includes('org/app-mobile: execução falhou'));
  assert.match(appsMod.splitParts(r.content)[1].content, /## Falha na execução[\s\S]*Repository not found/);
  assert.equal(r.apps[1].failed.includes('Repository not found'), true);
  await assert.rejects(multiapp.runPerApp(fakeLlm(), s, d.id, impl.id, Object.assign({}, base, { resolve: async () => { throw new Error('sem rede'); } })), /org\/api-pix: sem rede · org\/app-mobile: sem rede/);
});

test('PR de uma aplicação: sem a branch local (outra máquina), monta a partir da parte do artefato; corpo cita as outras; links cruzados pela API', async () => {
  const { s, d, impl } = atImplementation();
  const remote = tmp('remote');
  sh(remote, 'init', '-q', '--bare', '-b', 'main');
  const root = gitRepo({ 'pom.xml': '<project/>\n' });
  sh(root, 'remote', 'add', 'origin', remote);
  sh(root, 'push', '-q', '-u', 'origin', 'main');
  sh(root, 'remote', 'set-head', 'origin', 'main');
  const part = `## Descrição do PR\n\nTítulo: limite na API\n\n## Código de produção\n\n### \`src/Limite.java\` (criar)\n${F}java\nclass Limite {}\n${F}\n`;
  const x = lc.phaseOf(s, d.id, impl.id);
  const r = await delivery.openPullRequest({ root, workDir: path.join(tmp('wt'), 'w'), demand: d, phaseDef: x.def, approvedBy: 'Bruno',
    artifact: { id: 'a', version: 1, fileName: '05.md', content: part }, inPlace: { branch: 'aidlc/nao-existe-aqui', base: 'main', files: ['src/Limite.java'] }, related: ['org/app-mobile'] },
  { git, fetch: () => { throw new Error('sem rede'); }, getToken: async () => null });
  assert.match(sh(remote, 'show', `${r.branch}:src/Limite.java`), /class Limite/);
  assert.match(delivery.prText(d, x.def, { content: part, fileName: '05.md', version: 1 }, 'Bruno', ['org/app-mobile']).body, /também altera: `org\/app-mobile`/);

  const calls = [];
  const fetch = async (url, o) => { calls.push(`${o.method} ${url.replace('https://api.github.com/repos/', '')}${o.body ? ` ${JSON.parse(o.body).body.split('## PRs relacionados')[1].trim()}` : ''}`); return { status: 200, json: async () => ({ body: 'corpo original' }) }; };
  const n = await delivery.linkRelated([{ repo: 'org/api-pix', number: 7, url: 'https://github.com/org/api-pix/pull/7' }, { repo: 'org/app-mobile', number: 3, url: 'https://github.com/org/app-mobile/pull/3' }], { fetch, getToken: async () => 'tok-falso' });
  assert.equal(n, 2);
  assert.ok(calls.includes('PATCH org/api-pix/pulls/7 - org/app-mobile#3: https://github.com/org/app-mobile/pull/3'));
  assert.ok(calls.includes('PATCH org/app-mobile/pulls/3 - org/api-pix#7: https://github.com/org/api-pix/pull/7'));
});
