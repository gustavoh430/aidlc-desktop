'use strict';
// Serviço de execução real (extraído da extension.js da v2): provedor falso injetado, Git em pasta com acento.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');
const { dispatch } = require('../src/core/actions');
const { buildFixture, MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const lc = require('../src/core/lifecycle');
const wf = require('../src/core/workflow');
const appsMod = require('../src/core/apps');
const { createRunService, makeSpawnCommand } = require('../src/host');
const { semVsCode } = require('../src/host/run-service');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-hostrun-'));
const gitconfig = path.join(tmp, 'gitconfig');
fs.writeFileSync(gitconfig, '[user]\n\tname = Teste Fictício\n\temail = teste@exemplo.test\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
process.env.GIT_CONFIG_GLOBAL = gitconfig;
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const F = '```';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
function gitRepo(files) {
  const root = path.join(tmp, 'ação', `app-${++seq}`);
  for (const [p, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), c); }
  fs.mkdirSync(root, { recursive: true });
  sh(root, 'init', '-q', '-b', 'main');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-q', '-m', 'inicial');
  return root;
}

const run = (s, a, p) => dispatch(s, a, p, makeCtx({ listings: MARKETPLACE })).state;
function ready() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample');
  s = run(s, 'setup.complete');
  s.workspace.currentMemberId = 'mb-bruno';
  return s;
}

const SD_APPS = `# Solution Design · PIX-201

## Visão geral
Limite noturno na API e no app (HU-01).

## Aplicações impactadas

| Repositório | O que muda |
|---|---|
| \`org/api-pix\` | endpoint do limite |
| https://github.com/org/app-mobile.git | tela de configuração |
`;
const SD_SEM_APPS = '# Solution Design · PIX-201\n\n## Visão geral\nLimite noturno no app (HU-01).\n';

