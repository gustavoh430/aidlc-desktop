'use strict';
// Dados fictícios da PoC (seção 4.2 do planejamento). Nada aqui é real.

const SEED_AT = '2026-12-01T12:00:00.000Z';

const ROLES = [
  ['PO', 'Product Owner'], ['TL', 'Tech Lead'], ['Dev', 'Desenvolvimento'],
  ['QA', 'Qualidade'], ['Delivery', 'Delivery'], ['SRE', 'SRE'],
].map(([key, name]) => ({ id: `role-${key.toLowerCase()}`, key, name, builtin: true }));

const R = (key) => `role-${key.toLowerCase()}`;

function agent(key, name, description, roles, tags, extra) {
  return Object.assign({
    id: `ag-${key}`, key, name, description, version: '1.0.0', origin: 'builtin',
    suggestedRoleKeys: roles, compatibleSkillTags: tags, status: 'active',
  }, extra || {});
}
function skill(key, name, description, tags, inputs, outputs, extra) {
  return Object.assign({
    id: `sk-${key}`, key, name, description, version: '1.0.0', origin: 'builtin',
    tags, inputs: inputs || [], outputs: outputs || [], status: 'active',
  }, extra || {});
}

const MK_PUB = {
  seclab: { name: 'SecLab Fictícia', verified: true },
  a11y: { name: 'Acessa Labs (fictício)', verified: true },
  perf: { name: 'PerfWorks (fictício)', verified: false },
  priv: { name: 'Privacidade & Cia (fictício)', verified: true },
  docs: { name: 'DocSmith (fictício)', verified: false },
  code: { name: 'CodeGuild (fictício)', verified: true },
};

/** Marketplace simulado: lista somente leitura empacotada com a extensão (RN-07). */
const MARKETPLACE = [
  { kind: 'agent', key: 'threat-modeler', name: 'Threat Modeler', version: '1.1.0', publisher: MK_PUB.seclab,
    description: 'Modela ameaças por componente e sugere mitigações.', changelog: '1.1.0: STRIDE por componente e resumo executivo. 1.0.0: versão inicial.',
    tags: ['segurança'], compatibleSkillTags: ['security'], suggestedRoleKeys: ['TL'], recommendedSkillKeys: ['modelagem-de-ameacas', 'checklist-owasp'] },
  { kind: 'agent', key: 'accessibility-reviewer', name: 'Accessibility Reviewer', version: '1.0.0', publisher: MK_PUB.a11y,
    description: 'Revisa critérios WCAG em telas e fluxos.', changelog: '1.0.0: versão inicial.',
    tags: ['qualidade'], compatibleSkillTags: ['a11y', 'quality'], suggestedRoleKeys: ['QA'], recommendedSkillKeys: ['revisar-acessibilidade'] },
  { kind: 'agent', key: 'performance-analyst', name: 'Performance Analyst', version: '0.9.0', publisher: MK_PUB.perf,
    description: 'Planeja testes de carga e analisa gargalos.', changelog: '0.9.0: prévia pública.',
    tags: ['desempenho'], compatibleSkillTags: ['performance'], suggestedRoleKeys: ['SRE', 'QA'], recommendedSkillKeys: ['testes-de-carga'] },
  { kind: 'agent', key: 'privacy-reviewer', name: 'Privacy Reviewer', version: '1.2.0', publisher: MK_PUB.priv,
    description: 'Avalia tratamento de dados pessoais e aderência à LGPD.', changelog: '1.2.0: checklist LGPD atualizado. 1.1.0: mapa de dados.',
    tags: ['privacidade'], compatibleSkillTags: ['privacy', 'compliance'], suggestedRoleKeys: ['TL', 'PO'], recommendedSkillKeys: ['checklist-lgpd', 'mapear-dados-pessoais'] },
  { kind: 'agent', key: 'tech-writer', name: 'Tech Writer', version: '1.0.0', publisher: MK_PUB.docs,
    description: 'Escreve documentação técnica e de API.', changelog: '1.0.0: versão inicial.',
    tags: ['documentação'], compatibleSkillTags: ['docs'], suggestedRoleKeys: ['Dev'], recommendedSkillKeys: ['documentar-api', 'gerar-changelog'] },
  { kind: 'agent', key: 'code-reviewer', name: 'Code Reviewer', version: '2.0.0', publisher: MK_PUB.code,
    description: 'Revisa código e dependências com foco em manutenção.', changelog: '2.0.0: análise de dependências. 1.0.0: versão inicial.',
    tags: ['engenharia'], compatibleSkillTags: ['code-review', 'engineering'], suggestedRoleKeys: ['Dev', 'TL'], recommendedSkillKeys: ['revisar-codigo', 'analisar-dependencias'] },
  { kind: 'skill', key: 'modelagem-de-ameacas', name: 'Modelagem de ameaças', version: '1.0.0', publisher: MK_PUB.seclab,
    description: 'Identifica ameaças com STRIDE.', changelog: '1.0.0: versão inicial.', tags: ['security'] },
  { kind: 'skill', key: 'checklist-owasp', name: 'Checklist OWASP', version: '1.0.0', publisher: MK_PUB.seclab,
    description: 'Verifica o OWASP Top 10 de forma guiada.', changelog: '1.0.0: versão inicial.', tags: ['security'] },
  { kind: 'skill', key: 'revisar-acessibilidade', name: 'Revisar acessibilidade', version: '1.0.0', publisher: MK_PUB.a11y,
    description: 'Checklist WCAG 2.2 AA.', changelog: '1.0.0: versão inicial.', tags: ['a11y', 'quality'] },
  { kind: 'skill', key: 'testes-de-carga', name: 'Testes de carga', version: '0.9.0', publisher: MK_PUB.perf,
    description: 'Roteiro de testes de carga.', changelog: '0.9.0: prévia.', tags: ['performance'] },
  { kind: 'skill', key: 'mapear-dados-pessoais', name: 'Mapear dados pessoais', version: '1.1.0', publisher: MK_PUB.priv,
    description: 'Inventário de dados pessoais por fluxo.', changelog: '1.1.0: categorias sensíveis.', tags: ['privacy'] },
  { kind: 'skill', key: 'documentar-api', name: 'Documentar API', version: '1.0.0', publisher: MK_PUB.docs,
    description: 'Gera referência de API a partir do desenho.', changelog: '1.0.0: versão inicial.', tags: ['docs'] },
  { kind: 'skill', key: 'revisar-codigo', name: 'Revisar código', version: '2.0.0', publisher: MK_PUB.code,
    description: 'Roteiro de revisão de código.', changelog: '2.0.0: novos critérios.', tags: ['code-review'] },
  { kind: 'skill', key: 'checklist-lgpd', name: 'Checklist LGPD', version: '1.2.0', publisher: MK_PUB.priv,
    description: 'Verificação de bases legais e retenção.', changelog: '1.2.0: retenção e descarte.', tags: ['privacy', 'compliance'] },
  { kind: 'skill', key: 'analisar-dependencias', name: 'Analisar dependências', version: '1.0.0', publisher: MK_PUB.code,
    description: 'Lista dependências e riscos conhecidos (fictício).', changelog: '1.0.0: versão inicial.', tags: ['security', 'code-review'] },
  { kind: 'skill', key: 'gerar-changelog', name: 'Gerar changelog', version: '1.0.0', publisher: MK_PUB.docs,
    description: 'Resume mudanças para o changelog.', changelog: '1.0.0: versão inicial.', tags: ['docs', 'delivery'] },
].map((l) => Object.assign({ id: `mk-${l.key}`, simulated: true }, l));

