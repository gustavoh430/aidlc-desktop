'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeProvider } = require('../src/fake');

const SPEC = 'Comece com "# Solution Design · PIX-1".\n- "## Contexto" (obrigatória)\n- "## Riscos" (opcional): x';

test('fake: sempre disponível, lista e escolhe o modelo simulado', async () => {
  const p = createFakeProvider();
  assert.deepEqual(await p.available(), { ok: true });
  assert.equal(p.id, 'falso');
  assert.deepEqual(await p.pickModel(null), { name: 'simulado' });
});

test('fake: monta o artefato com os títulos "## " do prompt e responde ao reparo só com as seções', async () => {
  const p = createFakeProvider();
  const chars = [];
  const out = await p.stream({ name: 'simulado' }, ['persona', SPEC], (n, c) => chars.push(c), { signal: new AbortController().signal });
  assert.match(out, /^# Solution Design · PIX-1\n/);
  assert.match(out, /## Contexto\n\nConteúdo simulado/);
  assert.match(out, /## Riscos/);
  assert.equal(chars.join(''), out);
  const reparo = await p.stream({ name: 'simulado' }, ['persona', `${SPEC}\n# Correção\nEscreva apenas essas seções`], null, {});
  assert.ok(!reparo.startsWith('# '));
  assert.match(reparo, /## Riscos/);
});

test('fake: com roteiro responde o texto e chama a ferramenta pedida', async () => {
  const chamadas = [];
  const p = createFakeProvider({ script: { text: 'resposta', tool: { name: 'ler_arquivo', input: { caminho: 'a.txt' } } } });
  const tools = { defs: [{ name: 'ler_arquivo' }], invoke: async (n, i) => { chamadas.push([n, i]); return 'conteudo'; } };
  assert.equal(await p.stream({ name: 'simulado' }, ['x'], null, { tools }), 'resposta');
  assert.deepEqual(chamadas, [['ler_arquivo', { caminho: 'a.txt' }]]);
});

test('fake: respeita o signal', async () => {
  const p = createFakeProvider();
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(p.stream({ name: 'simulado' }, [SPEC], null, { signal: ac.signal }), { message: 'cancelada' });
  const meio = new AbortController();
  const q = createFakeProvider({ script: { text: 'x'.repeat(100000) } });
  const prom = q.stream({ name: 'simulado' }, ['x'], () => meio.abort(), { signal: meio.signal });
  await assert.rejects(prom, { message: 'cancelada' }); // aborta no meio do streaming
});
