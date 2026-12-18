'use strict';
const { ActionError, uid, clone, KEY_RE, s, isStr, len, throwIf, slugify, addEvent, requireText } = require('./util');
const { findAny, isCompatible } = require('./catalog');
const { TEMPLATE } = require('./fixture');

function flatten(stages) {
  const out = [];
  stages.forEach((stage, stageIndex) => stage.phases.forEach((def) => out.push({ def, stage, stageIndex })));
  return out;
}

function getWorkflow(state, id) {
  const wf = state.workflows.find((w) => w.id === id);
  if (!wf) throw new ActionError('NOT_FOUND', 'Workflow não encontrado.');
  return wf;
}
const latest = (wf) => (wf.versions.length ? wf.versions[wf.versions.length - 1] : null);

// ---------- Validação (RN-12..24), função pura ----------

function validateWorkflow(stages, catalog, workspace) {
  const errors = [];
  const warnings = [];
  const E = (rule, message, loc) => errors.push(Object.assign({ rule, message }, loc || {}));
  const W = (rule, message, loc) => warnings.push(Object.assign({ rule, message }, loc || {}));
  const flat = flatten(stages);
  const roleById = new Map(workspace.roles.map((r) => [r.id, r]));
  const roleHasMember = (rid) => workspace.members.some((m) => m.roleId === rid);
  const stageOf = new Map(flat.map((f) => [f.def.id, f.stageIndex]));
  const nameOf = new Map(flat.map((f) => [f.def.id, f.def.name || f.def.key || 'fase sem nome']));

  if (stages.length < 1) E('RN-12', 'O workflow precisa de ao menos 1 estágio.');
  if (stages.length > 10) E('RN-12', `No máximo 10 estágios (há ${stages.length}).`);
  if (flat.length > 15) E('RN-12', `No máximo 15 fases no total (há ${flat.length}).`);
  if (stages.length >= 1 && flat.length === 0) E('RN-12', 'O workflow precisa de ao menos 1 fase.');

  stages.forEach((st, si) => {
    const loc = { stageId: st.id, field: 'stageName' };
    const nm = s(st.name);
    if (nm.length < 1 || nm.length > 40) E('RN-12', `Estágio ${si + 1}: o nome deve ter de 1 a 40 caracteres.`, loc);
    if (st.phases.length === 0) E('RN-17', `Estágio "${nm || si + 1}" está vazio: adicione uma fase ou remova o estágio.`, { stageId: st.id });
    if (st.phases.length > 4) E('RN-12', `Estágio "${nm}" tem ${st.phases.length} fases; o máximo em paralelo é 4.`, { stageId: st.id });
    if (st.phases.length > 0 && st.phases.every((p) => p.optional)) W('RN-22', `Todas as fases do estágio "${nm}" são opcionais: o estágio inteiro poderia ser pulado.`, { stageId: st.id });
  });

  const keys = new Map();
  const files = new Map();
  flat.forEach(({ def: p, stage, stageIndex }) => {
    const label = p.name || p.key || 'Fase sem nome';
    const L = (field) => ({ stageId: stage.id, phaseId: p.id, field });
    if (s(p.name).length < 1 || s(p.name).length > 60) E('RN-12', `${label}: nome deve ter de 1 a 60 caracteres.`, L('name'));
    if (!KEY_RE.test(p.key || '') || p.key.length < 3 || p.key.length > 48) E('RN-13', `${label}: chave em kebab-case, 3 a 48 caracteres.`, L('key'));
    else if (keys.has(p.key)) E('RN-13', `${label}: a chave "${p.key}" já é usada por ${keys.get(p.key)}.`, L('key'));
    else keys.set(p.key, label);
    const fn = (p.artifact && p.artifact.fileName) || '';
    if (!/^[A-Za-z0-9._-]+\.md$/.test(fn)) E('RN-13', `${label}: nome do arquivo do artefato deve terminar em .md (sem espaços).`, L('fileName'));
    else if (files.has(fn)) E('RN-13', `${label}: o arquivo "${fn}" já é usado por ${files.get(fn)}.`, L('fileName'));
    else files.set(fn, label);
    if (!s(p.artifact && p.artifact.title)) E('RN-13', `${label}: informe o título do artefato.`, L('artifactTitle'));
    const tk = p.artifact && p.artifact.typeKey;
    if (tk && tk !== '-') { // RN-100: tipo de artefato escolhido precisa existir no catálogo
      const at = (catalog.artifactTypes || []).find((t) => t.key === tk);
      if (!at) E('RN-100', `${label}: o tipo de artefato "${tk}" não está no catálogo.`, L('artifactType'));
      else if (at.status === 'deprecated') W('RN-100', `${label}: o tipo de artefato ${at.name} está deprecated.`, L('artifactType'));
    }

    const ex = roleById.get(p.executorRoleId);
    const ap = roleById.get(p.approverRoleId);
    if (!ex) E('RN-14', `${label}: escolha o papel executor.`, L('executorRoleId'));
    if (!ap) E('RN-14', `${label}: escolha o papel aprovador.`, L('approverRoleId'));
    if (ex && ap && ex.id === ap.id) W('RN-19', `${label}: executor e aprovador são o mesmo papel (${ex.key}). Recomenda-se segregação.`, L('approverRoleId'));
    if (ex && !roleHasMember(ex.id)) W('RN-20', `${label}: nenhum membro da squad tem o papel ${ex.key}.`, L('executorRoleId'));
    if (ap && ap.id !== (ex && ex.id) && !roleHasMember(ap.id)) W('RN-20', `${label}: nenhum membro da squad tem o papel ${ap.key}.`, L('approverRoleId'));

    const agent = p.agent && p.agent.id ? catalog.agents.find((a) => a.id === p.agent.id) : null;
    if (!agent) E('RN-14', `${label}: escolha um agente do catálogo.`, L('agent'));
    else {
      if (agent.status === 'deprecated') W('RN-05', `${label}: o agente ${agent.name} está deprecated.`, L('agent'));
      if (p.agent.version && p.agent.version !== agent.version) W('RN-09', `${label}: ${agent.name} mudou de ${p.agent.version} para ${agent.version} no catálogo; a publicação trava ${agent.version}.`, L('agent'));
    }
    const skills = p.skills || [];
    if (skills.length > 8) E('RN-15', `${label}: no máximo 8 skills (há ${skills.length}).`, L('skills'));
    const seen = new Set();
    skills.forEach((ref) => {
      const sk = catalog.skills.find((x) => x.id === ref.id);
      if (seen.has(ref.id)) E('RN-15', `${label}: skill repetida.`, L('skills'));
      seen.add(ref.id);
      if (!sk) { E('RN-15', `${label}: uma skill não existe mais no catálogo.`, L('skills')); return; }
      if (agent && !isCompatible(agent, sk)) E('RN-15', `${label}: a skill ${sk.key} não é compatível com ${agent.name}. Remova ou troque.`, L('skills'));
      if (sk.status === 'deprecated') W('RN-05', `${label}: a skill ${sk.key} está deprecated.`, L('skills'));
      if (ref.version && ref.version !== sk.version) W('RN-09', `${label}: ${sk.key} mudou de ${ref.version} para ${sk.version} no catálogo; a publicação trava ${sk.version}.`, L('skills'));
    });

    const conv = p.conversation;
    if (conv && conv.enabled) {
      const qs = (conv.questions || []).map((q) => s(q)).filter(Boolean);
      if (qs.length < 1 || qs.length > 15) E('RN-74', `${label}: a conversa com o PO precisa de 1 a 15 perguntas no roteiro.`, L('conversation'));
      else if (qs.some((q) => q.length < 3 || q.length > 300)) E('RN-74', `${label}: cada pergunta do roteiro deve ter de 3 a 300 caracteres.`, L('conversation'));
    }

    const seenIn = new Set();
    (p.inputs || []).forEach((inp) => {
      const si = stageOf.get(inp.phaseId);
      if (seenIn.has(inp.phaseId)) E('RN-16', `${label}: entrada repetida.`, L('inputs'));
      seenIn.add(inp.phaseId);
      if (si === undefined) E('RN-17', `${label}: uma entrada aponta para uma fase que não existe mais.`, L('inputs'));
      else if (si >= stageIndex) E('RN-16', `${label}: a entrada "${nameOf.get(inp.phaseId)}" precisa ser de um estágio anterior.`, L('inputs'));
    });
  });

  // RN-18: fase opcional não pode ser entrada obrigatória de estágio posterior.
  flat.forEach(({ def: p, stage }) => {
    if (!p.optional) return;
    const users = flat.filter((f) => (f.def.inputs || []).some((i) => i.phaseId === p.id && i.required)).map((f) => f.def.name);
    if (users.length) E('RN-18', `${p.name}: é opcional, mas é entrada obrigatória de ${users.join(', ')}.`, { stageId: stage.id, phaseId: p.id, field: 'optional' });
  });

  // RN-112: o que agentes e skills declaram (consome/produz, ferramentas, ações) precisa fechar no workflow.
  try {
    const stageOfPhase = new Map(flat.map((f) => [f.def.id, f.stage.id]));
    for (const w of require('./capabilities').workflowWarnings({ catalog }, stages)) W('RN-112', w.message, { stageId: stageOfPhase.get(w.phaseId), phaseId: w.phaseId, field: w.field });
  } catch (e) { /* catálogo incompleto: os erros acima já apontam */ }

  return { errors, warnings };
}