function installedFrom(listingKey, version) {
  const l = MARKETPLACE.find((x) => x.key === listingKey);
  return {
    origin: 'marketplace', version,
    source: { listingId: l.id, publisher: l.publisher.name, installedAt: SEED_AT },
  };
}

function buildCatalog() {
  const agents = [
    agent('discovery-analyst', 'Discovery Analyst', 'Mapeia o problema, o contexto e os stakeholders.', ['PO'], ['discovery']),
    agent('requirements-writer', 'Requirements Writer', 'Escreve histórias e critérios de aceite.', ['PO'], ['requirements']),
    agent('solution-architect', 'Solution Architect', 'Desenha a solução e registra decisões de arquitetura.', ['TL'], ['architecture']),
    agent('implementation-planner', 'Implementation Planner', 'Quebra a solução em tarefas com os arquivos reais que cada uma toca.', ['Dev', 'TL'], ['engineering']),
    agent('software-engineer', 'Software Engineer', 'Implementa todas as mudanças mapeadas no plano, com testes, e entrega a mudança que vira o pull request.', ['Dev'], ['engineering']),
    agent('qa-engineer', 'QA Engineer', 'Planeja testes e consolida a qualidade.', ['QA'], ['quality']),
    agent('release-coordinator', 'Release Coordinator', 'Planeja deploy e rollback.', ['Delivery'], ['delivery']),
    agent('sre-observer', 'SRE Observer', 'Define SLOs e acompanha a observabilidade.', ['SRE'], ['observability']),
    agent('test-automation-engineer', 'Test Automation Engineer', 'Lê as regras de negócio, planeja, implementa e executa testes automatizados na branch da demanda.', ['QA'], ['quality', 'testing']),
    agent('documentation-writer', 'Documentation Writer', 'Atualiza as Tech Docs e o architecture.md do repositório e escreve as páginas do Vault da Tribo.', ['Dev', 'TL'], ['docs']),
    agent('change-manager', 'Change Manager', 'Prepara a CHG do ServiceNow pré-preenchida para a entrega.', ['Delivery'], ['delivery', 'change']),
    agent('observability-engineer', 'Observability Engineer', 'Monta o dashboard do Dynatrace da mudança, em JSON para importar.', ['SRE'], ['observability']),
    agent('threat-modeler', 'Threat Modeler', 'Modela ameaças por componente e sugere mitigações.', ['TL'], ['security'],
      installedFrom('threat-modeler', '1.0.0')),
  ];
  const skills = [
    skill('mapear-problema', 'Mapear problema', 'Descreve o problema e quem é afetado.', ['discovery'], ['briefing'], ['mapa do problema']),
    skill('entrevistar-stakeholders', 'Entrevistar stakeholders', 'Roteiro e síntese de entrevistas.', ['discovery'], ['lista de stakeholders'], ['síntese']),
    skill('analisar-contexto', 'Analisar contexto', 'Levanta restrições, sistemas e dados envolvidos.', ['discovery', 'architecture'], [], ['contexto']),
    skill('escrever-historias', 'Escrever histórias', 'Histórias de usuário no formato padrão.', ['requirements'], ['mapa do problema'], ['histórias']),
    skill('criterios-de-aceite', 'Critérios de aceite', 'Critérios em Dado/Quando/Então.', ['requirements', 'quality'], ['histórias'], ['critérios']),
    skill('priorizar-backlog', 'Priorizar backlog', 'Ordena histórias por valor e risco.', ['requirements'], ['histórias'], ['backlog']),
    skill('desenhar-arquitetura', 'Desenhar arquitetura', 'Componentes, integrações e fluxos.', ['architecture'], ['histórias'], ['desenho']),
    skill('registrar-adr', 'Registrar ADR', 'Registra decisões de arquitetura.', ['architecture'], ['desenho'], ['ADR']),
    skill('avaliar-riscos', 'Avaliar riscos', 'Lista riscos técnicos e mitigações.', ['architecture', 'security'], ['desenho'], ['riscos']),
    skill('quebrar-tarefas', 'Quebrar tarefas', 'Divide o trabalho em tarefas pequenas.', ['engineering'], ['desenho'], ['tarefas']),
    skill('plano-de-implementacao', 'Plano de implementação', 'Sequência, dependências e pontos de atenção.', ['engineering'], ['tarefas'], ['plano']),
    skill('implementar-mudanca', 'Implementar mudança', 'Implementa todas as mudanças mapeadas no plano (T-nn, o que fazer e onde) e a rastreabilidade item → código.', ['engineering'], ['tarefas', 'histórias'], ['código', 'rastreabilidade']),
    skill('escrever-testes', 'Escrever testes', 'Testes automatizados no framework do projeto, um ou mais por critério de aceite.', ['engineering', 'quality'], ['critérios', 'código'], ['testes automatizados']),
    skill('validar-build', 'Validar build', 'Roda o build e os testes do projeto no repositório da máquina e pausa para o Dev conferir.', ['engineering', 'quality'], ['código aplicado'], ['resultado dos testes']),
    skill('descrever-pr', 'Descrever PR', 'Título, descrição, como validar e pontos de revisão do pull request.', ['engineering', 'delivery'], ['código', 'tarefas'], ['descrição do PR']),
    skill('gerar-casos-de-teste', 'Gerar casos de teste', 'Casos de teste a partir dos critérios.', ['quality'], ['critérios'], ['casos de teste']),
    skill('relatorio-de-qualidade', 'Relatório de qualidade', 'Consolida resultados e riscos de qualidade.', ['quality'], ['casos de teste'], ['relatório']),
    skill('plano-de-deploy', 'Plano de deploy', 'Passos, janelas e responsáveis.', ['delivery'], ['plano'], ['plano de deploy']),
    skill('plano-de-rollback', 'Plano de rollback', 'Como voltar atrás com segurança.', ['delivery'], ['plano de deploy'], ['rollback']),
    skill('definir-slos', 'Definir SLOs', 'Indicadores e metas de serviço.', ['observability'], [], ['SLOs']),
    skill('relatorio-de-observabilidade', 'Relatório de observabilidade', 'Painéis e alertas sugeridos.', ['observability'], ['SLOs'], ['relatório']),
    // pipe padrão do MVP 1
    skill('entrevistar-po', 'Entrevistar o PO', 'Sintetiza a entrevista com o PO e transforma lacunas em perguntas Q-n.', ['discovery'], ['conversa com o PO'], ['entrevista', 'perguntas em aberto']),
    skill('quebrar-historias', 'Quebrar histórias', 'Quebra épicos e jornadas em fatias verticais pequenas e testáveis.', ['requirements'], ['discovery'], ['mapa de histórias']),
    skill('architecture-md', 'Ler architecture.md', 'Usa o architecture.md como contexto da aplicação (sem mapear o código); sem ele, mapeia a aplicação para a Documentation criar o arquivo.', ['architecture'], ['architecture.md', 'código'], ['contexto da aplicação']),
    skill('plano-passo-a-passo', 'Plano passo a passo', 'Passos numerados de execução, com comando e verificação.', ['engineering'], ['tarefas'], ['passo a passo']),
    skill('indicar-o-que-e-onde', 'Indicar o que fazer e onde', 'Arquivo, símbolo e mudança exata de cada tarefa.', ['engineering'], ['tarefas', 'código'], ['o que fazer e onde']),
    skill('atualizar-libs-vulneraveis', 'Atualizar libs vulneráveis', 'Atualiza bibliotecas com vulnerabilidades conhecidas para a menor versão corrigida.', ['engineering', 'security'], ['código'], ['dependências atualizadas']),
    skill('aplicar-lib-observabilidade', 'Aplicar lib de observabilidade', 'Instrumenta logs, métricas e traces no código tocado pela mudança.', ['engineering', 'observability'], ['código'], ['instrumentação']),
    skill('executar-testes', 'Executar testes', 'Roda os testes do projeto no repositório da máquina.', ['engineering', 'quality'], ['código aplicado'], ['resultado dos testes']),
    skill('buildar-aplicacao', 'Buildar aplicação', 'Gera o pacote da aplicação no repositório da máquina.', ['engineering'], ['código aplicado'], ['resultado do build']),
    skill('subir-aplicacao-local', 'Subir aplicação localmente', 'Sobe a aplicação com Docker Compose e pausa para o Dev conferir.', ['engineering'], ['código aplicado'], ['aplicação local']),
    skill('ler-regras-de-negocio', 'Ler regras de negócio', 'Liga cada RN e CA ao código que a implementa.', ['quality', 'testing'], ['histórias', 'código'], ['regras cobertas']),
    skill('planejar-testes-automatizados', 'Planejar testes automatizados', 'Plano TA-nn por regra e critério, com nível e dados.', ['quality', 'testing'], ['regras cobertas'], ['plano de testes automatizados']),
    skill('implementar-testes-automatizados', 'Implementar testes automatizados', 'Escreve os testes e grava na branch da demanda (mesmo PR).', ['quality', 'testing'], ['plano de testes automatizados'], ['testes']),
    skill('executar-testes-automatizados', 'Executar testes automatizados', 'Roda os testes automatizados e pausa para o QA conferir.', ['quality', 'testing'], ['testes'], ['resultado da execução']),
    skill('atualizar-tech-docs', 'Atualizar Tech Docs', 'Atualiza a documentação do repositório e cria ou atualiza o architecture.md, no mesmo PR.', ['docs'], ['desenho', 'código'], ['tech docs', 'architecture.md']),
    skill('atualizar-vault', 'Atualizar Vault', 'Escreve as páginas do Vault da Tribo para a squad publicar.', ['docs'], ['desenho', 'histórias'], ['páginas do Vault']),
    skill('criar-chg-servicenow', 'Criar CHG no ServiceNow', 'CHG pré-preenchida (campos e JSON) para abrir no ServiceNow.', ['delivery', 'change'], ['PR', 'testes'], ['CHG']),
    skill('criar-dashboard-dynatrace', 'Criar dashboard Dynatrace', 'JSON do dashboard da mudança para importar no Dynatrace.', ['observability'], ['desenho', 'código'], ['dashboard']),
    skill('modelagem-de-ameacas', 'Modelagem de ameaças', 'Identifica ameaças com STRIDE.', ['security'], ['desenho'], ['ameaças'],
      installedFrom('modelagem-de-ameacas', '1.0.0')),
    skill('checklist-owasp', 'Checklist OWASP', 'Verifica o OWASP Top 10 de forma guiada.', ['security'], [], ['checklist'],
      installedFrom('checklist-owasp', '1.0.0')),
  ];
  // A definição de cada item vai junto (e daí para .aidlc/agentes|skills/<chave>.md no repositório da squad).
  const { builtinDefinition } = require('./instructions');
  for (const a of agents) a.instructions = builtinDefinition('agent', a.key);
  for (const k of skills) k.instructions = builtinDefinition('skill', k.key);
  return { agents, skills, definitions: DEFINITIONS_FORMAT };
}

