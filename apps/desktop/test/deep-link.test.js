'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDeepLink, createLinkQueue } = require('../src/deep-link');

test('deepLink: abrir e demanda/PIX-123 (também pix-123 e com barra final)', () => {
  assert.deepEqual(parseDeepLink('aidlc://abrir'), { kind: 'open' });
  assert.deepEqual(parseDeepLink('aidlc://abrir/'), { kind: 'open' });
  assert.deepEqual(parseDeepLink('aidlc://demanda/PIX-123'), { kind: 'demand', key: 'PIX-123' });
  assert.deepEqual(parseDeepLink('aidlc://demanda/pix-123'), { kind: 'demand', key: 'PIX-123' });
  assert.deepEqual(parseDeepLink('aidlc://demanda/PIX-123/'), { kind: 'demand', key: 'PIX-123' });
  assert.deepEqual(parseDeepLink('AIDLC://demanda/A1-1'), { kind: 'demand', key: 'A1-1' });
});

test('deepLink: recusa http:, aidlc://outro, ../, %2e, query, fragmento, chave inválida e 201 caracteres', () => {
  const ruins = [
    'http://demanda/PIX-123', 'https://example.com', 'file:///etc/passwd', 'aidlc://outro', 'aidlc://outro/PIX-1',
    'aidlc://demanda/../PIX-1', 'aidlc://demanda/..', 'aidlc://demanda/%2e%2e', 'aidlc://demanda/PIX%2D123',
    'aidlc://demanda/PIX-123?x=1', 'aidlc://abrir?x=1', 'aidlc://demanda/PIX-123#a', 'aidlc://abrir#a',
    'aidlc://demanda/PIX-123/extra', 'aidlc://abrir/extra', 'aidlc://demanda', 'aidlc://demanda/',
    'aidlc://demanda/PIX', 'aidlc://demanda/1PIX-1', 'aidlc://demanda/PIX-1234567', 'aidlc://demanda/ABCDEFGHIJK-1',
    'aidlc://demanda/PIX-', 'aidlc://', 'aidlc:demanda/PIX-1', '', null, undefined, 42, {},
    `aidlc://demanda/${'A'.repeat(190)}-1`.padEnd(201, '1'),
  ];
  for (const r of ruins) assert.equal(parseDeepLink(r), null, String(r));
  assert.equal(`aidlc://abrir/${'x'.repeat(187)}`.length, 201);
  assert.equal(parseDeepLink(`aidlc://abrir/${'x'.repeat(187)}`), null);
});

test('linkQueue: links antes de ready ficam guardados e saem em ordem; depois de ready saem na hora', () => {
  const vistos = [];
  const q = createLinkQueue({ apply: (raw) => vistos.push(raw) });
  q.push('a');
  q.push('b');
  assert.deepEqual(vistos, []);
  q.ready();
  assert.deepEqual(vistos, ['a', 'b']);
  q.push('c');
  assert.deepEqual(vistos, ['a', 'b', 'c']);
  q.ready();
  assert.deepEqual(vistos, ['a', 'b', 'c']);
});

test('linkQueue: um apply que falha não derruba os outros links', () => {
  const vistos = [];
  const q = createLinkQueue({ apply: (raw) => { if (raw === 'x') throw new Error('boom'); vistos.push(raw); } });
  q.push('x'); q.push('y');
  q.ready();
  assert.deepEqual(vistos, ['y']);
});
