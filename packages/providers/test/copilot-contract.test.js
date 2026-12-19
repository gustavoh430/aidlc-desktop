'use strict';
// Contrato com o pacote instalado: só confere as exportações; nada é iniciado e não há rede.
const test = require('node:test');
const assert = require('node:assert/strict');

test('copilot-contract: o pacote instalado exporta CopilotClient, RuntimeConnection.forSpawnedStdio e defineTool', () => {
  const sdk = require('@microsoft/copilot-sdk');
  assert.equal(typeof sdk.CopilotClient, 'function');
  assert.equal(typeof sdk.RuntimeConnection.forSpawnedStdio, 'function');
  assert.equal(typeof sdk.defineTool, 'function');
  const conn = sdk.RuntimeConnection.forSpawnedStdio({ path: '/caminho/copilot', args: ['x.js'], env: { PATH: '/bin' } });
  assert.equal(conn.kind, 'spawned-stdio');
  assert.equal(conn.path, '/caminho/copilot');
  assert.deepEqual(conn.args, ['x.js']);
  const tool = sdk.defineTool('ler_arquivo', { description: 'lê', parameters: { type: 'object' }, skipPermission: true, handler: () => 'ok' });
  assert.equal(tool.name, 'ler_arquivo');
  assert.equal(tool.skipPermission, true);
  assert.equal(typeof tool.handler, 'function');
  // o construtor valida as opções sem iniciar o runtime
  const client = new sdk.CopilotClient({ mode: 'coding-agent', runtime: conn, github: { useLoggedInUser: true } });
  for (const m of ['start', 'stop', 'createSession', 'listModels', 'getAuthStatus']) assert.equal(typeof client[m], 'function', m);
  assert.throws(() => new sdk.CopilotClient({ mode: 'empty', runtime: conn }), /baseDirectory/); // por isso o provedor usa 'coding-agent'
});
