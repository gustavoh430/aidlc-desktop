'use strict';
const path = require('node:path');

const MAX_LINE_BYTES = 2 * 1024 * 1024;
const METHODS = ['status', 'nextStep', 'readArtifact', 'deliver', 'open', 'ping'];
const APP_DIR = 'AI-DLC Workbench';

function encode(obj) {
  return JSON.stringify(obj) + '\n';
}

function protoError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

// Junta pedaços (Buffer ou string) em linhas JSON. Linha acima de maxBytes é
// descartada até o próximo \n; onError recebe LINE_TOO_LONG / BAD_JSON.
function createLineDecoder(onMessage, { maxBytes = MAX_LINE_BYTES, onError } = {}) {
  let pending = [];
  let size = 0;
  let discarding = false;

  const fail = (err) => {
    if (onError) onError(err);
    else throw err;
  };
  const emit = (buf) => {
    if (buf.length === 0) return;
    let msg;
    try {
      msg = JSON.parse(buf.toString('utf8'));
    } catch {
      return fail(protoError('BAD_JSON', 'Mensagem inválida no canal de controle.'));
    }
    onMessage(msg);
  };

  function push(chunk) {
    let buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    while (buf.length > 0) {
      const nl = buf.indexOf(0x0a);
      const piece = nl === -1 ? buf : buf.subarray(0, nl);
      if (discarding) {
        if (nl !== -1) discarding = false;
      } else if (size + piece.length > maxBytes) {
        pending = [];
        size = 0;
        discarding = nl === -1;
        fail(protoError('LINE_TOO_LONG', 'Linha acima do limite do canal de controle.'));
      } else {
        pending.push(piece);
        size += piece.length;
        if (nl !== -1) {
          const line = Buffer.concat(pending);
          pending = [];
          size = 0;
          emit(line);
        }
      }
      buf = nl === -1 ? Buffer.alloc(0) : buf.subarray(nl + 1);
    }
  }
  return { push };
}

function controlFilePath({ platform = process.platform, env = process.env, homedir } = {}) {
  if (env.AIDLC_CONTROL_FILE) return env.AIDLC_CONTROL_FILE;
  if (platform === 'win32') {
    const base = env.APPDATA || path.win32.join(homedir || '', 'AppData', 'Roaming');
    return path.win32.join(base, APP_DIR, 'control.json');
  }
  return path.posix.join(homedir, 'Library', 'Application Support', APP_DIR, 'control.json');
}

module.exports = { MAX_LINE_BYTES, METHODS, encode, createLineDecoder, controlFilePath };
