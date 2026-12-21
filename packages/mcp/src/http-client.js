'use strict';
// Cliente do serviço da squad (incremento 9): a mesma interface `call(method, params)` do canal de controle local,
// por HTTP(S). Usado pelo comando `aidlc` e pelo MCP quando AIDLC_SERVIDOR está definido.
const { METHODS } = require('./protocol');

const ROUTE = Object.freeze({ status: 'status', nextStep: 'proximo', readArtifact: 'ler', deliver: 'entregar' });
const METHOD_TIMEOUT_MS = 15000;
const DELIVER_TIMEOUT_MS = 150000;
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/i;

function err(code, message) { return Object.assign(new Error(message), { code }); }

/** URL base válida: https, ou http só na própria máquina (o token não pode ir em texto aberto pela rede). */
function baseUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw err('BAD_URL', `AIDLC_SERVIDOR inválido: ${String(raw).slice(0, 80)}`); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.test(u.hostname))) throw err('BAD_URL', 'AIDLC_SERVIDOR precisa ser https:// (http:// só para 127.0.0.1 ou localhost).');
  if (u.username || u.password) throw err('BAD_URL', 'AIDLC_SERVIDOR não pode ter usuário ou senha na URL; use AIDLC_TOKEN.');
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

function createHttpClient({ url, token, fetch = globalThis.fetch, methodTimeoutMs = METHOD_TIMEOUT_MS, deliverTimeoutMs = DELIVER_TIMEOUT_MS } = {}) {
  const base = baseUrl(url);
  const hide = (s) => (token ? String(s).split(token).join('[oculto]') : String(s));
  async function call(method, params = {}) {
    if (!METHODS.includes(method)) throw err('BAD_METHOD', `Método desconhecido: ${String(method).slice(0, 40)}`);
    if (method === 'open') throw err('NOT_AVAILABLE', 'O serviço da squad não abre o app. Abra o AI-DLC Workbench na sua máquina.');
    if (!token) throw err('NO_TOKEN', 'Defina AIDLC_TOKEN com o token que o administrador do serviço gerou para você.');
    const ping = method === 'ping';
    const signal = AbortSignal.timeout(method === 'deliver' ? deliverTimeoutMs : methodTimeoutMs);
    let res;
    try {
      res = await fetch(ping ? `${base}/v1/saude` : `${base}/v1/${ROUTE[method]}`, ping
        ? { method: 'GET', signal }
        : { method: 'POST', signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(params || {}) });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw err('TIMEOUT', 'O serviço da squad não respondeu a tempo.');
      throw err('SERVICE_DOWN', `O serviço da squad em ${base} não respondeu.`);
    }
    let body;
    try { body = await res.json(); } catch { throw err('BAD_RESPONSE', `Resposta inválida do serviço da squad (HTTP ${res.status}).`); }
    if (body && body.ok === true) return body.result;
    throw err(typeof body?.code === 'string' ? body.code : `HTTP_${res.status}`, hide(typeof body?.message === 'string' ? body.message : `Erro no serviço da squad (HTTP ${res.status}).`));
  }
  return { call };
}

module.exports = { createHttpClient, baseUrl };
