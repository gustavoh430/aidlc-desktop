'use strict';
const nodeNet = require('node:net');
const nodeFs = require('node:fs');
const crypto = require('node:crypto');
const { encode, createLineDecoder, METHODS } = require('./protocol');

const APP_CLOSED_MSG = 'O AI-DLC Workbench não está aberto. Abra o app e tente de novo.';
const METHOD_TIMEOUT_MS = 15000;
const DELIVER_TIMEOUT_MS = 150000;

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}
const appClosed = () => err('APP_CLOSED', APP_CLOSED_MSG);

function createClient({ controlFile, net = nodeNet, fs = nodeFs, timeoutMs = 5000, methodTimeoutMs, deliverTimeoutMs } = {}) {
  function readControl() {
    let c;
    try {
      c = JSON.parse(fs.readFileSync(controlFile, 'utf8'));
    } catch {
      throw appClosed();
    }
    if (!c || c.v !== 1 || typeof c.path !== 'string' || typeof c.token !== 'string') throw appClosed();
    return c;
  }

  // Uma conexão por chamada: ping (prazo timeoutMs) e depois o método.
  function call(method, params = {}) {
    if (!METHODS.includes(method)) return Promise.reject(err('BAD_METHOD', `Método desconhecido: ${String(method).slice(0, 40)}`));
    let control;
    try {
      control = readControl();
    } catch (e) {
      return Promise.reject(e);
    }
    const callMs = method === 'deliver' ? (deliverTimeoutMs ?? DELIVER_TIMEOUT_MS) : (methodTimeoutMs ?? METHOD_TIMEOUT_MS);

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      let pendingId = null;
      let phase = 'ping';
      const socket = net.createConnection(control.path);
      const done = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        fn(value);
      };
      const arm = (ms, onTimeout) => {
        clearTimeout(timer);
        timer = setTimeout(onTimeout, ms);
      };
      const send = (m, p) => {
        pendingId = crypto.randomUUID();
        socket.write(encode({ v: 1, id: pendingId, token: control.token, method: m, params: p }));
      };

      const dec = createLineDecoder((msg) => {
        if (!msg || msg.id !== pendingId) return;
        if (phase === 'ping') {
          if (msg.ok !== true) return done(reject, appClosed());
          phase = 'call';
          arm(callMs, () => done(reject, err('TIMEOUT', 'O AI-DLC Workbench não respondeu a tempo.')));
          return send(method, params);
        }
        if (msg.ok === true) return done(resolve, msg.result);
        const code = typeof msg.code === 'string' ? msg.code : 'ERRO';
        let message = typeof msg.message === 'string' ? msg.message : 'Erro no AI-DLC Workbench.';
        if (message.includes(control.token)) message = message.split(control.token).join('[oculto]');
        done(reject, err(code, message));
      }, { onError: () => done(reject, appClosed()) });

      arm(timeoutMs, () => done(reject, appClosed()));
      socket.on('connect', () => send('ping', {}));
      socket.on('data', (d) => dec.push(d));
      socket.on('error', () => done(reject, appClosed()));
      socket.on('close', () => done(reject, phase === 'ping' ? appClosed() : err('CONEXAO_ENCERRADA', 'O AI-DLC Workbench encerrou a conexão.')));
    });
  }

  return { call };
}

module.exports = { createClient, APP_CLOSED_MSG };