// ---------- Saneamento de estrutura (tipos e tamanhos) para draft.update ----------

function str(v, max) { return isStr(v) ? v.slice(0, max) : ''; }
function id(v) {
  if (!isStr(v) || v.length < 1 || v.length > 64 || !/^[A-Za-z0-9_-]+$/.test(v)) throw new ActionError('VALIDATION', 'Identificador inválido no rascunho.');
  return v;
}
function optId(v) { return v ? id(v) : ''; }

function sanitizeStages(input) {
  if (!Array.isArray(input) || input.length > 20) throw new ActionError('VALIDATION', 'Estrutura de estágios inválida.');
  return input.map((st) => {
    if (!st || !Array.isArray(st.phases) || st.phases.length > 8) throw new ActionError('VALIDATION', 'Estrutura de estágio inválida.');
    return {
      id: id(st.id), name: str(st.name, 80),
      phases: st.phases.map((p) => {
        if (!p || typeof p !== 'object') throw new ActionError('VALIDATION', 'Estrutura de fase inválida.');
        const skills = Array.isArray(p.skills) ? p.skills.slice(0, 12) : [];
        const inputs = Array.isArray(p.inputs) ? p.inputs.slice(0, 20) : [];
        return {
          id: id(p.id), key: str(p.key, 60), name: str(p.name, 80),
          executorRoleId: optId(p.executorRoleId), approverRoleId: optId(p.approverRoleId),
          agent: { id: optId(p.agent && p.agent.id), version: str(p.agent && p.agent.version, 20) },
          skills: skills.map((x) => ({ id: id(x && x.id), version: str(x && x.version, 20) })),
          inputs: inputs.map((x) => ({ phaseId: id(x && x.phaseId), required: !!(x && x.required) })),
          artifact: {
            fileName: str(p.artifact && p.artifact.fileName, 80), title: str(p.artifact && p.artifact.title, 120),
            template: str(p.artifact && p.artifact.template, 8000) || TEMPLATE,
            typeKey: str(p.artifact && p.artifact.typeKey, 48),
          },
          approval: { required: true, minApprovals: 1 },
          optional: !!p.optional,
          ...(p.onFail === 'seguir' ? { onFail: 'seguir' } : {}), // 0.11.0: a falha desta fase não segura o estágio
          ...(p.pullRequest && p.pullRequest.enabled ? { pullRequest: { enabled: true } } : {}), // legado (3.0); na 3.2 o PR vem das definições
          guidance: str(p.guidance, 1000),
          conversation: {
            enabled: !!(p.conversation && p.conversation.enabled),
            questions: (p.conversation && Array.isArray(p.conversation.questions) ? p.conversation.questions.slice(0, 20) : [])
              .map((q) => str(q, 400)),
          },
        };
      }),
    };
  });
}

