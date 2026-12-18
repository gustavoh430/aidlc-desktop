'use strict';
// Tipos de artefato (2.9): a estrutura do que uma fase produz. Um tipo tem seções ordenadas (título, obrigatória,
// orientação). A fase aponta para um tipo; cada skill declara as seções que produz; depois do pipeline,
// as seções obrigatórias são validadas. Funções puras, sem vscode.
const { ActionError, uid, KEY_RE, s, len, throwIf, bumpPatch, addEvent } = require('./util');

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const sec = (title, required, guidance) => ({ key: norm(title), title, required: !!required, guidance: guidance || '' });
/** Seção que só entra no artefato quando a skill que a escreve está na fase (o layout do agente não a inclui). */
const skillSec = (title, guidance) => Object.assign(sec(title, false, guidance), { bySkill: true });

/** Tipos de exemplo (somente leitura; "Duplicar como local" para adaptar). As orientações trazem a convenção de IDs. */
const BUILTIN = [
  { key: 'discovery', name: 'Discovery', description: 'Entendimento do problema e história inicial, a partir da conversa com o PO.', sections: [
    sec('Problema', true, 'Quem sofre, o que acontece hoje, por que importa e o custo de não resolver.'),
    sec('Contexto', true, 'Sistemas, dados (marque dados pessoais), restrições regulatórias, técnicas e de prazo.'),
    sec('Stakeholders', false, 'Grupos impactados e o interesse de cada um.'),
    skillSec('Entrevista com o PO', 'Pergunta, resposta do PO (palavras dele quando decisivas) e o que ficou em aberto (Q-n).'),
    sec('História de usuário', true, 'História inicial "Como <persona>, quero <ação>, para <benefício>" (sem ID: a Inception numera).'),
    sec('Critérios de aceite', true, 'Preliminares, em Dado/Quando/Então, com valores concretos.'),
    sec('Regras de negócio', false, 'RN-1, RN-2…: uma regra verificável por item, com o valor exato.'),
    sec('Fora de escopo', true, 'O que explicitamente não entra.'),
    sec('Riscos e perguntas em aberto', true, 'Q-1, Q-2…: o que bloqueia as próximas fases e quem responde.'),
  ] },
  { key: 'historias', name: 'Histórias e critérios', description: 'Histórias de usuário testáveis com critérios de aceite numerados.', sections: [
    skillSec('Mapa de histórias', 'Épicos e etapas da jornada, cada um quebrado em fatias verticais pequenas (HU-nn), com o padrão de quebra usado.'),
    sec('Histórias de usuário', true, 'HU-01, HU-02…: Como/quero/para, uma intenção por história, com a origem (RN ou conversa).'),
    sec('Critérios de aceite', true, 'CA-<HU>.<n> (ex.: CA-01.2) em Dado/Quando/Então: caminho feliz, erro e limite; cite as RN.'),
    sec('Regras de negócio', true, 'RN-n com a mesma numeração do Discovery; novas continuam a numeração.'),
    sec('Priorização', false, 'HU em ordem de valor e risco, com justificativa; marque o mínimo da primeira entrega.'),
    sec('Perguntas em aberto', false, 'Q-n que continuam abertas.'),
  ] },
  { key: 'solution-design', name: 'Solution Design', description: 'Desenho da solução sobre o código existente, decisões e riscos técnicos.', sections: [
    sec('Visão geral', true, 'Resumo da solução em poucas linhas, citando as HU atendidas.'),
    skillSec('architecture.md', 'Contexto da aplicação: o que o architecture.md diz e importa para a demanda (sem mapear o código), ou, se ele não existe, o mapa da aplicação. Sem bloco de arquivo: a Documentation cria ou atualiza o arquivo.'),
    sec('Arquitetura', true, 'Componentes reais (módulos, classes, endpoints), responsabilidades e fluxo principal (Mermaid).'),
    sec('Integrações', false, 'Origem, destino, protocolo, dados e autenticação.'),
    sec('Aplicações impactadas', false, 'Tabela | Repositório | O que muda |, um repositório por linha, como `owner/repo` (ou a URL de clone); inclua o repositório aberto quando ele muda. Contratos entre as aplicações (API, eventos, versão) e a ordem de deploy.'),
    sec('Decisões (ADR)', true, 'ADR-01…: contexto, decisão, alternativas e consequências; cite HU/CA/RN.'),
    sec('Requisitos não funcionais', true, 'RNF-01…: meta mensurável (latência, disponibilidade, segurança, dados pessoais).'),
    sec('Riscos', true, 'R-01…: risco, impacto, probabilidade, mitigação e papel responsável.'),
  ] },
  { key: 'plano-de-implementacao', name: 'Plano de implementação', description: 'Tarefas pequenas, com os arquivos reais que cada uma toca.', sections: [
    sec('Tarefas', true, 'T-01…: objetivo, HU/CA, ADR, arquivos (caminhos reais), pronto quando, depende de, estimativa P/M/G.'),
    sec('Sequência e paralelismo', true, 'Ondas na ordem segura; o que pode ir em paralelo (cite as T-nn).'),
    sec('Pontos de atenção', false, 'Migrações, compatibilidade de API, feature flags, configuração, segurança.'),
    skillSec('Passo a passo', 'Passos numerados na ordem de execução: o que fazer, comando quando houver e como verificar antes do próximo.'),
    skillSec('O que fazer e onde', 'Tabela T-nn | arquivo (caminho real) | símbolo (classe, método, endpoint) | mudança exata.'),
  ] },
  { key: 'pull-request', name: 'Pull request (mudança de código)', description: 'A mudança de código pronta para virar PR: descrição, rastreabilidade, arquivos completos e testes. Ao aprovar, a extensão aplica os arquivos numa branch e abre o PR.', sections: [
    sec('Descrição do PR', true, 'Primeira linha "Título: …"; depois o quê, por quê (HU/RN) e o impacto, em até 8 linhas. Vira o corpo do PR.'),
    sec('Rastreabilidade', true, 'Tabela T-nn | HU/CA | arquivos de produção | testes que provam.'),
    sec('Código de produção', true, 'Um bloco por arquivo: ### `caminho` (criar|alterar|remover) e o conteúdo COMPLETO num bloco de código.'),
    sec('Testes automatizados', true, 'Mesmo formato; no framework do projeto; ao menos um teste por CA, com o ID no nome.'),
    sec('Como validar', true, 'Comandos de build e testes do projeto e roteiro manual por CA.'),
    skillSec('Dependências vulneráveis', 'Tabela biblioteca | versão atual | versão corrigida | vulnerabilidade (CVE/GHSA) | risco da troca; arquivos alterados no formato de bloco.'),
    skillSec('Observabilidade aplicada', 'Biblioteca de observabilidade, o que foi instrumentado (logs, métricas, traces) e onde; arquivos no formato de bloco.'),
    sec('Resultado do build e testes', false, 'Comando rodado, passou/falhou, quantos testes e as falhas com a causa provável.'),
    skillSec('Resultado dos testes', 'Comando de testes rodado, passou/falhou, quantos testes e as falhas com a causa provável.'),
    skillSec('Resultado do build', 'Comando de build rodado, passou/falhou, artefato gerado e erros com a causa provável.'),
    skillSec('Aplicação local', 'Comando usado para subir, status, URL/porta e como conferir (health check, endpoint de teste).'),
    sec('Riscos e pontos de revisão', false, 'O que o revisor deve olhar, suposições e tarefas que ficaram de fora.'),
  ] },
  { key: 'plano-de-testes', name: 'Plano de testes', description: 'Avaliação do PR contra os critérios e casos de teste.', sections: [
    sec('Casos de teste', true, 'CT-01…: CA coberto, nível, pré-condição, passos, dados, resultado esperado e teste automatizado do PR (ou "falta").'),
    sec('Cobertura dos critérios', true, 'Cada CA-nn.m e os CT/testes que o cobrem; marque os descobertos.'),
    sec('Riscos de qualidade', false, 'O que não está testado, regressões prováveis, dados de teste.'),
    sec('Recomendação', true, 'Seguir, seguir com ressalvas ou não seguir, com motivo (cite CA e CT).'),
  ] },
  { key: 'modelo-de-ameacas', name: 'Modelo de ameaças', description: 'Ameaças da mudança por componente e mitigações.', sections: [
    sec('Ativos e fronteiras de confiança', true, 'Dados sensíveis e fronteiras tocadas pela mudança.'),
    sec('Ameaças (STRIDE)', true, 'AM-01…: componente/arquivo, ameaça, categoria, impacto, probabilidade.'),
    sec('Checklist OWASP', false, 'Status por item do Top 10, com evidência no código.'),
    sec('Mitigações', true, 'M-01…: ameaça, ação, onde, prioridade e se já está no PR.'),
  ] },
  { key: 'plano-de-entrega', name: 'Plano de entrega', description: 'Deploy a partir do merge do PR, go/no-go e rollback.', sections: [
    sec('Passos de deploy', true, 'Numerados a partir do merge do PR, com papel responsável e verificação.'),
    sec('Go/no-go', true, 'Critérios objetivos ligados à recomendação do QA, mitigações M-nn e ao PR.'),
    sec('Rollback', true, 'Gatilhos, passos (revert do PR, flag, migração reversa), tempo estimado e validação.'),
    sec('Verificações pós-deploy', true, 'Ligadas aos CA e RNF.'),
    sec('Comunicação', false, 'Quem avisar, quando e por onde.'),
  ] },
  { key: 'observabilidade', name: 'Observabilidade', description: 'SLOs, alertas e painéis da mudança.', sections: [
    sec('SLIs e SLOs', true, 'SLO-01…: SLI, meta numérica, janela e a RNF atendida.'),
    sec('Alertas', true, 'Condição exata (métrica, limiar, janela), severidade e papel acionado.'),
    sec('Painéis', false, 'Métricas, logs e traces; o que o código ainda não emite.'),
    sec('Riscos operacionais', false, 'Risco e o primeiro passo de resposta.'),
  ] },
  { key: 'testes-automatizados', name: 'Testes automatizados', description: 'Testes automatizados a partir das regras de negócio, aplicados na branch da demanda e executados.', sections: [
    sec('Regras de negócio cobertas', true, 'RN-n e CA-nn.m que os testes vão provar, com o valor exato e onde a regra está no código (arquivo, método).'),
    sec('Plano de testes automatizados', true, 'TA-01…: regra/CA, nível (unitário, integração, contrato, ponta a ponta), cenário, dados e resultado esperado.'),
    sec('Testes implementados', true, 'Um bloco por arquivo: ### `caminho` (criar|alterar) e o conteúdo COMPLETO, no framework do projeto; TA-nn no nome do teste.'),
    sec('Resultado da execução', false, 'Comando rodado, passou/falhou, quantos testes e as falhas com a causa provável.'),
    sec('Descrição do PR', false, 'Primeira linha "Título: …"; o que os testes cobrem. Vale só se o PR da demanda ainda não existir.'),
  ] },
  { key: 'documentacao', name: 'Documentação', description: 'Tech Docs no repositório da aplicação e páginas para o Vault da Tribo.', sections: [
    sec('Tech Docs', true, 'Arquivos de documentação do repositório (docs/, mkdocs.yml, README e o architecture.md, criado ou atualizado) no formato de bloco de arquivo, completos.'),
    sec('Páginas do Vault', true, 'Uma página por assunto com caminho sugerido no Vault da Tribo e o conteúdo em Markdown (não é bloco de arquivo).'),
    sec('Descrição do PR', false, 'Primeira linha "Título: …"; o que a documentação muda. Vale só se o PR da demanda ainda não existir.'),
  ] },
  { key: 'chg', name: 'CHG (ServiceNow)', description: 'Requisição de mudança pré-preenchida para abrir no ServiceNow.', sections: [
    sec('Dados da CHG', true, 'Tabela campo | valor: tipo, categoria, item de configuração (CI), serviço, grupo responsável, janela, risco e impacto.'),
    sec('Justificativa e impacto', true, 'Por que a mudança (HU/RN), o que muda para o usuário e o que acontece se não for feita.'),
    sec('Plano de implantação', true, 'Passos numerados a partir do merge do PR, com responsável e verificação.'),
    sec('Plano de rollback', true, 'Gatilhos, passos, tempo estimado e como validar a volta.'),
    sec('Testes e evidências', true, 'Links do PR, resultado dos testes automatizados e do build, aprovações das fases.'),
    sec('Payload para o ServiceNow', true, 'JSON (bloco ```json) com os campos da tabela change_request, pronto para colar ou importar.'),
  ] },
  { key: 'dashboard-observabilidade', name: 'Dashboard de observabilidade (Dynatrace)', description: 'Dashboard da mudança em JSON para importar no Dynatrace.', sections: [
    sec('Métricas e consultas', true, 'Tabela tile | métrica ou consulta (seletor de métrica/DQL) | filtro de serviço | SLO/RNF que acompanha.'),
    sec('JSON do dashboard', true, 'O JSON completo do dashboard num bloco ```json, válido, pronto para importar.'),
    sec('Como importar', true, 'Passo a passo para importar no Dynatrace e o que ajustar (management zone, nome do serviço).'),
  ] },
].map((t) => Object.assign({ id: `at-${t.key}`, version: '1.1.0', origin: 'builtin', status: 'active', format: 'markdown' }, t));

