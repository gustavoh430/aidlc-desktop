'use strict';
// Incremento 11: marca PACO sem mudar a pasta de dados nem o appId.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const shell = path.join(raiz, '..', '..', 'packages', 'ui', 'shell');

test('productName é PACO', () => {
  assert.equal(require('../package.json').productName, 'PACO');
  assert.match(fs.readFileSync(path.join(raiz, 'electron-builder.yml'), 'utf8'), /^productName: PACO$/m);
});

test('appId e pasta de dados não mudam', () => {
  assert.match(fs.readFileSync(path.join(raiz, 'electron-builder.yml'), 'utf8'), /^appId: com\.aidlc\.workbench$/m);
  assert.match(fs.readFileSync(path.join(raiz, '..', '..', 'packages', 'mcp', 'src', 'protocol.js'), 'utf8'), /APP_DIR = 'AI-DLC Workbench'/);
  assert.ok(fs.readFileSync(path.join(raiz, 'src', 'main.js'), 'utf8').includes("app.setName('AI-DLC Workbench')"));
});

test('ícone Template sem gradiente', () => {
  const svg = fs.readFileSync(path.join(raiz, 'build', 'tray-template.svg'), 'utf8');
  assert.ok(!svg.includes('url(#'));
});

test('nenhuma página com o nome antigo no título', () => {
  for (const f of fs.readdirSync(shell).filter((x) => x.endsWith('.html'))) {
    const t = fs.readFileSync(path.join(shell, f), 'utf8').match(/<title>([^<]*)<\/title>/);
    assert.ok(t && !t[1].includes('AI-DLC Workbench'), f);
  }
});

test('Monaco no tema claro fixo', () => {
  for (const f of ['editor.js', 'changes.js']) assert.ok(!fs.readFileSync(path.join(shell, f), 'utf8').includes('vs-dark'), f);
});
