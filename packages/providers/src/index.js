'use strict';
const { asLlm } = require('./llm');
const { runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET } = require('./tool-rounds');
const { rankModels, isAutoName } = require('./models');
const { createFakeProvider } = require('./fake');
const { which } = require('./which');

/** Cria o provedor pelo id. */
function createProvider(id, deps = {}) {
  if (id === 'falso') return createFakeProvider(deps);
  if (id === 'claude') return require('./claude').createClaudeProvider(deps); // SDK só é carregado aqui
  if (id === 'copilot') return require('./copilot').createCopilotProvider(deps); // idem: o SDK só vem na primeira chamada
  if (id === 'cli') return require('./cli').createCliProvider(deps);
  throw new Error(`provedor desconhecido: ${id}`);
}

const { CLI_PRESETS, CLI_PRESET_INFO } = require('./cli');

module.exports = { CLI_PRESETS, CLI_PRESET_INFO, createProvider, createFakeProvider, asLlm, runToolRounds, budgetGuard, MAX_TOOL_ROUNDS, TOOL_BUDGET, rankModels, isAutoName, which };