/** Demanda na v4 com tudo aprovado até o Planejamento (como no multiapp.test.js). */
function atImplementation(sd) {
  let s = buildFixture();
  s = run(s, 'setup.fillExample');
  s = run(s, 'setup.complete');
  s.workspace.currentMemberId = 'mb-carla';
  const r = dispatch(s, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' }, makeCtx({ listings: MARKETPLACE }));
  s = r.state;
  const d = s.demands.find((x) => x.id === r.result.demandId);
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  for (const f of wf.flatten(v.stages)) {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    if (['discovery', 'inception', 'solution-design', 'planejamento'].includes(f.def.key)) {
      inst.status = 'approved';
      inst.artifacts = [{ id: `a-${f.def.key}`, version: 1, fileName: f.def.artifact.fileName, state: 'approved', createdAt: '2026-12-14T00:00:00Z',
        content: f.def.key === 'solution-design' ? sd : `# ${f.def.name}\n\n## Tarefas\n\nT-01 api: src/Limite.java · T-02 app: src/Tela.kt\n`, provenance: { agent: 'x', skills: [] } }];
    } else inst.status = f.def.key === 'implementacao' ? 'ready' : 'locked';
  }
  d.currentStageId = 'st-engineering';
  const impl = wf.flatten(v.stages).find((f) => f.def.key === 'implementacao').def;
  return { s, d, impl };
}

/** Resposta padrão: as seções pedidas no prompt (como o provedor falso do pacote providers). */
function padrao(prompt) {
  const titulos = [...prompt.matchAll(/^- "## (.+?)"/gm)].map((m) => m[1]);
  const h1 = (prompt.match(/Comece com "(# .+?)"/) || [])[1] || '# Artefato';
  const corpo = titulos.map((t) => `## ${t}\n\nConteúdo para "${t}" (suposição).\n`).join('\n');
  if (/# Correção|# O que devolver/.test(prompt) && titulos.length) return corpo;
  return `${h1}\n\n${corpo || 'Conteúdo.\n'}`;
}

/** Implementação: escreve o arquivo do repositório que o prompt indica (como o fakeLlm do multiapp.test.js). */
async function implementacao(messages, tools) {
  const p = messages[1];
  if (tools) tools.invoke('listar_arquivos', {});
  const api = /SOMENTE no repositório `org\/api-pix`/.test(p);
  const file = api ? `### \`src/Limite.java\` (criar)\n${F}java\nclass Limite { int valor() { return 1000; } }\n${F}` : `### \`src/Tela.kt\` (alterar)\n${F}kotlin\nclass Tela { val limite = 1000 }\n${F}`;
  const tst = api ? `### \`test/LimiteTest.java\` (criar)\n${F}java\nclass LimiteTest {}\n${F}` : `### \`test/TelaTest.kt\` (criar)\n${F}kotlin\nclass TelaTest\n${F}`;
  const doc = `# Implementação · PIX-201\n\n## Descrição do PR\n\nTítulo: limite noturno ${api ? 'na API' : 'no app'}\nHU-01.\n\n## Rastreabilidade\n\n| T-0${api ? 1 : 2} | HU-01 / CA-01.1 | ${api ? 'src/Limite.java' : 'src/Tela.kt'} | testes da tarefa |\n\n## Código de produção\n\n${file}\n\n## Testes automatizados\n\n${tst}\n\n## Como validar\n\nRode a suíte de testes do projeto e confira o roteiro manual do CA-01.1.\n`;
  if (/Skill a aplicar agora: Implementar mudança/.test(p)) return doc.slice(doc.indexOf('## Rastreabilidade'), doc.indexOf('## Testes automatizados'));
  if (/Skill a aplicar agora: Escrever testes/.test(p)) return doc.slice(doc.indexOf('## Testes automatizados'), doc.indexOf('## Como validar'));
  if (/Skill a aplicar agora: Validar build/.test(p)) { if (tools) await tools.invoke('executar_comando', { comando: 'npm test' }); return '## Resultado do build e testes\n\nPassou.'; }
  if (/Skill a aplicar agora: Descrever PR/.test(p)) return `${doc.slice(doc.indexOf('## Descrição do PR'), doc.indexOf('## Rastreabilidade'))}\n${doc.slice(doc.indexOf('## Como validar'))}`;
  return doc;
}

/** Provedor falso com a interface Provider (spec 6.4). */
function fakeProvider(o = {}) {
  const p = {
    id: 'falso', label: 'Falso', calls: [], availableCalls: 0,
    available: async () => { p.availableCalls++; return typeof o.available === 'function' ? o.available(p.availableCalls) : (o.available || { ok: true }); },
    listModels: async () => o.models || [{ id: 'falso-1', name: 'falso-1' }],
    pickModel: async (pref) => ({ id: pref || 'falso-1', name: pref || 'falso-1' }),
    stream: async (model, messages, onChars, { signal, tools } = {}) => {
      p.calls.push(messages);
      if (o.failAt === p.calls.length) throw new Error('o provedor recusou o pedido');
      const out = await (o.respond || ((m) => padrao(m[m.length - 1])))(messages, tools, p);
      if (signal && signal.aborted) throw new Error('abortado');
      onChars(out.length, out);
      return out;
    },
    complete: async () => '',
  };
  return p;
}

/** asLlm mínimo, com a mesma interface do pacote providers (o motor não importa os provedores). */
function fakeAsLlm(provider, { onFallback } = {}) {
  return {
    async pickModel(family) {
      if (family && family !== 'auto') {
        const models = await provider.listModels();
        if (!models.some((m) => m.id === family || m.name === family)) {
          const e = await provider.pickModel(null);
          if (onFallback) onFallback(family, e.name);
          return e;
        }
      }
      return provider.pickModel(family && family !== 'auto' ? family : null);
    },
    async stream(model, messages, onChars, isCanceled, timeoutMs, tools) {
      const ac = new AbortController();
      const poll = setInterval(() => { if (isCanceled && isCanceled()) ac.abort(); }, 20);
      const aborted = new Promise((_, rej) => ac.signal.addEventListener('abort', () => rej(new Error('cancelada')), { once: true }));
      aborted.catch(() => {});
      try { return await Promise.race([provider.stream(model, messages, onChars, { signal: ac.signal, tools }), aborted]); } finally { clearInterval(poll); }
    },
    label(model) { return (model && model.name) || provider.label; },
  };
}

function makeService(o = {}) {
  const seen = { logs: [], events: [], notify: [], confirms: [], edits: [], pauses: [], closed: [], spawns: [], steps: [] };
  const values = Object.assign({ copilotGeneration: true, parallelApps: 3, chatDetail: 'resumo' }, o.settings);
  const provider = o.provider || fakeProvider(o.providerOpts);
  let svc;
  const ui = {
    notify: (level, text, action) => seen.notify.push({ level, text, action }),
    runEvent: (ev) => seen.events.push(ev),
    confirmCommand: async (req) => { seen.confirms.push(req); return o.confirmCommand ? o.confirmCommand(req) : true; },
    ...(o.confirmEdit ? { confirmEdit: async (req) => { seen.edits.push(req); return o.confirmEdit(req); } } : {}),
    askPause: (p) => { seen.pauses.push(p); setImmediate(() => (o.onPause ? o.onPause(p, svc, seen) : svc.decidePause(p.id, 'continue'))); },
    closePause: (id) => seen.closed.push(id),
  };
  svc = createRunService({
    engine: { state: o.state || ready() },
    asLlm: fakeAsLlm,
    runPhaseJob: o.runPhaseJob,
    getProvider: () => provider,
    settings: { get: (k) => values[k] },
    ui,
    log: (ch, l) => seen.logs.push([ch, l]),
    delivery: { codeRoot: () => o.root || null, resolveApp: async (repo) => ({ root: o.roots[repo], source: 'clone' }) },
    platform: 'linux',
    spawnCommand: o.spawnCommand || (async (cmd, opts) => { seen.spawns.push({ cmd, cwd: opts.cwd }); return { code: 0, output: 'ok' }; }),
  });
  const hooks = { onStep: (i, st, pr) => seen.steps.push([i, st, pr]), isCanceled: o.isCanceled || (() => false) };
  return { svc, seen, provider, hooks, values };
}
const execucao = (seen) => seen.logs.filter(([c]) => c === 'execucao').map(([, l]) => l);

test('portas: createRunService confere as portas que usa', () => {
  assert.throws(() => createRunService({ asLlm: fakeAsLlm, getProvider: () => null, settings: { get: () => null }, ui: { notify() {} }, log() {}, delivery: { codeRoot() {}, resolveApp() {} } }),
    /Portas faltando: ui\.runEvent, ui\.confirmCommand, ui\.askPause, ui\.closePause/);
});

test('run: fase sem código gera o artefato e registra os passos no canal execucao', async () => {
  const { svc, seen, hooks } = makeService();
  const r = await svc.run(ready(), 'dm-pix-123', 'ph-discovery', hooks);
  assert.equal(r.failure, null);
  assert.ok(r.content.startsWith('# '));
  assert.equal(r.model, 'falso-1');
  const L = execucao(seen);
  assert.match(L[0], /PIX-123 · Discovery · pipeline com \d+ passo\(s\): agente /);
  assert.ok(L.some((l) => /passo 1 concluído\./.test(l)));
  assert.ok(L.some((l) => /artefato gerado por falso-1/.test(l)));
  assert.ok(seen.steps.some(([, st]) => st === 'done'), 'o progresso chega ao motor');
  assert.deepEqual([...new Set(seen.events.map((e) => e.type))].sort(), ['done', 'plan', 'step', 'stepDone']);
  assert.ok(seen.events.every((e) => e.demandId === 'dm-pix-123' && e.phaseId === 'ph-discovery'));
  assert.equal(seen.events.find((e) => e.type === 'step').model, 'falso-1');
  assert.ok(!seen.events.some((e) => e.type === 'text'), 'sem texto no modo resumo');
  assert.equal(seen.notify.length, 0);
  assert.equal(svc.realRuns(), true);

  // modo completo: eventos de texto
  const c = makeService({ settings: { chatDetail: 'completo', copilotGeneration: false } });
  await c.svc.run(ready(), 'dm-pix-123', 'ph-discovery', c.hooks);
  assert.ok(c.seen.events.some((e) => e.type === 'text' && e.chunk));
  assert.equal(c.svc.realRuns(), false);
});

test('run: fase que aplica código grava na branch aidlc/… e emite "applied"', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'src/Tela.kt': 'class Tela { val limite = 500 }\n' });
  const { svc, seen, hooks } = makeService({ state: s, root, providerOpts: { respond: implementacao } });
  const r = await svc.run(s, d.id, impl.id, hooks);
  assert.equal(r.failure, null, JSON.stringify(r.failure));
  assert.match(sh(root, 'rev-parse', '--abbrev-ref', 'HEAD'), /^aidlc\/pix-\d+-limite-noturno-configuravel$/);
  assert.match(fs.readFileSync(path.join(root, 'src', 'Tela.kt'), 'utf8'), /1000/);
  const applied = seen.events.filter((e) => e.type === 'applied');
  assert.ok(applied.length >= 1);
  assert.ok(applied[0].files.some((f) => f.path === 'src/Tela.kt'));
  assert.equal(seen.events.find((e) => e.type === 'plan').code, path.basename(root));
  assert.ok(seen.logs.some(([c, l]) => c === 'git' && /^ {2}git /.test(l)), 'o git vai para o canal git');
  assert.ok(execucao(seen).some((l) => l.includes(`aplicados em ${root} na branch aidlc/`)));
  // o comando do "Validar build" foi confirmado e rodou na pasta
  assert.equal(seen.confirms.length, 1);
  assert.equal(seen.confirms[0].command, 'npm test');
  assert.equal(seen.confirms[0].root, root);
  assert.deepEqual(seen.spawns, [{ cmd: 'npm test', cwd: root }]);
  assert.equal(seen.pauses.length, 1);
  assert.equal(seen.pauses[0].name, 'Validar build');
});

