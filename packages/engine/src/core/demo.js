'use strict';
// 0.12.0–0.13.0 (RN-125 a RN-132): modo demo dos tours. Estado fictício só em memória, um workflow curto e respostas
// já escritas para cada fase (sem Copilot, sem rede, sem repositório). Não depende de vscode.
// 0.13.0: cenários de partida (squad pendente, squad pronta, tela inicial) e passos síncronos para montar o ponto de
// partida de cada capítulo sem precisar rodar os anteriores.
const { buildFixture, MARKETPLACE, MVP1_WORKFLOW_ID } = require('./fixture');
const { dispatch } = require('./actions');
const lc = require('./lifecycle');
const art = require('./artifacts');
const { makeCtx, clone, uid, addEvent } = require('./util');
const { instructionsOf, toolsOf } = require('./instructions');

const DEMO_KEY = 'DEMO-1'; // chave gerada pela sigla da "Squad Demo"
const DEMO_KEY2 = 'DEMO-2';
const DEMO_WF = 'wf-demo';
const DEMO_TITLE = 'Limite noturno configurável no PIX';
const DEMO_TITLE2 = 'Pix por aproximação';
const ANA = { id: 'mb-ana', name: 'Ana (demo)', roleId: 'role-delivery', git: 'ana-demo', email: 'ana@demo.invalid' };

/** Fases do AI-DLC Padrão usadas nos tours, com o que muda na demo. */
const PICK = [
  { stage: 'Discovery', keys: ['discovery'], patch: (p) => { p.conversation = { enabled: true, questions: p.conversation.questions.slice(0, 4) }; } },
  { stage: 'Solution Design', keys: ['solution-design'] },
  { stage: 'Engineering', keys: ['implementacao'] },
  { stage: 'Validação', keys: ['quality', 'security-review'] },
];

const ANSWERS = [
  'Clientes querem baixar o limite do PIX entre 20h e 6h sem ligar para a central.',
  'Hoje só pela central, em até 2 dias úteis; muita gente desiste no meio.',
  'Menos contestações por fraude à noite: 30% a menos em 3 meses.',
  'Vale para pessoa física; agendamentos ficam fora da primeira versão.',
];

const ctx0 = () => makeCtx({ listings: MARKETPLACE });
const allPhases = (v) => v.stages.flatMap((st) => st.phases);

function demoWorkflow(base) {
  const all = allPhases(base.versions[base.versions.length - 1]);
  const stages = PICK.map((x, i) => ({
    id: `st-demo-${i + 1}`, name: x.stage,
    phases: x.keys.map((k) => {
      const p = clone(all.find((y) => y.key === k));
      p.inputs = [];
      p.pullRequest = null;
      p.optional = k === 'security-review';
      if (x.patch) x.patch(p);
      return p;
    }),
  }));
  return {
    id: DEMO_WF, key: 'tour-ai-dlc', name: 'Tour AI-DLC (demo)', description: 'Workflow curto usado só nos tours.', archived: false,
    versions: [{ number: 1, publishedAt: '2026-12-15T09:00:00.000Z', changelog: 'Versão do tour.', publishedBy: 'Tour', stages }],
    draft: { basedOn: 1, updatedAt: '2026-12-15T09:00:00.000Z', stages: clone(stages) },
  };
}

// ---------- cenários ----------

/** Squad ainda não cadastrada (tour do cadastro fora do primeiro acesso). */
function pendingState() {
  return buildFixture();
}

