'use strict';
// Incremento 12: layout.json da bancada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeLayout, readLayout, writeLayout } = require('../src/layout-store');
const { DEFAULTS } = require('@aidlc/ui/media/workbench-layout.js');

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'));
const comoObjeto = (l) => JSON.parse(JSON.stringify(l));

test('normalizeLayout(null) é o padrão', () => {
  assert.deepEqual(normalizeLayout(null), comoObjeto(DEFAULTS));
  assert.deepEqual(normalizeLayout([1, 2]), comoObjeto(DEFAULTS));
});

test('valores inválidos viram números finitos e booleanos', () => {
  const l = normalizeLayout({ sidebar: 'x', chat: 1e9, bottom: Number.NaN, show: { chat: 'sim', bottom: true } });
  assert.equal(l.sidebar, 300);
  assert.ok(Number.isFinite(l.chat));
  assert.equal(l.bottom, 220);
  assert.equal(typeof l.show.chat, 'boolean');
  assert.equal(l.show.chat, true);
  assert.equal(l.show.bottom, true);
  assert.equal(normalizeLayout({ sidebar: 10.6 }).sidebar, 220, 'abaixo do mínimo sobe ao mínimo');
  assert.equal(normalizeLayout({ sidebar: 333.4 }).sidebar, 333);
});

test('arquivo corrompido ou ausente dá o padrão', () => {
  const d = pasta();
  const f = path.join(d, 'layout.json');
  assert.deepEqual(readLayout(f), comoObjeto(DEFAULTS));
  fs.writeFileSync(f, '{ isto não é json');
  assert.deepEqual(readLayout(f), comoObjeto(DEFAULTS));
});

test('gravar e ler é idêntico, sem arquivo temporário sobrando', () => {
  const d = pasta();
  const f = path.join(d, 'sub', 'layout.json');
  const l = { sidebar: 400, chat: 320, bottom: 180, show: { sidebar: false, chat: true, bottom: true } };
  writeLayout(f, l);
  assert.deepEqual(readLayout(f), l);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['layout.json']);
});
