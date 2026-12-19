'use strict';
// Provedor Claude (modo modelo): devolve texto; o motor aplica blocos, compila e corrige.
// A credencial é resolvida pelo próprio SDK (`ant auth login` ou ANTHROPIC_API_KEY): este arquivo nunca a lê.
const { runToolRounds } = require('./tool-rounds');
const { isAutoName } = require('./models');

const DEFAULT_MODEL = 'claude-opus-5-5';
const MAX_TOKENS = 64000;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-sonnet-5-5']);

const MSG_AUTH_DARWIN = 'Claude: entre com "ant auth login" (conta do Console). Uma chave em ANTHROPIC_API_KEY só vale se o app for aberto pelo terminal.';
const MSG_AUTH = 'Claude: entre com "ant auth login" (conta do Console) ou defina ANTHROPIC_API_KEY.';
const MSG_CREDITS = 'Claude: a organização do Console está sem créditos.';
const MSG_OFFLINE = 'Claude: sem conexão com a API.';

/** Nunca deixa uma chave passar para log ou mensagem. */
function redact(text) { return String(text == null ? '' : text).replace(/sk-ant[\w-]*/gi, '[chave oculta]'); }

function sdk() { return require('@anthropic-ai/sdk'); }

function createClaudeProvider({ makeClient, fetch, platform = process.platform, log } = {}) {
  const say = (line) => { if (log) log(redact(line)); };
  let client = null;
  const getClient = () => {
    if (!client) {
      client = makeClient ? makeClient() : (() => {
        const mod = sdk();
        const Anthropic = mod.default || mod;
        return new Anthropic(fetch ? { fetch } : {});
      })();
    }
    return client;
  };

  /** Traduz erro do SDK para a mensagem em pt-BR; devolve null se não for um dos casos conhecidos. */
  function explain(e) {
    const S = sdk();
    if (e instanceof S.AuthenticationError || e instanceof S.CredentialsError) return platform === 'darwin' ? MSG_AUTH_DARWIN : MSG_AUTH;
    if (e instanceof S.BadRequestError && /credit balance/i.test(String(e.message))) return MSG_CREDITS;
    if (e instanceof S.APIConnectionError) return MSG_OFFLINE;
    return null;
  }

  async function listModels() {
    const out = [];
    for await (const m of getClient().models.list()) out.push({ id: m.id, name: m.display_name || m.id });
    return out;
  }

  async function available() {
    try {
      for await (const m of getClient().models.list()) { void m; break; } // uma página basta para provar a credencial
      return { ok: true };
    } catch (e) {
      const motivo = explain(e) || `Claude: ${redact(e && e.message)}`;
      say(`indisponível: ${motivo}`);
      return { ok: false, motivo };
    }
  }

  async function pickModel(preferencia) { return { name: isAutoName(preferencia) ? DEFAULT_MODEL : String(preferencia) }; }

  function stream(model, messages, onChars, { signal, tools } = {}) {
    const [system, ...rest] = messages;
    return run(model, system, rest.map((content) => ({ role: 'user', content })), onChars, { signal, tools });
  }

  async function run(model, system, convo, onChars, { signal, tools }) {
    const name = (model && model.name) || DEFAULT_MODEL;
    const canceled = () => new Error('cancelada');
    if (signal && signal.aborted) throw canceled();
    const defs = tools && tools.defs && tools.defs.length
      ? tools.defs.map((d) => ({ name: d.name, description: d.description, input_schema: d.inputSchema || d.input_schema || { type: 'object', properties: {} } }))
      : null;
    let lastContent = [];
    say(`modelo ${name}`);

    async function call(round, last, emit) {
      if (signal && signal.aborted) throw canceled();
      const params = { model: name, max_tokens: MAX_TOKENS, messages: convo, output_config: { effort: 'high' } };
      if (system) params.system = system;
      if (defs) params.tools = defs; // mantidas também na última rodada: o histórico tem tool_use
      if (FALLBACK_MODELS.has(name)) { params.betas = [FALLBACK_BETA]; params.fallbacks = 'default'; }
      const s = getClient().beta.messages.stream(params);
      const onAbort = () => s.abort();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      s.on('text', (delta) => emit(delta));
      let msg;
      try { msg = await s.finalMessage(); } catch (e) {
        if (signal && signal.aborted) throw canceled();
        throw e;
      } finally { if (signal) signal.removeEventListener('abort', onAbort); }
      if (msg.stop_reason === 'refusal') throw new Error('o modelo recusou o pedido');
      if (msg.stop_reason === 'max_tokens') throw new Error('a resposta passou do limite de tamanho do modelo');
      lastContent = msg.content || [];
      const text = lastContent.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = msg.stop_reason === 'tool_use'
        ? lastContent.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input }))
        : [];
      return { text, calls };
    }

    try {
      return await runToolRounds({
        tools: defs ? tools : null,
        onChars,
        signal,
        call,
        push(text, calls, results) {
          convo.push({ role: 'assistant', content: lastContent });
          convo.push({ role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.out })) });
        },
        limit(msg) {
          const ult = convo[convo.length - 1];
          if (ult && Array.isArray(ult.content)) ult.content.push({ type: 'text', text: msg });
          else convo.push({ role: 'user', content: msg });
        },
      });
    } catch (e) {
      if (e && e.message === 'cancelada') throw e;
      const motivo = explain(e);
      say(`erro: ${motivo || (e && e.message)}`);
      if (motivo) throw new Error(motivo);
      throw e;
    }
  }

  return {
    id: 'claude',
    label: 'Claude',
    available,
    listModels,
    pickModel,
    stream,
    /** Uma única fala do usuário, sem system e sem ferramentas. */
    complete(model, prompt, { signal } = {}) { return run(model, null, [{ role: 'user', content: prompt }], null, { signal }); },
    dispose() { client = null; },
  };
}

module.exports = { createClaudeProvider, DEFAULT_MODEL };