/** Seções que as skills de exemplo produzem: "tipo/seção". */
const SKILL_SECTIONS = {
  'mapear-problema': ['discovery/problema'],
  'entrevistar-stakeholders': ['discovery/stakeholders'],
  'analisar-contexto': ['discovery/contexto'],
  'escrever-historias': ['historias/historias-de-usuario', 'discovery/historia-de-usuario'],
  'criterios-de-aceite': ['historias/criterios-de-aceite', 'discovery/criterios-de-aceite', 'plano-de-testes/cobertura-dos-criterios'],
  'priorizar-backlog': ['historias/priorizacao'],
  'desenhar-arquitetura': ['solution-design/arquitetura', 'solution-design/integracoes', 'solution-design/aplicacoes-impactadas'],
  'registrar-adr': ['solution-design/decisoes-adr'],
  'avaliar-riscos': ['solution-design/riscos'],
  'quebrar-tarefas': ['plano-de-implementacao/tarefas'],
  'plano-de-implementacao': ['plano-de-implementacao/sequencia-e-paralelismo', 'plano-de-implementacao/pontos-de-atencao'],
  'implementar-mudanca': ['pull-request/codigo-de-producao', 'pull-request/rastreabilidade'],
  'escrever-testes': ['pull-request/testes-automatizados'],
  'validar-build': ['pull-request/resultado-do-build-e-testes'],
  'descrever-pr': ['pull-request/descricao-do-pr', 'pull-request/como-validar', 'pull-request/riscos-e-pontos-de-revisao'],
  'gerar-casos-de-teste': ['plano-de-testes/casos-de-teste'],
  'relatorio-de-qualidade': ['plano-de-testes/riscos-de-qualidade', 'plano-de-testes/recomendacao'],
  'plano-de-deploy': ['plano-de-entrega/passos-de-deploy', 'plano-de-entrega/go-no-go', 'plano-de-entrega/verificacoes-pos-deploy'],
  'plano-de-rollback': ['plano-de-entrega/rollback'],
  'definir-slos': ['observabilidade/slis-e-slos'],
  'relatorio-de-observabilidade': ['observabilidade/alertas', 'observabilidade/paineis'],
  'modelagem-de-ameacas': ['modelo-de-ameacas/ameacas-stride', 'modelo-de-ameacas/mitigacoes', 'modelo-de-ameacas/ativos-e-fronteiras-de-confianca'],
  'checklist-owasp': ['modelo-de-ameacas/checklist-owasp'],
  // pipe padrão do MVP 1: novos módulos (agentes e skills); o workflow publicado não muda
  'entrevistar-po': ['discovery/entrevista-com-o-po', 'discovery/riscos-e-perguntas-em-aberto'],
  'quebrar-historias': ['historias/mapa-de-historias'],
  'architecture-md': ['solution-design/architecture-md'],
  'plano-passo-a-passo': ['plano-de-implementacao/passo-a-passo'],
  'indicar-o-que-e-onde': ['plano-de-implementacao/o-que-fazer-e-onde'],
  'atualizar-libs-vulneraveis': ['pull-request/dependencias-vulneraveis'],
  'aplicar-lib-observabilidade': ['pull-request/observabilidade-aplicada'],
  'executar-testes': ['pull-request/resultado-dos-testes'],
  'buildar-aplicacao': ['pull-request/resultado-do-build'],
  'subir-aplicacao-local': ['pull-request/aplicacao-local'],
  'ler-regras-de-negocio': ['testes-automatizados/regras-de-negocio-cobertas'],
  'planejar-testes-automatizados': ['testes-automatizados/plano-de-testes-automatizados'],
  'implementar-testes-automatizados': ['testes-automatizados/testes-implementados', 'testes-automatizados/descricao-do-pr'],
  'executar-testes-automatizados': ['testes-automatizados/resultado-da-execucao'],
  'atualizar-tech-docs': ['documentacao/tech-docs', 'documentacao/descricao-do-pr'],
  'atualizar-vault': ['documentacao/paginas-do-vault'],
  'criar-chg-servicenow': ['chg/dados-da-chg', 'chg/justificativa-e-impacto', 'chg/plano-de-implantacao', 'chg/plano-de-rollback', 'chg/testes-e-evidencias', 'chg/payload-para-o-servicenow'],
  'criar-dashboard-dynatrace': ['dashboard-observabilidade/metricas-e-consultas', 'dashboard-observabilidade/json-do-dashboard', 'dashboard-observabilidade/como-importar'],
};

