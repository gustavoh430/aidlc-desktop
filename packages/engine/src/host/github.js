'use strict';
// Login GitHub por device flow. Puro: recebe fetch, sleep e now por injeção.

const MESSAGES = {
  NOT_CONFIGURED: 'Login do GitHub ainda não configurado neste build.',
  EXPIRED: 'O código expirou. Comece o login de novo.',
  DENIED: 'O acesso foi negado no GitHub.',
  CANCELED: 'Login cancelado.',
  NETWORK: 'Sem conexão com o GitHub. Confira a rede e tente de novo.',
  UNAUTHORIZED: 'A sessão do GitHub expirou ou foi revogada. Entre de novo.',
  BAD_RESPONSE: 'O GitHub respondeu de um jeito inesperado. Tente de novo.',
};
const messageOf = (code) => MESSAGES[code] || MESSAGES.BAD_RESPONSE;

class GithubAuthError extends Error {
  constructor(code) { super(messageOf(code)); this.name = 'GithubAuthError'; this.code = code; }
}

const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(new Error('abortado'));
  const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(new Error('abortado')); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
});

function createGithubAuth({ fetch, clientId, web = 'https://github.com', api = 'https://api.github.com', sleep = defaultSleep, now = () => Date.now() } = {}) {
  const form = (o) => new URLSearchParams(o).toString();
  const okHost = (u) => {
    try { const x = new URL(u); return x.protocol === 'https:' && (x.host === new URL(web).host || x.host === 'github.com'); } catch { return false; }
  };

  async function postForm(url, body, signal) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body), signal });
    } catch {
      throw new GithubAuthError(signal && signal.aborted ? 'CANCELED' : 'NETWORK');
    }
    if (!res.ok) throw new GithubAuthError('BAD_RESPONSE');
    try { return await res.json(); } catch { throw new GithubAuthError('BAD_RESPONSE'); }
  }

  async function start() {
    if (!clientId) throw new GithubAuthError('NOT_CONFIGURED');
    const d = await postForm(`${web}/login/device/code`, { client_id: clientId, scope: 'repo' });
    if (!d || d.error) throw new GithubAuthError(d && (d.error === 'device_flow_disabled' || d.error === 'incorrect_client_credentials') ? 'NOT_CONFIGURED' : 'BAD_RESPONSE');
    if (!d.device_code || !d.user_code || !d.verification_uri || !(d.expires_in > 0) || !okHost(d.verification_uri)) throw new GithubAuthError('BAD_RESPONSE');
    const expiresAt = now() + d.expires_in * 1000;
    let interval = Number(d.interval) > 0 ? Number(d.interval) : 5;

    async function poll(signal) {
      for (;;) {
        if (signal && signal.aborted) throw new GithubAuthError('CANCELED');
        try { await sleep(interval * 1000, signal); } catch { throw new GithubAuthError('CANCELED'); }
        if (signal && signal.aborted) throw new GithubAuthError('CANCELED');
        if (now() >= expiresAt) throw new GithubAuthError('EXPIRED');
        const r = await postForm(`${web}/login/oauth/access_token`, { client_id: clientId, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }, signal);
        if (r && r.access_token) return { token: r.access_token };
        switch (r && r.error) {
          case 'authorization_pending': break;
          case 'slow_down': interval = Number(r.interval) > 0 ? Number(r.interval) : interval + 5; break;
          case 'expired_token': throw new GithubAuthError('EXPIRED');
          case 'access_denied': throw new GithubAuthError('DENIED');
          case 'device_flow_disabled': case 'incorrect_client_credentials': throw new GithubAuthError('NOT_CONFIGURED');
          default: throw new GithubAuthError('BAD_RESPONSE');
        }
      }
    }
    return { userCode: d.user_code, verificationUri: d.verification_uri, expiresAt, poll };
  }

  async function whoami(token) {
    let res;
    try {
      res = await fetch(`${api}/user`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'aidlc-workbench' } });
    } catch { throw new GithubAuthError('NETWORK'); }
    if (res.status === 401) throw new GithubAuthError('UNAUTHORIZED');
    if (!res.ok) throw new GithubAuthError('NETWORK');
    let u; try { u = await res.json(); } catch { throw new GithubAuthError('NETWORK'); }
    if (!u || !u.login) throw new GithubAuthError('BAD_RESPONSE');
    return { login: u.login };
  }

  return { configured: !!clientId, start, whoami };
}

module.exports = { createGithubAuth, GithubAuthError, messageOf };
