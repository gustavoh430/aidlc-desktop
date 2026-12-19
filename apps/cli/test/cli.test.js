'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { encode, createLineDecoder } = require('@aidlc/mcp/src/protocol');
const { main } = require('../src/cli');

const CLOSED = 'O AI-DLC Workbench não está aberto. Abra o app e tente de novo.';
const TOKEN = 'tok-cli-secreto-123456';

function sink() {
  let s = '';
  return { write: (c) => { s += c; return true; }, get text() { return s; } };
}
function run(argv, opts = {}) {
  const stdout = sink();
  const stderr = sink();
  return main(argv, { stdout, stderr, stdin: Readable.from([]), env: {}, ...opts }).then((code) => ({ code, out: stdout.text, err: stderr.text }));
}
function fakeClient(result, calls = []) {
  return { calls, call: async (method, params) => { calls.push({ method, params }); return typeof result === 'function' ? result(method, params) : result; } };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cli-'));

const STATUS = {
  demands: [{ key: 'DEM-1', title: 'Login', phases: [
    { name: 'Requisitos', status: 'in_review', statusLabel: 'Em revisão', turn: { mine: true, kind: 'approve', people: ['ana'] } },
    { name: 'Design', status: 'pending', statusLabel: 'Pendente', turn: { mine: false, kind: 'execute', people: ['bia'] } },
  ] }],
};

test('cli: status imprime uma linha por fase com "Sua vez"; --json imprime o result', async () => {
  const calls = [];
  const r = await run(['status'], { client: fakeClient(STATUS, calls) });
  assert.equal(r.code, 0);
  const lines = r.out.trim().split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /DEM-1 · Requisitos: Em revisão — Sua vez \(revisar\)/);
  assert.match(lines[2], /vez de bia/);
  assert.ok(!r.out.includes('\x1b'), 'sem cores fora de TTY');
  assert.deepEqual(calls[0], { method: 'status', params: {} });

  const j = await run(['status', 'DEM-1', '--json'], { client: fakeClient(STATUS, calls) });
  assert.deepEqual(JSON.parse(j.out), STATUS);
  assert.deepEqual(calls[1].params, { demanda: 'DEM-1' });
});

test('cli: proximo, ler (--versao) e abrir chamam o método certo', async () => {
  const calls = [];
  const c = fakeClient((m) => (m === 'nextStep' ? { items: [] } : m === 'readArtifact' ? { fileName: 'a.md', version: 2, state: 'ok', content: 'oi' } : {}), calls);
  assert.match((await run(['proximo'], { client: c })).out, /Nada esperando/);
  const l = await run(['ler', 'DEM-1', 'Requisitos', '--versao', '2'], { client: c });
  assert.match(l.out, /a\.md v2/);
  assert.deepEqual(calls[1], { method: 'readArtifact', params: { demanda: 'DEM-1', fase: 'Requisitos', versao: 2 } });
  assert.match((await run(['abrir', 'DEM-1'], { client: c })).out, /aberto/);
  assert.deepEqual(calls[2], { method: 'open', params: { demanda: 'DEM-1' } });
});

test('cli: entregar lê o arquivo e "-" lê a entrada padrão; acima de 200 KB sai com 2 sem conectar', async () => {
  const dir = tmp();
  const f = path.join(dir, 'a.md');
  fs.writeFileSync(f, '# Oi\n');
  const calls = [];
  const c = fakeClient({ version: 1 }, calls);
  const r = await run(['entregar', 'DEM-1', 'Requisitos', f], { client: c });
  assert.equal(r.code, 0);
  assert.deepEqual(calls[0], { method: 'deliver', params: { demanda: 'DEM-1', fase: 'Requisitos', conteudo: '# Oi\n', cliente: 'aidlc (terminal)' } });

  const s = await run(['entregar', 'DEM-1', 'Requisitos', '-'], { client: c, stdin: Readable.from(['# Da ', 'entrada']) });
  assert.equal(s.code, 0);
  assert.equal(calls[1].params.conteudo, '# Da entrada');

  const big = path.join(dir, 'big.md');
  fs.writeFileSync(big, 'a'.repeat(204801));
  const ok = path.join(dir, 'ok.md');
  fs.writeFileSync(ok, 'a'.repeat(204800));
  const n = calls.length;
  const b = await run(['entregar', 'DEM-1', 'Requisitos', big], { client: c });
  assert.equal(b.code, 2);
  assert.match(b.err, /200 KB/);
  const bs = await run(['entregar', 'DEM-1', 'Requisitos', '-'], { client: c, stdin: Readable.from(['a'.repeat(204801)]) });
  assert.equal(bs.code, 2);
  assert.equal(calls.length, n, 'nenhuma chamada ao app');
  assert.equal((await run(['entregar', 'DEM-1', 'Requisitos', ok], { client: c })).code, 0);
});

