'use strict';
// Acesso ao modelo de linguagem da máquina (GitHub Copilot via vscode.lm): usado pelo pipeline das fases e pelo chat.
const vscode = require('vscode');

const JUSTIFICATION = 'O AI-DLC Workbench executa os agentes e skills da fase com o modelo do Copilot para gerar os artefatos.';

function config() { return vscode.workspace.getConfiguration('aidlcFig'); }

/** Pipeline real ligado? (configuração "aidlcFig.copilotGeneration"; padrão: sim). */
function enabled() { return config().get('copilotGeneration') !== false; }

/** "auto", vazio ou "Auto" = deixar a escolha com a extensão (ou com o "Auto" do chat). */
function isAutoName(v) { return !v || /^auto(mático|matico)?$/i.test(String(v).trim()); }
/** O modelo "Auto" do seletor do chat do Copilot. */
function isAuto(m) { return !!m && (/^(copilot\/)?auto$/i.test(m.id || '') || /^auto$/i.test(m.family || '') || /^auto\b/i.test(m.name || '')); }

/**
 * Modo automático sem chat: o melhor modelo concreto do Copilot disponível. Evita os "mini"/"nano" e prefere
 * a maior janela de contexto (fases com leitura de código e arquivos completos precisam de espaço).
 */
function rankModels(models) {
  const small = (m) => /mini|nano|flash-lite|haiku/i.test(`${m.family} ${m.name} ${m.id}`);
  return models.filter((m) => !isAuto(m)).sort((a, b) => (small(a) - small(b)) || ((b.maxInputTokens || 0) - (a.maxInputTokens || 0)));
}

/** Escolhe o modelo: a família pedida (agente ou configuração "aidlcFig.model"); "auto" ou vazio = automático. */
async function pickModel(family) {
  const want = isAutoName(family) ? config().get('model') : family;
  try {
    if (!isAutoName(want)) {
      const m = await vscode.lm.selectChatModels({ vendor: 'copilot', family: want });
      if (m.length) return m[0];
    }
    const models = await vscode.lm.selectChatModels({ vendor: 'copilot' });
    return rankModels(models)[0] || models[0] || null;
  } catch (e) { return null; }
}

/** Nome para mostrar ("Auto" do chat incluído). */
function modelLabel(m) { return !m ? 'Copilot' : isAuto(m) ? 'Auto (Copilot)' : (m.name || m.family || m.id || 'Copilot'); }

// Se o "Auto" do chat não aceitar o pedido de uma extensão (ou as ferramentas), a fase segue no melhor modelo concreto.
const autoFallback = new WeakMap();

/** Traduz os erros do vscode.lm em mensagens que o usuário entende. */
function explain(e) {
  const code = e && (e.code || e.name || '');
  const msg = (e && e.message) || String(e);
  if (/NoPermissions/i.test(code) || /permission|consent/i.test(msg)) return 'o uso do Copilot por esta extensão não foi permitido. Rode a fase de novo e clique em "Permitir" no aviso do VS Code';
  if (/Blocked/i.test(code) || /rate|quota|limit/i.test(msg)) return `o Copilot recusou o pedido (limite de uso ou bloqueio): ${msg}`;
  if (/NotFound/i.test(code)) return 'o modelo escolhido não está disponível. Ajuste o modelo do agente ou "aidlcFig.model"';
  if (/cancel/i.test(msg)) return 'cancelada';
  return msg;
}

const MAX_TOOL_ROUNDS = 16;
const TOOL_BUDGET = 300 * 1024; // caracteres lidos do repositório por passo

/**
 * Envia as mensagens e acumula a resposta em streaming. Cancela por tempo ou a pedido.
 * Com `tools` ({ defs, invoke(name, input) → string }), o modelo pode ler o código da aplicação:
 * cada chamada de ferramenta é executada aqui e o resultado volta para o modelo, até ele escrever a resposta.
 */