// ---------- Diff entre versões (RN-32) ----------

function diffStages(prev, next, catalog) {
  const changes = [];
  const nm = (rid) => (rid ? (findAny(catalog, rid) || { name: '(removido)' }).name : '—');
  const prevStages = new Map((prev || []).map((st, i) => [st.id, { st, i }]));
  const nextStages = new Map(next.map((st, i) => [st.id, { st, i }]));
  for (const [sid, { st }] of nextStages) {
    const old = prevStages.get(sid);
    if (!old) changes.push({ kind: 'stage', change: 'added', name: st.name, details: [] });
    else if (old.st.name !== st.name) changes.push({ kind: 'stage', change: 'changed', name: st.name, details: [`renomeado de "${old.st.name}"`] });
  }
  for (const [sid, { st }] of prevStages) if (!nextStages.has(sid)) changes.push({ kind: 'stage', change: 'removed', name: st.name, details: [] });
  if (prev) {
    const order = (arr) => arr.filter((x) => nextStages.has(x.id) && prevStages.has(x.id)).map((x) => x.id).join(',');
    if (order(prev) !== order(next)) changes.push({ kind: 'stage', change: 'moved', name: 'Ordem dos estágios', details: ['estágios reordenados'] });
  }
  const pf = new Map(flatten(prev || []).map((f) => [f.def.id, f]));
  const nf = new Map(flatten(next).map((f) => [f.def.id, f]));
  for (const [pid, f] of nf) {
    const o = pf.get(pid);
    if (!o) { changes.push({ kind: 'phase', change: 'added', name: f.def.name, details: [`no estágio ${f.stage.name}${f.def.optional ? ', opcional' : ''}`] }); continue; }
    const d = [];
    const a = o.def; const b = f.def;
    if (o.stage.id !== f.stage.id) changes.push({ kind: 'phase', change: 'moved', name: b.name, details: [`de ${o.stage.name} para ${f.stage.name}`] });
    if (a.name !== b.name) d.push(`nome: ${a.name} → ${b.name}`);
    if (a.agent.id !== b.agent.id) d.push(`agente: ${nm(a.agent.id)} → ${nm(b.agent.id)}`);
    else if (a.agent.version !== b.agent.version) d.push(`agente ${nm(b.agent.id)}: ${a.agent.version} → ${b.agent.version}`);
    const sk = (x) => x.skills.map((r) => r.id).join(',');
    if (sk(a) !== sk(b)) d.push(`skills: ${a.skills.map((r) => nm(r.id)).join(', ') || '—'} → ${b.skills.map((r) => nm(r.id)).join(', ') || '—'}`);
    if (a.executorRoleId !== b.executorRoleId || a.approverRoleId !== b.approverRoleId) d.push('papéis alterados');
    const ins = (x) => x.inputs.map((i) => `${i.phaseId}:${i.required}`).sort().join(',');
    if (ins(a) !== ins(b)) d.push('entradas alteradas');
    if (a.artifact.fileName !== b.artifact.fileName || a.artifact.title !== b.artifact.title) d.push(`artefato: ${b.artifact.fileName}`);
    if ((a.artifact.typeKey || '') !== (b.artifact.typeKey || '')) d.push(`tipo de artefato: ${a.artifact.typeKey || 'automático'} → ${b.artifact.typeKey || 'automático'}`);
    if (a.optional !== b.optional) d.push(b.optional ? 'passou a ser opcional' : 'deixou de ser opcional');
    if ((a.onFail || 'bloquear') !== (b.onFail || 'bloquear')) d.push(b.onFail === 'seguir' ? 'passou a seguir mesmo se falhar' : 'passou a bloquear o estágio se falhar');
    if (!!(a.pullRequest && a.pullRequest.enabled) !== !!(b.pullRequest && b.pullRequest.enabled)) d.push(b.pullRequest && b.pullRequest.enabled ? 'passou a abrir PR ao aprovar' : 'deixou de abrir PR');
    const cv = (x) => JSON.stringify(x.conversation || { enabled: false, questions: [] });
    if (cv(a) !== cv(b)) d.push((b.conversation && b.conversation.enabled) ? 'roteiro da conversa com o PO alterado' : 'deixou de ser conversacional');
    if (d.length) changes.push({ kind: 'phase', change: 'changed', name: b.name, details: d });
  }
  for (const [pid, f] of pf) if (!nf.has(pid)) changes.push({ kind: 'phase', change: 'removed', name: f.def.name, details: [] });
  return changes;
}

