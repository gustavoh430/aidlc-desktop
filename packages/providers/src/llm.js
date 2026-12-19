'use strict';
// Adaptador: entrega à pipeline a interface `llm` de sempre, em cima de um Provider.
const { isAutoName } = require('./models');

const POLL_MS = 300;

function asLlm(provider, { onFallback } = {}) {
  return {
    async pickModel(family) {
      if (!isAutoName(family)) {
        let models = [];
        try { models = (await provider.listModels()) || []; } catch (e) { models = []; }
        if (models.length && !models.some((m) => m.id === family || m.name === family)) {
          const escolhido = await provider.pickModel(null);
          if (onFallback) onFallback(family, escolhido && escolhido.name);
          return escolhido;
        }
      }
      return provider.pickModel(isAutoName(family) ? null : family);
    },

    async stream(model, messages, onChars, isCanceled, timeoutMs, tools, signal) {
      if (signal?.aborted) throw new Error('cancelada');
      const ms = timeoutMs || 180000;
      const ac = new AbortController();
      const cancel = () => ac.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; ac.abort(); }, ms);
      const poll = setInterval(() => { if (isCanceled && isCanceled()) ac.abort(); }, POLL_MS);
      const aborted = new Promise((_, rej) => ac.signal.addEventListener('abort', () => rej(new Error('abortado')), { once: true }));
      aborted.catch(() => {});
      try {
        return await Promise.race([provider.stream(model, messages, onChars, { signal: ac.signal, tools }), aborted]);
      } catch (e) {
        if (timedOut) throw new Error(`tempo esgotado esperando o modelo (${Math.round(ms / 1000)} s)`);
        if (ac.signal.aborted || (isCanceled && isCanceled())) throw new Error('cancelada');
        throw e;
      } finally {
        signal?.removeEventListener('abort', cancel);
        clearTimeout(timer);
        clearInterval(poll);
      }
    },

    label(model) { return (model && model.name) || provider.label; },
  };
}

module.exports = { asLlm };
