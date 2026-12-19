'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCopilotProvider, findCopilotCli } = require('../src/copilot');
const { createProvider } = require('../src');
const { TOOL_BUDGET } = require('../src/tool-rounds');

const MSG_SEM_CLI = 'GitHub Copilot: instale a Copilot CLI (@github/copilot) e entre com "/login" dentro do comando "copilot".';
const MSG_SEM_ACESSO = 'GitHub Copilot: a conta da Copilot CLI não tem acesso ao Copilot. Entre com uma conta com assinatura.';

const tick = () => new Promise((r) => setImmediate(r));

/** SDK falso com as assinaturas reais (Step 0): opções aninhadas, send → id, eventos { type, data, agentId? }. */
function fakeSdk({ authed = true, models = [{ id: 'gpt-x', name: 'GPT X', capabilities: { limits: { max_prompt_tokens: 100 } } }], script, startError, createDelay, createError } = {}) {
  const st = { clients: [], sessions: [] };
  class FakeSession {
    constructor(config) { this.config = config; this.handlers = []; this.prompts = []; this.aborted = false; this.disconnected = false; }
    on(h) { this.handlers.push(h); return () => { this.handlers = this.handlers.filter((x) => x !== h); }; }
    emit(type, data = {}, extra = {}) { for (const h of [...this.handlers]) h({ type, data, ...extra }); }
    async send(opts) { this.prompts.push(opts.prompt); if (script) setImmediate(() => script(this)); return 'msg-1'; }
    async abort() { this.aborted = true; setImmediate(() => this.emit('session.idle', { aborted: true })); }
    async disconnect() { this.disconnected = true; }
  }
  class CopilotClient {
    constructor(opts) { this.opts = opts; this.stopped = false; this.started = 0; st.clients.push(this); }
    async start() { this.started++; if (startError) throw startError; }
    async stop() { this.stopped = true; return []; }
    async getAuthStatus() { return { isAuthenticated: authed }; }
    async listModels() { return models; }
    async createSession(config) {
      if (createDelay) await new Promise((r) => setTimeout(r, createDelay));
      if (createError) throw createError;
      const s = new FakeSession(config); st.sessions.push(s); return s;
    }
  }
  return {
    st,
    sdk: {
      CopilotClient,
      RuntimeConnection: { forSpawnedStdio: (o = {}) => ({ kind: 'spawned-stdio', ...o }) },
      defineTool: (name, config) => ({ name, ...config }),
    },
  };
}

const respond = (...chunks) => async (s) => {
  for (const c of chunks) { await tick(); s.emit('assistant.message_delta', { deltaContent: c, messageId: 'a1' }); }
  s.emit('assistant.message', { content: chunks.join(''), messageId: 'a1' });
  s.emit('session.idle', {});
};
const cli = () => ({ path: '/usr/local/bin/copilot', args: [] });
const prov = (f, extra = {}) => createCopilotProvider({ sdk: f.sdk, findCli: cli, env: { PATH: '/bin' }, platform: 'darwin', log() {}, ...extra });

test('copilot: sem CLI → motivo exato, nenhum cliente criado', async () => {
  const f = fakeSdk();
  const p = prov(f, { findCli: () => null });
  assert.deepEqual(await p.available(), { ok: false, motivo: MSG_SEM_CLI });
  await assert.rejects(p.stream({ name: 'gpt-x' }, ['S', 'p']), { message: MSG_SEM_CLI });
  assert.equal(f.st.clients.length, 0);
  assert.equal(createProvider('copilot', { sdk: f.sdk, findCli: () => null }).id, 'copilot');
});

