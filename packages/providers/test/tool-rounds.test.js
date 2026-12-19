'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { runToolRounds, TOOL_BUDGET, MAX_TOOL_ROUNDS, LIMIT_MESSAGE } = require('../src/tool-rounds');

test('runToolRounds: chama a ferramenta, devolve o resultado e para no texto final; passa do orçamento e corta com o aviso', async () => {
  const visto = [];
  const pushes = [];
  const limites = [];
  const tools = { defs: [{ name: 'ler_arquivo' }], invoke: async () => 'x'.repeat(200 * 1024) };
  const texto = await runToolRounds({
    tools,
    limit: (m) => limites.push(m),
    push: (t, calls, results) => pushes.push(results),
    call: async (round, last) => {
      visto.push([round, last]);
      return round < 2 ? { text: `r${round}`, calls: [{ id: `c${round}`, name: 'ler_arquivo', input: {} }] } : { text: 'final', calls: [] };
    },
  });
  assert.equal(texto, 'final');
  assert.equal(pushes[0][0].out.length, 200 * 1024);
  assert.ok(pushes[1][0].out.length <= TOOL_BUDGET - 200 * 1024 + 40);
  assert.match(pushes[1][0].out, /\n… \(limite de leitura atingido\)$/);
  assert.deepEqual(visto, [[0, false], [1, false], [2, true]]); // orçamento esgotado → última rodada
  assert.deepEqual(limites, [LIMIT_MESSAGE]);
});

test('runToolRounds: executar_comando fora do orçamento; chamadas em sequência', async () => {
  const ordem = [];
  const tools = {
    defs: [{ name: 'executar_comando' }],
    invoke: async (name, input) => { ordem.push(`ini${input.n}`); await new Promise((r) => setTimeout(r, 10)); ordem.push(`fim${input.n}`); return 'y'.repeat(TOOL_BUDGET); },
  };
  let resultados;
  await runToolRounds({
    tools,
    push: (t, calls, results) => { resultados = results; },
    call: async (round) => (round === 0
      ? { text: '', calls: [{ id: 'a', name: 'executar_comando', input: { n: 1 } }, { id: 'b', name: 'executar_comando', input: { n: 2 } }] }
      : { text: 'ok', calls: [] }),
  });
  assert.deepEqual(ordem, ['ini1', 'fim1', 'ini2', 'fim2']);
  assert.equal(resultados[0].out.length, TOOL_BUDGET);
  assert.equal(resultados[1].out.length, TOOL_BUDGET); // não foi cortado
});

test('runToolRounds: para em MAX_TOOL_ROUNDS e repassa o texto em streaming', async () => {
  const rodadas = [];
  const chars = [];
  const texto = await runToolRounds({
    tools: { defs: [{ name: 'ler_arquivo' }], invoke: async () => 'a' },
    onChars: (n, c) => chars.push([n, c]),
    push() {},
    call: async (round, last, emit) => { rodadas.push(last); emit('ab'); return { text: 'ab', calls: last ? [] : [{ id: 'i', name: 'ler_arquivo', input: {} }] }; },
  });
  assert.equal(texto, 'ab');
  assert.equal(rodadas.length, MAX_TOOL_ROUNDS + 1);
  assert.equal(rodadas[MAX_TOOL_ROUNDS], true);
  assert.deepEqual(chars[0], [2, 'ab']);
});

test('runToolRounds: signal abortado antes de uma chamada → "cancelada" e as ferramentas restantes não rodam', async () => {
  const ac = new AbortController();
  const rodou = [];
  const tools = {
    defs: [{ name: 'executar_comando' }],
    invoke: async (name, input) => { rodou.push(input.n); if (input.n === 1) ac.abort(); return 'ok'; },
  };
  await assert.rejects(
    runToolRounds({
      tools,
      signal: ac.signal,
      push() {},
      call: async () => ({ text: '', calls: [1, 2, 3].map((n) => ({ id: `c${n}`, name: 'executar_comando', input: { n } })) }),
    }),
    /cancelada/,
  );
  assert.deepEqual(rodou, [1]);
});