/** Squad fictícia pronta, sem demandas: você (PO) e Ana (Delivery, papel que o workflow do tour não usa). */
function readyState() {
  let s = buildFixture();
  const run = (a, p) => { s = dispatch(s, a, p, ctx0()).state; };
  run('setup.fillExample');
  run('setup.complete');
  const ws = s.workspace;
  const me = Object.assign({}, ws.members.find((m) => m.roleId === 'role-po') || ws.members[0], { id: 'mb-voce', name: 'Você (demo)', roleId: 'role-po', git: 'voce-demo', email: 'voce@demo.invalid' });
  ws.members = [me, Object.assign({}, ANA)];
  ws.currentMemberId = me.id;
  ws.name = 'Squad Demo';
  ws.channel = 'tour';
  const base = s.workflows.find((w) => w.id === 'wf-padrao') || s.workflows[0];
  const wf = demoWorkflow(base);
  s.workflows = [wf];
  ws.defaultWorkflowId = wf.id;
  s.demands = [];
  s.events = [];
  s.locks = [];
  return s;
}

/** Tela inicial com conteúdo: DEMO-001 no Solution Design (em revisão, com ⚠) e DEMO-002 esperando você. */
function inicioState() {
  let s = readyState();
  s = createDemand(s, DEMO_TITLE);
  s = answerAll(s); s = completeConversation(s); s = runPhase(s, 'discovery'); s = approvePhase(s, 'discovery');
  s = runPhase(s, 'solution-design');
  s = createDemand(s, DEMO_TITLE2);
  return s;
}

/** Compatível com a 0.12.0: squad pronta e DEMO-001 criada, nada executado. */
function buildDemoState() {
  return createDemand(readyState(), DEMO_TITLE);
}

// ---------- 0.14.0: configuração (RN-133) ----------

/** Agente e skill que os tours de configuração criam (e que o tour "montar" já encontra no catálogo). */
const PIX_AGENT = {
  key: 'revisor-pix', name: 'Revisor PIX (demo)', description: 'Revisa o desenho da solução contra as regras do PIX.',
  compatibleSkillTags: ['pix', 'compliance'], suggestedRoleKeys: ['TL'], model: '', tools: [],
  instructions: [
    '---', 'consome: solution-design', 'produz: revisao-pix', 'ferramentas: ler-codigo', 'sinais: atencao', '---',
    'Você é o revisor de conformidade do PIX. Leia o Solution Design e aponte o que fere as regras do arranjo.', '',
    '## Quando sinalizar', 'atenção: alguma regra de limite noturno ou de MED não foi tratada.', '',
    '## Layout do artefato', '### Regras conferidas (obrigatória)', 'Uma linha por regra, com OK ou Pendente.', '',
    '### Pendências (opcional)', 'O que falta e quem resolve.', '',
  ].join('\n'),
};
const PIX_SKILL = {
  key: 'checklist-pix', name: 'Checklist PIX (demo)', description: 'Confere limites, horários e MED do PIX.',
  tags: ['pix'], inputs: [], outputs: [],
  instructions: ['---', 'ferramentas: ler-codigo', '---', 'Confira, item a item, limites por horário, MED e devolução.', ''].join('\n'),
};
const TYPE_PIX = {
  key: 'revisao-pix', name: 'Revisão PIX (demo)', description: 'O que a revisão de conformidade do PIX entrega.',
  sections: [
    { title: 'Regras conferidas', required: true, guidance: 'Uma linha por regra, com OK ou Pendente.' },
    { title: 'Pendências', required: false, guidance: 'O que falta e quem resolve.' },
  ],
};
const NEW_WF = 'Feature PIX (demo)';
const TOUR_STAGE = 'Validação';

/** Squad da configuração: Você (demo) é TL, porque publicar workflows pede um TL (RN-35). */
function configState() {
  const s = readyState();
  const me = s.workspace.members.find((m) => m.id === s.workspace.currentMemberId);
  me.roleId = 'role-tl';
  return s;
}
function withPixItems(s) { return apply(apply(s, 'agent.save', PIX_AGENT), 'skill.save', PIX_SKILL); }