// ---------- Ações ----------

function remapStages(stages) {
  const map = new Map();
  const copy = clone(stages);
  copy.forEach((st) => st.phases.forEach((p) => { const n = uid(); map.set(p.id, n); p.id = n; }));
  copy.forEach((st) => {
    st.id = uid();
    st.phases.forEach((p) => { p.inputs = p.inputs.filter((i) => map.has(i.phaseId)).map((i) => ({ ...i, phaseId: map.get(i.phaseId) })); });
  });
  return copy;
}

function uniqueKey(state, base) {
  let key = slugify(base) || 'workflow';
  if (key.length < 3) key = `${key}-wf`;
  const root = key;
  for (let n = 2; state.workflows.some((w) => w.key === key); n++) key = `${root}-${n}`.slice(0, 48);
  return key;
}

function blankStages() {
  return [{ id: uid(), name: 'Estágio 1', phases: [blankPhase(1)] }];
}
function blankPhase(n) {
  return {
    id: uid(), key: `fase-${n}`, name: `Fase ${n}`, executorRoleId: '', approverRoleId: '',
    agent: { id: '', version: '' }, skills: [], inputs: [],
    artifact: { fileName: `fase-${n}.md`, title: `Fase ${n}`, template: TEMPLATE },
    approval: { required: true, minApprovals: 1 }, optional: false, guidance: '',
    conversation: { enabled: false, questions: [] },
  };
}