test('copilot: stream só com as ferramentas da fase; deltas até session.idle', async () => {
  const f = fakeSdk({ script: async (s) => {
    s.emit('assistant.message_delta', { deltaContent: 'ignorar', messageId: 'x' }, { agentId: 'sub' }); // subagente: fora
    s.emit('assistant.message_delta', { deltaContent: 'vou ler', messageId: 'a0' });
    s.emit('assistant.message', { content: 'vou ler', messageId: 'a0' });
    await respond('Olá, ', 'mundo')(s);
  } });
  const tools = { defs: [{ name: 'ler_arquivo', description: 'lê', inputSchema: { type: 'object', properties: { caminho: { type: 'string' } } } }], invoke: async () => '' };
  const vistos = [];
  const out = await prov(f).stream({ name: 'gpt-x' }, ['SISTEMA', 'pedido 1', 'pedido 2'], (n, ch) => vistos.push([n, ch]), { tools });
  assert.equal(out, 'Olá, mundo'); // o texto da última mensagem, como no laço do Claude
  assert.deepEqual(vistos, [[7, 'vou ler'], [5, 'Olá, '], [10, 'mundo']]);
  const s = f.st.sessions[0];
  const c = s.config;
  assert.equal(c.model, 'gpt-x');
  assert.deepEqual(c.systemMessage, { mode: 'replace', content: 'SISTEMA' });
  assert.deepEqual(s.prompts, ['pedido 1\n\npedido 2']);
  assert.deepEqual(c.tools.availableTools, ['custom:ler_arquivo']);
  assert.deepEqual(c.tools.definitions.map((d) => [d.name, d.description, d.skipPermission]), [['ler_arquivo', 'lê', true]]);
  assert.deepEqual(c.tools.definitions[0].parameters, tools.defs[0].inputSchema);
  assert.equal(c.tools.manageScheduleEnabled, false);
  assert.deepEqual(c.tools.excludedTools, ['builtin:*', 'mcp:*']); // exclusão vence a lista de permitidos
  assert.equal(c.events.streaming, true);
  assert.equal(c.enableConfigDiscovery, false);
  assert.equal(c.github.telemetryEnabled, false);
  assert.equal(c.skills.enabled, false);
  assert.equal(c.instructions.skipCustomInstructions, true);
  assert.equal((await c.permissions.onRequest({ kind: 'shell' }, {})).kind, 'reject');
  assert.equal(s.disconnected, true);
  // sem ferramentas: lista vazia (nenhuma ferramenta, nem as embutidas); "auto" deixa a escolha com o runtime
  const g = fakeSdk({ script: respond('ok') });
  assert.equal(await prov(g).stream({ name: 'auto' }, ['S', 'p']), 'ok');
  assert.deepEqual(g.st.sessions[0].config.tools.availableTools, []);
  assert.equal('model' in g.st.sessions[0].config, false);
});

test('copilot: abortar → session.abort e disconnect sempre', async () => {
  const f = fakeSdk({ script: () => {} }); // nunca termina sozinho
  const ac = new AbortController();
  const p = prov(f).stream({ name: 'gpt-x' }, ['S', 'p'], null, { signal: ac.signal });
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(p, { message: 'cancelada' });
  assert.equal(f.st.sessions[0].aborted, true);
  assert.equal(f.st.sessions[0].disconnected, true);
  // erro da sessão: disconnect também roda, e o erro vem traduzido
  const g = fakeSdk({ script: (s) => s.emit('session.error', { errorType: 'authorization', message: 'no copilot' }) });
  await assert.rejects(prov(g).stream({ name: 'gpt-x' }, ['S', 'p']), { message: MSG_SEM_ACESSO });
  assert.equal(g.st.sessions[0].disconnected, true);
  // já abortado: nem cria sessão
  const h = fakeSdk();
  await assert.rejects(prov(h).stream({ name: 'gpt-x' }, ['S', 'p'], null, { signal: ac.signal }), { message: 'cancelada' });
  assert.equal(h.st.sessions.length, 0);
});

test('copilot: handler da ferramenta chama tools.invoke e corta pelo orçamento com a instrução final', async () => {
  const saidas = [];
  const f = fakeSdk({ script: async (s) => {
    const [ler, cmd] = s.config.tools.definitions;
    saidas.push(await ler.handler({ caminho: 'a' }, { toolName: 'ler_arquivo' }));
    saidas.push(await cmd.handler({ cmd: 'ls' }, { toolName: 'executar_comando' }));
    saidas.push(await ler.handler({ caminho: 'b' }, { toolName: 'ler_arquivo' }));
    await respond('fim')(s);
  } });
  const chamadas = [];
  const resultados = [];
  const tools = {
    defs: [{ name: 'ler_arquivo' }, { name: 'executar_comando' }],
    invoke: async (name, input) => { chamadas.push([name, input]); return 'x'.repeat(TOOL_BUDGET + 10); },
    onCall: (name) => chamadas.push(['onCall', name]),
    onResult: (name, input, out) => resultados.push([name, out.length]),
  };
  assert.equal(await prov(f).stream({ name: 'gpt-x' }, ['S', 'p'], null, { tools }), 'fim');
  assert.deepEqual(chamadas.filter((c) => c[0] !== 'onCall').map((c) => c[0]), ['ler_arquivo', 'executar_comando', 'ler_arquivo']);
  assert.deepEqual(chamadas.filter((c) => c[0] === 'onCall').map((c) => c[1]), ['ler_arquivo', 'executar_comando', 'ler_arquivo']);
  assert.ok(saidas[0].startsWith('x'.repeat(TOOL_BUDGET)));
  assert.ok(saidas[0].endsWith('Escreva agora a resposta final com o que já leu.'));
  assert.equal(saidas[1], 'x'.repeat(TOOL_BUDGET + 10)); // comando fica fora do orçamento
  assert.ok(!saidas[2].includes('x'));
  assert.ok(saidas[2].endsWith('Escreva agora a resposta final com o que já leu.'));
  assert.equal(resultados.length, 3);
});