const item = (s, kind, key) => (kind === 'agent' ? s.catalog.agents : kind === 'skill' ? s.catalog.skills : (s.catalog.artifactTypes || [])).find((x) => x.key === key) || null;
/** Formulário do catálogo já preenchido: um item novo do tour ou a edição de um item que existe. */
function itemForm(s, kind, key) {
  if (kind === 'agent' && key === PIX_AGENT.key && !item(s, 'agent', key)) return Object.assign({ kind }, clone(PIX_AGENT), { compatibleSkillTags: PIX_AGENT.compatibleSkillTags.join(', ') });
  if (kind === 'skill' && key === PIX_SKILL.key && !item(s, 'skill', key)) return Object.assign({ kind }, clone(PIX_SKILL), { tags: PIX_SKILL.tags.join(', ') });
  if (kind === 'artifactType' && key === TYPE_PIX.key && !item(s, kind, key)) return Object.assign({ kind }, clone(TYPE_PIX));
  const x = item(s, kind, key);
  if (!x) return { kind };
  const f = Object.assign({ kind }, clone(x));
  if (kind !== 'artifactType') f.instructions = instructionsOf(kind, x) || x.instructions || '';
  if (kind === 'agent') f.tools = toolsOf(x);
  return f;
}
const savePayload = (kind) => (kind === 'agent' ? PIX_AGENT : kind === 'skill' ? PIX_SKILL : TYPE_PIX);

/** Workflow criado no tour "Criar um workflow novo". */
function tourWorkflow(s) { return s.workflows.find((w) => w.id !== DEMO_WF && w.id !== MVP1_WORKFLOW_ID) || null; } // o MVP 1 de exemplo entra sozinho no init do Engine
function wfById(s, id) { return s.workflows.find((w) => w.id === id) || null; }
/** Fase `key` do rascunho (ou, com 'new', a fase que o tour acrescentou no estágio Validação). */
function draftPhase(s, wfId, key) {
  const w = wfById(s, wfId);
  if (!w || !w.draft) return null;
  if (key === 'new') {
    const st = w.draft.stages.find((x) => x.name === TOUR_STAGE);
    const p = st && st.phases[2];
    return p ? { stage: st, phase: p } : null;
  }
  for (const st of w.draft.stages) for (const p of st.phases) if (p.key === key) return { stage: st, phase: p };
  return null;
}
/** draft.update com uma mudança no rascunho do workflow do tour. */
function draftEdit(s, wfId, fn) {
  const w = wfById(s, wfId);
  const stages = clone(w.draft.stages);
  fn(stages);
  return { action: 'draft.update', payload: { workflowId: wfId, stages } };
}
function findIn(stages, key) {
  if (key === 'new') { const st = stages.find((x) => x.name === TOUR_STAGE); return st && st.phases[2]; }
  for (const st of stages) for (const p of st.phases) if (p.key === key) return p;
  return null;
}
const ver = (s, kind, id) => { const x = (kind === 'agent' ? s.catalog.agents : s.catalog.skills).find((y) => y.id === id); return x ? x.version : ''; };
/** "Faça por mim" dos passos do editor. */
const EDITS = {
  addPhase: (s) => draftEdit(s, DEMO_WF, (stages) => {
    const st = stages.find((x) => x.name === TOUR_STAGE);
    st.phases.push({ id: uid(), key: 'revisao-pix', name: 'Revisão PIX', executorRoleId: '', approverRoleId: '', agent: { id: '', version: '' }, skills: [], inputs: [],
      artifact: { fileName: '07-revisao-pix.md', title: 'Revisão PIX', template: '' }, approval: { required: true, minApprovals: 1 }, optional: false, guidance: '', conversation: { enabled: false, questions: [] } });
  }),
  applyAgent: (s) => draftEdit(s, DEMO_WF, (stages) => {
    const p = findIn(stages, 'new');
    const a = item(s, 'agent', PIX_AGENT.key);
    const k = item(s, 'skill', PIX_SKILL.key);
    p.agent = { id: a.id, version: a.version };
    p.skills = k ? [{ id: k.id, version: ver(s, 'skill', k.id) }] : [];
  }),
  roles: (s) => draftEdit(s, DEMO_WF, (stages) => { const p = findIn(stages, 'new'); p.executorRoleId = p.executorRoleId || 'role-tl'; p.approverRoleId = p.approverRoleId || 'role-po'; }),
  onFail: (s) => draftEdit(s, DEMO_WF, (stages) => { findIn(stages, 'implementacao').onFail = 'seguir'; }),
  input: (s) => draftEdit(s, DEMO_WF, (stages) => {
    const p = findIn(stages, 'implementacao');
    const sd = findIn(stages, 'solution-design');
    if (!p.inputs.some((i) => i.phaseId === sd.id)) p.inputs.push({ phaseId: sd.id, required: true });
  }),
};
function publishPayload(s, wfId, changelog) {
  return { action: 'draft.publish', payload: { workflowId: wfId, changelog, publisherId: s.workspace.currentMemberId, acknowledgeWarnings: true } };
}