/** Formato do catálogo em que as definições moram em arquivos do repositório (0.10.0). */
const DEFINITIONS_FORMAT = 'arquivos-v1';

/**
 * Migração única de um catálogo anterior à 0.10.0 (definições dentro da extensão): grava no catálogo os itens de
 * exemplo que faltam e a definição de cada item que não tem uma; a partir daí, o repositório é a fonte e a
 * extensão não acrescenta nem altera agentes e skills. Devolve true se mudou.
 */
function seedDefinitions(catalog) {
  if (!catalog || catalog.definitions === DEFINITIONS_FORMAT) return false;
  ensureBuiltinItems(catalog);
  const { builtinDefinition } = require('./instructions');
  for (const [kind, list] of [['agent', catalog.agents], ['skill', catalog.skills]]) {
    for (const it of list || []) {
      if (typeof it.instructions === 'string' && it.instructions.trim()) continue;
      const def = builtinDefinition(kind, it.key);
      if (def) it.instructions = def;
    }
  }
  catalog.definitions = DEFINITIONS_FORMAT;
  return true;
}

/** Roteiro padrão da conversa de discovery com o PO (configurável por fase no editor). */
const DISCOVERY_QUESTIONS = [
  'Qual problema queremos resolver e para quem?',
  'Como isso acontece hoje? Quais são as dores do processo atual?',
  'Qual resultado esperamos e como saberemos que deu certo (métricas)?',
  'Quais regras de negócio, restrições regulatórias ou prazos existem?',
  'O que está fora do escopo desta demanda?',
  'Quem são os usuários e stakeholders impactados?',
  'Há dependências, riscos ou dúvidas já conhecidos?',
];

