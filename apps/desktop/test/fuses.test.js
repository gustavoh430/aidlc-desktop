'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Fusíveis do Electron (índices do fuse wire V1) e estados lidos do binário.
const RUN_AS_NODE = 0;
const NODE_OPTIONS = 2;
const INSPECT = 3;
const DISABLE = 48; // '0'
const ENABLE = 49; // '1'
const REMOVED = 114; // 'r'

const seguro = () => ({ version: '1', 0: DISABLE, 1: ENABLE, 2: DISABLE, 3: DISABLE, 4: DISABLE, 5: DISABLE, 6: ENABLE, 7: DISABLE, 8: ENABLE });
const com = (mudancas) => ({ ...seguro(), ...mudancas });

let assertFuses;
test.before(async () => {
  ({ assertFuses } = await import('../scripts/check-fuses.mjs'));
});

test('aceita o pacote com RunAsNode, inspetor e NODE_OPTIONS desligados', () => {
  assert.doesNotThrow(() => assertFuses(seguro()));
});

test('recusa inspetor ou RunAsNode ativo', () => {
  const inspectorOn = com({ [INSPECT]: ENABLE });
  const runAsNodeOn = com({ [RUN_AS_NODE]: ENABLE });
  const nodeOptionsOn = com({ [NODE_OPTIONS]: ENABLE });
  assert.throws(() => assertFuses(inspectorOn), /EnableNodeCliInspectArguments/);
  assert.throws(() => assertFuses(runAsNodeOn), /RunAsNode/);
  assert.throws(() => assertFuses(nodeOptionsOn), /EnableNodeOptionsEnvironmentVariable/);
});

test('recusa fusível ausente, removido ou fio vazio', () => {
  const missingRunAsNode = seguro();
  delete missingRunAsNode[RUN_AS_NODE];
  assert.throws(() => assertFuses(missingRunAsNode), /RunAsNode/);
  assert.throws(() => assertFuses(com({ [INSPECT]: REMOVED })), /EnableNodeCliInspectArguments/);
  assert.throws(() => assertFuses({}), /fuse wire/);
  assert.throws(() => assertFuses(null), /fuse wire/);
});

test('reúne todos os fusíveis ligados em uma só mensagem', () => {
  assert.throws(() => assertFuses(com({ [RUN_AS_NODE]: ENABLE, [INSPECT]: ENABLE })), (e) => /RunAsNode/.test(e.message) && /EnableNodeCliInspectArguments/.test(e.message));
});

test('electron-builder.yml desliga os três fusíveis (aplicados antes de assinar)', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8');
  const bloco = yml.match(/^electronFuses:\n((?:[ \t]+.*\n?)+)/m);
  assert.ok(bloco, 'falta electronFuses');
  for (const k of ['runAsNode', 'enableNodeOptionsEnvironmentVariable', 'enableNodeCliInspectArguments']) {
    assert.match(bloco[1], new RegExp(`^\\s+${k}: false\\s*$`, 'm'), k);
  }
});

test('o código do app não usa ELECTRON_RUN_AS_NODE nem o Electron como Node', () => {
  const src = path.join(__dirname, '..', 'src');
  for (const f of fs.readdirSync(src).filter((n) => n.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(src, f), 'utf8'), /ELECTRON_RUN_AS_NODE/, f);
  }
});

test('ehEntrada: reconhece o programa principal por link simbólico e recusa outro arquivo', async () => {
  const os = require('node:os');
  const { pathToFileURL } = require('node:url');
  const { ehEntrada } = await import('../scripts/check-fuses.mjs');
  const real = path.join(__dirname, '..', 'scripts', 'check-fuses.mjs');
  const url = pathToFileURL(real).href;
  assert.equal(ehEntrada(real, url), true);
  assert.equal(ehEntrada(undefined, url), false);
  assert.equal(ehEntrada(path.join(__dirname, 'fuses.test.js'), url), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-entrada-'));
  try {
    const elo = path.join(dir, 'check-fuses.mjs');
    try { fs.symlinkSync(real, elo); } catch { return; } // Windows sem privilégio de link: o resto já conferiu
    assert.equal(ehEntrada(elo, url), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI do check-fuses sem caminho falha (não sai 0 em silêncio)', () => {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'check-fuses.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /binário não encontrado/);
});
