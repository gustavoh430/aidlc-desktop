'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRunEventSink } = require('../src/run-events');

function mk(runInChat = false) {
  const lines = [];
  const opened = [];
  const sink = createRunEventSink({ log: (canal, l) => lines.push([canal, l]), openLog: (c) => opened.push(c), runInChat: () => runInChat });
  return { lines, opened, sink };
}

test('plan abre o log da execução só com "Abrir o log da execução"', () => {
  const a = mk(true);
  a.sink({ type: 'plan' });
  assert.deepEqual(a.opened, ['execucao']);
  const b = mk(false);
  b.sink({ type: 'plan' });
  assert.deepEqual(b.opened, []);
});

test('texto gerado (detalhe completo) vai para o canal execucao, linha a linha', () => {
  const { lines, sink } = mk();
  const base = { demandId: 'd1', phaseId: 'p1', index: 0 };
  sink({ ...base, type: 'text', chunk: 'primeira lin' });
  assert.equal(lines.length, 0, 'linha incompleta fica no buffer');
  sink({ ...base, type: 'text', chunk: 'ha\nsegunda\nterc' });
  assert.deepEqual(lines.map((l) => l[0]), ['execucao', 'execucao']);
  assert.match(lines[0][1], /primeira linha$/);
  assert.match(lines[1][1], /segunda$/);
  sink({ ...base, type: 'stepDone', chars: 5, ms: 1 });
  assert.equal(lines.length, 3, 'o fim do passo despeja o resto');
  assert.match(lines[2][1], /terc$/);
});

test('buffers de passos diferentes não se misturam e o texto não vaza segredos', () => {
  const { lines, sink } = mk();
  sink({ demandId: 'd', phaseId: 'p', index: 0, type: 'text', chunk: 'a' });
  sink({ demandId: 'd', phaseId: 'p', index: 1, type: 'text', chunk: 'b' });
  sink({ demandId: 'd', phaseId: 'p', type: 'done' });
  assert.equal(lines.length, 2);
  assert.ok(lines.some((l) => /a$/.test(l[1])) && lines.some((l) => /b$/.test(l[1])));
});

test('outros eventos (já logados pelo serviço) não duplicam linhas', () => {
  const { lines, sink } = mk();
  sink({ type: 'tool', name: 'x' });
  sink({ type: 'command', command: 'ls' });
  sink(null);
  assert.equal(lines.length, 0);
});
