'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

test('mcp: nada vai para stdout fora do protocolo', async () => {
  const child = spawn(process.execPath, [path.join(__dirname, 'fixtures', 'stdio-child.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'aidlc_status', arguments: {} } });
  const deadline = Date.now() + 8000;
  while (!out.includes('"id":2') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  child.stdin.end();
  child.kill();
  const lines = out.split('\n').filter(Boolean);
  assert.ok(lines.length >= 2);
  for (const l of lines) {
    const m = JSON.parse(l); // qualquer linha que não seja JSON quebra aqui
    assert.equal(m.jsonrpc, '2.0');
  }
  assert.ok(!out.includes('ruído'));
});
