'use strict';
// Provedor GitHub Copilot (modo modelo) pelo @microsoft/copilot-sdk, com o runtime da Copilot CLI instalada pela
// pessoa como processo filho por stdio (D2a). O login é o da própria CLI (D5a): o app não passa nem lê token.
// Assinaturas conferidas no Step 0 (plano, "Verificação do SDK (Task 3, Step 0)").
const nodeFs = require('node:fs');
const path = require('node:path');
const { which, envGet } = require('./which');
const { budgetGuard, LIMIT_MESSAGE } = require('./tool-rounds');
const { isAutoName, isAuto, rankModels } = require('./models');

const MSG_SEM_CLI = 'GitHub Copilot: instale a Copilot CLI (@github/copilot) e entre com "/login" dentro do comando "copilot".';
const MSG_LOGIN = 'GitHub Copilot: entre na Copilot CLI com "/login" dentro do comando "copilot".';
const MSG_SEM_ACESSO = 'GitHub Copilot: a conta da Copilot CLI não tem acesso ao Copilot. Entre com uma conta com assinatura.';
const MSG_COTA = 'GitHub Copilot: a cota de uso da conta acabou. Tente de novo mais tarde ou troque de plano.';
const MSG_OFFLINE = 'GitHub Copilot: sem conexão com o GitHub.';
const MSG_CMD_SEM_NODE = 'GitHub Copilot: a Copilot CLI instalada pelo npm (copilot.cmd) precisa do node.exe no PATH. Instale o Node.js ou a CLI com "winget install GitHub.Copilot".';
const MSG_JS_SEM_NODE = 'GitHub Copilot: COPILOT_CLI_PATH aponta para um script .js e o node não foi achado no PATH. Instale o Node.js ou aponte para o executável "copilot".';
const RECUSA = 'O AI-DLC Workbench não permite esta ação: use só as ferramentas oferecidas.';
const TOKEN_VARS = ['GITHUB_TOKEN', 'GH_TOKEN', 'COPILOT_GITHUB_TOKEN', 'COPILOT_SDK_AUTH_TOKEN'];

/** Nunca deixa um token ou credencial passar para log ou mensagem. */
function redact(text) {
  return String(text == null ? '' : text)
    .replace(/\b(gh[pousr]|github_pat)_[A-Za-z0-9_]+/g, '[token oculto]')
    .replace(/\b(bearer|token|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [oculto]')
    .replace(/\b([A-Za-z_]*(?:token|secret|password|passwd|key)[A-Za-z_]*)\s*[=:]\s*["']?[^\s"']+/gi, '$1=[oculto]');
}

/** Só a primeira linha de um erro do SDK (o resto pode trazer até 8 KB do stderr da CLI), mascarada e curta. */
function firstLine(text) { return redact(String(text == null ? '' : text).split(/\r?\n/)[0]).slice(0, 200); }

/** Caminho do script JS que um `.cmd` do npm (cmd-shim) chama, ou null. */
function npmShimTarget(cmdPath, fs) {
  let text = '';
  try { text = String(fs.readFileSync(cmdPath, 'utf8')); } catch (e) { return null; }
  const m = text.match(/"%~?dp0%?\\([^"%*]+?\.[cm]?js)"/i);
  if (!m) return null;
  const full = path.win32.join(path.win32.dirname(cmdPath), m[1]);
  return fs.existsSync(full) ? full : null;
}

/**
 * Acha a Copilot CLI: `COPILOT_CLI_PATH`, senão `copilot` no PATH (no Windows, `.exe` primeiro).
 * → { path, args } | { motivo } | null. O SDK inicia sem shell, então um `.cmd` do npm vira `node.exe <script>`.
 */
function findCopilotCli({ platform = process.platform, env = process.env, fs = nodeFs } = {}) {
  const win = platform === 'win32';
  const explicito = envGet(env, 'COPILOT_CLI_PATH', win);
  let found = null;
  if (explicito) found = { path: String(explicito), ext: win ? path.win32.extname(String(explicito)).toLowerCase() : '' };
  else found = (win && which('copilot.exe', { platform, env, fs })) || which('copilot', { platform, env, fs });
  if (!found) return null;
  if (/\.[cm]?js$/i.test(found.path)) { // o SDK abriria um .js com process.execPath (o Electron, no app)
    const node = which(win ? 'node.exe' : 'node', { platform, env, fs });
    return node ? { path: node.path, args: [found.path] } : { motivo: MSG_JS_SEM_NODE };
  }
  if (!win || (found.ext !== '.cmd' && found.ext !== '.bat')) return { path: found.path, args: [] };
  const script = npmShimTarget(found.path, fs);
  const node = script && which('node.exe', { platform, env, fs });
  if (!script || !node) return { motivo: MSG_CMD_SEM_NODE };
  return { path: node.path, args: [script] };
}

/** Env do runtime: o recebido (PATH já mesclado por quem chama), sem tokens herdados e com telemetria desligada. */
function runtimeEnv(env, platform) {
  const win = platform === 'win32';
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (v == null) continue;
    if (TOKEN_VARS.includes(win ? k.toUpperCase() : k)) continue;
    out[k] = String(v);
  }
  out.COPILOT_TELEMETRY_DISABLED = 'true';
  return out;
}

/**
 * Espera `promise` ou o abort do `signal`, o que vier antes. Se o abort vencer e a promessa resolver depois,
 * `late(valor)` recebe o que sobrou (ex.: desconectar uma sessão criada tarde).
 */
function raceAbort(promise, signal, late) {
  if (!signal) return promise;
  if (signal.aborted) { promise.then((v) => late && late(v), () => {}); return Promise.reject(new Error('cancelada')); }
  return new Promise((resolve, reject) => {
    let abortou = false;
    const onAbort = () => { abortou = true; reject(new Error('cancelada')); };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener('abort', onAbort); if (abortou) { if (late) late(v); } else resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); if (!abortou) reject(e); },
    );
  });
}