/** Fases sem tipo escolhido usam o tipo de exemplo pela chave da fase ("automático"). */
const PHASE_TYPE = {
  discovery: 'discovery', inception: 'historias', 'solution-design': 'solution-design', engineering: 'plano-de-implementacao',
  planejamento: 'plano-de-implementacao', implementacao: 'pull-request',
  quality: 'plano-de-testes', 'security-review': 'modelo-de-ameacas', delivery: 'plano-de-entrega', observability: 'observabilidade',
  correcao: 'plano-de-implementacao', validacao: 'plano-de-testes', deploy: 'plano-de-entrega',
  'testes-automatizados': 'testes-automatizados', documentacao: 'documentacao', documentation: 'documentacao',
};

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Garante a lista de tipos no catálogo; os de exemplo sempre na versão do código. Devolve true se mudou. */
function ensureArtifactTypes(catalog) {
  const before = JSON.stringify(catalog.artifactTypes || null);
  const local = (Array.isArray(catalog.artifactTypes) ? catalog.artifactTypes : []).filter((t) => t && t.origin !== 'builtin');
  catalog.artifactTypes = BUILTIN.map(clone).concat(local);
  return JSON.stringify(catalog.artifactTypes) !== before;
}

/** Tipo efetivo da fase: escolhido ("typeKey"), nenhum ("-") ou automático pela chave da fase. */
function typeForPhase(catalog, def) {
  const k = def && def.artifact ? def.artifact.typeKey : undefined;
  if (k === '-') return null;
  const key = k || PHASE_TYPE[def && def.key];
  const list = (catalog && catalog.artifactTypes) || BUILTIN;
  return (key && list.find((t) => t.key === key)) || null;
}