const TEMPLATE = [
  '# {{phase}} · {{demandKey}}',
  '',
  '> Artefato de exemplo gerado pela simulação local da PoC. Nenhum agente foi executado e nenhum dado saiu da máquina.',
  '',
  '- **Demanda:** {{demandKey}} · {{demandTitle}}',
  '- **Workflow:** {{workflow}} v{{version}}',
  '- **Agente:** {{agent}}',
  '- **Skills (prioridade sugerida):** {{skills}}',
  '- **Gerado em:** {{date}}',
  '',
  '## Resumo',
  '',
  '{{guidance}}',
  '',
  '## Conteúdo de exemplo',
  '',
  '1. Ponto principal levantado nesta fase.',
  '2. Decisão ou recomendação, com justificativa.',
  '3. Riscos e dúvidas em aberto.',
  '',
  '## Próximos passos',
  '',
  '- [ ] Revisar com o aprovador ({{approver}}).',
  '- [ ] Repassar para a próxima fase.',
  '',
].join('\n');

function phase(id, key, name, exec, appr, agentKey, skillKeys, inputs, fileName, opts) {
  const o = opts || {};
  return {
    id, key, name,
    executorRoleId: R(exec), approverRoleId: R(appr),
    agent: { id: `ag-${agentKey}`, version: '1.0.0' },
    skills: skillKeys.map((k) => ({ id: `sk-${k}`, version: '1.0.0' })),
    inputs: inputs.map((i) => (typeof i === 'string' ? { phaseId: i, required: true } : i)),
    artifact: Object.assign({ fileName, title: name, template: TEMPLATE }, o.typeKey ? { typeKey: o.typeKey } : {}),
    approval: { required: true, minApprovals: 1 },
    optional: !!o.optional,
    ...(o.pullRequest !== undefined ? { pullRequest: { enabled: !!o.pullRequest } } : (o.modular ? {} : { pullRequest: { enabled: false } })),
    guidance: o.guidance || `Produza o artefato de ${name} com base nas entradas aprovadas.`,
    conversation: o.conversation ? { enabled: true, questions: DISCOVERY_QUESTIONS.slice() } : { enabled: false, questions: [] },
  };
}

function padraoStages(withSecurity) {
  const P = {
    discovery: phase('ph-discovery', 'discovery', 'Discovery', 'PO', 'TL', 'discovery-analyst',
      ['mapear-problema', 'entrevistar-stakeholders', 'analisar-contexto'], [], '01-discovery.md',
      { guidance: 'Converse com o PO para entender o problema e escreva a história de usuário com critérios de aceite.', conversation: true }),
    inception: phase('ph-inception', 'inception', 'Inception', 'PO', 'TL', 'requirements-writer',
      ['escrever-historias', 'criterios-de-aceite', 'priorizar-backlog'], ['ph-discovery'], '02-inception.md',
      { guidance: 'Transforme o problema em histórias com critérios de aceite.' }),
    solution: phase('ph-solution', 'solution-design', 'Solution Design', 'TL', 'PO', 'solution-architect',
      ['desenhar-arquitetura', 'registrar-adr', 'avaliar-riscos'], ['ph-inception'], '03-solution-design.md',
      { guidance: 'Desenhe a solução, registre decisões e riscos.' }),
    engineering: phase('ph-engineering', 'engineering', 'Engineering', 'Dev', 'TL', 'implementation-planner',
      ['quebrar-tarefas', 'plano-de-implementacao'], ['ph-solution'], '04-engineering.md'),
    quality: phase('ph-quality', 'quality', 'Quality', 'QA', 'TL', 'qa-engineer',
      ['gerar-casos-de-teste', 'relatorio-de-qualidade', 'criterios-de-aceite'], ['ph-engineering'], '05-quality.md'),
    security: phase('ph-security', 'security-review', 'Security Review', 'TL', 'PO', 'threat-modeler',
      ['modelagem-de-ameacas', 'checklist-owasp'], ['ph-engineering'], '05b-security-review.md',
      { optional: true, guidance: 'Avalie ameaças e controles. Fase opcional: pode ser pulada com justificativa.' }),
    delivery: phase('ph-delivery', 'delivery', 'Delivery', 'Delivery', 'TL', 'release-coordinator',
      ['plano-de-deploy', 'plano-de-rollback'],
      withSecurity ? ['ph-quality', { phaseId: 'ph-security', required: false }] : ['ph-quality'], '06-delivery.md'),
    observability: phase('ph-observability', 'observability', 'Observability', 'SRE', 'TL', 'sre-observer',
      ['definir-slos', 'relatorio-de-observabilidade'], ['ph-delivery'], '07-observability.md'),
  };
  return [
    { id: 'st-discovery', name: 'Discovery', phases: [P.discovery] },
    { id: 'st-inception', name: 'Inception', phases: [P.inception] },
    { id: 'st-solution', name: 'Solution Design', phases: [P.solution] },
    { id: 'st-engineering', name: 'Engineering', phases: [P.engineering] },
    { id: 'st-quality', name: withSecurity ? 'Validação' : 'Quality', phases: withSecurity ? [P.quality, P.security] : [P.quality] },
    { id: 'st-delivery', name: 'Delivery', phases: [P.delivery] },
    { id: 'st-observability', name: 'Observability', phases: [P.observability] },
  ];
}

