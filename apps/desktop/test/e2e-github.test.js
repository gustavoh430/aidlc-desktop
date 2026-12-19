'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseE2eGithubBase } = require('../src/e2e-github');

test('AIDLC_E2E_GITHUB: só http://127.0.0.1:<porta>', () => {
  assert.equal(parseE2eGithubBase('http://127.0.0.1:4567'), 'http://127.0.0.1:4567');
  assert.equal(parseE2eGithubBase('http://127.0.0.1:4567/'), 'http://127.0.0.1:4567');
  for (const ruim of [undefined, '', 'https://127.0.0.1:4567', 'http://127.0.0.1', 'http://localhost:4567', 'http://evil.example:80', 'http://127.0.0.1.evil.com:4567', 'https://api.github.com', 'lixo']) {
    assert.equal(parseE2eGithubBase(ruim), null, String(ruim));
  }
});