const SCENARIOS = { pending: pendingState, ready: readyState, inicio: inicioState, config: configState, montar: () => withPixItems(configState()) };
function scenario(id) { return (SCENARIOS[id] || readyState)(); }

// ---------- leitura ----------

function demoDemand(s, key) { return (s && s.demands.find((d) => d.key === (key || DEMO_KEY))) || null; }
function phaseDef(s, d, key) {
  const wf = s.workflows.find((w) => w.id === d.workflow.id);
  const v = wf && wf.versions.find((x) => x.number === d.workflow.version);
  return v ? allPhases(v).find((p) => p.key === key) || null : null;
}
/** Instância da fase `key` da demanda do tour (ou null). */
function phase(s, key, demandKey) {
  const d = demoDemand(s, demandKey);
  const def = d && phaseDef(s, d, key);
  return def ? d.phases.find((p) => p.phaseId === def.id) || null : null;
}
function phaseIds(s, key, demandKey) {
  const d = demoDemand(s, demandKey);
  const def = d && phaseDef(s, d, key);
  return d && def ? { demandId: d.id, phaseId: def.id } : null;
}
function poAnswers(s, key) {
  const inst = phase(s, key);
  return inst && inst.conversation ? inst.conversation.messages.filter((m) => m.role === 'po').length : 0;
}

// ---------- passos síncronos (montam o ponto de partida dos capítulos) ----------

function apply(s, action, payload) { return dispatch(s, action, payload, ctx0()).state; }

function createDemand(s, title) { return apply(s, 'demand.create', { title, workflowId: DEMO_WF }); }
function answersPayload(s) {
  const d = demoDemand(s);
  const def = phaseDef(s, d, 'discovery');
  return { ...phaseIds(s, 'discovery'), answers: def.conversation.questions.slice(0, 3).map((q, i) => ({ question: q, answer: ANSWERS[i] })) };
}
function answerAll(s) { return apply(s, 'discovery.answers', answersPayload(s)); }
function completeConversation(s) { return apply(s, 'discovery.complete', phaseIds(s, 'discovery')); }
function runPhase(s, key) {
  const ids = phaseIds(s, key);
  const next = apply(s, 'phase.run', ids);
  lc.completeRun(next, ids.demandId, ids.phaseId, ctx0(), demoResult(next, ids.demandId, ids.phaseId));
  return next;
}
function approvePhase(s, key) {
  const next = apply(s, 'phase.approve', phaseIds(s, key));
  const inst = phase(next, key);
  if (inst.pr && inst.pr.status === 'pending') simulatePr(next, ids0(next, key));
  return next;
}
const ids0 = (s, key) => phaseIds(s, key);
function reopenPhase(s, key, reason) { return apply(s, 'phase.reopen', { ...phaseIds(s, key), reason }); }
function skipPhase(s, key, reason) { return apply(s, 'phase.skip', { ...phaseIds(s, key), reason }); }