/** Seções ("tipo/seção") que a skill produz: as dela (local) ou as de exemplo, pela chave. */
function sectionsOf(skill) {
  if (!skill) return [];
  if (Array.isArray(skill.sections) && skill.sections.length) return skill.sections;
  return SKILL_SECTIONS[skill.key] || [];
}

/** Seções do tipo que a skill produz (na ordem do tipo). */
function skillSectionsFor(skill, type) {
  if (!type) return [];
  const mine = new Set(sectionsOf(skill).filter((x) => x.startsWith(`${type.key}/`)).map((x) => x.slice(type.key.length + 1)));
  return type.sections.filter((sc) => mine.has(sc.key));
}

// ------------------------------------------------------------------ Markdown por seções (## Título)

const H2 = /^##(?!#)\s+(.+?)\s*#*\s*$/;

function parse(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = { preamble: [], sections: [] };
  let cur = null;
  let fence = null; // marcador do bloco aberto (``` ou ```` …): só fecha com o mesmo caractere e tamanho ≥
  for (const line of lines) {
    const f = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
    }
    const m = !fence && !f && H2.exec(line);
    if (m) { cur = { title: m[1].trim(), key: norm(m[1]), body: [] }; out.sections.push(cur); continue; }
    (cur ? cur.body : out.preamble).push(line);
  }
  return {
    preamble: out.preamble.join('\n').trim(),
    sections: out.sections.map((x) => ({ title: x.title, key: x.key, body: x.body.join('\n').trim() })),
  };
}