test('copilot: env do runtime sem tokens herdados e com telemetria desligada', async () => {
  const f = fakeSdk({ script: respond('ok') });
  const env = { PATH: '/bin:/opt/homebrew/bin', HOME: '/h', GITHUB_TOKEN: 'ghp_SEGREDO1', GH_TOKEN: 'ghp_SEGREDO2', COPILOT_GITHUB_TOKEN: 'ghp_SEGREDO3' };
  const linhas = [];
  await prov(f, { env, log: (l) => linhas.push(l) }).stream({ name: 'gpt-x' }, ['S', 'p']);
  const o = f.st.clients[0].opts;
  assert.equal(o.mode, 'coding-agent');
  assert.deepEqual(o.github, { useLoggedInUser: true });
  assert.equal(o.runtime.kind, 'spawned-stdio');
  assert.equal(o.runtime.path, '/usr/local/bin/copilot');
  assert.deepEqual(o.runtime.args, []);
  assert.deepEqual(o.runtime.env, { PATH: '/bin:/opt/homebrew/bin', HOME: '/h', COPILOT_TELEMETRY_DISABLED: 'true' });
  assert.ok(!JSON.stringify(o).includes('SEGREDO') && !linhas.join('\n').includes('SEGREDO'));
  assert.equal(env.GITHUB_TOKEN, 'ghp_SEGREDO1'); // o env de quem chamou fica intacto
  // no Windows as chaves do env não diferenciam maiúsculas
  const g = fakeSdk({ script: respond('ok') });
  await prov(g, { platform: 'win32', env: { Path: 'C:\\x', github_token: 'ghp_SEGREDO4', Gh_Token: 'ghp_SEGREDO5' } }).stream({ name: 'gpt-x' }, ['S', 'p']);
  assert.deepEqual(g.st.clients[0].opts.runtime.env, { Path: 'C:\\x', COPILOT_TELEMETRY_DISABLED: 'true' });
});

test('copilot: dispose para o cliente; uma segunda execução depois do dispose cria outro', async () => {
  const f = fakeSdk({ script: respond('ok') });
  const p = prov(f);
  await p.stream({ name: 'gpt-x' }, ['S', 'p']);
  await p.stream({ name: 'gpt-x' }, ['S', 'p']);
  assert.equal(f.st.clients.length, 1); // um cliente compartilhado entre execuções
  await p.dispose();
  assert.equal(f.st.clients[0].stopped, true);
  await p.stream({ name: 'gpt-x' }, ['S', 'p']);
  assert.equal(f.st.clients.length, 2);
  assert.equal(f.st.clients[1].stopped, false);
});

test('copilot: available — login, sem acesso, falha ao iniciar', async () => {
  assert.deepEqual(await prov(fakeSdk()).available(), { ok: true });
  assert.deepEqual(await prov(fakeSdk({ authed: false })).available(), { ok: false, motivo: 'GitHub Copilot: entre na Copilot CLI com "/login" dentro do comando "copilot".' });
  assert.deepEqual(await prov(fakeSdk({ models: [] })).available(), { ok: false, motivo: MSG_SEM_ACESSO });
  const f = fakeSdk({ startError: new Error('CLI server exited with code 1') });
  const p = prov(f);
  const r = await p.available();
  assert.equal(r.ok, false);
  assert.match(r.motivo, /^GitHub Copilot: a Copilot CLI não iniciou/);
  assert.equal(f.st.clients[0].stopped, true); // o cliente que falhou é descartado; a próxima tentativa cria outro
  await p.available();
  assert.equal(f.st.clients.length, 2);
});

