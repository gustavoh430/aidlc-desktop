'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLogHub } = require('../src/log-hub');

test('máscara os quatro formatos de segredo no texto guardado e no write', () => {
  const escritas = [];
  const hub = createLogHub({ write: (l) => escritas.push(l) });
  const segredos = ['ghp_' + 'a'.repeat(30), 'github_pat_' + 'B1_'.repeat(10), 'sk-ant-' + 'x-y_z'.repeat(4), 'Bearer abc.def-123'];
  for (const s of segredos) hub.log('app', `token ${s} fim`);
  const todo = JSON.stringify(hub.lines()) + escritas.join('\n');
  for (const s of segredos) assert.ok(!todo.includes(s), s);
  assert.ok(hub.lines()[0].text.includes('«segredo»'));
  assert.equal(escritas.length, 4);
});

test('o anel guarda só max linhas', () => {
  const hub = createLogHub({ max: 3 });
  for (let i = 0; i < 5; i++) hub.log('app', `l${i}`);
  assert.deepEqual(hub.lines().map((l) => l.text), ['l2', 'l3', 'l4']);
});

test('lines(canal) filtra e canal estranho vira app', () => {
  const hub = createLogHub({});
  hub.log('teams', 'a'); hub.log('git', 'b'); hub.log('xyz', 'c');
  assert.deepEqual(hub.lines('teams').map((l) => l.text), ['a']);
  assert.deepEqual(hub.lines('app').map((l) => l.text), ['c']);
  assert.equal(hub.lines('app')[0].channel, 'app');
  assert.ok(hub.lines()[0].at);
});

test('subscribe recebe linhas e o retorno cancela', () => {
  const hub = createLogHub({});
  const vistas = [];
  const off = hub.subscribe((l) => vistas.push(l.text));
  hub.log('app', 'um');
  off();
  hub.log('app', 'dois');
  assert.deepEqual(vistas, ['um']);
});

test('máscara cobre Bearer em qualquer caixa, cabeçalhos Authorization, "token <valor>" e URL com credenciais', () => {
  const hub = createLogHub({});
  const casos = [
    ['bearer abcDEF123456', 'abcDEF123456'],
    ['BEARER abcDEF123456', 'abcDEF123456'],
    ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
    ['authorization: Token segredoLongo99', 'segredoLongo99'],
    ['Authorization: Bearer zzz.yyy.xxx', 'zzz.yyy.xxx'],
    ['usando token meuSegredo123 agora', 'meuSegredo123'],
    ['clone https://ana:s3nh4@github.com/org/repo.git', 'ana:s3nh4'],
  ];
  for (const [entrada, segredo] of casos) {
    hub.log('app', entrada);
    const t = hub.lines().at(-1).text;
    assert.ok(!t.includes(segredo), `${entrada} -> ${t}`);
  }
  hub.log('app', 'clone https://ana:s3nh4@github.com/org/repo.git');
  assert.equal(hub.lines().at(-1).text, 'clone https://***@github.com/org/repo.git');
  hub.log('app', 'Authorization: Basic dXNlcjpwYXNz');
  assert.ok(hub.lines().at(-1).text.startsWith('Authorization: Basic '));
});

test('texto comum e URL sem credenciais passam intactos', () => {
  const hub = createLogHub({});
  hub.log('app', 'abrindo https://github.com/org/repo e mail a@b.com; token expirado');
  assert.equal(hub.lines().at(-1).text, 'abrindo https://github.com/org/repo e mail a@b.com; token expirado');
});

test('URL com "@" na senha: mascara até o último @ antes do host', () => {
  const hub = createLogHub({});
  hub.log('app', 'clone https://u:p@ss@host.com/x');
  assert.equal(hub.lines().at(-1).text, 'clone https://***@host.com/x');
});
