'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createClient } = require('../src/client');
const { createLineDecoder, encode } = require('../src/protocol');

const MSG = 'O AI-DLC Workbench não está aberto. Abra o app e tente de novo.';
const TOKEN = 'tok-secreto-1234567890';

function ipcPath(dir, name) {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\aidlc-test-${crypto.randomBytes(6).toString('hex')}`
    : path.join(dir, name);
}

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-mcp-')); }

function startServer(dir, handler) {
  const sock = ipcPath(dir, 's.sock');
  const seen = [];
  const sockets = new Set();
  const server = net.createServer((c) => {
    sockets.add(c);
    c.on('close', () => sockets.delete(c));
    c.on('error', () => {});
    const dec = createLineDecoder((m) => { seen.push(m); handler && handler(m, (o) => c.write(encode(o)), c); });
    c.on('data', (d) => dec.push(d));
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(sock, () => resolve({
    sock, seen, close: () => { for (const s of sockets) s.destroy(); server.close(); },
  })); });
}

function writeControl(dir, sock) {
  const f = path.join(dir, 'control.json');
  fs.writeFileSync(f, JSON.stringify({ v: 1, path: sock, token: TOKEN, pid: 1 }));
  return f;
}

async function expectClosed(client, method = 'status') {
  const t0 = Date.now();
  await assert.rejects(client.call(method, {}), (e) => {
    assert.equal(e.code, 'APP_CLOSED');
    assert.equal(e.message, MSG);
    assert.ok(!e.message.includes(TOKEN));
    return true;
  });
  assert.ok(Date.now() - t0 < 5000);
}

test('client: sem control.json, conexão recusada, servidor mudo e servidor que aceita e não responde ao ping → APP_CLOSED em até 5 s com o texto exato', async () => {
  const dir = tmp();
  // sem arquivo
  await expectClosed(createClient({ controlFile: path.join(dir, 'nao-existe.json') }));
  // arquivo velho: socket inexistente (ENOENT)
  await expectClosed(createClient({ controlFile: writeControl(dir, ipcPath(dir, 'fantasma.sock')) }));
  // ECONNREFUSED: arquivo de socket sem ninguém escutando
  if (process.platform !== 'win32') {
    const dead = path.join(dir, 'dead.sock');
    await new Promise((r) => net.createServer().listen(dead, function () { this.close(r); }));
    fs.writeFileSync(dead, '');
    await expectClosed(createClient({ controlFile: writeControl(dir, dead) }));
  }
  // arquivo corrompido
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{nao');
  await expectClosed(createClient({ controlFile: bad }));
  // aceita e fica mudo
  const mute = await startServer(dir, () => {});
  await expectClosed(createClient({ controlFile: writeControl(dir, mute.sock), timeoutMs: 300 }));
  assert.equal(mute.seen[0].method, 'ping');
  mute.close();
});

test('client: manda o token e devolve o result; ok:false vira erro com code e message; token fora da mensagem', async () => {
  const dir = tmp();
  const srv = await startServer(dir, (m, send) => {
    if (m.method === 'ping') return send({ v: 1, id: m.id, ok: true, result: { pong: true } });
    if (m.method === 'status') return send({ v: 1, id: m.id, ok: true, result: { demandas: [] } });
    if (m.method === 'deliver') return send({ v: 1, id: m.id, ok: false, code: 'TRAVA', message: 'Trava de outra pessoa.' });
    send({ v: 1, id: m.id, ok: false, code: 'X', message: 'eco ' + m.token });
  });
  const client = createClient({ controlFile: writeControl(dir, srv.sock) });
  assert.deepEqual(await client.call('status', { demanda: 'AB-1' }), { demandas: [] });
  const st = srv.seen.find((m) => m.method === 'status');
  assert.equal(st.v, 1);
  assert.equal(st.token, TOKEN);
  assert.deepEqual(st.params, { demanda: 'AB-1' });
  assert.ok(st.id);
  assert.equal(srv.seen[0].method, 'ping');
  await assert.rejects(client.call('deliver', { conteudo: 'x' }), (e) => {
    assert.equal(e.code, 'TRAVA');
    assert.equal(e.message, 'Trava de outra pessoa.');
    return true;
  });
  // mesmo que o app ecoe o token, ele não vaza na mensagem do erro
  await assert.rejects(client.call('open', {}), (e) => {
    assert.equal(e.code, 'X');
    assert.ok(!e.message.includes(TOKEN));
    assert.ok(!JSON.stringify(e).includes(TOKEN));
    return true;
  });
  await assert.rejects(client.call('naoexiste', {}), (e) => e.code === 'BAD_METHOD');
  srv.close();
});