test('run: por aplicação com 2 aplicações e parallelApps=1 roda uma de cada vez e junta as partes', async () => {
  const { s, d, impl } = atImplementation(SD_APPS);
  const roots = { 'org/api-pix': gitRepo({ 'pom.xml': '<project/>\n' }), 'org/app-mobile': gitRepo({ 'src/Tela.kt': 'class Tela { val limite = 500 }\n' }) };
  let running = 0;
  let max = 0;
  const respond = async (m, tools) => { running++; max = Math.max(max, running); await sleep(5); try { return await implementacao(m, tools); } finally { running--; } };
  const { svc, seen, hooks } = makeService({ state: s, roots, settings: { parallelApps: 1 }, providerOpts: { respond } });
  const r = await svc.run(s, d.id, impl.id, hooks);
  assert.equal(max, 1, 'uma aplicação de cada vez');
  assert.deepEqual(appsMod.splitParts(r.content).map((p) => p.repo), ['org/api-pix', 'org/app-mobile']);
  const apps = seen.events.filter((e) => e.type === 'app').map((e) => `${e.repo}:${e.status}`);
  assert.deepEqual(apps, ['org/api-pix:resolving', 'org/api-pix:running', 'org/api-pix:done', 'org/app-mobile:resolving', 'org/app-mobile:running', 'org/app-mobile:done']);
  assert.ok(execucao(seen).some((l) => /\[org\/api-pix\] trabalhando em .* \(clone do app\)$/.test(l)));
  assert.ok(seen.events.some((e) => e.type === 'step' && e.app === 'org/api-pix'));
  assert.deepEqual(seen.pauses.map((p) => p.name).sort(), ['org/api-pix · Validar build', 'org/app-mobile · Validar build']);
  assert.ok(seen.confirms.some((c) => c.label.endsWith(' · org/api-pix')));
});

test('run: retomar (resume) continua do passo guardado', async () => {
  const s = ready();
  const a = makeService({ state: s, providerOpts: { failAt: 2 } });
  const e = await svc0(a, s);
  assert.ok(e.checkpoint, 'o erro leva o ponto de retomada');
  assert.equal(e.stepIndex, 1);
  const s2 = JSON.parse(JSON.stringify(s));
  const inst = lc.phaseOf(s2, 'dm-pix-123', 'ph-solution').inst;
  inst.run = { resume: true };
  inst.resume = e.checkpoint;
  const b = makeService({ state: s2 });
  const r = await b.svc.run(s2, 'dm-pix-123', 'ph-solution', b.hooks);
  assert.ok(r.content);
  assert.match(b.provider.calls[0][1], /Skill a aplicar agora/, 'a primeira chamada já é a skill do passo 2');
  assert.ok(execucao(b.seen).some((l) => /retomando do passo 2/.test(l)));
  assert.deepEqual(b.seen.steps[0], [0, 'done', 100]);
});
async function svc0(a, s) {
  try { await a.svc.run(s, 'dm-pix-123', 'ph-solution', a.hooks); } catch (e) { return e; }
  throw new Error('deveria falhar');
}