/** AI-DLC Padrão v3: da conversa com o PO até o pull request, com agentes que leem o código (RN-105..109). */
function padraoStagesV3() {
  const P = {
    discovery: phase('ph-discovery', 'discovery', 'Discovery', 'PO', 'TL', 'discovery-analyst',
      ['mapear-problema', 'analisar-contexto', 'entrevistar-stakeholders'], [], '01-discovery.md',
      { guidance: 'Converse com o PO para entender o problema. Registre regras (RN-n) e perguntas em aberto (Q-n).', conversation: true }),
    inception: phase('ph-inception', 'inception', 'Inception', 'PO', 'TL', 'requirements-writer',
      ['escrever-historias', 'criterios-de-aceite', 'priorizar-backlog'], ['ph-discovery'], '02-inception.md',
      { guidance: 'Histórias HU-nn e critérios CA-nn.m testáveis, com as RN do discovery.' }),
    solution: phase('ph-solution', 'solution-design', 'Solution Design', 'TL', 'PO', 'solution-architect',
      ['desenhar-arquitetura', 'registrar-adr', 'avaliar-riscos'], ['ph-inception'], '03-solution-design.md',
      { guidance: 'Desenhe a menor mudança sobre o código existente (leia o repositório). ADR, RNF e riscos com IDs.' }),
    planning: phase('ph-planning', 'planejamento', 'Plano de implementação', 'Dev', 'TL', 'implementation-planner',
      ['quebrar-tarefas', 'plano-de-implementacao'], ['ph-inception', 'ph-solution'], '04-plano-de-implementacao.md',
      { guidance: 'Tarefas T-nn com os arquivos reais que cada uma cria ou altera, na ordem segura.' }),
    implementation: phase('ph-implementation', 'implementacao', 'Implementação (PR)', 'Dev', 'TL', 'software-engineer',
      ['implementar-mudanca', 'escrever-testes', 'descrever-pr'], ['ph-inception', 'ph-solution', 'ph-planning'], '05-implementacao.md',
      { guidance: 'Implemente todas as T-nn com testes por CA. Ao aprovar, a extensão abre o PR no repositório da aplicação.', typeKey: 'pull-request', pullRequest: true }),
    quality: phase('ph-quality', 'quality', 'Quality', 'QA', 'TL', 'qa-engineer',
      ['gerar-casos-de-teste', 'criterios-de-aceite', 'relatorio-de-qualidade'], ['ph-inception', 'ph-implementation'], '06-quality.md',
      { guidance: 'Confira o PR contra cada CA; casos CT-nn e recomendação.' }),
    security: phase('ph-security', 'security-review', 'Security Review', 'TL', 'PO', 'threat-modeler',
      ['modelagem-de-ameacas', 'checklist-owasp'], ['ph-solution', 'ph-implementation'], '06b-security-review.md',
      { optional: true, guidance: 'Ameaças AM-nn e mitigações M-nn no código do PR. Fase opcional: pode ser pulada com justificativa.' }),
    delivery: phase('ph-delivery', 'delivery', 'Delivery', 'Delivery', 'TL', 'release-coordinator',
      ['plano-de-deploy', 'plano-de-rollback'], ['ph-implementation', 'ph-quality', { phaseId: 'ph-security', required: false }], '07-delivery.md',
      { guidance: 'Deploy a partir do merge do PR, go/no-go e rollback.' }),
    observability: phase('ph-observability', 'observability', 'Observability', 'SRE', 'TL', 'sre-observer',
      ['definir-slos', 'relatorio-de-observabilidade'], ['ph-solution', 'ph-delivery'], '08-observability.md',
      { guidance: 'SLO-nn ligados às RNF, alertas e painéis.' }),
  };
  return [
    { id: 'st-discovery', name: 'Discovery', phases: [P.discovery] },
    { id: 'st-inception', name: 'Inception', phases: [P.inception] },
    { id: 'st-solution', name: 'Solution Design', phases: [P.solution] },
    { id: 'st-planning', name: 'Planejamento', phases: [P.planning] },
    { id: 'st-engineering', name: 'Engineering', phases: [P.implementation] },
    { id: 'st-quality', name: 'Validação', phases: [P.quality, P.security] },
    { id: 'st-delivery', name: 'Delivery', phases: [P.delivery] },
    { id: 'st-observability', name: 'Observability', phases: [P.observability] },
  ];
}

/**
 * AI-DLC Padrão v4 (pipeline modular, 3.2): as fases só dizem quem executa e aprova, o agente e as skills.
 * O que cada fase consome e produz, os acessos, a aplicação do código, a pausa e o PR vêm das definições.
 */
