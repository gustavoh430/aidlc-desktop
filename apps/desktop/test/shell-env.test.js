'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loginShellPath, mergePath } = require('../src/shell-env');

const M = '__AIDLC__';

test('loginShellPath: devolve o trecho entre o primeiro par de marcadores, ignorando lixo', async () => {
  let chamada;
  const exec = async (file, args, opts) => { chamada = { file, args, opts }; return { stdout: `ruído do rc\n${M}/opt/homebrew/bin:/usr/bin${M}depois ${M}x${M}` }; };
  const r = await loginShellPath({ platform: 'darwin', env: { SHELL: '/bin/zsh' }, exec });
  assert.equal(r, '/opt/homebrew/bin:/usr/bin');
  assert.equal(chamada.file, '/bin/zsh');
  assert.deepEqual(chamada.args, ['-ilc', `printf "${M}%s${M}" "$PATH"`]);
  assert.equal(chamada.opts.timeout, 5000);
  assert.deepEqual(chamada.opts.stdio, ['ignore', 'pipe', 'pipe']);
});

test('loginShellPath: fish usa string join', async () => {
  let args;
  const exec = async (f, a) => { args = a; return { stdout: `${M}/a:/b${M}` }; };
  assert.equal(await loginShellPath({ platform: 'darwin', env: { SHELL: '/opt/homebrew/bin/fish' }, exec }), '/a:/b');
  assert.equal(args[1], `printf "${M}%s${M}" (string join : $PATH)`);
});

test('loginShellPath: tempo esgotado, falha ou sem marcadores dão null', async () => {
  const env = { SHELL: '/bin/zsh' };
  assert.equal(await loginShellPath({ platform: 'darwin', env, exec: async () => { throw new Error('timeout'); } }), null);
  assert.equal(await loginShellPath({ platform: 'darwin', env, exec: async () => ({ stdout: 'sem marcadores' }) }), null);
  assert.equal(await loginShellPath({ platform: 'darwin', env, exec: async () => ({ stdout: `${M}aberto` }) }), null);
});

test('loginShellPath: só no macOS (win32 e linux não chamam exec)', async () => {
  let n = 0;
  const exec = async () => { n += 1; return { stdout: '' }; };
  assert.equal(await loginShellPath({ platform: 'win32', env: { SHELL: '/bin/zsh' }, exec }), null);
  assert.equal(await loginShellPath({ platform: 'linux', env: { SHELL: '/bin/zsh' }, exec }), null);
  assert.equal(n, 0);
});

test('mergePath: o shell de login vem primeiro, sem repetir', () => {
  assert.equal(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin:/usr/sbin', ':'), '/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin');
  assert.equal(mergePath('', '/a:/b', ':'), '/a:/b');
  assert.equal(mergePath('/x::/y', '/y:/z', ':'), '/x:/y:/z');
});

test('loginShellPath: exec que nunca conclui (daemon do .zshrc segurando a saída) dá null dentro do limite', async () => {
  const exec = () => new Promise(() => {});
  const t0 = Date.now();
  assert.equal(await loginShellPath({ platform: 'darwin', env: { SHELL: '/bin/zsh' }, exec, limiteMs: 50 }), null);
  assert.ok(Date.now() - t0 < 1000);
});