function loadSdk() { return require('@microsoft/copilot-sdk'); }

function createCopilotProvider({ sdk, findCli, env = process.env, platform = process.platform, fs = nodeFs, log } = {}) {
  const say = (line) => { if (log) log(redact(line)); };
  const locate = findCli || (() => findCopilotCli({ platform, env, fs }));
  let client = null;

  const S = () => sdk || loadSdk(); // o SDK só é carregado na primeira chamada que precisa dele

  /** A CLI ou o motivo de não haver; null vira a mensagem de instalação. */
  function cliOrReason() {
    const cli = locate();
    if (!cli) return { motivo: MSG_SEM_CLI };
    return cli;
  }

  function getClient() {
    if (client) return client;
    const cli = cliOrReason();
    if (cli.motivo) throw new Error(cli.motivo);
    const mod = S();
    client = new mod.CopilotClient({
      mode: 'coding-agent', // 'empty' exige baseDirectory e desliga o chaveiro: a CLI não acharia o login da pessoa
      runtime: mod.RuntimeConnection.forSpawnedStdio({ path: cli.path, args: cli.args || [], env: runtimeEnv(env, platform) }),
      github: { useLoggedInUser: true },
    });
    say(`runtime: ${cli.path}`);
    return client;
  }

  async function dropClient() {
    const c = client;
    client = null;
    if (c) { try { await c.stop(); } catch (e) { /* já parado */ } }
  }

  /** Traduz erro do runtime/sessão em mensagem pt-BR; nunca devolve o texto cru do SDK. */
  function explain(e) {
    const tipo = String((e && (e.errorType || (e.data && e.data.errorType))) || '');
    const msg = String((e && e.message) || '');
    if (msg.startsWith('GitHub Copilot: ')) return msg;
    if (tipo === 'authentication' || /not (logged|authenticated)|no_account|unauthori[sz]ed|\b401\b/i.test(msg)) return MSG_LOGIN;
    if (tipo === 'authorization' || /\b403\b|no access|not have access|subscription/i.test(msg)) return MSG_SEM_ACESSO;
    if (tipo === 'quota' || /\b402\b|quota/i.test(msg)) return MSG_COTA;
    if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network/i.test(msg)) return MSG_OFFLINE;
    if (/Copilot CLI not found/i.test(msg)) return MSG_SEM_CLI;
    if (/CLI server exited|Failed to start CLI server|Timeout waiting for CLI server/i.test(msg)) return `GitHub Copilot: a Copilot CLI não iniciou (${firstLine(msg)}).`;
    return `GitHub Copilot: falha no runtime da Copilot CLI (${firstLine(msg) || 'erro desconhecido'}).`;
  }

  async function rawModels() {
    return (await getClient().listModels()).filter((m) => !(m.policy && m.policy.state === 'disabled'));
  }

  async function listModels() {
    return (await rawModels()).map((m) => {
      const lim = (m.capabilities && m.capabilities.limits) || {};
      return { id: m.id, name: m.name || m.id, maxInputTokens: lim.max_prompt_tokens || lim.max_context_window_tokens || 0 };
    });
  }

  async function available() {
    const cli = cliOrReason();
    if (cli.motivo) return { ok: false, motivo: cli.motivo };
    try {
      const c = getClient();
      await c.start();
      const auth = await c.getAuthStatus();
      if (!auth || !auth.isAuthenticated) return { ok: false, motivo: MSG_LOGIN };
      if (!(await rawModels()).length) return { ok: false, motivo: MSG_SEM_ACESSO };
      return { ok: true };
    } catch (e) {
      const motivo = explain(e);
      say(`indisponível: ${motivo}`);
      await dropClient(); // um runtime que não subiu não é reaproveitado
      return { ok: false, motivo };
    }
  }

  /** O modelo pedido, se o provedor o tiver; senão o melhor disponível ("auto" se a lista vier vazia). */
  async function pickModel(preferencia) {
    const models = await listModels();
    if (!isAutoName(preferencia)) {
      const want = String(preferencia).toLowerCase();
      const m = models.find((x) => x.id.toLowerCase() === want || String(x.name).toLowerCase() === want);
      if (m) return { name: m.id };
    }
    const best = rankModels(models)[0];
    const name = best ? best.id : 'auto';
    if (!isAutoName(preferencia)) say(`modelo "${preferencia}" indisponível no Copilot; usando ${name}`);
    return { name };
  }

  function toolDefs(mod, tools, guard, signal) {
    if (!tools || !tools.defs || !tools.defs.length) return [];
    return tools.defs.map((d) => mod.defineTool(d.name, {
      description: d.description,
      parameters: d.inputSchema || d.input_schema || { type: 'object', properties: {} },
      skipPermission: true, // as ferramentas da fase têm as próprias confirmações no motor
      handler: async (args) => {
        if (signal && signal.aborted) throw new Error('cancelada');
        if (tools.onCall) tools.onCall(d.name, args);
        let out = guard.cut(d.name, await tools.invoke(d.name, args));
        if (d.name !== 'executar_comando' && guard.exhausted) out = `${out}\n${LIMIT_MESSAGE}`;
        if (tools.onResult) tools.onResult(d.name, args, out);
        return out;
      },
    }));
  }

  async function run(model, system, prompt, onChars, { signal, tools } = {}) {
    const canceled = () => new Error('cancelada');
    if (signal && signal.aborted) throw canceled();
    const name = model && model.name;
    let session = null;
    let off = null;
    let onAbort = null;
    try {
      const c = getClient();
      const mod = S();
      const defs = toolDefs(mod, tools, budgetGuard(), signal);
      const config = {
        systemMessage: { mode: 'replace', content: system || '' },
        tools: {
          definitions: defs,
          availableTools: defs.map((d) => `custom:${d.name}`),
          excludedTools: ['builtin:*', 'mcp:*'], // a exclusão vence a lista de permitidos (SessionToolOptions)
          manageScheduleEnabled: false,
        },
        permissions: { onRequest: () => ({ kind: 'reject', feedback: RECUSA }) },
        events: { streaming: true },
        enableConfigDiscovery: false,
        github: { telemetryEnabled: false },
        instructions: { skipCustomInstructions: true, onDemandDiscovery: false },
        skills: { enabled: false },
        hooks: { enableRepositoryHooks: false },
        git: { enableHostGitOperations: false, coauthorEnabled: false },
        state: { memory: { enabled: false }, enableCrossSessionStore: false },
        agents: { localDiscoveryOnly: true },
        mcp: { oauthTokenStorage: 'in-memory' },
      };
      if (name && !isAutoName(name) && !isAuto({ id: name })) config.model = name;
      say(`modelo ${config.model || 'automático'}`);
      // A primeira chamada também sobe o runtime (até 30 s): o cancelamento não espera por isso.
      const pending = c.createSession(config);
      session = await raceAbort(pending, signal, (s) => { s.disconnect().catch(() => {}); });

      let lastId = null;
      let len = 0;
      let text = '';
      const done = new Promise((resolve, reject) => {
        off = session.on((ev) => {
          if (!ev || ev.agentId) return; // eventos de subagentes ficam de fora
          const d = ev.data || {};
          if (ev.type === 'assistant.message_delta') {
            if (d.messageId !== lastId) { lastId = d.messageId; len = 0; }
            const chunk = String(d.deltaContent || '');
            len += chunk.length;
            if (onChars && chunk) onChars(len, chunk);
          } else if (ev.type === 'assistant.message') {
            text = String(d.content || '');
          } else if (ev.type === 'session.error') {
            const err = new Error(String(d.message || 'erro na sessão'));
            err.errorType = d.errorType;
            reject(err);
          } else if (ev.type === 'session.idle') {
            if (d.aborted) reject(canceled()); else resolve();
          }
        });
        if (signal) {
          onAbort = () => { session.abort().catch(() => {}); reject(canceled()); };
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
      done.catch(() => {}); // evita rejeição sem tratamento enquanto o send ainda corre
      await session.send({ prompt });
      await done;
      return text;
    } catch (e) {
      if ((signal && signal.aborted) || (e && e.message === 'cancelada')) throw canceled();
      const motivo = explain(e);
      say(`erro: ${motivo}`);
      throw new Error(motivo);
    } finally {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      if (off) off();
      if (session) { try { await session.disconnect(); } catch (e) { /* sessão já fechada */ } }
    }
  }

  return {
    id: 'copilot',
    label: 'GitHub Copilot',
    available,
    listModels,
    pickModel,
    /** A primeira mensagem vai em systemMessage (replace); as demais, juntas, num único send. */
    stream(model, messages, onChars, opts = {}) {
      const [system, ...rest] = messages;
      return run(model, system, rest.join('\n\n'), onChars, opts);
    },
    /** Uma única fala do usuário, sem system e sem ferramentas. */
    complete(model, prompt, { signal } = {}) { return run(model, null, String(prompt), null, { signal }); },
    /** Para o runtime compartilhado; a próxima chamada cria outro. */
    dispose() { return dropClient(); },
  };
}

module.exports = { createCopilotProvider, findCopilotCli, MSG_SEM_CLI };