function padraoStagesV4() {
  const M = (id, key, name, exec, appr, agentKey, skillKeys, fileName, opts) => phase(id, key, name, exec, appr, agentKey, skillKeys, [], fileName, Object.assign({ modular: true }, opts));
  const P = {
    discovery: M('ph-discovery', 'discovery', 'Discovery', 'PO', 'TL', 'discovery-analyst', ['mapear-problema', 'analisar-contexto', 'entrevistar-stakeholders'], '01-discovery.md',
      { guidance: 'Converse com o PO para entender o problema. Registre regras (RN-n) e perguntas em aberto (Q-n).', conversation: true }),
    inception: M('ph-inception', 'inception', 'Inception', 'PO', 'TL', 'requirements-writer', ['escrever-historias', 'criterios-de-aceite', 'priorizar-backlog'], '02-inception.md',
      { guidance: 'Histórias HU-nn e critérios CA-nn.m testáveis, com as RN do discovery.' }),
    solution: M('ph-solution', 'solution-design', 'Solution Design', 'TL', 'PO', 'solution-architect', ['desenhar-arquitetura', 'registrar-adr', 'avaliar-riscos'], '03-solution-design.md',
      { guidance: 'Desenhe a menor mudança sobre o código existente. ADR, RNF e riscos com IDs.' }),
    planning: M('ph-planning', 'planejamento', 'Plano de implementação', 'Dev', 'TL', 'implementation-planner', ['quebrar-tarefas', 'plano-de-implementacao'], '04-plano-de-implementacao.md',
      { guidance: 'Tarefas T-nn com os arquivos reais que cada uma cria ou altera, na ordem segura.' }),
    implementation: M('ph-implementation', 'implementacao', 'Implementação', 'Dev', 'TL', 'software-engineer', ['implementar-mudanca', 'escrever-testes', 'validar-build', 'descrever-pr'], '05-implementacao.md',
      { guidance: 'Implemente todas as T-nn com testes por CA.' }),
    quality: M('ph-quality', 'quality', 'Quality', 'QA', 'TL', 'qa-engineer', ['gerar-casos-de-teste', 'criterios-de-aceite', 'relatorio-de-qualidade'], '06-quality.md',
      { guidance: 'Confira o PR contra cada CA; casos CT-nn e recomendação.' }),
    security: M('ph-security', 'security-review', 'Security Review', 'TL', 'PO', 'threat-modeler', ['modelagem-de-ameacas', 'checklist-owasp'], '06b-security-review.md',
      { optional: true, guidance: 'Ameaças AM-nn e mitigações M-nn no código do PR. Fase opcional.' }),
    delivery: M('ph-delivery', 'delivery', 'Delivery', 'Delivery', 'TL', 'release-coordinator', ['plano-de-deploy', 'plano-de-rollback'], '07-delivery.md',
      { guidance: 'Deploy a partir do merge do PR, go/no-go e rollback.' }),
    observability: M('ph-observability', 'observability', 'Observability', 'SRE', 'TL', 'sre-observer', ['definir-slos', 'relatorio-de-observabilidade'], '08-observability.md',
      { guidance: 'SLO-nn ligados às RNF, alertas e painéis.' }),
  };
  return [
    { id: 'st-discovery', name: 'Discovery', phases: [P.discovery] },
    { id: 'st-inception', name: 'Inception', phases: [P.inception] },
    { id: 'st-solution', name: 'Solution Design', phases: [P.solution] },
    { id: 'st-planning', name: 'Planejamento', phases: [P.planning] },
    { id: 'st-engineering', name: 'Engineering', phases: [P.implementation] },
    { id: 'st-quality', name: 'Validação', phases: [P.quality, P.security] },
    { id: 'st-delivery', name: 'Delivery', phases: [P.delivery] },
    { id: 'st-observability', name: 'Observability', phases: [P.observability] },
  ];
}

/**
 * AI-DLC MVP 1 (0.9.1): a pipe padrão do MVP 1 com os módulos novos. Fases modulares, uma por estágio:
 * o que cada uma consome, produz, aplica, roda e quando abre/atualiza o PR vem dos agentes e skills.
 */
function mvp1Stages(version) {
  const v2 = (version || 2) >= 2; // v2: architecture.md como contexto; a Implementation implementa tudo o que o plano mapeou
  const M = (id, key, name, exec, appr, agentKey, skillKeys, fileName, opts) => phase(id, key, name, exec, appr, agentKey, skillKeys, [], fileName, Object.assign({ modular: true }, opts));
  const P = [
    ['st-discovery', 'Discovery', M('ph-discovery', 'discovery', 'Discovery', 'PO', 'TL', 'discovery-analyst',
      ['mapear-problema', 'analisar-contexto', 'entrevistar-po'], '01-discovery.md',
      { guidance: 'Converse com o PO: mapeie o problema, analise o contexto e registre a entrevista (RN-n, Q-n).', conversation: true })],
    ['st-inception', 'Inception', M('ph-inception', 'inception', 'Inception', 'PO', 'TL', 'requirements-writer',
      ['quebrar-historias', 'escrever-historias', 'criterios-de-aceite'], '02-inception.md',
      { guidance: 'Quebre em fatias, escreva as histórias HU-nn e os critérios CA-nn.m.' })],
    ['st-solution', 'Solution Design', M('ph-solution', 'solution-design', 'Solution Design', 'TL', 'PO', 'solution-architect',
      ['architecture-md', 'desenhar-arquitetura', 'registrar-adr', 'avaliar-riscos'], '03-solution-design.md',
      { guidance: v2
        ? 'Primeiro o architecture.md: se existe, é o contexto da aplicação e não se mapeia o código; se não existe, mapeie a aplicação. Depois desenhe a arquitetura, registre ADRs e avalie riscos técnicos.'
        : 'Leia ou crie o architecture.md, desenhe a arquitetura, registre ADRs e avalie riscos técnicos.' })],
    ['st-planning', 'Implementation Plan', M('ph-planning', 'planejamento', 'Implementation Plan', 'Dev', 'TL', 'implementation-planner',
      ['plano-passo-a-passo', 'quebrar-tarefas', 'indicar-o-que-e-onde'], '04-implementation-plan.md',
      { guidance: v2
        ? 'Mapeie todas as mudanças: plano passo a passo, tarefas T-nn e exatamente o que fazer e onde (arquivo, símbolo, mudança). Use o architecture.md como contexto, sem varrer o repositório.'
        : 'Plano passo a passo, tarefas T-nn e exatamente o que fazer e onde.' })],
    ['st-implementation', 'Implementation', M('ph-implementation', 'implementacao', 'Implementation', 'Dev', 'TL', 'software-engineer',
      ['implementar-mudanca', 'atualizar-libs-vulneraveis', 'aplicar-lib-observabilidade', 'escrever-testes', 'executar-testes', 'buildar-aplicacao', 'subir-aplicacao-local', 'descrever-pr'], '05-implementation.md',
      { guidance: v2
        ? 'Implemente TODAS as mudanças mapeadas no Implementation Plan (cada T-nn e cada linha de "O que fazer e onde"), atualize libs vulneráveis, aplique a observabilidade, escreva e rode os testes, builde e suba localmente. Ao aprovar, abre o PR.'
        : 'Implemente, atualize libs vulneráveis, aplique a observabilidade, escreva e rode os testes, builde e suba localmente. Ao aprovar, abre o PR.' })],
    ['st-tests', 'Automatized tests', M('ph-tests', 'testes-automatizados', 'Automatized tests', 'QA', 'TL', 'test-automation-engineer',
      ['ler-regras-de-negocio', 'planejar-testes-automatizados', 'implementar-testes-automatizados', 'executar-testes-automatizados'], '06-automatized-tests.md',
      { guidance: 'Testes automatizados a partir das regras de negócio, na branch da demanda. Ao aprovar, entram no mesmo PR.' })],
    ['st-documentation', 'Documentation', M('ph-documentation', 'documentacao', 'Documentation', 'Dev', 'TL', 'documentation-writer',
      ['atualizar-tech-docs', 'atualizar-vault'], '07-documentation.md',
      { guidance: v2
        ? 'Tech Docs e o architecture.md (cria se não existe, atualiza se a estrutura mudou) no mesmo PR, e páginas para o Vault da Tribo.'
        : 'Tech Docs no mesmo PR e páginas para o Vault da Tribo.' })],
    ['st-delivery', 'Delivery', M('ph-delivery', 'delivery', 'Delivery', 'Delivery', 'TL', 'change-manager',
      ['criar-chg-servicenow'], '08-delivery.md',
      { guidance: 'CHG pré-preenchida para abrir no ServiceNow.' })],
    ['st-observability', 'Observability', M('ph-observability', 'observability', 'Observability', 'SRE', 'TL', 'observability-engineer',
      ['criar-dashboard-dynatrace'], '09-observability.md',
      { guidance: 'Dashboard do Dynatrace da mudança, em JSON para importar.' })],
  ];
  return P.map(([id, name, ph]) => ({ id, name, phases: [ph] }));
}