test('run: provedor indisponível rejeita com o motivo + a dica e não chama stream', async () => {
  const { svc, provider, hooks, seen } = makeService({ providerOpts: { available: { ok: false, motivo: 'A Copilot CLI não está instalada' } } });
  await assert.rejects(svc.run(ready(), 'dm-pix-123', 'ph-discovery', hooks),
    (e) => e.message === 'A Copilot CLI não está instalada. Ou desligue "Geração com IA" em Configurações.');
  assert.equal(provider.calls.length, 0);
  assert.equal(seen.notify[0].level, 'warn');
});

test('run: available falho não fica em cache; o seguinte, ok, fica', async () => {
  const { svc, provider, hooks } = makeService({ providerOpts: { available: (n) => (n === 1 ? { ok: false, motivo: 'Sem login.' } : { ok: true }) } });
  await assert.rejects(svc.run(ready(), 'dm-pix-123', 'ph-discovery', hooks), /^Error: Sem login\. Ou desligue/);
  await svc.run(ready(), 'dm-pix-123', 'ph-discovery', hooks);
  await svc.run(ready(), 'dm-pix-123', 'ph-discovery', hooks);
  assert.equal(provider.availableCalls, 2, 'a falha foi perguntada de novo; o ok ficou guardado');
});

test('run: comando recusado não roda; cancelar durante a confirmação não roda depois do "Executar"; cancelar durante o comando mata a árvore', async () => {
  // recusado: a compilação (pom.xml) não roda e o passo falha por ambiente
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'pom.xml': '<project/>\n', 'src/Tela.kt': 'class Tela\n' });
    const { svc, seen, hooks } = makeService({ state: s, root, providerOpts: { respond: implementacao }, confirmCommand: () => false });
    const r = await svc.run(s, d.id, impl.id, hooks);
    assert.equal(seen.spawns.length, 0);
    assert.ok(r.failure && /não autorizou compilar/.test(r.failure.reason));
    assert.ok(seen.events.some((e) => e.type === 'command' && e.refused));
    assert.match(r.log, /falha em Implementar mudança/);
  }
  // cancelar durante a confirmação: o sinal aborta; mesmo com "Executar" depois, nada roda
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'pom.xml': '<project/>\n', 'src/Tela.kt': 'class Tela\n' });
    let canceled = false;
    let abortou = false;
    const confirmCommand = async (req) => { canceled = true; await new Promise((r) => req.signal.addEventListener('abort', r)); abortou = true; return true; };
    const { svc, seen, hooks } = makeService({ state: s, root, providerOpts: { respond: implementacao }, confirmCommand, isCanceled: () => canceled });
    await assert.rejects(svc.run(s, d.id, impl.id, hooks), /^Error: cancelada$/);
    assert.equal(abortou, true);
    assert.equal(seen.spawns.length, 0);
    assert.equal(seen.notify.length, 0, 'cancelar não avisa falha');
  }
  // cancelar durante o comando: o grupo do processo morre (spawn real do serviço, com spawn falso)
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'pom.xml': '<project/>\n', 'src/Tela.kt': 'class Tela\n' });
    let canceled = false;
    const kills = [];
    const spawned = [];
    let canceledAt = 0;
    let child = null;
    const spawn = (cmd, args, opts) => {
      const ch = new EventEmitter();
      child = ch;
      ch.pid = 4242;
      ch.stdout = new EventEmitter();
      ch.stderr = new EventEmitter();
      spawned.push({ cmd, args, opts });
      setTimeout(() => { canceled = true; canceledAt = Date.now(); }, 30);
      return ch;
    };
    const spawnCommand = makeSpawnCommand({ spawn, platform: 'linux', killProcess: (pid, sig) => { kills.push([pid, sig]); setImmediate(() => child.emit('close', null)); } });
    const { svc, hooks } = makeService({ state: s, root, providerOpts: { respond: implementacao }, isCanceled: () => canceled, spawnCommand });
    await assert.rejects(svc.run(s, d.id, impl.id, hooks), /^Error: cancelada$/);
    // o processo morto fecha na hora: nem a espera de 2 s do neto que segura a saída entra na conta
    assert.ok(Date.now() - canceledAt < 1500, `levou ${Date.now() - canceledAt} ms depois do cancelamento`);
    assert.deepEqual(spawned[0].args, ['-c', 'mvn -q -B -DskipTests compile']);
    assert.equal(spawned[0].opts.detached, true);
    assert.equal(spawned[0].opts.cwd, root);
    assert.deepEqual(kills, [[-4242, 'SIGKILL']]);
  }
});

