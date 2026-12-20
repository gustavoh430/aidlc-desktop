'use strict';
// Diferença entre duas leituras de "de quem é a vez" (notificações da bandeja, Teams). Puro.
const keyOf = (t) => `${t.demandId}|${t.phaseId}|${t.kind}`;

function createTurnWatch() {
  let seen = null;
  return {
    /** A primeira chamada depois de reset() só grava a base. */
    update(turns) {
      const now = new Map((turns || []).map((t) => [keyOf(t), t]));
      if (!seen) { seen = now; return { added: [], removed: [] }; }
      const added = [...now].filter(([k]) => !seen.has(k)).map(([, t]) => t);
      const removed = [...seen].filter(([k]) => !now.has(k)).map(([, t]) => t);
      seen = now;
      return { added, removed };
    },
    reset() { seen = null; },
  };
}

module.exports = { createTurnWatch };