/** PR simulado: o mesmo registro que o push real deixaria, sem rede. */
function simulatePr(s, ids) {
  const d = s.demands.find((x) => x.id === ids.demandId);
  lc.setPullRequest(s, ids.demandId, ids.phaseId, ctx0(), {
    url: 'https://github.com/squad-demo/pix-app/pull/42', number: 42, branch: `aidlc/${d.key.toLowerCase()}-implementacao`, base: 'main',
    repo: 'squad-demo/pix-app', draft: true, files: 4,
  });
  return s;
}

/** Ana abre o artefato do Solution Design com "Editar com trava" (RN-76). */
function lockByAna(s) {
  const ids = phaseIds(s, 'solution-design');
  const inst = phase(s, 'solution-design');
  const last = inst && inst.artifacts[inst.artifacts.length - 1];
  if (!ids || !last || last.provenance.editedBy === ANA.name || (s.locks || []).some((l) => l.phaseId === ids.phaseId)) return s;
  const d = demoDemand(s);
  const now = Date.now();
  s.locks = (s.locks || []).concat([{ id: uid(), demandId: d.id, phaseId: ids.phaseId, demandKey: d.key, phaseKey: 'solution-design',
    memberId: ANA.id, memberName: ANA.name, at: new Date(now).toISOString(), expiresAt: new Date(now + 2 * 60 * 60 * 1000).toISOString(), baseVersion: last.version }]);
  addEvent(s, ctx0(), { type: 'artifact.locked', demandId: d.id, text: `${d.key} · Solution Design: ${ANA.name} começou a editar ${last.fileName} (trava de 2 h).` });
  return s;
}

/** Ana salva: nova versão em revisão e a trava sai. */
function anaPublishes(s) {
  const ids = phaseIds(s, 'solution-design');
  const inst = phase(s, 'solution-design');
  if (!ids || !inst) return s;
  const last = inst.artifacts[inst.artifacts.length - 1];
  s.locks = (s.locks || []).filter((l) => l.phaseId !== ids.phaseId);
  if (last.provenance.editedBy === ANA.name || inst.status !== 'review') return s;
  const ctx = ctx0();
  last.state = 'superseded';
  inst.artifacts.push(Object.assign(clone(last), {
    id: uid(), version: last.version + 1, state: 'draft', createdAt: ctx.now(), decision: undefined,
    content: `${last.content}\n\n## Mitigações (Ana)\n- R-02: aumento só vale depois de 24 h.\n- R-04: o cache do limite é invalidado na troca.\n- R-05: agendamentos mantêm o limite da data de criação.`,
    provenance: Object.assign(clone(last.provenance), { edited: true, editedBy: ANA.name, via: 'editor' }),
  }));
  const d = demoDemand(s);
  addEvent(s, ctx, { type: 'artifact.version', demandId: d.id, teams: true, text: `${d.key} · Solution Design: ${ANA.name} publicou a v${last.version + 1} e liberou a trava. Volta para revisão.` });
  return s;
}

/** Alguém publica a v2 do workflow do tour: entra um estágio de Delivery. */
function publishV2(s) {
  const wf = s.workflows.find((w) => w.id === DEMO_WF);
  if (!wf || wf.versions.length > 1) return s;
  const base = buildFixture().workflows.find((w) => w.id === 'wf-padrao');
  const delivery = clone(allPhases(base.versions[base.versions.length - 1]).find((p) => p.key === 'delivery'));
  delivery.inputs = [];
  delivery.pullRequest = null;
  const stages = clone(wf.versions[0].stages).concat([{ id: 'st-demo-5', name: 'Delivery', phases: [delivery] }]);
  wf.versions.push({ number: 2, publishedAt: ctx0().now(), changelog: 'Entra o estágio de Delivery.', publishedBy: 'TL da squad', stages });
  wf.draft = { basedOn: 2, updatedAt: ctx0().now(), stages: clone(stages) };
  return s;
}