function createWorkflow(state, data, ctx) {
  const errs = {};
  const name = len(errs, 'name', data && data.name, 2, 60, 'Nome');
  const description = len(errs, 'description', data && data.description, 0, 200, 'Descrição');
  if (state.workflows.some((w) => w.name.toLowerCase() === name.toLowerCase())) errs.name = 'Já existe um workflow com este nome.';
  throwIf(errs);
  let stages = blankStages();
  let basedOn = null;
  if (data.templateWorkflowId) {
    const src = getWorkflow(state, data.templateWorkflowId);
    const v = latest(src);
    if (!v) throw new ActionError('VALIDATION', 'O workflow de origem não tem versão publicada.');
    stages = remapStages(v.stages);
    basedOn = null;
  }
  const wf = {
    id: uid(), key: uniqueKey(state, name), name, description,
    versions: [], draft: { basedOn, updatedAt: ctx.now(), stages }, archived: false,
  };
  state.workflows.push(wf);
  addEvent(state, ctx, { type: 'workflow.created', text: `Workflow ${name} criado${data.templateWorkflowId ? ' a partir de outro workflow (derivado)' : ''}. Publique para usar em demandas.` });
  return wf;
}

function openDraft(state, wfId, ctx) {
  const wf = getWorkflow(state, wfId);
  if (wf.draft) return wf;
  const v = latest(wf);
  wf.draft = { basedOn: v ? v.number : null, updatedAt: ctx.now(), stages: v ? clone(v.stages) : blankStages() };
  addEvent(state, ctx, { type: 'draft.opened', text: `Rascunho de ${wf.name} aberto${v ? ` a partir da v${v.number}` : ''}.` });
  return wf;
}

/** Rascunho com o pipeline de exemplo até o PR (AI-DLC Padrão v3): o TL revisa e publica (RN-109). */
function openExampleDraft(state, wfId, ctx) {
  const wf = getWorkflow(state, wfId);
  if (wf.key !== 'ai-dlc-padrao') throw new ActionError('VALIDATION', 'O pipeline de exemplo é do workflow AI-DLC Padrão.');
  if (wf.draft) throw new ActionError('INVALID_TRANSITION', 'Este workflow já tem um rascunho aberto. Descarte ou publique antes de criar o rascunho de exemplo.');
  const fx = require('./fixture');
  fx.ensureBuiltinItems(state.catalog);
  const v = latest(wf);
  wf.draft = { basedOn: v ? v.number : null, updatedAt: ctx.now(), stages: fx.padraoStagesV4(), example: true };
  addEvent(state, ctx, { type: 'draft.opened', text: `Rascunho de ${wf.name} criado com o pipeline de exemplo até o pull request. Revise e publique.` });
  return wf;
}

