'use strict';
const READ_TOOLS = ['ler_status', 'ler_proximo_passo', 'ler_artefato', 'listar_demandas'];
const methods = ['status', 'nextStep', 'readArtifact', 'status'];

function toolsFor({ providerKind, integration }) {
  if (providerKind === 'cli') return null;
  const defs = READ_TOOLS.map(name => ({
    name, description: name.replaceAll('_', ' '),
    inputSchema: { type: 'object', properties: { demanda: { type: 'string' }, fase: { type: 'string' } } },
  }));
  return { defs, async invoke(name, args = {}) {
    const index = READ_TOOLS.indexOf(name);
    if (index < 0) return 'Ferramenta indisponível.';
    const result = await integration[methods[index]]({ demanda: args.demanda, fase: args.fase });
    return JSON.stringify(result);
  } };
}
module.exports = { READ_TOOLS, toolsFor };
