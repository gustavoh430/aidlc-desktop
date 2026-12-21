'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPhaseBridge } = require('../src/phase-bridge');

function fixture() {
  const children = [];
  const bridge = createPhaseBridge({ fork(file, args, options) {
    const child = new EventEmitter();
    child.postMessage = (msg) => { child.sent = structuredClone(msg); };
    child.kill = () => { child.killed = true; };
    child.options = options;
    children.push(child);
    return child;
  } });
  const start = (ports = {}) => bridge.runPhaseJob({ apps: [], root: null }, {
    controller: new AbortController(), isCanceled: () => false, ...ports,
  });
  return { bridge, children, start };
}

test('falha isolada durante pausa', async () => {
  const { bridge, children, start } = fixture();
  const controller = new AbortController();
  let paused = false;
  const first = start({ controller, hooksFor: () => ({ pause() {
    paused = true;
    return new Promise((resolve, reject) => controller.signal.addEventListener('abort', () => reject(new Error('cancelada'))));
  } }) });
  const second = start();
  const [a, b] = children;
  a.emit('message', { job: a.sent.job, type: 'pause', id: 1, repo: null, args: [{ name: 'A', applied: [] }] });
  assert.ok(paused);
  a.emit('exit', 1);
  await assert.rejects(first, /processo da fase/);
  assert.ok(controller.signal.aborted);
  assert.deepEqual(a.eventNames(), []);
  assert.equal(bridge.activeCount(), 1);
  const expected = { content: 'ok', model: 'fake', steps: [] };
  b.emit('message', { job: b.sent.job, type: 'result', value: expected });
  assert.deepEqual(await second, expected);
  assert.equal(bridge.activeCount(), 0);
});

test('ignora outro job e bloqueia comando para repo não resolvido', async () => {
  const { children, start } = fixture();
  let called = false;
  const run = start({ hooksFor: () => ({ runCommand() { called = true; } }) });
  const [child] = children;
  const msg = { type: 'runCommand', id: 1, repo: 'outra', args: ['npm test'] };
  child.emit('message', { ...msg, job: 'outro' });
  assert.equal(child.killed, undefined);
  child.emit('message', { ...msg, job: child.sent.job });
  await assert.rejects(run, /inválid/);
  assert.equal(called, false);
  assert.ok(child.killed);
});

test('dispose aborta e não repassa ambiente do principal', async () => {
  const { children, start, bridge } = fixture();
  const run = start();
  assert.deepEqual(Object.keys(children[0].options.env).filter(k => !['SYSTEMROOT', 'SystemRoot'].includes(k)), []);
  bridge.dispose();
  await assert.rejects(run, /cancelada/);
  assert.ok(children[0].killed);
});

test('queda aborta stream antes de liberar a execução e preserva o modelo no principal', async () => {
  const { asLlm } = require('@aidlc/providers');
  const { children, start } = fixture();
  let signal;
  const model = { name: 'falso', local() {} };
  const llm = asLlm({
    pickModel: async () => model,
    stream(current, messages, delta, options) {
      assert.equal(current, model);
      signal = options.signal;
      return new Promise(() => {});
    },
  });
  const run = start({ llm });
  const [child] = children;
  const { job } = child.sent;
  child.emit('message', { job, id: 1, type: 'pickModel', args: [null] });
  await new Promise(resolve => setImmediate(resolve));
  child.emit('message', { job, id: 2, type: 'stream', args: [child.sent.value.handle, ['teste'], 1000] });
  child.emit('exit', 1);
  await assert.rejects(run, /processo da fase/);
  assert.equal(signal.aborted, true);
});

test('cancelar a resolução interrompe o clone e evita fetch posterior', async t => {
  const { createDeliveryService, createRepoService } = require('@aidlc/engine/src/host');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'fase ação '));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const controller = new AbortController();
  const calls = [];
  const deps = {
    engine: { internal() {}, setRepo() {}, autoConnect() {}, exclusive() {} },
    ui: { notify() {}, status() {}, openExternal() {}, showChanges() {}, confirm() {}, openSalvaged() {}, showRepoFlow() {} },
    act() {}, log() {}, storageDir: dir, platform: 'darwin',
    async git(root, args, opts) {
      calls.push(args[0]);
      controller.abort();
      assert.equal(opts.signal, controller.signal);
      return { code: 0, stdout: '', stderr: '' };
    },
  };
  const delivery = createDeliveryService({ ...deps, cloneWithFallback: createRepoService(deps).cloneWithFallback });
  await assert.rejects(delivery.resolveApp('org/api', {}, controller.signal), /cancelada/);
  assert.deepEqual(calls, ['clone']);
});

test('bloqueia arquivo fora da raiz mesmo em aplicação resolvida', async t => {
  const { children, start, bridge } = fixture();
  t.after(() => bridge.dispose());
  let applied = false;
  const run = start({ applies: true, hooksFor: () => ({
    runCommand() {}, async applyLocal() { applied = true; },
  }) });
  const [child] = children;
  child.emit('message', { job: child.sent.job, type: 'applyLocal', id: 1, repo: null,
    args: [{ files: [{ path: '../fora', action: 'remover', content: '' }] }] });
  if (applied) bridge.dispose();
  await assert.rejects(run, /inválid/);
  assert.equal(applied, false);
});

