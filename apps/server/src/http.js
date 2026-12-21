'use strict';
// HTTP do serviço da squad. POST /v1/<metodo> com "Authorization: Bearer <token>" e corpo JSON; GET /v1/saude sem token.
// Resposta: { ok: true, result } ou { ok: false, code, message } (o mesmo formato do canal de controle do app).
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const { memberOfToken } = require('./config');
const { METHODS } = require('./service');

const MAX_BODY = 300 * 1024; // o artefato vai até 200 KB, mais o JSON em volta
const FAIL_WINDOW_MS = 60 * 1000;
const MAX_FAILS = 20; // tokens errados por endereço por minuto
const ROUTES = Object.freeze({ status: 'status', proximo: 'nextStep', ler: 'readArtifact', entregar: 'deliver' });

function createHttpServer({ service, config, log = () => {}, version = '0.0.0', now = () => Date.now() }) {
  const say = (t) => { try { log(String(t)); } catch { /* nada */ } };
  const fails = new Map(); // endereço → { n, since }

  function send(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(text);
  }
  const fail = (res, status, code, message) => send(res, status, { ok: false, code, message });

  function blocked(addr) {
    const f = fails.get(addr);
    if (!f) return false;
    if (now() - f.since > FAIL_WINDOW_MS) { fails.delete(addr); return false; }
    return f.n >= MAX_FAILS;
  }
  function countFail(addr) {
    const f = fails.get(addr);
    if (!f || now() - f.since > FAIL_WINDOW_MS) fails.set(addr, { n: 1, since: now() });
    else f.n += 1;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let chunks = [];
      let size = 0;
      let tooBig = false;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { tooBig = true; chunks = []; return; } // descarta o resto, sem guardar
        if (!tooBig) chunks.push(c);
      });
      req.on('end', () => (tooBig ? reject(Object.assign(new Error('corpo grande demais'), { status: 413 })) : resolve(Buffer.concat(chunks).toString('utf8'))));
      req.on('error', reject);
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://servico');
    if (url.pathname === '/v1/saude') {
      if (req.method !== 'GET') return fail(res, 405, 'METHOD', 'Use GET.');
      return send(res, 200, { ok: true, result: { servico: 'aidlc', versao: version } });
    }
    const m = /^\/v1\/([a-z]+)$/.exec(url.pathname);
    const method = m && Object.prototype.hasOwnProperty.call(ROUTES, m[1]) ? ROUTES[m[1]] : null;
    if (!method || !METHODS.includes(method)) return fail(res, 404, 'NOT_FOUND', 'Rota desconhecida.');
    if (req.method !== 'POST') return fail(res, 405, 'METHOD', 'Use POST.');
    const addr = req.socket.remoteAddress || '?';
    if (blocked(addr)) return fail(res, 429, 'TOO_MANY', 'Tentativas demais com token inválido. Espere um minuto.');
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const member = memberOfToken(config, token);
    if (!member) { countFail(addr); say(`token recusado de ${addr} em ${url.pathname}`); return fail(res, 401, 'UNAUTHORIZED', 'Token ausente ou inválido.'); }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'MEDIA', 'Envie JSON (content-type: application/json).');
    let params;
    try {
      const text = await readBody(req);
      params = text.trim() ? JSON.parse(text) : {};
      if (!params || typeof params !== 'object' || Array.isArray(params)) throw Object.assign(new Error('x'), { status: 400 });
    } catch (e) {
      if (e && e.status === 413) return fail(res, 413, 'TOO_LARGE', 'Corpo grande demais (máximo 300 KB).');
      return fail(res, 400, 'BAD_REQUEST', 'Corpo inválido: envie um objeto JSON.');
    }
    const r = await service.call(member, method, params);
    if (r && r.ok === true) { const { ok, ...rest } = r; return send(res, 200, { ok: true, result: rest }); }
    return send(res, 200, { ok: false, code: (r && r.code) || 'INTERNAL', message: (r && r.message) || 'Erro inesperado.' });
  }

  const onRequest = (req, res) => {
    handle(req, res).catch((e) => { say(`erro em ${req.url}: ${e && e.message}`); if (!res.headersSent) fail(res, 500, 'INTERNAL', 'Erro inesperado no serviço.'); });
  };
  const server = config.tls
    ? https.createServer({ cert: fs.readFileSync(config.tls.cert), key: fs.readFileSync(config.tls.key) }, onRequest)
    : http.createServer(onRequest);
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;

  return {
    server,
    listen(port = config.porta, host = config.host) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => { server.off('error', reject); resolve(server.address()); });
      });
    },
    close() { return new Promise((r) => server.close(() => r())); },
  };
}

module.exports = { createHttpServer, ROUTES, MAX_BODY };
