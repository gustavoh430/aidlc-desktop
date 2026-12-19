'use strict';
// Laço de ferramentas do modo modelo: o modelo pede leituras, o motor responde, até o texto final.
const MAX_TOOL_ROUNDS = 16;
const TOOL_BUDGET = 300 * 1024; // caracteres lidos do repositório por passo
const LIMIT_MESSAGE = 'Limite de leituras do repositório atingido. Escreva agora a resposta final com o que já leu.';
const LIMIT_SUFFIX = '\n… (limite de leitura atingido)';

/** Orçamento de leitura: `executar_comando` fica de fora. `cut(name, out)` devolve o texto já cortado, se for o caso. */
function budgetGuard() {
  let used = 0;
  return {
    get used() { return used; },
    get exhausted() { return used >= TOOL_BUDGET; },
    cut(name, out) {
      let s = String(out || '');
      if (name === 'executar_comando') return s;
      if (used + s.length > TOOL_BUDGET) s = `${s.slice(0, Math.max(0, TOOL_BUDGET - used))}${LIMIT_SUFFIX}`;
      used += s.length;
      return s;
    },
  };
}

/**
 * call(round, last, emit) → Promise<{ text, calls: [{ id, name, input }] }>; `emit(chunk)` repassa o texto em streaming.
 * push(text, calls, results) guarda a rodada na conversa; results = [{ id, name, out }].
 * limit(msg) (opcional) recebe o aviso de limite antes da última rodada, que vai sem ferramentas.
 * signal (opcional): se abortado antes de uma ferramenta, lança Error('cancelada') e as demais não rodam.
 */
async function runToolRounds({ call, push, limit, tools, onChars, signal }) {
  const guard = budgetGuard();
  for (let round = 0; ; round++) {
    const last = !tools || round >= MAX_TOOL_ROUNDS || guard.exhausted;
    if (last && round > 0 && limit) limit(LIMIT_MESSAGE);
    let len = 0;
    const emit = (chunk) => { len += chunk.length; if (onChars) onChars(len, chunk); };
    const { text = '', calls = [] } = await call(round, last, emit);
    if (!calls.length || last) return text;
    const results = [];
    for (const c of calls) { // em sequência: comandos não rodam em paralelo
      if (signal && signal.aborted) throw new Error('cancelada');
      if (tools.onCall) tools.onCall(c.name, c.input);
      const out = guard.cut(c.name, await tools.invoke(c.name, c.input));
      if (tools.onResult) tools.onResult(c.name, c.input, out);
      results.push({ id: c.id, name: c.name, out });
    }
    push(text, calls, results);
  }
}

module.exports = { runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET, LIMIT_MESSAGE };