function updateDraft(state, wfId, stages, ctx) {
  const wf = getWorkflow(state, wfId);
  if (!wf.draft) throw new ActionError('INVALID_TRANSITION', 'Este workflow não tem rascunho aberto.');
  wf.draft.stages = sanitizeStages(stages);
  wf.draft.updatedAt = ctx.now();
  return wf;
}

function discardDraft(state, wfId, ctx) {
  const wf = getWorkflow(state, wfId);
  if (!wf.draft) throw new ActionError('INVALID_TRANSITION', 'Não há rascunho para descartar.');
  wf.draft = null;
  addEvent(state, ctx, { type: 'draft.discarded', text: `Rascunho de ${wf.name} descartado.` });
  if (!wf.versions.length) {
    state.workflows.splice(state.workflows.indexOf(wf), 1); // workflow nunca publicado: some junto
  }
  return wf;
}

function requireTL(state, memberId) {
  const tl = state.workspace.roles.find((r) => r.key === 'TL');
  const m = state.workspace.members.find((x) => x.id === memberId);
  if (!m || !tl || m.roleId !== tl.id) {
    throw new ActionError('VALIDATION', 'Escolha um membro com papel TL como responsável (RN-35).', { publisherId: 'Escolha um TL.' });
  }
  return m;
}

function publishDraft(state, wfId, data, ctx) {
  const wf = getWorkflow(state, wfId);
  if (!wf.draft) throw new ActionError('INVALID_TRANSITION', 'Não há rascunho para publicar.');
  const { errors, warnings } = validateWorkflow(wf.draft.stages, state.catalog, state.workspace);
  if (errors.length) throw new ActionError('VALIDATION', `Corrija ${errors.length} erro(s) antes de publicar.`);
  if (warnings.length && !data.acknowledgeWarnings) {
    throw new ActionError('VALIDATION', 'Reconheça os avisos antes de publicar.', { acknowledgeWarnings: 'Marque que você leu os avisos.' });
  }
  const errs = {};
  const changelog = len(errs, 'changelog', data.changelog, 3, 500, 'Changelog');
  throwIf(errs);
  const tl = requireTL(state, data.publisherId);
  const stages = clone(wf.draft.stages);
  stages.forEach((st) => st.phases.forEach((p) => { // RN-31: trava versões atuais
    const ag = state.catalog.agents.find((a) => a.id === p.agent.id);
    p.agent.version = ag.version;
    p.skills = p.skills.map((r) => ({ id: r.id, version: state.catalog.skills.find((x) => x.id === r.id).version }));
  }));
  const prev = latest(wf);
  const number = prev ? prev.number + 1 : 1;
  wf.versions.push({ number, publishedAt: ctx.now(), changelog, publishedBy: { memberId: tl.id, name: tl.name }, stages });
  wf.draft = null;
  addEvent(state, ctx, { type: 'workflow.published', text: `${wf.name} v${number} publicado por ${tl.name} (TL). Demandas existentes continuam fixadas.` });
  return { wf, number };
}

function toggleArchive(state, wfId, publisherId, ctx) {
  const wf = getWorkflow(state, wfId);
  const tl = requireTL(state, publisherId);
  if (!wf.archived && state.workspace.defaultWorkflowId === wf.id) {
    throw new ActionError('VALIDATION', 'O workflow padrão da squad não pode ser arquivado (RN-34). Troque o padrão em Configurações.');
  }
  wf.archived = !wf.archived;
  addEvent(state, ctx, { type: 'workflow.archived', text: `${wf.name} ${wf.archived ? 'arquivado' : 'desarquivado'} por ${tl.name} (TL).` });
  return wf;
}

module.exports = { openExampleDraft,
  flatten, getWorkflow, latest, validateWorkflow, sanitizeStages, diffStages, createWorkflow, openDraft, updateDraft,
  discardDraft, publishDraft, toggleArchive, blankPhase, requireTL, requireText,
};