function serialize(doc) {
  const parts = [];
  if (doc.preamble) parts.push(doc.preamble);
  for (const x of doc.sections) parts.push(`## ${x.title}\n\n${x.body}`.trim());
  return `${parts.join('\n\n').trim()}\n`;
}

/** A seção do documento corresponde à seção do tipo? (chave igual, ou o título começa com ela: "Riscos técnicos" ≈ "riscos"). */
const matches = (docSec, typeSec) => docSec.key === typeSec.key || docSec.key.startsWith(`${typeSec.key}-`);

/** Troca (ou insere na ordem do tipo) as seções de `partial` no documento `draft`. */
function mergeSections(draft, partial, type) {
  const doc = parse(draft);
  const add = parse(partial).sections;
  const order = (x) => { const i = type ? type.sections.findIndex((t) => matches(x, t)) : -1; return i < 0 ? 999 : i; };
  for (const ns of add) {
    const ts = type && type.sections.find((t) => matches(ns, t));
    const target = doc.sections.find((d) => d.key === ns.key || (ts && matches(d, ts)));
    if (target) { target.body = ns.body; continue; }
    const pos = doc.sections.findIndex((d) => order(d) > order(ns));
    if (pos < 0) doc.sections.push(ns); else doc.sections.splice(pos, 0, ns);
  }
  return serialize(doc);
}