// ---------- respostas roteirizadas ----------

const BUILD_LOG = [
  '[INFO] Compiling 42 source files to target/classes',
  '[ERROR] /src/main/java/pix/LimitService.java:[57,24] cannot find symbol',
  '[ERROR]   symbol:   method horarioNoturno()',
  '[ERROR]   location: class pix.Conta',
  '[INFO] BUILD FAILURE',
].join('\n');

const CONTENT = {
  discovery: (key) => `# Discovery · ${key}

## Problema
Clientes querem baixar o limite do PIX entre 20h e 6h sem ligar para a central.

## Contexto
Hoje o ajuste só é feito pela central, em até 2 dias úteis. Pessoa física com PIX ativo (1,2 milhão de contas fictícias).

## História de usuário
Como cliente pessoa física, quero definir um limite de PIX para o período noturno, para reduzir o prejuízo em caso de golpe.

## Critérios de aceite
- CA-01 Reduzir o limite noturno vale na hora.
- CA-02 Aumentar o limite noturno só vale depois de 24 h.

## Fora de escopo
Agendamentos e PIX de pessoa jurídica ficam para uma próxima versão.

## Riscos e perguntas em aberto
- O limite noturno vale também para agendamentos já criados?`,
  'solution-design': (key) => `# Solution Design · ${key}

## Visão geral
O limite noturno passa a ser uma regra do domínio de limites, configurável pelo app.

## Arquitetura
\`LimitService\` passa a ler a faixa horária da conta; a regra fica no domínio, não no app.

## Decisões (ADR)
- ADR-07: a faixa noturna fica na conta, não no dispositivo.

## Requisitos não funcionais
Consulta do limite em até 50 ms (p95); trilha de auditoria de cada alteração.

## Riscos
| ID | Risco | Nível | Mitigação |
|---|---|---|---|
| R-01 | Fuso horário da conta | médio | usar o fuso do cadastro |
| R-02 | Aumento sem carência | alto | — |
| R-04 | Cache do limite antigo | alto | — |
| R-05 | Agendamentos já criados | alto | — |`,
  implementacao: (key, fixing) => `# Implementação · ${key}

## Descrição do PR
${fixing ? 'Cria `Conta.horarioNoturno()`, que faltava no build anterior, e aplica a faixa 20h–6h no `LimitService`.' : '`LimitService` passa a consultar `Conta.horarioNoturno()` para aplicar o limite noturno.'}

## Rastreabilidade
CA-01 e CA-02 do Discovery; ADR-07 do Solution Design.

## Código de produção
- \`src/main/java/pix/LimitService.java\`${fixing ? '\n- `src/main/java/pix/Conta.java`' : ''}

## Testes automatizados
- \`LimitServiceTest\`: reduzir na hora; aumentar só depois de 24 h.

## Como validar
${fixing ? '`./mvnw -q -B test` → código 0 · 38 testes passaram.' : 'O build falhou em LimitService.java:57.'}`,
  quality: (key) => `# Quality · ${key}

## Casos de teste
- CT-01 reduzir limite às 21h → efeito imediato.
- CT-02 aumentar limite às 21h → aplica em 24 h.

## Cobertura dos critérios
CA-01 coberto por CT-01; CA-02 coberto por CT-02.

## Recomendação
Liberar para 5% dos clientes e acompanhar as contestações por uma semana.`,
};

/**
 * Resultado roteirizado de uma fase (síncrono). Solution Design sempre traz uma advertência;
 * a primeira Implementação falha no build e a segunda passa.
 */
