'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SETTINGS } = require('@aidlc/engine/src/host');
const { CLI_PRESETS } = require('@aidlc/providers');

test('o cliCommand padrão é igual a CLI_PRESETS.codex', () => {
  assert.equal(SETTINGS.cliCommand.default, CLI_PRESETS.codex);
});