test('spawnCommand: no Windows mata a árvore com taskkill /T /F; tempo esgotado também mata', async () => {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    const ch = new EventEmitter();
    ch.pid = 777;
    ch.stdout = new EventEmitter();
    ch.stderr = new EventEmitter();
    calls.push({ cmd, args, opts, ch });
    if (cmd === 'taskkill') setImmediate(() => calls[0].ch.emit('close', 1));
    return ch;
  };
  const sc = makeSpawnCommand({ spawn, platform: 'win32' });
  let canceled = false;
  setTimeout(() => { canceled = true; }, 20);
  const r = await sc('npm test', { cwd: 'C:\\app', isCanceled: () => canceled });
  assert.equal(calls[0].cmd, 'npm test');
  assert.equal(calls[0].opts.shell, true);
  assert.deepEqual([calls[1].cmd, calls[1].args], ['taskkill', ['/PID', '777', '/T', '/F']]);
  assert.equal(r.canceled, true);
  const calls2 = [];
  const sc2 = makeSpawnCommand({ spawn: (c, a, o) => { const ch = new EventEmitter(); ch.pid = 9; ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); calls2.push(c); return ch; }, platform: 'linux', killProcess: () => {} });
  const r2 = await sc2('sleep 99', { cwd: tmp, timeout: 30 });
  assert.equal(r2.timedOut, true);
  assert.equal(r2.code, 1);
});

test('spawnCommand real: saída, código e cancelamento que mata o neto', { skip: process.platform === 'win32' }, async () => {
  const sc = makeSpawnCommand();
  const dir = path.join(tmp, 'ação', 'cmd');
  fs.mkdirSync(dir, { recursive: true });
  const ok = await sc('echo olá; exit 3', { cwd: dir });
  assert.equal(ok.code, 3);
  assert.match(ok.output, /olá/);
  const pidFile = path.join(dir, 'neto.pid');
  let canceled = false;
  const p = sc(`sleep 30 & echo $! > "${pidFile}"; wait`, { cwd: dir, isCanceled: () => canceled });
  for (let i = 0; i < 50 && !fs.existsSync(pidFile); i++) await sleep(20);
  const neto = Number(fs.readFileSync(pidFile, 'utf8').trim());
  canceled = true;
  const r = await p;
  assert.equal(r.canceled, true);
  await sleep(100);
  assert.throws(() => process.kill(neto, 0), /ESRCH/, 'o neto morreu junto');
});

test('run: pausa redo com nota repete o passo; stop encerra; cancelar rejeita e fecha a pausa; redo sem nota é recusado', async () => {
  // redo sem nota é recusado; com nota, o passo repete com a nota; depois continua
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
    const respostas = [];
    let n = 0;
    const onPause = (p, svc) => {
      n++;
      if (n === 1) {
        respostas.push(svc.decidePause(p.id, 'redo'));
        respostas.push(svc.decidePause(p.id, 'redo', 'x'.repeat(2001)));
        respostas.push(svc.decidePause(p.id, 'pular', 'nota'));
        respostas.push(svc.decidePause(p.id, 'redo', 'falta o teste do CA-01.2'));
        respostas.push(svc.decidePause(p.id, 'continue'));
      } else svc.decidePause(p.id, 'continue');
    };
    const { svc, seen, hooks, provider } = makeService({ state: s, root, providerOpts: { respond: implementacao }, onPause });
    const r = await svc.run(s, d.id, impl.id, hooks);
    assert.deepEqual(respostas.map((x) => x.ok), [false, false, false, true, false]);
    assert.match(respostas[0].motivo, /ajustar/);
    assert.equal(seen.pauses.length, 2, 'o passo repetiu e pausou de novo');
    assert.ok(provider.calls.some((m) => m[1].includes('falta o teste do CA-01.2')), 'a nota foi para o prompt');
    assert.ok(execucao(seen).some((l) => /pausa em Validar build: redo por Carla Souza \("falta o teste do CA-01.2"\)/.test(l)));
    assert.equal(r.failure, null);
    assert.ok(seen.notify.some((x) => x.level === 'info' && /já foi decidida/.test(x.text)));
  }
  // stop encerra
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
    const { svc, hooks } = makeService({ state: s, root, providerOpts: { respond: implementacao }, onPause: (p, sv) => sv.decidePause(p.id, 'stop') });
    await assert.rejects(svc.run(s, d.id, impl.id, hooks), /parada na pausa de "Validar build" por Carla/);
  }
  // cancelar com a pausa aberta: rejeita com "cancelada" e fecha a janela
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
    let canceled = false;
    const { svc, seen, hooks } = makeService({ state: s, root, providerOpts: { respond: implementacao }, isCanceled: () => canceled, onPause: () => { canceled = true; } });
    await assert.rejects(svc.run(s, d.id, impl.id, hooks), /^Error: cancelada$/);
    assert.deepEqual(seen.closed, [seen.pauses[0].id]);
    assert.equal(svc.decidePause(seen.pauses[0].id, 'continue').ok, false, 'a pausa foi liberada');
  }
});

test('run: modelo indisponível → automático e a troca no log', async () => {
  const s = ready();
  const x = lc.phaseOf(s, 'dm-pix-123', 'ph-discovery');
  const agent = s.catalog.agents.find((a) => a.id === x.def.agent.id);
  assert.ok(agent, 'a fase tem agente no catálogo');
  agent.model = 'gpt-inexistente';
  const { svc, seen, hooks } = makeService({ state: s });
  const r = await svc.run(s, 'dm-pix-123', 'ph-discovery', hooks);
  assert.equal(r.model, 'falso-1');
  assert.ok(execucao(seen).some((l) => l.endsWith('modelo "gpt-inexistente" indisponível no provedor; usando falso-1')));
});

