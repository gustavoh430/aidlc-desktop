'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planTurnNotices } = require('../src/turn-notices');

const vez = (n, o = {}) => ({ demandId: `dm-${n}`, demandKey: `PIX-${n}`, phaseId: `ph-${n}`, phaseName: `Fase ${n}`, kind: 'execute', mine: true, ...o });

test('turnNotices: só as minhas; executar/revisar', () => {
  const r = planTurnNotices([vez(1), vez(2, { kind: 'approve' }), vez(3, { mine: false })]);
  assert.deepEqual(r, [
    { title: 'Sua vez · PIX-1', body: 'Fase 1: executar', demandId: 'dm-1' },
    { title: 'Sua vez · PIX-2', body: 'Fase 2: revisar', demandId: 'dm-2' },
  ]);
});

test('turnNotices: 5 vezes viram 3 notificações e "Sua vez em mais 2 fases"', () => {
  const r = planTurnNotices([1, 2, 3, 4, 5].map((n) => vez(n)));
  assert.equal(r.length, 4);
  assert.deepEqual(r.slice(0, 3).map((x) => x.demandId), ['dm-1', 'dm-2', 'dm-3']);
  assert.deepEqual(r[3], { title: 'Sua vez em mais 2 fases', body: 'Abra o AI-DLC Workbench para ver.' });
  assert.equal('demandId' in r[3], false);
});

test('turnNotices: exatamente o máximo não gera resumo; uma fase a mais usa o singular; vazio e lixo dão lista vazia', () => {
  assert.equal(planTurnNotices([1, 2, 3].map((n) => vez(n))).length, 3);
  assert.equal(planTurnNotices([1, 2, 3, 4].map((n) => vez(n)))[3].title, 'Sua vez em mais 1 fase');
  assert.deepEqual(planTurnNotices([]), []);
  assert.deepEqual(planTurnNotices(undefined), []);
  assert.equal(planTurnNotices([1, 2].map((n) => vez(n)), { max: 1 }).length, 2);
});