function demoResult(state, demandId, phaseId) {
  const d = state.demands.find((x) => x.id === demandId);
  const inst = d.phases.find((p) => p.phaseId === phaseId);
  const wf = state.workflows.find((w) => w.id === d.workflow.id);
  const v = wf.versions.find((x) => x.number === d.workflow.version);
  const def = allPhases(v).find((p) => p.id === phaseId);
  const skillName = (id) => (state.catalog.skills.find((k) => k.id === id) || { name: id }).name;
  const names = def.skills.map((s) => skillName(s.id));
  const fixing = def.key === 'implementacao' && inst.artifacts.some((a) => a.state === 'failed');
  const failsHere = def.key === 'implementacao' && !fixing;
  const failAt = failsHere ? def.skills.findIndex((s) => s.id === 'sk-validar-build') : -1;
  const n = failAt >= 0 ? failAt + 1 : Math.max(1, names.length);
  const steps = [];
  for (let i = 0; i < n; i += 1) steps.push({ name: names[i] || def.key, chars: 400 + i * 120, ms: 650 });
  const content = CONTENT[def.key] ? CONTENT[def.key](d.key, fixing) : `# ${def.name} · ${d.key}\n\nResposta de exemplo do tour.`;
  const type = art.typeForPhase(state.catalog, def);
  const val = type ? art.validate(content, type) : null;
  const res = { content, model: 'demo (respostas de exemplo)', steps };
  if (type && !failsHere) res.validation = { typeKey: type.key, typeName: type.name, missing: val.missing, checked: val.checked, ok: val.ok };
  if (def.key === 'solution-design') {
    res.signals = [{ level: 'atencao', reason: '3 riscos altos sem mitigação (R-02, R-04, R-05)', step: skillName('sk-avaliar-riscos'), kind: 'skill', itemKey: 'avaliar-riscos' }];
  }
  if (failsHere) {
    res.failure = {
      level: 'falha', cause: 'codigo', reason: '`./mvnw -q -B test` terminou com código 1', step: skillName('sk-validar-build'), kind: 'skill', itemKey: 'validar-build',
      failBack: 'implementacao', forced: true, commands: [{ command: './mvnw -q -B test', code: 1, tail: BUILD_LOG }], excerpt: 'O build falhou em LimitService.java:57.',
    };
    res.commands = [{ command: './mvnw -q -B test', code: 1, ms: 4200 }];
  }
  if (fixing) res.commands = [{ command: './mvnw -q -B test', code: 0, ms: 5100 }];
  return res;
}

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Pipeline da demo: mesmo contrato do pipeline real (onStep, isCanceled), com o progresso de cada skill. */
async function demoPipeline(state, demandId, phaseId, hooks, opts) {
  const stepMs = (opts && opts.stepMs !== undefined) ? opts.stepMs : 650;
  const res = demoResult(state, demandId, phaseId);
  const n = res.steps.length;
  for (let i = 0; i < n; i += 1) {
    if (hooks.isCanceled && hooks.isCanceled()) throw new Error('Execução cancelada.');
    for (const pct of [30, 70]) { hooks.onStep(i + 1, 'running', pct); hooks.onStep(0, 'running', Math.floor(((i + pct / 100) / n) * 100)); await wait(stepMs / 2); }
    hooks.onStep(i + 1, 'done', 100);
  }
  hooks.onStep(0, 'done', 100);
  res.steps.forEach((x) => { x.ms = stepMs; });
  return res;
}

module.exports = {
  DEMO_KEY, DEMO_KEY2, DEMO_WF, DEMO_TITLE, DEMO_TITLE2, ANA, ANSWERS,
  buildDemoState, scenario, readyState, pendingState, inicioState,
  demoDemand, phase, phaseIds, phaseDef, poAnswers, answersPayload,
  createDemand, answerAll, completeConversation, runPhase, approvePhase, reopenPhase, skipPhase,
  simulatePr, lockByAna, anaPublishes, publishV2, demoResult, demoPipeline,
  PIX_AGENT, PIX_SKILL, TYPE_PIX, NEW_WF, TOUR_STAGE, configState, withPixItems, item, itemForm, savePayload,
  tourWorkflow, wfById, draftPhase, EDITS, publishPayload,
};