test('run: falha → aviso "warn" com a ação openFailureLog e e.log preenchido; mensagem do VS Code traduzida', async () => {
  // falha do provedor no passo 2
  const a = makeService({ providerOpts: { failAt: 2 } });
  const e = await svc0(a, ready());
  assert.match(e.log, /falhou \(skill .+\): o provedor recusou o pedido/);
  assert.equal(a.seen.notify.length, 1);
  const n = a.seen.notify[0];
  assert.equal(n.level, 'warn');
  assert.match(n.text, /^AI-DLC: a execução de PIX-123 · Solution Design falhou em .+: o provedor recusou o pedido\.$/);
  assert.deepEqual(n.action, { label: 'Ver o log completo', command: 'openFailureLog', demandId: 'dm-pix-123', phaseId: 'ph-solution' });
  assert.ok(a.seen.events.some((ev) => ev.type === 'error'));
  // fase que aplica código sem pasta de trabalho: a mensagem da pipeline perde o "VS Code"
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const b = makeService({ state: s, root: null, providerOpts: { respond: implementacao } });
  await assert.rejects(b.svc.run(s, d.id, impl.id, b.hooks), (err) => /está aberta como pasta de trabalho/.test(err.message) && !/VS Code/.test(err.message));
  assert.ok(!/VS Code/.test(b.seen.notify[0].text));
  assert.ok(!execucao(b.seen).some((l) => /VS Code/.test(l)));
});

test('semVsCode: a mensagem sem modelo vira uma frase só, neutra quanto ao provedor', () => {
  const orig = 'nenhum modelo do Copilot disponível nesta máquina. Entre no GitHub Copilot no VS Code ou desligue "aidlcFig.copilotGeneration" para usar o template simulado';
  const out = semVsCode(orig);
  assert.equal(out, 'nenhum modelo disponível no provedor escolhido. Confira o provedor e o modelo em Configurações, ou desligue "Geração com IA" para usar o template simulado');
  assert.equal((out.match(/Configurações/g) || []).length, 1);
  assert.ok(!/Copilot|VS Code|aidlcFig/.test(out));
});

test('spawnCommand: o stdin do comando é ignorado em todas as plataformas (comando que pergunta não trava)', async () => {
  for (const platform of ['win32', 'linux']) {
    const seenOpts = [];
    const spawn = (cmd, args, opts) => { seenOpts.push(opts); const ch = new EventEmitter(); ch.pid = 1; ch.stdout = new EventEmitter(); ch.stderr = new EventEmitter(); setImmediate(() => ch.emit('close', 0)); return ch; };
    const sc = makeSpawnCommand({ spawn, platform, killProcess: () => {} });
    await sc('echo oi', { cwd: '.' });
    assert.deepEqual(seenOpts[0].stdio, ['ignore', 'pipe', 'pipe'], platform);
  }
});

test('run: branch alheia sugerida pelo filho não permite sobrescrever edição pendente', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'x.txt': 'original' });
  sh(root, 'switch', '-c', 'aidlc/outra');
  fs.writeFileSync(path.join(root, 'x.txt'), 'pendente');
  const runPhaseJob = async (_, ports) => {
    await ports.hooksFor(null).applyLocal({ files: [{ path: 'x.txt', action: 'alterar', content: 'nova' }],
      previous: { branch: 'aidlc/outra', base: 'main' }, demand: d });
    return { content: 'ok', model: 'm' };
  };
  const { svc, hooks } = makeService({ root, state: s, runPhaseJob });
  await assert.rejects(svc.run(s, d.id, impl.id, hooks), /mudanças não commitadas/);
  assert.equal(fs.readFileSync(path.join(root, 'x.txt'), 'utf8'), 'pendente');
});

test('run: usa a branch da aplicação e mantém a última gravação na mesma branch', async () => {
  const { s, d, impl } = atImplementation(SD_APPS);
  const root = gitRepo({ 'x.txt': 'original' });
  sh(root, 'switch', '-c', 'aidlc/api');
  sh(root, 'switch', 'main');
  const inst = d.phases.find(p => p.phaseId === impl.id);
  inst.artifacts = [{ provenance: { apps: [
    { repo: 'org/app-mobile', workspace: { branch: 'aidlc/mobile', base: 'main' } },
    { repo: 'org/api-pix', workspace: { branch: 'aidlc/api', base: 'main' } },
  ] } }];
  const runPhaseJob = async (_, ports) => {
    await ports.resolveApp('org/api-pix');
    const h = ports.hooksFor('org/api-pix');
    for (const content of ['um', 'dois']) {
      const r = await h.applyLocal({ files: [{ path: 'x.txt', action: 'alterar', content }], demand: d });
      assert.equal(r.branch, 'aidlc/api');
    }
    return { content: 'ok', model: 'm' };
  };
  const { svc, hooks } = makeService({ roots: { 'org/api-pix': root }, state: s, runPhaseJob });
  await svc.run(s, d.id, impl.id, hooks);
  assert.equal(fs.readFileSync(path.join(root, 'x.txt'), 'utf8'), 'dois');
});

test('run: não persiste branch inventada em checkpoint ou resultado para uso na próxima execução', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'x.txt': 'original' });
  const forged = { branch: 'aidlc/outra', base: 'main', files: [] };
  for (const failed of [true, false]) {
    const runPhaseJob = async () => {
      if (failed) throw Object.assign(new Error('falha'), { checkpoint: { local: forged } });
      return { content: 'ok', model: 'm', workspace: forged };
    };
    const { svc, hooks } = makeService({ root, state: s, runPhaseJob });
    if (failed) await assert.rejects(svc.run(s, d.id, impl.id, hooks), e => e.message === 'falha' && !e.checkpoint);
    else await assert.rejects(svc.run(s, d.id, impl.id, hooks), /branch inválida/);
  }
});

