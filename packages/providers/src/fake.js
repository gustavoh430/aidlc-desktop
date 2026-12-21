'use strict';
// Provedor falso: sem rede e sem SDK. Serve aos testes e ao e2e.
const { runToolRounds } = require('./tool-rounds');

const MODELO = { id: 'simulado', name: 'simulado' };

function abortado() { return new Error('cancelada'); }

/** Monta a resposta a partir do próprio prompt da pipeline ("Formato de saída" e mensagens de reparo). */
function respostaPadrao(prompt) {
  const titulos = [...prompt.matchAll(/^- "## (.+?)"/gm)].map((m) => m[1]);
  const h1 = (prompt.match(/Comece com "(# .+?)"/) || [])[1] || '# Artefato simulado';
  const soSecoes = /# Correção|# O que devolver/.test(prompt);
  const corpo = titulos.map((t) => `## ${t}\n\nConteúdo simulado para "${t}" (suposição).\n`).join('\n');
  if (soSecoes && titulos.length) return corpo;
  return `${h1}\n\n${corpo || 'Conteúdo simulado (suposição).\n'}`;
}

/** script?: { text: string | (prompt) => string, tool?: { name, input } } */
function createFakeProvider({ script } = {}) {
  const alvo = script || {};
  async function gerar(messages, onChars, { signal, tools }) {
    const prompt = messages.join('\n\n');
    const chat = prompt.includes('# Pergunta');
    const final = typeof alvo.text === 'function' ? alvo.text(prompt) : alvo.text != null ? String(alvo.text) : chat ? 'Resposta simulada do chat.' : respostaPadrao(messages[messages.length - 1] || prompt);
    const demand = prompt.match(/\bPIX-\d+\b/i)?.[0];
    const phase = prompt.match(/execute a fase\s+([\w-]+)/i)?.[1];
    const requested = alvo.tool || (chat && demand && phase && tools?.defs?.some(t=>t.name==='executar_fase') ? {name:'executar_fase',input:{demanda:demand,fase:phase}} : null);
    const usar = requested && tools && tools.defs && tools.defs.length;
    return runToolRounds({
      signal,
      tools: usar ? tools : null,
      onChars,
      push() {},
      async call(round, last, emit) {
        if (signal && signal.aborted) throw abortado();
        if (usar && round === 0 && !last) return { text: '', calls: [{ id: 'c1', name: requested.name, input: requested.input }] };
        for (let i = 0; i < final.length; i += chat ? 5 : 40) {
          await new Promise((r) => chat && process.env.AIDLC_E2E_CHAT_LENTO === '1' ? setTimeout(r, 150) : setImmediate(r));
          if (signal && signal.aborted) throw abortado();
          emit(final.slice(i, i + (chat ? 5 : 40)));
        }
        return { text: final, calls: [] };
      },
    });
  }
  return {
    id: 'falso',
    label: 'Simulado',
    async available() { return { ok: true }; },
    async listModels() { return [MODELO]; },
    async pickModel(preferencia) { return { name: preferencia || MODELO.name }; },
    stream(model, messages, onChars, { signal, tools } = {}) { return gerar(messages, onChars, { signal, tools }); },
    async complete(model, prompt, { signal } = {}) { return gerar([prompt], null, { signal }); },
    dispose() {},
  };
}

module.exports = { createFakeProvider };
