'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatResult } = require('../src/format');

test('format: status mostra a vez de cada fase', () => {
  const t = formatResult('status', { demands: [{ key: 'AB-1', title: 'Login', phases: [
    { key: 'req', name: 'Requisitos', statusLabel: 'Pronta', turn: { kind: 'execute', mine: true, people: ['Ana'] } },
    { key: 'des', name: 'Design', statusLabel: 'Em revisão', turn: { kind: 'approve', mine: false, people: ['Bia', 'Caio'] } },
    { key: 'cod', name: 'Código', statusLabel: 'Bloqueada', turn: null },
  ] }] });
  assert.match(t, /AB-1 · Requisitos: Pronta — Sua vez \(executar\)/);
  assert.match(t, /AB-1 · Design: Em revisão — vez de Bia, Caio/);
  assert.match(t, /AB-1 · Código: Bloqueada$/m);
});

test('format: nextStep traz seções, entradas e como entregar; lista vazia diz que não há nada', () => {
  const t = formatResult('nextStep', { items: [{ demandKey: 'AB-1', phaseName: 'Requisitos', kind: 'execute', mine: true,
    artifact: { fileName: 'requisitos.md', sections: [{ title: 'Escopo', required: true, guidance: '' }, { title: 'Notas', required: false, guidance: '' }] },
    inputs: [{ phaseName: 'Ideia', fileName: 'ideia.md', version: 2 }], how: 'Chame aidlc_entregar_passo.' }] });
  assert.match(t, /^1\. AB-1 · Requisitos \(executar\) — Sua vez/);
  assert.match(t, /- Escopo \(obrigatória\)/);
  assert.match(t, /- Notas$/m);
  assert.match(t, /Ideia: ideia\.md v2/);
  assert.match(t, /Como: Chame aidlc_entregar_passo\./);
  assert.equal(formatResult('nextStep', { items: [] }), 'Nada esperando por você.');
});

test('format: readArtifact, deliver e open', () => {
  assert.equal(formatResult('readArtifact', { fileName: 'r.md', version: 3, state: 'approved', content: '# R' }), 'r.md v3 (approved)\n\n# R');
  assert.equal(formatResult('deliver', { version: 2 }), 'Artefato v2 entregue; a fase está em revisão.');
  assert.equal(formatResult('open', {}), 'AI-DLC Workbench aberto.');
});