// ---- Modo agente (incremento 7) ----

/** Como `implementacao`, mas os arquivos mudam por ferramenta quando o passo tem as ferramentas de edição. */
function agente(log) {
  return async (messages, tools) => {
    const p = messages[1];
    const names = tools ? tools.defs.map((d) => d.name) : [];
    log.push({ prompt: p, names });
    const edita = names.includes('escrever_arquivo');
    if (edita && /Skill a aplicar agora: Implementar mudança/.test(p)) {
      log.push({ out: await tools.invoke('editar_arquivo', { caminho: 'src/Tela.kt', trecho_atual: 'class Tela', trecho_novo: 'class Tela { val limite = 1000 }\n// fim' }) });
      log.push({ out: await tools.invoke('ler_arquivo', { caminho: 'src/Tela.kt' }) });
      return '## Rastreabilidade\n\n| T-02 | HU-01 / CA-01.1 | src/Tela.kt | testes da tarefa |\n\n## Código de produção\n\nA tela mostra o limite (mudança por ferramenta).\n';
    }
    if (edita && /Skill a aplicar agora: Escrever testes/.test(p)) {
      log.push({ out: await tools.invoke('escrever_arquivo', { caminho: 'test/TelaTest.kt', conteudo: 'class TelaTest\n' }) });
      return '## Testes automatizados\n\nUm teste para o CA-01.1.\n';
    }
    if (edita && !/Skill a aplicar agora/.test(p)) { // agente: rascunho sem blocos
      const doc = await implementacao(messages, null);
      return doc.replace(/### `[^`]+` \((criar|alterar)\)\n```\w*\n[^`]*```\n?/g, '');
    }
    return implementacao(messages, tools);
  };
}

test('modo agente: o agente muda o código por ferramenta, a pessoa autoriza cada arquivo e os blocos entram no artefato', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
  const log = [];
  const { svc, seen, hooks } = makeService({ state: s, root, settings: { agentMode: true }, providerOpts: { respond: agente(log) }, confirmEdit: () => 'permitir' });
  const r = await svc.run(s, d.id, impl.id, hooks);
  assert.ok(!r.failure, r.failure && r.failure.reason);
  assert.deepEqual(seen.edits.map((e) => [e.path, e.action]), [['src/Tela.kt', 'alterar'], ['test/TelaTest.kt', 'criar']]);
  assert.ok(seen.edits.every((e) => e.root === root && typeof e.lines === 'number' && e.signal));
  assert.ok(log.some((l) => l.out && /versão pendente deste passo[\s\S]*\/\/ fim/.test(l.out)), 'ler_arquivo vê o pendente');
  assert.ok(log.some((l) => l.prompt && /modo agente/.test(l.prompt)), 'o prompt explica as ferramentas');
  // os blocos entram nas seções de código e de testes
  const prod = r.content.indexOf('## Código de produção');
  const tst = r.content.indexOf('## Testes automatizados');
  const blocoTela = r.content.indexOf('### `src/Tela.kt` (alterar)');
  const blocoTeste = r.content.indexOf('### `test/TelaTest.kt` (criar)');
  assert.ok(prod >= 0 && blocoTela > prod && blocoTela < tst, 'bloco da tela na seção de código');
  assert.ok(blocoTeste > tst, 'bloco do teste na seção de testes');
  // gravado na branch aidlc/…, nunca na main
  const applied = seen.events.filter((e) => e.type === 'applied');
  assert.ok(applied.length >= 2);
  const branch = applied[applied.length - 1].branch;
  assert.match(branch, /^aidlc\//);
  assert.equal(fs.readFileSync(path.join(root, 'src/Tela.kt'), 'utf8'), 'class Tela { val limite = 1000 }\n// fim\n');
  assert.equal(fs.readFileSync(path.join(root, 'test/TelaTest.kt'), 'utf8'), 'class TelaTest\n');
  assert.equal(sh(root, 'show', 'main:src/Tela.kt'), 'class Tela');
  // rastro no log e nos eventos
  assert.ok(seen.events.some((e) => e.type === 'edit' && e.path === 'src/Tela.kt' && !e.refused));
  assert.ok(execucao(seen).some((l) => /modo agente/.test(l)));
  assert.ok(seen.events.some((e) => e.type === 'plan' && e.agent === true));
});

test('modo agente: "todos" autoriza o resto da execução; recusa não grava nada', async () => {
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
    const { svc, seen, hooks } = makeService({ state: s, root, settings: { agentMode: true }, providerOpts: { respond: agente([]) }, confirmEdit: () => 'todos' });
    await svc.run(s, d.id, impl.id, hooks);
    assert.equal(seen.edits.length, 1, 'só a primeira pergunta');
    assert.equal(seen.events.filter((e) => e.type === 'edit' && !e.refused).length, 2);
  }
  {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
    const log = [];
    const { svc, seen, hooks } = makeService({ state: s, root, settings: { agentMode: true }, providerOpts: { respond: agente(log) }, confirmEdit: () => 'recusar' });
    try { await svc.run(s, d.id, impl.id, hooks); } catch (e) { assert.match(e.message, /não pôde aplicar|nenhum arquivo/); }
    assert.ok(seen.edits.length >= 1);
    assert.ok(log.some((l) => l.out && /não autorizou/.test(l.out)));
    // o que foi recusado nunca chega ao repositório (o falso ainda escreve blocos de texto nas correções)
    const recusados = new Set(seen.events.filter((e) => e.type === 'edit' && e.refused).map((e) => e.path));
    assert.ok(recusados.has('src/Tela.kt'));
    assert.equal(fs.readFileSync(path.join(root, 'src/Tela.kt'), 'utf8'), 'class Tela\n');
    assert.ok(seen.events.filter((e) => e.type === 'applied').every((e) => e.files.every((f) => f.path !== 'src/Tela.kt')));
    assert.ok(seen.events.some((e) => e.type === 'edit' && e.refused));
  }
});