const MVP1_WORKFLOW_ID = 'wf-mvp1';
const MVP1_VERSIONS = {
  1: { publishedAt: '2026-12-15T18:00:00.000Z', changelog: 'Versão inicial: 9 fases com os agentes e skills do MVP 1 (testes automatizados, Tech Docs e Vault, CHG no ServiceNow, dashboard Dynatrace).' },
  2: { publishedAt: '2026-12-15T21:00:00.000Z', changelog: 'architecture.md lido antes de mapear a aplicação: se existe, é o contexto e o código não é varrido; a Documentation cria ou atualiza o arquivo. A Implementation implementa todas as mudanças mapeadas no Implementation Plan.' },
};
const mvp1Version = (n) => ({ number: n, publishedAt: MVP1_VERSIONS[n].publishedAt, changelog: MVP1_VERSIONS[n].changelog, publishedBy: SEED_PUBLISHER, stages: mvp1Stages(n) });
function mvp1Workflow() {
  return {
    id: MVP1_WORKFLOW_ID, key: 'ai-dlc-mvp-1', name: 'AI-DLC MVP 1',
    description: 'Pipe padrão do MVP 1: do Discovery com o PO ao dashboard de observabilidade, com testes automatizados, documentação e CHG.',
    versions: [
      mvp1Version(1),
      mvp1Version(2),
    ],
    draft: null, archived: false,
  };
}

/** Workflows de exemplo que faltam (versões novas da extensão). Não mexe nos que existem. Devolve true se mudou. */
function ensureBuiltinWorkflows(workflows) {
  if (!Array.isArray(workflows)) return false;
  const w = workflows.find((x) => x.id === MVP1_WORKFLOW_ID || x.key === 'ai-dlc-mvp-1');
  if (!w) { workflows.push(mvp1Workflow()); return true; }
  // Versões novas do exemplo só entram enquanto a squad não publicou a própria versão por cima.
  let changed = false;
  for (const n of Object.keys(MVP1_VERSIONS).map(Number).sort((a, b) => a - b)) {
    if (w.versions.some((v) => v.number === n)) continue;
    const last = w.versions[w.versions.length - 1];
    if (!last || last.number !== n - 1 || !last.publishedBy || last.publishedBy.memberId !== 'seed') break;
    w.versions.push(mvp1Version(n));
    changed = true;
  }
  return changed;
}

function hotfixStages() {
  return [
    { id: 'st-hf-triage', name: 'Triagem', phases: [phase('ph-hf-triage', 'triagem', 'Triagem', 'TL', 'PO', 'solution-architect', ['avaliar-riscos'], [], '01-triagem.md')] },
    { id: 'st-hf-fix', name: 'Correção', phases: [phase('ph-hf-fix', 'correcao', 'Correção', 'Dev', 'TL', 'implementation-planner', ['quebrar-tarefas'], ['ph-hf-triage'], '02-correcao.md')] },
    { id: 'st-hf-validation', name: 'Validação', phases: [phase('ph-hf-validation', 'validacao', 'Validação', 'QA', 'TL', 'qa-engineer', ['gerar-casos-de-teste'], ['ph-hf-fix'], '03-validacao.md')] },
    { id: 'st-hf-deploy', name: 'Deploy', phases: [phase('ph-hf-deploy', 'deploy', 'Deploy', 'Delivery', 'TL', 'release-coordinator', ['plano-de-deploy', 'plano-de-rollback'], ['ph-hf-validation'], '04-deploy.md')] },
  ];
}

const SEED_PUBLISHER = { memberId: 'seed', name: 'Fixture da PoC' };
const EXAMPLE_CHANGELOG = 'Pipeline modular: o que cada fase consome, produz, acessa e faz (aplicar no repositório, pausar, abrir o PR) vem das definições dos agentes e skills.';

/** Agentes e skills de exemplo que faltam no catálogo (versões novas da extensão). Devolve true se mudou. */
function ensureBuiltinItems(catalog) {
  const fresh = buildCatalog();
  let changed = false;
  for (const kind of ['agents', 'skills']) {
    if (!Array.isArray(catalog[kind])) { catalog[kind] = []; changed = true; }
    for (const item of fresh[kind]) {
      if (item.origin !== 'builtin' || catalog[kind].some((x) => x.id === item.id || x.key === item.key)) continue;
      catalog[kind].push(item);
      changed = true;
    }
  }
  return changed;
}

