'use strict';
// O provedor falso (via asLlm) rodando a pipeline real do motor, sobre o estado de exemplo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFakeProvider, asLlm } = require('@aidlc/providers');
const { dispatch } = require('@aidlc/engine/src/core/actions');
const { buildFixture, MARKETPLACE } = require('@aidlc/engine/src/core/fixture');
const { makeCtx } = require('@aidlc/engine/src/core/util');
const pipeline = require('@aidlc/engine/src/pipeline');

function run(state, action, payload) { return dispatch(state, action, payload, makeCtx({ listings: MARKETPLACE })).state; }
function ready() {
  let s = buildFixture();
  s = run(s, 'setup.fillExample');
  s = run(s, 'setup.complete');
  s.workspace.currentMemberId = 'mb-bruno';
  return s;
}

test('falso + pipeline: a fase Discovery do estado de exemplo (buildFixture) gera um artefato sem erro de seções', async () => {
  const state = ready();
  const trocas = [];
  const llm = asLlm(createFakeProvider(), { onFallback: (pedido, escolhido) => trocas.push([pedido, escolhido]) });
  const passos = [];
  const hooks = { onStep: (i, status) => passos.push([i, status]), isCanceled: () => false };
  const r = await pipeline.runPhase(llm, state, 'dm-pix-123', 'ph-discovery', hooks);
  assert.equal(r.failure, null);
  assert.ok(r.content.startsWith('# '), 'começa com o título do artefato');
  assert.ok(r.validation, 'a fase tem tipo de artefato');
  assert.deepEqual(r.validation.missing, [], 'nenhuma seção obrigatória faltando');
  assert.equal(r.validation.ok, true);
  assert.equal(r.model, 'simulado');
  assert.ok(passos.some(([, st]) => st === 'done'));
  assert.deepEqual(trocas, [], 'sem modelo pedido, sem troca');
});
