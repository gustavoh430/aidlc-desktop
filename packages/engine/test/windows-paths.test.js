'use strict';
// Caminho local do repositório da squad no Windows: o cadastro aceita e o clone usa o caminho como está.
const test = require('node:test');
const assert = require('node:assert/strict');
const { REPO_URL_RE } = require('../src/core/util');
const { cloneUrlOf } = require('../src/git/repo');

const LOCAIS = ['D:\\a\\aidlc\\origin.git', 'C:/repos/squad.git', '\\\\servidor\\git\\squad.git', '/tmp/origin.git'];

test('Windows: caminho local absoluto é aceito como repositório e vai para o clone sem virar URL do GitHub', () => {
  for (const p of LOCAIS) {
    assert.ok(REPO_URL_RE.test(p), `aceita ${p}`);
    assert.equal(cloneUrlOf(p), p);
  }
  for (const p of ['D:', 'D:repo', 'C:relativo\\x', 'não é repo']) assert.ok(!REPO_URL_RE.test(p), `recusa ${p}`);
  assert.equal(cloneUrlOf('org/squad'), 'https://github.com/org/squad.git');
});