test('copilot: pickModel e listModels; modelo que o provedor não tem vira o automático, com registro', async () => {
  const models = [
    { id: 'auto', name: 'Auto', capabilities: {} },
    { id: 'gpt-mini', name: 'GPT mini', capabilities: { limits: { max_prompt_tokens: 900 } } },
    { id: 'grande', name: 'Grande', capabilities: { limits: { max_prompt_tokens: 500 } } },
    { id: 'bloqueado', name: 'Bloqueado', capabilities: { limits: { max_prompt_tokens: 9000 } }, policy: { state: 'disabled' } },
  ];
  const linhas = [];
  const p = prov(fakeSdk({ models }), { log: (l) => linhas.push(l) });
  assert.deepEqual((await p.listModels()).map((m) => m.id), ['auto', 'gpt-mini', 'grande']);
  assert.deepEqual(await p.pickModel('Grande'), { name: 'grande' });
  assert.deepEqual(await p.pickModel('auto'), { name: 'grande' });
  assert.deepEqual(await p.pickModel('nao-existe'), { name: 'grande' });
  assert.ok(linhas.some((l) => l.includes('nao-existe') && l.includes('grande')));
  assert.deepEqual(await prov(fakeSdk({ models: [] })).pickModel('x'), { name: 'auto' });
});

test('copilot: complete manda uma fala, sem system e sem ferramentas', async () => {
  const f = fakeSdk({ script: respond('resposta') });
  assert.equal(await prov(f).complete({ name: 'gpt-x' }, 'pergunta'), 'resposta');
  const s = f.st.sessions[0];
  assert.deepEqual(s.prompts, ['pergunta']);
  assert.deepEqual(s.config.systemMessage, { mode: 'replace', content: '' });
  assert.deepEqual(s.config.tools.availableTools, []);
});

// ---- findCopilotCli ----
const fakeFs = (files) => ({
  constants: { X_OK: 1 },
  accessSync: (p) => { if (!(p in files)) throw new Error('ENOENT'); },
  existsSync: (p) => p in files,
  readFileSync: (p) => { if (!(p in files)) throw new Error('ENOENT'); return files[p]; },
});
const CMD_NPM = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@github\\copilot\\npm-loader.js" %*\r\n';

test('findCopilotCli: COPILOT_CLI_PATH primeiro; depois o PATH; nada → null', () => {
  const fs = fakeFs({ '/opt/c/copilot': '', '/usr/local/bin/copilot': '' });
  assert.deepEqual(findCopilotCli({ platform: 'darwin', env: { COPILOT_CLI_PATH: '/opt/c/copilot', PATH: '/usr/local/bin' }, fs }), { path: '/opt/c/copilot', args: [] });
  assert.deepEqual(findCopilotCli({ platform: 'darwin', env: { PATH: '/usr/local/bin' }, fs }), { path: '/usr/local/bin/copilot', args: [] });
  assert.equal(findCopilotCli({ platform: 'darwin', env: { PATH: '/bin' }, fs }), null);
});

test('findCopilotCli: no Windows o .exe tem prioridade; o .cmd do npm vira node + npm-loader.js', () => {
  const exe = fakeFs({ 'C:\\npm\\copilot.cmd': CMD_NPM, 'C:\\WinGet\\copilot.exe': '' });
  assert.deepEqual(findCopilotCli({ platform: 'win32', env: { PATH: 'C:\\npm;C:\\WinGet', PATHEXT: '.CMD;.EXE' }, fs: exe }), { path: 'C:\\WinGet\\copilot.exe', args: [] });
  const npm = fakeFs({ 'C:\\npm\\copilot.cmd': CMD_NPM, 'C:\\npm\\node_modules\\@github\\copilot\\npm-loader.js': '', 'C:\\node\\node.exe': '' });
  assert.deepEqual(findCopilotCli({ platform: 'win32', env: { Path: 'C:\\npm;C:\\node' }, fs: npm }), {
    path: 'C:\\node\\node.exe', args: ['C:\\npm\\node_modules\\@github\\copilot\\npm-loader.js'],
  });
  // sem node.exe no PATH: explica em vez de tentar abrir o .cmd (spawn sem shell não abre .cmd)
  const semNode = fakeFs({ 'C:\\npm\\copilot.cmd': CMD_NPM, 'C:\\npm\\node_modules\\@github\\copilot\\npm-loader.js': '' });
  const r = findCopilotCli({ platform: 'win32', env: { Path: 'C:\\npm' }, fs: semNode });
  assert.match(r.motivo, /^GitHub Copilot: /);
  assert.match(r.motivo, /winget install GitHub\.Copilot/);
});

