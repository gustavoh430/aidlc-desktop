'use strict';
// Regras de escolha de modelo, copiadas de packages/engine/src/copilot.js (aquele arquivo exige `vscode`).

/** "auto", vazio ou "Auto" = deixar a escolha com o provedor. */
function isAutoName(v) { return !v || /^auto(mático|matico)?$/i.test(String(v).trim()); }
function isAuto(m) { return !!m && (/^(copilot\/)?auto$/i.test(m.id || '') || /^auto$/i.test(m.family || '') || /^auto\b/i.test(m.name || '')); }

/** Melhor modelo concreto primeiro: evita "mini"/"nano" e prefere a maior janela de contexto. */
function rankModels(models) {
  const small = (m) => /mini|nano|flash-lite|haiku/i.test(`${m.family} ${m.name} ${m.id}`);
  return models.filter((m) => !isAuto(m)).sort((a, b) => (small(a) - small(b)) || ((b.maxInputTokens || 0) - (a.maxInputTokens || 0)));
}

module.exports = { isAutoName, isAuto, rankModels };