function buildWorkflows() {
  return [
    {
      id: 'wf-padrao', key: 'ai-dlc-padrao', name: 'AI-DLC Padrão',
      description: 'Processo completo do AI-DLC, da descoberta à observabilidade.',
      versions: [
        { number: 1, publishedAt: '2026-11-01T12:00:00.000Z', changelog: 'Versão inicial: 7 fases lineares.', publishedBy: SEED_PUBLISHER, stages: padraoStages(false) },
        { number: 2, publishedAt: '2026-12-01T12:00:00.000Z', changelog: 'Estágio Validação com Quality e Security Review (opcional) em paralelo.', publishedBy: SEED_PUBLISHER, stages: padraoStages(true) },
        { number: 3, publishedAt: '2026-12-14T12:00:00.000Z', changelog: 'Pipeline até o PR: Planejamento com arquivos reais, Implementação que abre o PR ao aprovar, Quality e Security sobre o código do PR.', publishedBy: SEED_PUBLISHER, stages: padraoStagesV3() },
        { number: 4, publishedAt: '2026-12-15T12:00:00.000Z', changelog: EXAMPLE_CHANGELOG, publishedBy: SEED_PUBLISHER, stages: padraoStagesV4() },
      ],
      draft: null, archived: false,
    },
    mvp1Workflow(),
    {
      id: 'wf-hotfix', key: 'hotfix', name: 'Hotfix',
      description: 'Processo curto e linear para correções urgentes.',
      versions: [
        { number: 1, publishedAt: '2026-11-15T12:00:00.000Z', changelog: 'Versão inicial.', publishedBy: SEED_PUBLISHER, stages: hotfixStages() },
      ],
      draft: null, archived: false,
    },
  ];
}

function seedArtifact(demand, phaseDef, workflowVersion, agentName, skillNames, state, n) {
  return {
    id: `art-${demand}-${phaseDef.key}-${n}`, version: n, fileName: phaseDef.artifact.fileName,
    content: `# ${phaseDef.name} · ${demand}\n\n> Artefato de exemplo da fixture (simulado).\n`,
    createdAt: SEED_AT, state,
    provenance: { workflowVersion, phaseKey: phaseDef.key, agent: agentName, skills: skillNames, simulated: true },
    ...(state === 'approved' ? { decision: { by: 'Fixture da PoC', at: SEED_AT, note: '' } } : {}),
  };
}

function buildDemands(catalog, workflows) {
  const name = (id) => (catalog.agents.find((a) => a.id === id) || catalog.skills.find((x) => x.id === id) || { name: id }).name;
  const mk = (key, title, wfId, version, statusByPhase, currentStageId) => {
    const v = workflows.find((w) => w.id === wfId).versions.find((x) => x.number === version);
    const phases = [];
    v.stages.forEach((st) => st.phases.forEach((p) => {
      const status = statusByPhase[p.id] || 'locked';
      const inst = { phaseId: p.id, status, artifacts: [] };
      if (status === 'approved' || status === 'review') {
        inst.artifacts.push(seedArtifact(key, p, version, name(p.agent.id), p.skills.map((sk) => name(sk.id)),
          null, 1));
        inst.artifacts[0].state = status === 'approved' ? 'approved' : 'draft';
        if (status === 'approved') inst.artifacts[0].decision = { by: 'Fixture da PoC', at: SEED_AT, note: '' };
        inst.run = {
          startedAt: SEED_AT, finishedAt: '2026-12-01T12:00:09.000Z', progress: 100,
          steps: [{ kind: 'agent', refId: p.agent.id, name: name(p.agent.id), version: p.agent.version, status: 'done', progress: 100 }]
            .concat(p.skills.map((sk) => ({ kind: 'skill', refId: sk.id, name: name(sk.id), version: sk.version, status: 'done', progress: 100 }))),
        };
      }
      phases.push(inst);
    }));
    return {
      id: `dm-${key.toLowerCase()}`, key, title, createdAt: SEED_AT,
      workflow: { id: wfId, version }, phases, currentStageId, status: 'active',
    };
  };
  return [
    mk('PIX-200', 'Limite noturno configurável', 'wf-padrao', 2, {
      'ph-discovery': 'approved', 'ph-inception': 'approved', 'ph-solution': 'approved', 'ph-engineering': 'approved',
      'ph-quality': 'review', 'ph-security': 'ready',
    }, 'st-quality'),
    mk('PIX-123', 'Pix por aproximação no app', 'wf-padrao', 1, {
      'ph-discovery': 'approved', 'ph-inception': 'approved', 'ph-solution': 'ready',
    }, 'st-solution'),
  ];
}

function emptyWorkspace() {
  return {
    name: '', repo: '', harness: '', okf: '', branch: 'main', channel: '', teamsSimulation: true,
    defaultWorkflowId: null, roles: ROLES.map((r) => ({ ...r })), members: [],
    currentMemberId: null, setupStep: 1, setupCompletedAt: null,
  };
}

/** Squad fictícia "Squad Pix" para o botão "Preencher com squad de exemplo" (RN-67). */
function exampleSquad() {
  const m = (id, name, role, git) => ({ id, name, roleId: R(role), git, email: `${git}@exemplo.test` });
  return {
    name: 'Squad Pix', repo: 'banco-ficticio/pix-artefatos', harness: 'banco-ficticio/harness-catalogo',
    okf: 'banco-ficticio/okf-pix', branch: 'main', channel: 'Squad Pix · Entregas', teamsSimulation: true,
    defaultWorkflowId: 'wf-mvp1',
    members: [
      m('mb-ana', 'Ana Lima', 'PO', 'ana-lima'),
      m('mb-bruno', 'Bruno Demo', 'TL', 'bruno-demo'),
      m('mb-carla', 'Carla Souza', 'Dev', 'carla-souza'),
      m('mb-diego', 'Diego Reis', 'QA', 'diego-reis'),
      m('mb-elisa', 'Elisa Prado', 'Delivery', 'elisa-prado'),
      m('mb-fabio', 'Fábio Nunes', 'SRE', 'fabio-nunes'),
    ],
    currentMemberId: 'mb-bruno',
  };
}

function buildFixture() {
  const catalog = buildCatalog();
  require('./artifacts').ensureArtifactTypes(catalog);
  const workflows = buildWorkflows();
  return {
    schemaVersion: 2,
    workspace: emptyWorkspace(),
    catalog,
    workflows,
    demands: buildDemands(catalog, workflows),
    events: [],
    locks: [],
  };
}

module.exports = { seedDefinitions, DEFINITIONS_FORMAT, ensureBuiltinItems, ensureBuiltinWorkflows, mvp1Stages, MVP1_WORKFLOW_ID, padraoStagesV3, padraoStagesV4, EXAMPLE_CHANGELOG, buildFixture, exampleSquad, emptyWorkspace, MARKETPLACE, TEMPLATE, ROLES, DISCOVERY_QUESTIONS };