test('modo agente: desligado (padrão) ou sem a porta confirmEdit, nenhuma ferramenta de edição aparece', async () => {
  for (const o of [{ settings: {}, confirmEdit: () => 'permitir' }, { settings: { agentMode: true } }]) {
    const { s, d, impl } = atImplementation(SD_SEM_APPS);
    const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
    const log = [];
    const { svc, seen, hooks } = makeService({ state: s, root, providerOpts: { respond: agente(log) }, ...o });
    const r = await svc.run(s, d.id, impl.id, hooks);
    assert.ok(log.every((l) => !l.names || !l.names.includes('escrever_arquivo')));
    assert.equal(seen.edits.length, 0);
    assert.match(r.content, /### `src\/Tela\.kt` \(alterar\)/, 'segue o formato de texto de sempre');
  }
});

test('modo agente: cancelar com a caixa aberta cancela a execução sem gravar', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
  let canceled = false;
  let fechou = false;
  const confirmEdit = async (req) => { canceled = true; await new Promise((res) => req.signal.addEventListener('abort', res)); fechou = true; return 'permitir'; };
  const { svc, seen, hooks } = makeService({ state: s, root, settings: { agentMode: true }, providerOpts: { respond: agente([]) }, confirmEdit, isCanceled: () => canceled });
  await assert.rejects(svc.run(s, d.id, impl.id, hooks), /cancelada/);
  await sleep(400); // a caixa é avisada pelo sinal da execução
  assert.ok(fechou, 'a caixa recebeu o aviso para fechar');
  assert.equal(seen.events.filter((e) => e.type === 'applied').length, 0);
  assert.equal(fs.readFileSync(path.join(root, 'src/Tela.kt'), 'utf8'), 'class Tela\n');
});

// ---- Incremento 8: comando livre ----
test('modo agente: comando livre pede autorização, vê as mudanças pendentes já gravadas e não falha o passo', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
  const log = [];
  const vistos = [];
  const respond = async (messages, tools) => {
    const p = messages[1];
    const names = tools ? tools.defs.map((x) => x.name) : [];
    if (names.includes('executar_comando_livre') && /Skill a aplicar agora: Implementar mudança/.test(p)) {
      log.push(await tools.invoke('escrever_arquivo', { caminho: 'src/Tela.kt', conteudo: 'class Tela { val v = 2 }\n' }));
      log.push(await tools.invoke('executar_comando_livre', { comando: 'cat src/Tela.kt' }));
      log.push(await tools.invoke('executar_comando_livre', { comando: 'rm -rf build' }));
      return '## Rastreabilidade\n\n| T-02 | HU-01 | src/Tela.kt | x |\n\n## Código de produção\n\nMudança por ferramenta.\n';
    }
    return agente([])(messages, tools);
  };
  const spawnCommand = async (cmd, opts) => {
    vistos.push({ cmd, conteudo: fs.readFileSync(path.join(opts.cwd, 'src/Tela.kt'), 'utf8'), branch: sh(opts.cwd, 'branch', '--show-current') });
    return /cat /.test(cmd) ? { code: 1, output: 'saída do comando' } : { code: 0, output: 'ok' };
  };
  const confirmCommand = (req) => !(req.livre && /rm -rf/.test(req.command));
  const { svc, seen, hooks } = makeService({ state: s, root, settings: { agentMode: true }, providerOpts: { respond }, confirmEdit: () => 'permitir', confirmCommand, spawnCommand });
  const r = await svc.run(s, d.id, impl.id, hooks);
  assert.ok(!r.failure, r.failure && r.failure.reason);
  const cat = vistos.find((v) => /cat src\/Tela\.kt/.test(v.cmd));
  assert.ok(cat, 'o comando autorizado rodou');
  assert.equal(cat.conteudo, 'class Tela { val v = 2 }\n', 'o comando viu a mudança pendente, já gravada');
  assert.match(cat.branch, /^aidlc\//);
  assert.ok(!vistos.some((v) => /rm -rf/.test(v.cmd)), 'o recusado não rodou');
  assert.ok(seen.confirms.some((c) => c.livre === true && c.command === 'cat src/Tela.kt'));
  assert.ok(log.some((l) => /código de saída: 1/.test(l)));
  assert.ok(log.some((l) => /não autorizou rodar "rm -rf build"/.test(l)));
  assert.ok(seen.events.some((e) => e.type === 'command' && e.free && e.refused));
  assert.ok(r.commands.some((c) => c.free && c.command === 'cat src/Tela.kt'));
  assert.match(r.content, /### `src\/Tela\.kt` \(alterar\)/);
});

test('modo agente desligado: nenhum comando livre', async () => {
  const { s, d, impl } = atImplementation(SD_SEM_APPS);
  const root = gitRepo({ 'src/Tela.kt': 'class Tela\n' });
  const log = [];
  const { svc, hooks } = makeService({ state: s, root, providerOpts: { respond: agente(log) } });
  await svc.run(s, d.id, impl.id, hooks);
  assert.ok(log.every((l) => !l.names || !l.names.includes('executar_comando_livre')));
});
