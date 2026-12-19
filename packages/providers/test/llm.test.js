'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { asLlm } = require('../src/llm');

function provider(over) {
  return Object.assign({
    id: 'p', label: 'P',
    listModels: async () => [{ id: 'm1', name: 'm1' }],
    pickModel: async (pref) => ({ name: pref || 'auto-do-provedor' }),
    stream: async () => 'ok',
  }, over);
}
const esperaAbortar = (model, msgs, onChars, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('abortado pelo provedor'))));

test('asLlm: cancelar pelo isCanceled aborta em até 500 ms e lança "cancelada"', async () => {
  let cancelado = false;
  const llm = asLlm(provider({ stream: esperaAbortar }));
  setTimeout(() => { cancelado = true; }, 50);
  const t0 = Date.now();
  await assert.rejects(llm.stream({ name: 'm1' }, ['x'], null, () => cancelado, 60000), { message: 'cancelada' });
  assert.ok(Date.now() - t0 < 500, `levou ${Date.now() - t0} ms`);
});

test('asLlm: tempo esgotado lança "tempo esgotado esperando o modelo (1 s)"', async () => {
  const llm = asLlm(provider({ stream: esperaAbortar }));
  await assert.rejects(llm.stream({ name: 'm1' }, ['x'], null, () => false, 1000), { message: 'tempo esgotado esperando o modelo (1 s)' });
});

test('asLlm: devolve o texto e repassa signal e ferramentas ao provedor', async () => {
  let visto;
  const llm = asLlm(provider({ stream: async (m, msgs, onChars, opts) => { visto = opts; onChars(2, 'ok'); return 'ok'; } }));
  const tools = { defs: [] };
  const chars = [];
  assert.equal(await llm.stream({ name: 'm1' }, ['x'], (n, c) => chars.push([n, c]), () => false, 5000, tools), 'ok');
  assert.ok(visto.signal instanceof AbortSignal);
  assert.equal(visto.tools, tools);
  assert.deepEqual(chars, [[2, 'ok']]);
});

test('asLlm: modelo que o provedor não lista → automático e onFallback uma vez', async () => {
  const falhas = [];
  const llm = asLlm(provider(), { onFallback: (pedido, escolhido) => falhas.push([pedido, escolhido]) });
  assert.deepEqual(await llm.pickModel('gpt-4.1'), { name: 'auto-do-provedor' });
  assert.deepEqual(falhas, [['gpt-4.1', 'auto-do-provedor']]);
  assert.deepEqual(await llm.pickModel('m1'), { name: 'm1' });
  assert.deepEqual(await llm.pickModel('auto'), { name: 'auto-do-provedor' });
  assert.equal(falhas.length, 1);
});

test('asLlm: label usa o nome do modelo ou o do provedor', () => {
  const llm = asLlm(provider());
  assert.equal(llm.label({ name: 'm1' }), 'm1');
  assert.equal(llm.label(null), 'P');
});
