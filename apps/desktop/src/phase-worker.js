'use strict';
const { runPhaseJob } = require('@aidlc/engine/src/host/phase-runner');
const port = process.parentPort;
const pending = new Map();
let job;
let seq = 0;

function send(message) {
  port.postMessage({ ...message, job });
}

function request(type, repo, args, stream) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, stream });
    send({ type, repo, args, id });
  });
}

async function invoke({ id, toolId, name, input }, tools) {
  try {
    tools.onCall(name, input);
    const value = await tools.invoke(name, input);
    send({ type: 'toolResult', id, toolId, value });
  } catch (e) {
    send({ type: 'toolResult', id, toolId, error: e.message });
  }
}

function ports(fullText) {
  const event = (type, repo) => (...args) => send({ type, repo, args, id: ++seq });
  return {
    isCanceled: () => false, // o principal encerra o processo inteiro ao cancelar
    resolveApp: repo => request('resolveApp', repo, []),
    onApp: event('onApp', null),
    onStep: event('progress', null),
    llm: {
      pickModel: family => request('pickModel', null, [family]),
      stream(model, messages, onChars, _, timeout, tools) {
        return request('stream', null, [model.handle, messages, timeout, tools?.defs], { onChars, tools });
      },
    },
    hooksFor(repo) {
      return {
        onTool: event('onTool', repo),
        onStep: event('onStep', repo),
        onNote: event('onNote', repo),
        onText: fullText ? event('onText', repo) : undefined,
        onStepStart: (i, st, model) => event('onStepStart', repo)(i, { name: st.name }, model.handle),
        onStepDone: (i, st, tr) => event('onStepDone', repo)(i, null, { chars: tr.chars, ms: tr.ms }),
        pause: ({ name, applied }) => request('pause', repo, [{ name, applied }]),
        runCommand: cmd => request('runCommand', repo, [cmd]),
        runFreeCommand: cmd => request('runFreeCommand', repo, [cmd]),
        applyLocal: ({ files }) => request('applyLocal', repo, [{ files }]),
        confirmEdit: ({ path, action, lines, bytes }) => request('confirmEdit', repo, [{ path, action, lines, bytes }]),
      };
    },
  };
}

port.on('message', ({ data: m }) => {
  if (!m || typeof m.job !== 'string') return;
  if (!job && m.type === 'start') {
    job = m.job;
    runPhaseJob(m.input, ports(m.fullText)).then(
      value => send({ type: 'result', value }),
      e => {
        const { message, step, kind, itemKey, stepIndex, checkpoint, problems, code } = e;
        send({ type: 'failure', error: { message, step, kind, itemKey, stepIndex, checkpoint, problems, code } });
      });
    return;
  }
  const p = pending.get(m.id);
  if (m.job !== job || !p) return;
  if (m.type === 'delta' && p.stream && Number.isFinite(m.count)) p.stream.onChars(m.count, m.chunk);
  if (m.type === 'invoke' && p.stream?.tools && Number.isSafeInteger(m.toolId) && typeof m.name === 'string') {
    void invoke(m, p.stream.tools);
  }
  if (m.type === 'reply') {
    pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error.message), m.error));
    else p.resolve(m.value);
  }
});
