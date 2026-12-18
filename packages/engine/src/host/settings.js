'use strict';
const SETTINGS = Object.freeze({
  copilotGeneration: Object.freeze({ type: 'boolean', default: true, label: 'Geração com IA',
    description: 'Executar as fases de verdade: o agente e cada skill da fase rodam em sequência no modelo de IA, com as instruções cadastradas no catálogo. Desligado: progresso simulado e template.' }),
  model: Object.freeze({ type: 'string', default: 'auto', min: 1, max: 60, label: 'Modelo',
    description: 'Modelo de IA usado nas fases. "auto" (padrão): o melhor modelo disponível (evita os mini). Ou uma família (ex.: gpt-4.1, claude-sonnet-4). A chave "modelo:" da definição do agente tem prioridade.' }),
  parallelApps: Object.freeze({ type: 'integer', default: 3, min: 1, max: 6, label: 'Aplicações em paralelo',
    description: 'Fases com "por-aplicacao: sim": quantos repositórios trabalham ao mesmo tempo.' }),
  chatDetail: Object.freeze({ type: 'enum', default: 'resumo', values: Object.freeze(['resumo', 'completo']), label: 'Detalhe da execução',
    description: 'Quanto da execução aparece no acompanhamento. "resumo": uma linha por passo (leituras, tamanho e tempo), arquivos aplicados, comandos, pausas e o resultado; mais rápido. "completo": também o texto gerado por cada passo, em tempo real (mais lento em fases longas).' }),
  runInChat: Object.freeze({ type: 'boolean', default: true, label: 'Executar com acompanhamento',
    description: 'Executar as fases com acompanhamento passo a passo: as leituras do código e o texto gerado pelo modelo. Desligado: a fase roda em segundo plano e o registro fica no log da execução.' }),
});

function validateSetting(key, value) {
  const s = Object.prototype.hasOwnProperty.call(SETTINGS, key) ? SETTINGS[key] : null;
  if (!s) return 'Configuração desconhecida: ' + key + '.';
  if (s.type === 'boolean') return typeof value === 'boolean' ? null : s.label + ': use verdadeiro ou falso.';
  if (s.type === 'string') return typeof value === 'string' && value.length >= s.min && value.length <= s.max ? null : s.label + ': use um texto de ' + s.min + ' a ' + s.max + ' caracteres.';
  if (s.type === 'integer') return Number.isInteger(value) && value >= s.min && value <= s.max ? null : s.label + ': use um número inteiro de ' + s.min + ' a ' + s.max + '.';
  return s.values.includes(value) ? null : s.label + ': use ' + s.values.join(' ou ') + '.';
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const values = {};
  const problems = [];
  for (const key of Object.keys(SETTINGS)) {
    const s = SETTINGS[key];
    if (!Object.prototype.hasOwnProperty.call(src, key)) { values[key] = s.default; continue; }
    if (validateSetting(key, src[key]) === null) values[key] = src[key];
    else { values[key] = s.default; problems.push(s.label + ': valor inválido, usando o padrão (' + s.default + ').'); }
  }
  return { values, problems };
}
module.exports = { SETTINGS, normalizeSettings, validateSetting };
