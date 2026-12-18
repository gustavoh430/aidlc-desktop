'use strict';
// GitHub falso em 127.0.0.1 para o e2e do login (device flow e /user). Nunca toca a rede.
const http = require('node:http');

const TOKEN = 'gho_falso123';
const USER_CODE = 'ABCD-1234';

/** pendentes: quantas respostas `authorization_pending` (HTTP 200) vêm antes do token. */
async function iniciarGithubFalso({ pendentes = 2 } = {}) {
  const estado = { userStatus: 200, pendentes, polls: 0, userAuth: [] };
  const json = (res, status, corpo) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(corpo));
  };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/login/device/code') {
        return json(res, 200, { device_code: 'dev-falso', user_code: USER_CODE, verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 1 });
      }
      if (req.method === 'POST' && req.url === '/login/oauth/access_token') {
        estado.polls += 1;
        if (estado.polls <= estado.pendentes) return json(res, 200, { error: 'authorization_pending' });
        return json(res, 200, { access_token: TOKEN, token_type: 'bearer', scope: 'repo' });
      }
      if (req.method === 'GET' && req.url === '/user') {
        estado.userAuth.push(req.headers.authorization || '');
        if (estado.userStatus !== 200) return json(res, estado.userStatus, { message: 'Bad credentials' });
        return json(res, 200, { login: 'diego-reis' });
      }
      return json(res, 404, { message: 'Not Found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    estado,
    reiniciarPolls: () => { estado.polls = 0; },
    fechar: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

module.exports = { iniciarGithubFalso, TOKEN, USER_CODE };