test('a ponte recusa branch anterior informada pelo filho', async () => {
  const { start, children, bridge } = fixture();
  let applied = false;
  const run = start({ applies: true, hooksFor: () => ({
    runCommand() {}, async applyLocal() { applied = true; },
  }) });
  const [child] = children;
  child.emit('message', { job: child.sent.job, id: 1, type: 'applyLocal', repo: null,
    args: [{ previous: { branch: 'aidlc/outra' }, files: [{ path: 'x', action: 'alterar', content: 'nova' }] }] });
  bridge.dispose();
  await assert.rejects(run, /inválid/);
  assert.equal(applied, false);
});

test('queda cancela a seleção de modelo só do filho afetado', async () => {
  const { start, children, bridge } = fixture();
  const signals = [];
  const llm = { async pickModel(_, signal) { signals.push(signal); return new Promise(() => {}); } };
  const first = start({ llm });
  const second = start({ llm });
  for (const child of children) child.emit('message', { job: child.sent.job, id: 1, type: 'pickModel', args: ['x'] });
  children[0].emit('exit', 1);
  await assert.rejects(first, /processo da fase/);
  const status = signals.map(s => s?.aborted);
  bridge.dispose();
  await assert.rejects(second, /cancelada/);
  assert.deepEqual(status, [true, false]);
});

// ---- Modo agente (incremento 7) ----
test('confirmEdit: pergunta ao principal e devolve a resposta ao filho', async t => {
  const { start, children, bridge } = fixture();
  t.after(() => bridge.dispose());
  const asked = [];
  const run = start({ agent: true, applies: true, hooksFor: () => ({ async confirmEdit(req) { asked.push(req); return true; } }) });
  const [child] = children;
  child.emit('message', { job: child.sent.job, type: 'confirmEdit', id: 1, repo: null, args: [{ path: 'src/A.java', action: 'alterar', lines: 3, bytes: 40, extra: 'x' }] });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, [{ path: 'src/A.java', action: 'alterar', lines: 3, bytes: 40 }]);
  assert.deepEqual({ type: child.sent.type, id: child.sent.id, value: child.sent.value }, { type: 'reply', id: 1, value: true });
  child.emit('message', { job: child.sent.job, type: 'result', value: { content: 'ok', model: 'f', steps: [] } });
  await run;
});

for (const [nome, ports, args] of [
  ['sem modo agente', { applies: true }, { path: 'a.txt', action: 'criar', lines: 1, bytes: 1 }],
  ['fase que não aplica código', { agent: true }, { path: 'a.txt', action: 'criar', lines: 1, bytes: 1 }],
  ['caminho fora da raiz', { agent: true, applies: true }, { path: '../a.txt', action: 'criar', lines: 1, bytes: 1 }],
  ['caminho .git', { agent: true, applies: true }, { path: '.git/config', action: 'alterar', lines: 1, bytes: 1 }],
  ['ação desconhecida', { agent: true, applies: true }, { path: 'a.txt', action: 'executar', lines: 1, bytes: 1 }],
  ['números inválidos', { agent: true, applies: true }, { path: 'a.txt', action: 'criar', lines: -1, bytes: 1 }],
]) {
  test(`confirmEdit recusado: ${nome}`, async () => {
    const { start, children } = fixture();
    let asked = false;
    const run = start({ ...ports, hooksFor: () => ({ async confirmEdit() { asked = true; return true; } }) });
    const [child] = children;
    child.emit('message', { job: child.sent.job, type: 'confirmEdit', id: 1, repo: null, args: [args] });
    await assert.rejects(run, /inválid/);
    assert.equal(asked, false);
    assert.ok(child.killed);
  });
}

// ---- Incremento 8: comando livre ----
test('runFreeCommand: só no modo agente, com comando de uma linha', async t => {
  {
    const { start, children, bridge } = fixture();
    t.after(() => bridge.dispose());
    const ran = [];
    const run = start({ agent: true, applies: true, hooksFor: () => ({ async runFreeCommand(cmd) { ran.push(cmd); return { code: 0, output: 'ok' }; } }) });
    const [child] = children;
    child.emit('message', { job: child.sent.job, type: 'runFreeCommand', id: 1, repo: null, args: ['npm test'] });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran, ['npm test']);
    child.emit('message', { job: child.sent.job, type: 'result', value: { content: 'ok', model: 'f', steps: [] } });
    await run;
  }
  for (const [ports, cmd] of [[{ applies: true }, 'npm test'], [{ agent: true, applies: true }, 'a\nb'], [{ agent: true, applies: true }, 42]]) {
    const { start, children } = fixture();
    let ran = false;
    const run = start({ ...ports, hooksFor: () => ({ async runFreeCommand() { ran = true; } }) });
    const [child] = children;
    child.emit('message', { job: child.sent.job, type: 'runFreeCommand', id: 1, repo: null, args: [cmd] });
    await assert.rejects(run, /inválid/);
    assert.equal(ran, false);
  }
});
