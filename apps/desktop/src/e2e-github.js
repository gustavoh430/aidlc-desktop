'use strict';
// AIDLC_E2E_GITHUB só vale como http://127.0.0.1:<porta> (o GitHub falso do e2e); qualquer outro valor é ignorado.
function parseE2eGithubBase(value) {
  if (!value) return null;
  try {
    const u = new URL(String(value));
    if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port) return null;
    return `http://127.0.0.1:${u.port}`;
  } catch (e) { return null; }
}
module.exports = { parseE2eGithubBase };