const MIN_BODY = 15;

/** Seções obrigatórias ausentes ou vazias. */
function validate(md, type) {
  if (!type) return { ok: true, missing: [], checked: 0 };
  const doc = parse(md);
  const missing = type.sections.filter((t) => t.required).filter((t) => {
    const d = doc.sections.find((x) => matches(x, t));
    return !d || d.body.replace(/\s+/g, '').length < MIN_BODY;
  }).map((t) => t.title);
  return { ok: missing.length === 0, missing, checked: type.sections.filter((t) => t.required).length };
}

// ------------------------------------------------------------------ catálogo: criar/editar tipo local

function saveArtifactType(state, data, ctx) {
  ensureArtifactTypes(state.catalog);
  const list = state.catalog.artifactTypes;
  const d = data || {};
  const existing = d.id ? list.find((x) => x.id === d.id) : null;
  if (d.id && !existing) throw new ActionError('NOT_FOUND', 'Tipo de artefato não encontrado.');
  if (existing && existing.origin !== 'local') throw new ActionError('VALIDATION', 'Tipos de exemplo são somente leitura. Use "Duplicar como local".');
  const errs = {};
  const key = s(d.key).toLowerCase();
  if (!KEY_RE.test(key) || key.length < 3 || key.length > 48) errs.key = 'Chave em kebab-case, de 3 a 48 caracteres (ex.: contrato-de-api).';
  else if (list.some((x) => x.key === key && x.id !== d.id)) errs.key = 'Já existe um tipo com esta chave.';
  const name = len(errs, 'name', d.name, 2, 60, 'Nome');
  const description = len(errs, 'description', d.description, 0, 2000, 'Descrição');
  const raw = Array.isArray(d.sections) ? d.sections : [];
  const sections = [];
  const seen = new Set();
  raw.forEach((x) => {
    const title = s(x && x.title);
    if (!title) return;
    const k = norm(title);
    if (seen.has(k)) { errs.sections = `Seção repetida: "${title}".`; return; }
    seen.add(k);
    if (title.length > 80) errs.sections = 'Título de seção com no máximo 80 caracteres.';
    const guidance = typeof (x && x.guidance) === 'string' ? x.guidance.trim() : '';
    if (guidance.length > 2000) errs.sections = 'Orientação de seção com no máximo 2.000 caracteres.';
    sections.push({ key: k, title, required: !!(x && x.required), guidance });
  });
  if (!sections.length && !errs.sections) errs.sections = 'Inclua ao menos uma seção.';
  else if (sections.length > 30) errs.sections = 'No máximo 30 seções.';
  throwIf(errs, 'Revise os campos destacados.');
  const item = existing || { id: uid(), origin: 'local', version: '0.1.0', status: 'active', format: 'markdown' };
  Object.assign(item, { key, name, description, sections });
  if (existing) item.version = bumpPatch(item.version);
  else list.push(item);
  addEvent(state, ctx, { type: 'artifactType.saved', text: `Tipo de artefato local ${name} ${existing ? 'atualizado' : 'criado'} (v${item.version}).` });
  return item;
}

module.exports = {
  BUILTIN, SKILL_SECTIONS, PHASE_TYPE, norm, ensureArtifactTypes, typeForPhase, sectionsOf, skillSectionsFor,
  parse, serialize, mergeSections, validate, saveArtifactType,
};
