'use strict';
// Canal de controle local: socket Unix (macOS) ou pipe nomeado (Windows), sem porta TCP.
// Cada pedido leva o token do control.json (modo 600 na pasta de dados). O servidor só roteia: a regra fica no serviço de integração.
// Não importa o Electron.
const nodeNet = require('node:net');
const nodeFs = require('node:fs');
const nodeCrypto = require('node:crypto');
const nodeOs = require('node:os');
const path = require('node:path');
const { encode, createLineDecoder, METHODS, MAX_LINE_BYTES } = require('@aidlc/mcp/src/protocol');

const MAX_CONNECTIONS = 8;
const IDLE_MS = 30000;
const MAX_SOCKET_PATH = 100; // sun_path vale 104 bytes no macOS

function createControlServer({ userData, platform = process.platform, net = nodeNet, fs = nodeFs, crypto = nodeCrypto, os = nodeOs, handler, log, idleMs = IDLE_MS, maxConnections = MAX_CONNECTIONS }) {
  const controlFile = path.join(userData, 'control.json');
  const say = (t) => { try { if (log) log(String(t)); } catch (e) { /* log nunca derruba o canal */ } };
  let server = null;
  let token = null;
  let socketPath = null;
  const sockets = new Set();

  function newPath() {
    const rand = crypto.randomBytes(16).toString('hex');
    if (platform === 'win32') {
      const hash = crypto.createHash('sha256').update(String(userData)).digest('hex').slice(0, 16);
      return `\\\\.\\pipe\\aidlc-${hash}-${rand}`;
    }
    const p = path.join(userData, `s-${rand}.sock`);
    if (Buffer.byteLength(p) <= MAX_SOCKET_PATH) return p;
    const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
    return path.join(os.tmpdir(), `aidlc-${uid}-${rand}.sock`);
  }

  function removeOldSocket() {
    if (platform === 'win32') return;
    try {
      const old = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
      if (old && typeof old.path === 'string' && old.path.endsWith('.sock')) fs.unlinkSync(old.path);
    } catch (e) { /* sem arquivo velho, ou socket já apagado */ }
  }

  function writeControl(content) {
    const tmp = `${controlFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, content, { mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (e) { /* Windows não tem modo */ }
    try { fs.renameSync(tmp, controlFile); } catch (e) { try { fs.unlinkSync(tmp); } catch (e2) { /* nada a limpar */ } throw e; }
  }

  function tokenOk(given) {
    if (typeof given !== 'string' || !token) return false;
    const a = Buffer.from(given, 'utf8');
    const b = Buffer.from(token, 'utf8');
    if (a.length !== b.length) return false; // timingSafeEqual lança com tamanhos diferentes
    return crypto.timingSafeEqual(a, b);
  }

  function onConnection(socket) {
    if (sockets.size >= maxConnections) { socket.on('error', () => {}); socket.destroy(); return; }
    sockets.add(socket);
    let inflight = 0;
    const reply = (o) => { if (!socket.destroyed && socket.writable) socket.write(encode(o)); };
    const fail = (id, code, message) => reply({ v: 1, id, ok: false, code, message });
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.setTimeout(idleMs);
    socket.on('timeout', () => { if (inflight === 0) socket.destroy(); else socket.setTimeout(idleMs); });

    const dec = createLineDecoder(async (msg) => {
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) { socket.destroy(); return; }
      const id = typeof msg.id === 'string' ? msg.id : null;
      if (!tokenOk(msg.token)) {
        say('canal de controle: pedido recusado (token inválido)');
        fail(id, 'UNAUTHORIZED', 'Pedido não autorizado.');
        socket.end();
        return;
      }
      if (msg.v !== 1 || typeof msg.method !== 'string' || !METHODS.includes(msg.method)) return fail(id, 'UNKNOWN_METHOD', 'Método desconhecido.');
      if (msg.method === 'ping') return reply({ v: 1, id, ok: true, result: {} });
      const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {};
      inflight++;
      try {
        const r = await handler(msg.method, params);
        if (r && r.ok === true) { const { ok, ...rest } = r; reply({ v: 1, id, ok: true, result: rest }); }
        else fail(id, (r && r.code) || 'INTERNAL', (r && r.message) || 'Erro inesperado.');
      } catch (e) {
        say(`canal de controle: erro em ${msg.method}: ${e && e.message}`);
        fail(id, 'INTERNAL', 'Erro inesperado no AI-DLC Workbench.');
      } finally { inflight--; }
    }, {
      maxBytes: MAX_LINE_BYTES,
      onError: (e) => { say(`canal de controle: conexão encerrada (${e.code})`); socket.destroy(); },
    });
    socket.on('data', (d) => dec.push(d));
  }

  async function start() {
    if (server) throw new Error('O canal de controle já está ligado.');
    removeOldSocket();
    const p = newPath();
    const srv = net.createServer(onConnection);
    try {
      await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(p, () => { srv.removeListener('error', reject); resolve(); }); });
    } catch (e) {
      say(`canal de controle: não foi possível escutar (${(e && e.code) || (e && e.message)})`);
      throw e;
    }
    srv.on('error', (e) => say(`canal de controle: erro no servidor (${e && e.code})`));
    if (platform !== 'win32') { try { fs.chmodSync(p, 0o600); } catch (e) { say('canal de controle: não foi possível restringir o socket'); } }
    token = crypto.randomBytes(32).toString('hex');
    try {
      writeControl(JSON.stringify({ v: 1, path: p, token, pid: process.pid }));
    } catch (e) {
      say(`canal de controle: não foi possível gravar o control.json (${(e && e.code) || (e && e.message)})`);
      token = null;
      await new Promise((r) => srv.close(() => r()));
      if (platform !== 'win32') { try { fs.unlinkSync(p); } catch (e2) { /* já foi */ } }
      throw e;
    }
    server = srv;
    socketPath = p;
    say('canal de controle: ligado');
    return { path: p };
  }

  async function stop() {
    const srv = server;
    if (!srv) return;
    server = null;
    for (const s of sockets) s.destroy();
    sockets.clear();
    await new Promise((r) => srv.close(() => r()));
    if (platform !== 'win32' && socketPath) { try { fs.unlinkSync(socketPath); } catch (e) { /* já foi */ } }
    try {
      const c = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
      if (c && c.pid === process.pid) fs.unlinkSync(controlFile);
    } catch (e) { /* sem arquivo */ }
    token = null;
    socketPath = null;
  }

  return { start, stop };
}

module.exports = { createControlServer };
