'use strict';
const { badPath, MAX_FILES } = require('@aidlc/engine/src/core/changes');
const { badFreeCommand } = require('@aidlc/engine/src/codebase');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function check(valid) {
  if (!valid) throw new Error('Mensagem inválida do processo da fase.');
}
const strings = a => Array.isArray(a) && a.every(v => typeof v === 'string');
const step = ([i, status, pct]) => Number.isInteger(i) && ['queued', 'running', 'done'].includes(status) && Number.isFinite(pct);

function createPhaseBridge({ fork }) {
  const active = new Set();
  let disposed = false;

  async function runPhaseJob(input, ports) {
    if (disposed || ports.isCanceled()) throw new Error('cancelada');
    const job = randomUUID();
    const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {};
    const child = fork(path.join(__dirname, 'phase-worker.js'), [], { env, serviceName: 'AI-DLC Fase' });
    // Só a resolução iniciada pelo principal habilita comandos e gravações por repositório.
    const repos = new Set(input.apps.map(app => app.repo));
    const resolved = new Set(input.apps.length ? [] : [null]);
    const models = new Map();
    const tools = new Map();
    let last = 0, toolId = 0, done = false;
    return new Promise((resolve, reject) => {
      function finish(error, value, exited = false) {
        if (done) return;
        done = true;
        active.delete(cancel);
        clearInterval(watch);
        child.off('message', receive);
        child.off('exit', crash);
        child.off('error', fail);
        ports.controller.abort();
        for (const t of tools.values()) t.reject(error || new Error('cancelada'));
        tools.clear();
        if (!exited) {
          try { child.kill(); } catch { /* já saiu */ }
        }
        if (error) reject(error);
        else resolve(value);
      }
      const crash = () => finish(new Error('O processo da fase foi encerrado inesperadamente.'), null, true);
      const fail = () => finish(new Error('Falha no processo da fase.'));
      const cancel = () => finish(new Error('cancelada'));
      const watch = setInterval(() => { if (ports.isCanceled()) cancel(); }, 50);
      function send(m) {
        if (done) return;
        try { child.postMessage({ job, ...m }); } catch { fail(); }
      }
      // O modelo permanece no principal. Cada ferramenta volta ao stream de origem.
      function stream(id, [handle, messages, timeout, defs]) {
        check(models.has(handle) && strings(messages) && Number.isFinite(timeout) && timeout > 0);
        check(defs == null || (Array.isArray(defs) && defs.every(d => typeof d?.name === 'string')));
        let open = true;
        const invoke = (name, input) => new Promise((resolve, reject) => {
          if (!open || done) return reject(new Error('cancelada'));
          const key = ++toolId;
          tools.set(key, { id, resolve, reject });
          send({ type: 'invoke', id, toolId: key, name, input });
        });
        const delta = (count, chunk) => {
          if (open) send({ type: 'delta', id, count, chunk });
        };
        return ports.llm.stream(models.get(handle), messages, delta, ports.isCanceled, timeout,
          defs ? { defs, invoke } : null, ports.controller.signal).finally(() => { open = false; });
      }
      function dispatch({ id, type, repo, args }) {
        check(Number.isSafeInteger(id) && id > last && Array.isArray(args));
        last = id;
        const [a, b, c] = args;
        switch (type) {
          case 'resolveApp':
            check(repos.delete(repo));
            return ports.resolveApp(repo).then(where => { resolved.add(repo); return where; });
          case 'pickModel':
            check(a == null || typeof a === 'string');
            return ports.llm.pickModel(a, ports.controller.signal).then(model => {
              if (done || !model) return null;
              models.set(id, model);
              return { handle: id, id: model.id, name: model.name, family: model.family };
            });
          case 'stream': return stream(id, args);
          case 'onApp':
            check(input.apps.some(app => app.repo === a?.repo) && ['resolving', 'running', 'done', 'failed'].includes(a.status));
            ports.onApp(a);
            return;
          case 'progress':
            check(step(args));
            ports.onStep(a, b, c);
            return;
        }
        check(resolved.has(repo));
        const h = ports.hooksFor(repo);
        switch (type) {
          case 'runCommand':
            check(h.runCommand && ports.commands.has(a));
            return h.runCommand(a);
          case 'applyLocal':
            check(h.runCommand && ports.applies && Array.isArray(a?.files) && a.files.length > 0 && a.files.length <= MAX_FILES);
            check(a.files.every(f => typeof f?.path === 'string' && !badPath(f.path.replaceAll('\\', '/'))
              && ['criar', 'alterar', 'remover'].includes(f.action) && typeof f.content === 'string'));
            check(!Object.hasOwn(a, 'previous'));
            return h.applyLocal({ files: a.files });
          case 'runFreeCommand':
            // Incremento 8: comando livre do modelo, só no modo agente; a pessoa confirma no principal.
            check(h.runFreeCommand && ports.agent && ports.applies && typeof a === 'string' && !badFreeCommand(a));
            return h.runFreeCommand(a);
          case 'confirmEdit':
            // Modo agente (incremento 7): só na execução em que o principal ligou o modo e que aplica código.
            check(h.confirmEdit && ports.agent && ports.applies && a && typeof a.path === 'string'
              && !badPath(a.path.replaceAll('\\', '/')) && ['criar', 'alterar', 'remover'].includes(a.action)
              && Number.isSafeInteger(a.lines) && a.lines >= 0 && Number.isSafeInteger(a.bytes) && a.bytes >= 0);
            return Promise.resolve(h.confirmEdit({ path: a.path, action: a.action, lines: a.lines, bytes: a.bytes }));
          case 'pause':
            check(typeof a?.name === 'string' && strings(a.applied));
            return h.pause(a);
          case 'onStep': check(step(args)); h.onStep(a, b, c); break;
          case 'onStepStart': check(Number.isInteger(a) && typeof b?.name === 'string' && models.has(c)); h.onStepStart(a, b, models.get(c)); break;
          case 'onStepDone': check(Number.isInteger(a) && Number.isFinite(c?.ms) && Number.isFinite(c.chars)); h.onStepDone(a, b, c); break;
          case 'onTool': check(typeof a === 'string'); h.onTool(a, b); break;
          case 'onNote': check(typeof a === 'string'); h.onNote(a); break;
          case 'onText': check(Number.isInteger(a) && typeof b === 'string'); h.onText(a, b); break;
          default: check(false);
        }
      }
      function receive(m) {
        if (done || m?.job !== job) return;
        if (ports.isCanceled()) return cancel();
        try {
          if (m.type === 'toolResult') {
            const t = tools.get(m.toolId);
            if (!t || t.id !== m.id) return;
            check(typeof (m.error ?? m.value) === 'string');
            tools.delete(m.toolId);
            if (m.error) t.reject(new Error(m.error));
            else t.resolve(m.value);
            return;
          }
          if (m.type === 'result') {
            check(typeof m.value?.content === 'string' && typeof m.value.model === 'string' && Array.isArray(m.value.steps));
            return finish(null, m.value);
          }
          if (m.type === 'failure') {
            check(typeof m.error?.message === 'string');
            const { message, step, kind, itemKey, stepIndex, checkpoint, problems, code } = m.error;
            return finish(Object.assign(new Error(message), { step, kind, itemKey, stepIndex, checkpoint, problems, code }));
          }
          const result = dispatch(m);
          if (result) result.then(
            value => send({ type: 'reply', id: m.id, value }),
            e => send({ type: 'reply', id: m.id, error: { message: e?.message || String(e), problems: e?.problems, code: e?.code } }));
        } catch (e) { finish(e); }
      }
      active.add(cancel);
      child.on('message', receive);
      child.on('exit', crash);
      child.on('error', fail);
      send({ type: 'start', input, fullText: ports.fullText });
    });
  }

  return {
    runPhaseJob, activeCount: () => active.size,
    dispose() { disposed = true; for (const cancel of active) cancel(); },
  };
}

module.exports = { createPhaseBridge };
