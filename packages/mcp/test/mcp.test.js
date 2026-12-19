'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { createMcpServer } = require('../src/server');
const { TOOLS } = require('../src/tools');

async function connect(client, name = 'agente-teste') {
  const server = createMcpServer({ client, version: '1.2.3' });
  const mcp = new Client({ name, version: '0.0.1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return { server, mcp };
}

test('mcp: lista as 5 ferramentas com os nomes exatos', async () => {
  const { mcp } = await connect({ call: async () => ({}) });
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(),
    ['aidlc_abrir', 'aidlc_entregar_passo', 'aidlc_ler_artefato', 'aidlc_proximo_passo', 'aidlc_status']);
  assert.equal(TOOLS.length, 5);
  assert.equal(mcp.getServerVersion().name, 'aidlc');
  const ent = tools.find((t) => t.name === 'aidlc_entregar_passo');
  assert.deepEqual(ent.inputSchema.required.sort(), ['conteudo', 'demanda', 'fase']);
});

test('mcp: aidlc_entregar_passo repassa demanda, fase, conteudo e o nome do cliente; erro do app vira isError', async () => {
  const calls = [];
  let fail = false;
  const fake = { call: async (method, params) => {
    calls.push({ method, params });
    if (fail) { const e = new Error('Fase não está pronta.'); e.code = 'FASE_INVALIDA'; throw e; }
    return { fase: 'req', estado: 'Em revisão' };
  } };
  const { mcp } = await connect(fake, 'Claude Code');
  const r = await mcp.callTool({ name: 'aidlc_entregar_passo', arguments: { demanda: 'AB-1', fase: 'requisitos', conteudo: '# Req\nok' } });
  assert.deepEqual(calls[0], { method: 'deliver', params: { demanda: 'AB-1', fase: 'requisitos', conteudo: '# Req\nok', cliente: 'Claude Code' } });
  assert.ok(!r.isError);
  assert.equal(r.content[0].type, 'text');
  assert.ok(r.content[0].text.length > 0);
  assert.deepEqual(r.structuredContent, { fase: 'req', estado: 'Em revisão' });

  await mcp.callTool({ name: 'aidlc_status', arguments: {} });
  assert.equal(calls[1].method, 'status');
  await mcp.callTool({ name: 'aidlc_ler_artefato', arguments: { demanda: 'AB-1', fase: 'requisitos', versao: 2 } });
  assert.deepEqual(calls[2], { method: 'readArtifact', params: { demanda: 'AB-1', fase: 'requisitos', versao: 2 } });

  fail = true;
  const e = await mcp.callTool({ name: 'aidlc_abrir', arguments: { demanda: 'AB-1' } });
  assert.equal(e.isError, true);
  assert.match(e.content[0].text, /Fase não está pronta\./);
  assert.equal(calls.length, 4);

  // limites: string > 200 e conteudo > 200 KB em bytes
  const n = calls.length;
  const big = await mcp.callTool({ name: 'aidlc_entregar_passo', arguments: { demanda: 'AB-1', fase: 'x', conteudo: 'é'.repeat(102401) } });
  assert.equal(big.isError, true);
  const longo = await mcp.callTool({ name: 'aidlc_status', arguments: { demanda: 'a'.repeat(201) } });
  assert.equal(longo.isError, true);
  assert.equal(calls.length, n);
});
