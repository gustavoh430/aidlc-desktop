'use strict';
const SETTINGS = Object.freeze({
  copilotGeneration: Object.freeze({ type: 'boolean', default: true, label: 'Geração com IA',
    description: 'Executar as fases de verdade: o agente e cada skill da fase rodam em sequência no modelo de IA, com as instruções cadastradas no catálogo. Desligado: progresso simulado e template.' }),
  model: Object.freeze({ type: 'string', default: 'auto', min: 1, max: 60, label: 'Modelo',
    description: 'Modelo de IA usado nas fases, do provedor escolhido (GitHub Copilot, Claude ou a CLI). "auto" (padrão): o melhor modelo disponível do provedor (evita os mini). Ou um nome da lista (ex.: gpt-4.1, claude-sonnet-4). A chave "modelo:" da definição do agente tem prioridade.' }),
  provider: Object.freeze({ type: 'enum', default: 'copilot', values: Object.freeze(['copilot', 'claude', 'cli']), label: 'Provedor de IA',
    description: 'Quem executa as fases e a conversa: GitHub Copilot (Copilot CLI instalada e logada), Claude (ant auth login) ou uma CLI (comando abaixo).' }),
  cliCommand: Object.freeze({ type: 'string', default: 'codex exec --sandbox read-only --skip-git-repo-check --model {modelo} -', min: 1, max: 300, label: 'Comando da CLI',
    description: 'Usado com o provedor "cli". O prompt vai pela entrada padrão; {modelo} é trocado pelo modelo escolhido. Use o modo somente leitura da sua CLI. Predefinições: Codex (padrão) e Cursor (confira em cursor-agent --help se ele lê o prompt pela entrada padrão).' }),
  parallelApps: Object.freeze({ type: 'integer', default: 3, min: 1, max: 6, label: 'Aplicações em paralelo',
    description: 'Fases com "por-aplicacao: sim": quantos repositórios trabalham ao mesmo tempo.' }),
  agentMode: Object.freeze({ type: 'boolean', default: false, label: 'Modo agente',
    description: 'Nas fases que aplicam código, o agente muda os arquivos por ferramentas (escrever, editar, remover) em vez de escrever os blocos no artefato e pode rodar comandos de shell na pasta da aplicação. Cada arquivo e cada comando diferente pedem sua autorização; o resultado segue pela branch aidlc/…, a compilação, a pausa e o PR de sempre. Vale para Claude e GitHub Copilot; a CLI continua no formato de texto.' }),
  chatDetail: Object.freeze({ type: 'enum', default: 'resumo', values: Object.freeze(['resumo', 'completo']), label: 'Detalhe da execução',
    description: 'resumo: uma linha por passo; completo: também o texto gerado, no log da execução.' }),
  runInChat: Object.freeze({ type: 'boolean', default: true, label: 'Abrir o log da execução',
    description: 'Ao executar uma fase, abrir a janela de log no canal da execução.' }),
  notifyTurn: Object.freeze({ type: 'boolean', default: true, label: 'Avisar quando for sua vez',
    description: 'Mostra uma notificação do sistema quando uma fase passa a esperar por você (executar ou revisar).' }),
  closeToTray: Object.freeze({ type: 'boolean', default: true, label: 'Manter na bandeja ao fechar',
    description: 'Fechar a janela deixa o app na bandeja (Windows) ou na barra de menus (macOS) para avisar quando for sua vez. Use Sair para encerrar.' }),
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