test('cli: app fechado → stderr com o texto exato e saída 1', async () => {
  const dir = tmp();
  const r = await run(['status'], { env: { AIDLC_CONTROL_FILE: path.join(dir, 'nao-existe.json') } });
  assert.equal(r.code, 1);
  assert.equal(r.err, `${CLOSED}\n`);
  assert.equal(r.out, '');
});

test('cli: comando desconhecido e argumentos faltando → saída 2 com a ajuda curta', async () => {
  const c = fakeClient({});
  for (const argv of [['xyz'], [], ['ler', 'DEM-1'], ['entregar', 'DEM-1'], ['status', 'a', 'b'], ['status', '--nada'], ['ler', 'a', 'b', '--versao', 'x']]) {
    const r = await run(argv, { client: c });
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.match(r.err, /Uso: aidlc/);
    assert.equal(r.out, '');
  }
});

test('cli: --version imprime a versão do package.json e --help sai com 0', async () => {
  const r = await run(['--version']);
  assert.equal(r.out.trim(), require('../package.json').version);
  const h = await run(['--help']);
  assert.equal(h.code, 0);
  assert.match(h.out, /aidlc entregar/);
});

test('cli: Node mais antigo que 22 → mensagem e saída 1, sem carregar o SDK', async () => {
  const r = await run(['mcp'], { nodeVersion: '20.11.0', client: fakeClient({}) });
  assert.equal(r.code, 1);
  assert.equal(r.err, 'O comando aidlc precisa do Node 22 ou mais novo (encontrado: 20.11.0).\n');
});

test('cli: com servidor de controle real numa pasta temporária', async () => {
  const dir = tmp();
  const sock = process.platform === 'win32' ? `\\\\.\\pipe\\aidlc-test-${crypto.randomBytes(6).toString('hex')}` : path.join(dir, 's.sock');
  const sockets = new Set();
  const server = net.createServer((c) => {
    sockets.add(c);
    c.on('error', () => {});
    const dec = createLineDecoder((m) => {
      if (m.token !== TOKEN) return c.write(encode({ v: 1, id: m.id, ok: false, code: 'TOKEN', message: 'recusado' }));
      c.write(encode({ v: 1, id: m.id, ok: true, result: m.method === 'status' ? STATUS : {} }));
    });
    c.on('data', (d) => dec.push(d));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(sock, resolve); });
  try {
    const file = path.join(dir, 'control.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, path: sock, token: TOKEN, pid: 1 }));
    const r = await run(['status'], { env: { AIDLC_CONTROL_FILE: file } });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /Sua vez/);
    assert.ok(!r.out.includes(TOKEN) && !r.err.includes(TOKEN));
  } finally {
    for (const s of sockets) s.destroy();
    server.close();
  }
});

test('cli: mcp inicia o servidor stdio', async () => {
  const dir = tmp();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'cli.js'), 'mcp'], {
    env: { ...process.env, AIDLC_CONTROL_FILE: path.join(dir, 'x.json') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    const reply = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('sem resposta ao initialize')), 15000);
      let buf = '';
      child.stdout.on('data', (d) => {
        buf += d;
        const i = buf.indexOf('\n');
        if (i !== -1) { clearTimeout(t); resolve(JSON.parse(buf.slice(0, i))); }
      });
      child.on('error', reject);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } }) + '\n');
    });
    assert.equal(reply.id, 1);
    assert.equal(reply.result.serverInfo.name, 'aidlc');
  } finally {
    child.kill();
  }
});

test('cli: saída grande (>64 KB) em pipe chega inteira (sem process.exit truncando)', async () => {
  const dir = tmp();
  const sock = process.platform === 'win32' ? `\\\\.\\pipe\\aidlc-test-${crypto.randomBytes(6).toString('hex')}` : path.join(dir, 'g.sock');
  const GRANDE = 300000;
  const sockets = new Set();
  const server = net.createServer((c) => {
    sockets.add(c);
    c.on('error', () => {});
    const dec = createLineDecoder((m) => {
      c.write(encode({ v: 1, id: m.id, ok: true, result: { fileName: 'a.md', version: 1, state: 'ok', content: 'x'.repeat(GRANDE) } }));
    });
    c.on('data', (d) => dec.push(d));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(sock, resolve); });
  try {
    const file = path.join(dir, 'control.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, path: sock, token: TOKEN, pid: 1 }));
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'cli.js'), 'ler', 'DEM-1', 'Requisitos'], {
      env: { ...process.env, AIDLC_CONTROL_FILE: file }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let bytes = 0;
    child.stdout.on('data', (d) => { bytes += d.length; });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
    assert.equal(code, 0, err);
    assert.ok(bytes >= GRANDE, `saída truncada: ${bytes} bytes`);
  } finally {
    for (const s of sockets) s.destroy();
    server.close();
  }
});
