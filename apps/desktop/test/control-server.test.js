'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createControlServer } = require('../src/control-server');
const { encode, createLineDecoder } = require('@aidlc/mcp/src/protocol');

const dirs = [];
function tmpDir(name = 'aidlc-ctl-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), name));
  dirs.push(d);
  return d;
}
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function make(opts = {}) {
  const userData = opts.userData || tmpDir();
  const logs = [];
  const calls = [];
  const handler = opts.handler || (async (method, params) => { calls.push([method, params]); return { ok: true, echo: method, params }; });
  const server = createControlServer({ userData, handler, log: (l) => logs.push(l), ...(opts.deps || {}) });
  return { server, userData, logs, calls, control: () => JSON.parse(fs.readFileSync(path.join(userData, 'control.json'), 'utf8')) };
}

// Conexão de teste: manda linhas e junta as respostas; sempre com listener de erro.
function connect(p) {
  const s = net.createConnection(p);
  const msgs = [];
  const waiters = [];
  let closed = false;
  const dec = createLineDecoder((m) => { msgs.push(m); waiters.splice(0).forEach((w) => w()); }, { onError: () => {} });
  s.on('error', () => {});
  s.on('data', (d) => dec.push(d));
  s.on('close', () => { closed = true; waiters.splice(0).forEach((w) => w()); });
  const until = (fn, ms = 3000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('tempo esgotado')), ms);
    const check = () => { if (fn()) { clearTimeout(t); resolve(); } else waiters.push(check); };
    check();
  });
  return {
    s, msgs,
    ready: new Promise((resolve, reject) => { s.once('connect', resolve); s.once('error', reject); }),
    send: (o) => s.write(typeof o === 'string' ? o : encode(o)),
    next: async (n = 1) => { await until(() => msgs.length >= n); return msgs[n - 1]; },
    closed: () => until(() => closed),
    isClosed: () => closed,
  };
}
const req = (token, method, params = {}, id = 'r1') => ({ v: 1, id, token, method, params });

test('control: token certo responde; errado → UNAUTHORIZED e fecha; método desconhecido → UNKNOWN_METHOD', async () => {
  const t = make();
  const { path: p } = await t.server.start();
  const { token } = t.control();
  try {
    const a = connect(p); await a.ready;
    a.send(req(token, 'ping'));
    assert.deepEqual(await a.next(1), { v: 1, id: 'r1', ok: true, result: {} });
    a.send(req(token, 'status', { demanda: 'X' }, 'r2'));
    assert.deepEqual(await a.next(2), { v: 1, id: 'r2', ok: true, result: { echo: 'status', params: { demanda: 'X' } } });
    a.send(req(token, 'apagarTudo', {}, 'r3'));
    const u = await a.next(3);
    assert.equal(u.ok, false); assert.equal(u.code, 'UNKNOWN_METHOD'); assert.equal(u.id, 'r3');
    a.s.destroy();

    const b = connect(p); await b.ready;
    b.send(req('tok-errado', 'status'));
    const r = await b.next(1);
    assert.equal(r.ok, false); assert.equal(r.code, 'UNAUTHORIZED');
    await b.closed();
    assert.deepEqual(t.calls.map((c) => c[0]), ['status'], 'o método com token errado nunca chega ao handler');
  } finally { await t.server.stop(); }
});

test('control: erro do serviço vira resposta de erro; falha do handler vira INTERNAL', async () => {
  const handler = async (m) => (m === 'status' ? { ok: false, code: 'NOT_FOUND', message: 'Sem demanda.' } : Promise.reject(new Error('boom')));
  const t = make({ handler });
  const { path: p } = await t.server.start();
  const { token } = t.control();
  try {
    const a = connect(p); await a.ready;
    a.send(req(token, 'status'));
    assert.deepEqual(await a.next(1), { v: 1, id: 'r1', ok: false, code: 'NOT_FOUND', message: 'Sem demanda.' });
    a.send(req(token, 'open', {}, 'r2'));
    const e = await a.next(2);
    assert.equal(e.ok, false); assert.equal(e.code, 'INTERNAL');
    a.s.destroy();
  } finally { await t.server.stop(); }
});

test('control: control.json com modo 600 e sem o token em log; stop apaga só o próprio arquivo', async () => {
  const t = make();
  const { path: p } = await t.server.start();
  const file = path.join(t.userData, 'control.json');
  const c = t.control();
  assert.equal(c.v, 1); assert.equal(c.path, p); assert.equal(c.pid, process.pid);
  assert.match(c.token, /^[0-9a-f]{64}$/);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(p).mode & 0o777, 0o600);
  }
  const a = connect(p); await a.ready;
  a.send(req('x'.repeat(10), 'status')); await a.next(1);
  assert.ok(!t.logs.join('\n').includes(c.token), 'o token não aparece no log');
  // outro processo (pid diferente) assumiu o arquivo: stop não o apaga
  fs.writeFileSync(file, JSON.stringify({ ...c, pid: process.pid + 99999 }));
  await t.server.stop();
  assert.ok(fs.existsSync(file));
  // arquivo do próprio pid: apagado
  const t2 = make({ userData: t.userData });
  await t2.server.start();
  await t2.server.stop();
  assert.ok(!fs.existsSync(file));
});

