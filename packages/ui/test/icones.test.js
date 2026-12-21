'use strict';
// Incremento 11: ícones de traço do PACO (24×24, traço 1,65, currentColor) em media/icons.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MEDIA = path.join(__dirname, '..', 'media');
const SHELL = path.join(__dirname, '..', 'shell');
const { ICONS, ALIAS, STROKE } = require('../media/icons.js');

function usados() {
  const nomes = new Set();
  const arquivos = [...fs.readdirSync(MEDIA).filter((f) => f.endsWith('.js')).map((f) => path.join(MEDIA, f)), ...fs.readdirSync(SHELL).filter((f) => f.endsWith('.js')).map((f) => path.join(SHELL, f))];
  for (const f of arquivos) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/icon\('([a-z-]+)'/g)) nomes.add(m[1]);
    for (const m of t.matchAll(/icon: '([a-z-]+)'/g)) nomes.add(m[1]);
    for (const m of t.matchAll(/iconBtn\('([a-z-]+)'/g)) nomes.add(m[1]);
  }
  return [...nomes];
}

test('todo ícone usado existe', () => {
  const faltam = usados().filter((n) => !ICONS[n] && !ICONS[ALIAS[n]]);
  assert.deepEqual(faltam, []);
});

test('traço do PACO', () => { assert.equal(STROKE, '1.65'); });

test('ícones do PACO com os mesmos traços', () => {
  const dir = path.join(MEDIA, 'paco', 'assets', 'icons');
  for (const nome of ['agent', 'arrow-right', 'chevron-down', 'pipeline', 'plus', 'search', 'send']) {
    const svg = fs.readFileSync(path.join(dir, `${nome}.svg`), 'utf8');
    const d = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]).join(' ');
    assert.ok(ICONS[nome], `falta ${nome}`);
    assert.equal(ICONS[nome].join(' '), d, nome);
  }
  assert.ok(ICONS['sidebar-toggle'], 'falta sidebar-toggle');
});

test('ícones novos da bancada e do chat', () => {
  for (const n of ['folder', 'terminal', 'paperclip', 'panel-bottom', 'panel-right', 'stop', 'at', 'history']) assert.ok(ICONS[n] || ICONS[ALIAS[n]], `falta ${n}`);
});
