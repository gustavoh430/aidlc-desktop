'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkGit, resolveGit } = require('../src/git-check');

const XCODE = 'Instale as ferramentas de linha de comando da Apple: abra o Terminal e rode xcode-select --install.';

function fsCom(execs) {
  return { constants: fs.constants, accessSync: (p) => { if (!execs.includes(p)) throw new Error('ENOENT'); } };
}

test('resolveGit: primeiro executável do PATH, sem abrir processo', () => {
  const f = fsCom(['/opt/homebrew/bin/git', '/usr/bin/git']);
  assert.equal(resolveGit({ platform: 'darwin', env: { PATH: '/opt/homebrew/bin:/usr/bin' }, fs: f }), '/opt/homebrew/bin/git');
  assert.equal(resolveGit({ platform: 'darwin', env: { PATH: '/bin' }, fs: f }), null);
  assert.equal(resolveGit({ platform: 'win32', env: { Path: 'C:\\Git\\cmd;C:\\x' }, fs: fsCom(['C:\\Git\\cmd\\git.exe']) }), 'C:\\Git\\cmd\\git.exe');
});

test('resolveGit: no Windows, entradas do PATH entre aspas valem', () => {
  const f = fsCom(['C:\\Program Files\\Git\\cmd\\git.exe']);
  assert.equal(resolveGit({ platform: 'win32', env: { Path: '"C:\\Program Files\\Git\\cmd";C:\\x' }, fs: f }), 'C:\\Program Files\\Git\\cmd\\git.exe');
});

test('resolveGit: acha um executável de verdade numa pasta temporária', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-gitbin-'));
  fs.writeFileSync(path.join(dir, 'git'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(resolveGit({ platform: 'linux', env: { PATH: `/nao/existe:${dir}` } }), path.join(dir, 'git'));
});

test('checkGit: ok devolve a versão', async () => {
  const f = fsCom(['/usr/local/bin/git']);
  const r = await checkGit({ platform: 'linux', env: { PATH: '/usr/local/bin' }, fs: f, exec: async () => ({ stdout: 'git version 2.45.1\n' }) });
  assert.deepEqual(r, { ok: true, version: '2.45.1' });
});

test('checkGit: darwin com /usr/bin/git e xcode ausente não chama o git', async () => {
  const chamadas = [];
  const exec = async (file) => { chamadas.push(file); if (file === 'xcode-select') throw new Error('sem ferramentas'); return { stdout: 'git version 2' }; };
  const r = await checkGit({ platform: 'darwin', env: { PATH: '/usr/bin' }, fs: fsCom(['/usr/bin/git']), exec });
  assert.deepEqual(r, { ok: false, message: XCODE });
  assert.deepEqual(chamadas, ['xcode-select']);
});

test('checkGit: darwin com /usr/bin/git e xcode presente chama o git', async () => {
  const exec = async (file) => (file === 'xcode-select' ? { stdout: '/Library/Developer/CommandLineTools' } : { stdout: 'git version 2.39.5 (Apple Git-154)' });
  const r = await checkGit({ platform: 'darwin', env: { PATH: '/usr/bin' }, fs: fsCom(['/usr/bin/git']), exec });
  assert.equal(r.ok, true);
});

test('checkGit: mensagens de win32 e dos demais sistemas', async () => {
  const exec = async () => { throw new Error('não deveria chamar'); };
  assert.equal((await checkGit({ platform: 'win32', env: { Path: '' }, fs: fsCom([]), exec })).message, 'Instale o Git for Windows (git-scm.com) e abra o app de novo.');
  assert.equal((await checkGit({ platform: 'linux', env: { PATH: '' }, fs: fsCom([]), exec })).message, 'Instale o Git e abra o app de novo.');
});

test('checkGit: gitBin inexistente falha sem Git', async () => {
  const r = await checkGit({ platform: 'linux', env: { PATH: '' }, gitBin: '/nao/existe/git', exec: async () => { throw new Error('ENOENT'); } });
  assert.deepEqual(r, { ok: false, message: 'Instale o Git e abra o app de novo.' });
});