// ---- rodada de correções 1 ----
test('findCopilotCli: COPILOT_CLI_PATH com .js vira node + script (nunca o process.execPath do Electron)', () => {
  const fs = fakeFs({ '/opt/c/npm-loader.js': '', '/usr/bin/node': '' });
  assert.deepEqual(findCopilotCli({ platform: 'darwin', env: { COPILOT_CLI_PATH: '/opt/c/npm-loader.js', PATH: '/usr/bin' }, fs }), { path: '/usr/bin/node', args: ['/opt/c/npm-loader.js'] });
  const win = fakeFs({ 'C:\\c\\npm-loader.js': '', 'C:\\node\\node.exe': '' });
  assert.deepEqual(findCopilotCli({ platform: 'win32', env: { COPILOT_CLI_PATH: 'C:\\c\\npm-loader.js', Path: 'C:\\node' }, fs: win }), { path: 'C:\\node\\node.exe', args: ['C:\\c\\npm-loader.js'] });
  const r = findCopilotCli({ platform: 'darwin', env: { COPILOT_CLI_PATH: '/opt/c/index.mjs', PATH: '/bin' }, fs: fakeFs({}) });
  assert.match(r.motivo, /^GitHub Copilot: COPILOT_CLI_PATH aponta para um script \.js/);
});

test('copilot: erro cru do SDK (com stderr da CLI) vira mensagem pt-BR de uma linha, mascarada', async () => {
  const cru = 'Timeout waiting for CLI server to start\nstderr: Authorization: Bearer abcdefghijklmnop\nGITHUB_TOKEN=ghp_SEGREDO9 linha 3';
  const linhas = [];
  const f = fakeSdk({ startError: new Error(cru) });
  const r = await prov(f, { log: (l) => linhas.push(l) }).available();
  assert.equal(r.motivo, 'GitHub Copilot: a Copilot CLI não iniciou (Timeout waiting for CLI server to start).');
  const outro = 'CLI server connection failed: token=abc123secretvalue\nstderr: ghp_SEGREDO8';
  const g = fakeSdk({ startError: new Error(outro) });
  const r2 = await prov(g, { log: (l) => linhas.push(l) }).available();
  assert.equal(r2.motivo, 'GitHub Copilot: falha no runtime da Copilot CLI (CLI server connection failed: token=[oculto]).');
  // em stream: nunca relança o erro cru
  const h = fakeSdk({ createError: new Error(outro) });
  const err = await prov(h, { log: (l) => linhas.push(l) }).stream({ name: 'gpt-x' }, ['S', 'p']).catch((e) => e);
  assert.equal(err.message, r2.motivo);
  const tudo = [r.motivo, r2.motivo, err.message, ...linhas].join('\n');
  assert.ok(!/SEGREDO|abcdefghijklmnop|abc123secretvalue|stderr/.test(tudo), tudo);
});

test('copilot: cancelar durante a partida (createSession lento) volta logo; a sessão que chega depois é desconectada', async () => {
  const f = fakeSdk({ createDelay: 300, script: respond('ok') });
  const ac = new AbortController();
  const t0 = Date.now();
  const p = prov(f).stream({ name: 'gpt-x' }, ['S', 'p'], null, { signal: ac.signal });
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(p, { message: 'cancelada' });
  assert.ok(Date.now() - t0 < 200, `demorou ${Date.now() - t0} ms`);
  assert.equal(f.st.sessions.length, 0);
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(f.st.sessions.length, 1);
  assert.equal(f.st.sessions[0].disconnected, true);
  assert.deepEqual(f.st.sessions[0].prompts, []); // nada foi enviado
});

test('copilot: listModels e pickModel traduzem e mascaram o erro do runtime', async () => {
  const segredo = 'ghp_' + 'a'.repeat(30);
  const sdk = fakeSdk();
  sdk.sdk.CopilotClient.prototype.listModels = async function () { throw new Error(`boom token=${segredo}\nstack linha dois`); };
  const linhas = [];
  const p = prov(sdk, { log: (l) => linhas.push(l) });
  for (const f of [() => p.listModels(), () => p.pickModel('x')]) {
    await assert.rejects(f(), (e) => /^GitHub Copilot: /.test(e.message) && !e.message.includes(segredo) && !e.message.includes('linha dois'));
  }
  const semLogin = fakeSdk();
  semLogin.sdk.CopilotClient.prototype.listModels = async function () { throw new Error('401 unauthorized'); };
  await assert.rejects(prov(semLogin).pickModel('auto'), /^Error: GitHub Copilot: /);
  assert.ok(!linhas.join('\n').includes(segredo));
});
