'use strict';
const { asLlm } = require('./llm');
const { runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET } = require('./tool-rounds');
const { rankModels, isAutoName } = require('./models');
const { createFakeProvider } = require('./fake');
const { which } = require('./which');

/** Cria o provedor pelo id. O provedor CLI entra na próxima tarefa. */
function createProvider(id, deps = {}) {
  if (id === 'falso') return createFakeProvider(deps);
  if (id === 'claude') return require('./claude').createClaudeProvider(deps); // SDK só é carregado aqui
  if (id === 'copilot') return require('./copilot').createCopilotProvider(deps); // idem: o SDK só vem na primeira chamada
  throw new Error(`provedor desconhecido: ${id}`);
}

module.exports = { createProvider, createFakeProvider, asLlm, runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET, rankModels, isAutoName, which };