test('control: caminho longo no macOS vai para o tmpdir; Windows usa pipe com hash da pasta de dados e sufixo aleatório que muda a cada start', async () => {
  // macOS com pasta de dados longa: o socket vai para o tmpdir
  const base = tmpDir();
  const longo = path.join(base, 'a'.repeat(60), 'b'.repeat(60));
  fs.mkdirSync(longo, { recursive: true });
  if (process.platform !== 'win32') {
    const t = make({ userData: longo, deps: { platform: 'darwin' } });
    const { path: p } = await t.server.start();
    try {
      assert.ok(Buffer.byteLength(p) <= 100);
      assert.ok(p.startsWith(os.tmpdir()));
      assert.match(path.basename(p), /^aidlc-\d+-[0-9a-f]{32}\.sock$/);
    } finally { await t.server.stop(); }
    const curto = make({ userData: tmpDir('c-'), deps: { platform: 'darwin' } });
    const r = await curto.server.start();
    try { assert.ok(r.path.startsWith(curto.userData)); assert.match(path.basename(r.path), /^s-[0-9a-f]{32}\.sock$/); } finally { await curto.server.stop(); }
  }
  // Windows (rede falsa: só confere o nome do pipe)
  const nomes = [];
  const fakeNet = { createServer: () => { const e = new EventEmitter(); e.listen = (p, cb) => { nomes.push(p); setImmediate(cb); }; e.close = (cb) => { if (cb) cb(); }; return e; } };
  const dir = tmpDir();
  const w = make({ userData: dir, deps: { platform: 'win32', net: fakeNet } });
  await w.server.start(); await w.server.stop();
  await w.server.start(); await w.server.stop();
  const hash = crypto.createHash('sha256').update(dir).digest('hex').slice(0, 16);
  assert.equal(nomes.length, 2);
  for (const n of nomes) assert.match(n, new RegExp(`^\\\\\\\\\\.\\\\pipe\\\\aidlc-${hash}-[0-9a-f]{32}$`));
  assert.notEqual(nomes[0], nomes[1]);
  const outra = make({ userData: tmpDir(), deps: { platform: 'win32', net: fakeNet } });
  await outra.server.start(); await outra.server.stop();
  assert.notEqual(nomes[2].split('-')[1], nomes[0].split('-')[1], 'pasta de dados diferente, pipe diferente');
});

test('control: control.json e socket velhos são sobrescritos no start; listen que falha não grava control.json', async () => {
  const dir = tmpDir();
  const velho = path.join(dir, 's-velho.sock');
  fs.writeFileSync(velho, '');
  fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify({ v: 1, path: velho, token: 'velho', pid: 1 }));
  const t = make({ userData: dir });
  const { path: p } = await t.server.start();
  try {
    if (process.platform !== 'win32') assert.ok(!fs.existsSync(velho), 'socket velho apagado');
    const c = t.control();
    assert.equal(c.path, p); assert.notEqual(c.token, 'velho'); assert.equal(c.pid, process.pid);
  } finally { await t.server.stop(); }

  const dir2 = tmpDir();
  const falha = { createServer: () => { const e = new EventEmitter(); e.listen = () => setImmediate(() => e.emit('error', Object.assign(new Error('EADDRINUSE'), { code: 'EADDRINUSE' }))); e.close = (cb) => { if (cb) cb(); }; return e; } };
  const f = make({ userData: dir2, deps: { net: falha } });
  await assert.rejects(f.server.start());
  assert.ok(!fs.existsSync(path.join(dir2, 'control.json')));
  assert.ok(f.logs.some((l) => l.includes('EADDRINUSE')), 'o motivo vai para o log');
});

test('control: token de tamanho diferente → UNAUTHORIZED sem exceção', async () => {
  const t = make();
  const { path: p } = await t.server.start();
  try {
    for (const tok of ['', 'curto', 'x'.repeat(200), 123, null]) {
      const a = connect(p); await a.ready;
      a.send({ v: 1, id: 'q', token: tok, method: 'status', params: {} });
      const r = await a.next(1);
      assert.equal(r.code, 'UNAUTHORIZED');
      await a.closed();
    }
    // o servidor segue de pé
    const { token } = t.control();
    const b = connect(p); await b.ready;
    b.send(req(token, 'ping'));
    assert.equal((await b.next(1)).ok, true);
    b.s.destroy();
  } finally { await t.server.stop(); }
});

test('control: linha acima de 2 MiB fecha a conexão; nona conexão é recusada', async () => {
  const t = make();
  const { path: p } = await t.server.start();
  const { token } = t.control();
  try {
    const grande = connect(p); await grande.ready;
    grande.s.write(Buffer.alloc(2 * 1024 * 1024 + 10, 0x61));
    await grande.closed();

    const abertas = [];
    for (let i = 0; i < 8; i++) {
      const c = connect(p); await c.ready;
      c.send(req(token, 'ping', {}, `p${i}`)); await c.next(1); // já conectada e registrada no servidor
      abertas.push(c);
    }
    const nona = connect(p);
    await nona.ready.catch(() => {});
    await nona.closed();
    assert.ok(abertas.every((c) => !c.isClosed()));
    abertas.forEach((c) => c.s.destroy());
  } finally { await t.server.stop(); }
});

test('control: conexão ociosa por 30 s fecha, mas não enquanto um pedido está em andamento', async () => {
  let solta;
  const handler = () => new Promise((resolve) => { solta = () => resolve({ ok: true }); });
  const t = make({ handler, deps: { idleMs: 80 } });
  const { path: p } = await t.server.start();
  const { token } = t.control();
  try {
    const ocioso = connect(p); await ocioso.ready;
    await ocioso.closed();
    const a = connect(p); await a.ready;
    a.send(req(token, 'deliver'));
    await new Promise((r) => setTimeout(r, 250));
    assert.ok(!a.isClosed(), 'pedido em andamento mantém a conexão');
    solta();
    assert.equal((await a.next(1)).ok, true);
    a.s.destroy();
  } finally { await t.server.stop(); }
});