async function stream(model, messages, onChars, isCanceled, timeoutMs, tools) {
  if (isAuto(model) && autoFallback.has(model)) return streamOnce(autoFallback.get(model), messages, onChars, isCanceled, timeoutMs, tools);
  let wrote = false;
  const track = onChars ? (n, c) => { wrote = true; onChars(n, c); } : () => { wrote = true; };
  try {
    return await streamOnce(model, messages, track, isCanceled, timeoutMs, tools);
  } catch (e) {
    if (!isAuto(model) || wrote || /cancelada|tempo esgotado/.test(e.message)) throw e;
    const alt = await pickModel();
    if (!alt || isAuto(alt)) throw e;
    autoFallback.set(model, alt);
    if (stream.onFallback) stream.onFallback(model, alt, e);
    return streamOnce(alt, messages, onChars, isCanceled, timeoutMs, tools);
  }
}

async function streamOnce(model, messages, onChars, isCanceled, timeoutMs, tools) {
  const cts = new vscode.CancellationTokenSource();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; cts.cancel(); }, timeoutMs || 180000);
  const poll = setInterval(() => { if (isCanceled && isCanceled()) cts.cancel(); }, 400);
  try {
    const msgs = messages.map((t) => vscode.LanguageModelChatMessage.User(t));
    if (!tools || !tools.defs || !tools.defs.length) {
      const res = await model.sendRequest(msgs, { justification: JUSTIFICATION }, cts.token);
      let out = '';
      for await (const chunk of res.text) { out += chunk; if (onChars) onChars(out.length, chunk); }
      if (timedOut) throw new Error('tempo esgotado esperando o modelo');
      return out;
    }
    let used = 0;
    for (let round = 0; ; round++) {
      const last = round >= MAX_TOOL_ROUNDS || used >= TOOL_BUDGET;
      if (last) msgs.push(vscode.LanguageModelChatMessage.User('Limite de leituras do repositório atingido. Escreva agora a resposta final com o que já leu.'));
      const opts = { justification: JUSTIFICATION };
      if (!last) { opts.tools = tools.defs; opts.toolMode = vscode.LanguageModelChatToolMode.Auto; }
      const res = await model.sendRequest(msgs, opts, cts.token);
      let text = '';
      const calls = [];
      for await (const part of res.stream) {
        if (part instanceof vscode.LanguageModelTextPart) { text += part.value; if (onChars) onChars(text.length, part.value); }
        else if (part instanceof vscode.LanguageModelToolCallPart) calls.push(part);
      }
      if (timedOut) throw new Error('tempo esgotado esperando o modelo');
      if (!calls.length || last) return text;
      msgs.push(vscode.LanguageModelChatMessage.Assistant([...(text ? [new vscode.LanguageModelTextPart(text)] : []), ...calls]));
      const results = [];
      for (const c of calls) { // em sequência: comandos não rodam em paralelo
        if (tools.onCall) tools.onCall(c.name, c.input);
        let out = String((await tools.invoke(c.name, c.input)) || '');
        if (c.name !== 'executar_comando') {
          if (used + out.length > TOOL_BUDGET) out = `${out.slice(0, Math.max(0, TOOL_BUDGET - used))}\n… (limite de leitura atingido)`;
          used += out.length;
        }
        if (tools.onResult) tools.onResult(c.name, c.input, out);
        results.push(new vscode.LanguageModelToolResultPart(c.callId, [new vscode.LanguageModelTextPart(out)]));
      }
      msgs.push(vscode.LanguageModelChatMessage.User(results));
    }
  } catch (e) {
    if (timedOut) throw new Error(`tempo esgotado esperando o modelo (${Math.round((timeoutMs || 180000) / 1000)} s)`);
    if (isCanceled && isCanceled()) throw new Error('cancelada');
    throw new Error(explain(e));
  } finally { clearTimeout(timer); clearInterval(poll); cts.dispose(); }
}

/** Uma chamada simples (chat do discovery). Tenta outro modelo do Copilot se o escolhido falhar. */
async function complete(model, prompt, token) {
  const send = async (m) => {
    const res = await m.sendRequest([vscode.LanguageModelChatMessage.User(prompt)], { justification: JUSTIFICATION }, token);
    let out = '';
    for await (const chunk of res.text) out += chunk;
    return out.trim();
  };
  try {
    if (!model) throw new Error('Nenhum modelo de linguagem disponível.');
    return await send(model);
  } catch (e) {
    const alt = await pickModel();
    if (!alt || alt === model) throw e;
    return send(alt);
  }
}

module.exports = { enabled, pickModel, stream, complete, explain, isAuto, isAutoName, rankModels, modelLabel };
