'use strict';
const { asLlm } = require('./llm');
const { runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET } = require('./tool-rounds');
const { rankModels, isAutoName } = require('./models');
const { createFakeProvider } = require('./fake');
const { which } = require('./which');

/** Cria o provedor pelo id. Os demais (copilot, cli) entram nas próximas tarefas. */
function createProvider(id, deps = {}) {
  if (id === 'falso') return createFakeProvider(deps);
  if (id === 'claude') return require('./claude').createClaudeProvider(deps); // SDK só é carregado aqui
  throw new Error(`provedor desconhecido: ${id}`);
}

module.exports = { createProvider, createFakeProvider, asLlm, runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET, rankModels, isAutoName, which };
