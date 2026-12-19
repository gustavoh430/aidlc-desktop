'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { which } = require('../src/which');

const fsCom = (execs) => ({ constants: fs.constants, accessSync: (p) => { if (!execs.includes(p)) throw new Error('ENOENT'); } });

test('which: no win32 acha copilot.cmd pelo PATHEXT e tira aspas do PATH', () => {
  const f = fsCom(['C:\\Program Files\\nodejs\\copilot.cmd']);
  const r = which('copilot', { platform: 'win32', env: { Path: 'C:\\x;"C:\\Program Files\\nodejs"', PATHEXT: '.COM;.EXE;.BAT;.CMD' }, fs: f });
  assert.deepEqual(r, { path: 'C:\\Program Files\\nodejs\\copilot.cmd', ext: '.cmd' });
});

test('which: sem PATHEXT usa o padrão; nome já com extensão vale como está', () => {
  const f = fsCom(['C:\\b\\cursor.exe']);
  assert.equal(which('cursor', { platform: 'win32', env: { Path: 'C:\\b' }, fs: f }).path, 'C:\\b\\cursor.exe');
  assert.equal(which('cursor.exe', { platform: 'win32', env: { Path: 'C:\\b' }, fs: f }).path, 'C:\\b\\cursor.exe');
  assert.equal(which('nada', { platform: 'win32', env: { Path: 'C:\\b' }, fs: f }), null);
});

test('which: fora do Windows, primeiro do PATH e ext vazia', () => {
  const f = fsCom(['/opt/homebrew/bin/codex', '/usr/bin/codex']);
  assert.deepEqual(which('codex', { platform: 'darwin', env: { PATH: '/bin:/opt/homebrew/bin:/usr/bin' }, fs: f }), { path: '/opt/homebrew/bin/codex', ext: '' });
  assert.equal(which('codex', { platform: 'darwin', env: { PATH: '/bin' }, fs: f }), null);
});

test('which: no win32 lê PATH/Path e PATHEXT sem diferenciar maiúsculas no env injetado', () => {
  const f = fsCom(['C:\\b\\copilot.exe', 'C:\\c\\copilot.cmd']);
  assert.equal(which('copilot', { platform: 'win32', env: { PATH: 'C:\\b' }, fs: f }).path, 'C:\\b\\copilot.exe');
  assert.equal(which('copilot', { platform: 'win32', env: { pAtH: 'C:\\c', pathext: '.cmd' }, fs: f }).path, 'C:\\c\\copilot.cmd');
  assert.equal(which('copilot', { platform: 'win32', env: { Path: 'C:\\b;C:\\c', PathExt: '.CMD' }, fs: f }).path, 'C:\\c\\copilot.cmd');
  // fora do Windows, só PATH exato
  assert.equal(which('copilot', { platform: 'linux', env: { Path: '/x' }, fs: fsCom(['/x/copilot']) }), null);
});
