'use strict';
// Incremento 12: regras de layout da bancada.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../media/workbench-layout.js');

const V = { width: 1440, height: 900 };

test('padrão em 1440×900', () => {
  const f = L.fit(L.DEFAULTS, V);
  assert.equal(f.sidebar, 300);
  assert.equal(f.chat, 380);
  assert.equal(1440 - 48 - f.sidebar - f.chat, 712);
  assert.deepEqual(f.overlay, { sidebar: false, chat: false });
});

test('centro nunca abaixo de 360', () => {
  const f = L.fit(L.DEFAULTS, { width: 1000, height: 800 });
  const usado = (f.show.sidebar ? f.sidebar : 0) + (f.show.chat ? f.chat : 0);
  assert.ok(usado <= 1000 - 48 - 360, `usado ${usado}`);
  if (f.show.sidebar) assert.ok(f.sidebar >= 220);
  if (f.show.chat) assert.ok(f.chat >= 300);
  const g = L.fit(L.DEFAULTS, { width: 920, height: 800 });
  assert.equal(g.show.chat, false, 'o chat recolhe primeiro');
  assert.equal(g.show.sidebar, true);
});

test('estreito vira sobreposição', () => {
  const f = L.fit(L.DEFAULTS, { width: 880, height: 700 });
  assert.equal(f.overlay.chat, true);
  assert.equal(f.overlay.sidebar, true);
});

test('arrastar abaixo do mínimo recolhe', () => {
  assert.equal(L.drag(L.DEFAULTS, 'sidebar', 179, V).show.sidebar, false);
  const l = L.drag(L.DEFAULTS, 'sidebar', 181, V);
  assert.equal(l.show.sidebar, true);
  assert.equal(l.sidebar, 220);
});

test('máximo relativo', () => {
  assert.equal(L.drag(L.DEFAULTS, 'chat', 5000, { width: 1440, height: 900 }).chat, 864);
  assert.equal(L.drag(L.DEFAULTS, 'bottom', 5000, { width: 1440, height: 900 }).bottom, 630);
});

test('teclado', () => {
  assert.equal(L.step(L.DEFAULTS, 'sidebar', +16, V).sidebar, 316);
  assert.equal(L.step(L.DEFAULTS, 'sidebar', -500, V).sidebar, 220, 'o teclado não recolhe');
});

test('duplo clique', () => {
  const l = L.drag(L.DEFAULTS, 'sidebar', 400, V);
  assert.equal(L.reset(l, 'sidebar').sidebar, 300);
});

test('alternar não muda o tamanho e não altera o original', () => {
  const l = L.toggle(L.DEFAULTS, 'bottom');
  assert.equal(l.show.bottom, true);
  assert.equal(L.DEFAULTS.show.bottom, false);
  assert.equal(L.toggle(l, 'nada').show.bottom, true);
});
