'use strict';
const { ActionError, uid, s, len, throwIf, isStr, REPO_RE, REPO_URL_RE, GIT_RE, EMAIL_RE, BRANCH_RE, addEvent } = require('./util');
const { exampleSquad } = require('./fixture');
const { latest } = require('./workflow');

const tlRole = (ws) => ws.roles.find((r) => r.key === 'TL');

function squadFieldErrors(errs, d, state) {
  const out = {};
  out.name = len(errs, 'name', d.name, 2, 60, 'Nome da squad');
  out.repo = s(d.repo);
  if (!REPO_URL_RE.test(out.repo) || out.repo.length > 300) errs.repo = out.repo ? 'Use owner/repo ou a URL de clone (https, ssh ou caminho local).' : 'Repositório de artefatos é obrigatório.';
  for (const f of ['harness', 'okf']) {
    out[f] = s(d[f]);
    if (out[f] && !REPO_RE.test(out[f])) errs[f] = 'Use o formato owner/repo.';
  }
  out.branch = s(d.branch) || 'main';
  if (!BRANCH_RE.test(out.branch)) errs.branch = 'Branch inválida.';
  out.channel = len(errs, 'channel', d.channel, 0, 80, 'Canal Teams');
  out.teamsSimulation = d.teamsSimulation !== false;
  out.defaultWorkflowId = isStr(d.defaultWorkflowId) ? d.defaultWorkflowId : null;
  const wf = state.workflows.find((w) => w.id === out.defaultWorkflowId);
  if (!wf || wf.archived || !latest(wf)) errs.defaultWorkflowId = 'Escolha um workflow publicado.';
  return out;
}

function memberErrors(errs, m, roles, prefix) {
  const p = prefix || '';
  const out = { id: isStr(m.id) && /^[A-Za-z0-9_-]{1,64}$/.test(m.id) ? m.id : uid() };
  out.name = len(errs, `${p}name`, m.name, 2, 80, 'Nome');
  out.roleId = isStr(m.roleId) ? m.roleId : '';
  if (!roles.some((r) => r.id === out.roleId)) errs[`${p}roleId`] = 'Escolha um papel.';
  out.git = s(m.git);
  if (!GIT_RE.test(out.git)) errs[`${p}git`] = 'Usuário GitHub: letras, números e hífen (até 39).';
  out.email = s(m.email);
  if (!EMAIL_RE.test(out.email) || out.email.length > 120) errs[`${p}email`] = 'E-mail inválido.';
  return out;
}

/** Checklist de RN-66, exibido no onboarding e na revisão. */
function checklist(state) {
  const ws = state.workspace;
  const tl = tlRole(ws);
  const wf = state.workflows.find((w) => w.id === ws.defaultWorkflowId);
  return [
    { key: 'name', label: 'Nome da squad', ok: s(ws.name).length >= 2 },
    { key: 'repo', label: 'Repositório de artefatos', ok: REPO_URL_RE.test(ws.repo || '') },
    { key: 'workflow', label: 'Workflow padrão publicado', ok: !!(wf && !wf.archived && latest(wf)) },
    { key: 'tl', label: 'Ao menos um membro com papel TL', ok: !!tl && ws.members.some((m) => m.roleId === tl.id) },
    { key: 'you', label: 'Indicação de quem é você', ok: ws.members.some((m) => m.id === ws.currentMemberId) },
  ];
}

// ---------- Onboarding (RN-65..67) ----------

function setupSave(state, step, data, ctx) {
  const ws = state.workspace;
  const d = data || {};
  if (step === 1) {
    const errs = {};
    const v = squadFieldErrors(errs, d, state);
    throwIf(errs, 'Revise os campos do passo 1.');
    Object.assign(ws, v);
    ws.setupStep = Math.max(ws.setupStep, 2);
  } else if (step === 2) {
    const errs = {};
    if (!Array.isArray(d.members) || d.members.length === 0) errs.members = 'Adicione ao menos um membro.';
    if (Array.isArray(d.members) && d.members.length > 50) errs.members = 'No máximo 50 membros.';
    const members = (d.members || []).slice(0, 50).map((m, i) => memberErrors(errs, m || {}, ws.roles, `m${i}.`));
    const tl = tlRole(ws);
    if (members.length && !members.some((m) => m.roleId === tl.id)) errs.tl = 'A squad precisa de ao menos um TL.';
    const currentMemberId = isStr(d.currentMemberId) ? d.currentMemberId : null;
    if (members.length && !members.some((m) => m.id === currentMemberId)) errs.you = 'Indique quem é você.';
    throwIf(errs, 'Revise a equipe.');
    ws.members = members;
    ws.currentMemberId = currentMemberId;
    ws.setupStep = 3;
  } else {
    throw new ActionError('VALIDATION', 'Passo inválido.');
  }
  return ws;
}

function setupFillExample(state) {
  const ex = exampleSquad();
  Object.assign(state.workspace, ex, { setupStep: 3 });
  return state.workspace;
}

function setupComplete(state, ctx) {
  const missing = checklist(state).filter((c) => !c.ok);
  if (missing.length) throw new ActionError('VALIDATION', `Falta: ${missing.map((c) => c.label).join(', ')}.`, Object.fromEntries(missing.map((c) => [c.key, `${c.label} é obrigatório.`])));
  state.workspace.setupCompletedAt = ctx.now();
  addEvent(state, ctx, { type: 'setup.completed', text: `Squad ${state.workspace.name} cadastrada. Funcionalidades liberadas.` });
  return state.workspace;
}

// ---------- Configurações e equipe depois do cadastro (RN-60, RN-61, RN-68) ----------

function settingsSave(state, data, ctx) {
  const ws = state.workspace;
  const errs = {};
  const v = squadFieldErrors(errs, data || {}, state);
  if (data && isStr(data.currentMemberId)) {
    if (!ws.members.some((m) => m.id === data.currentMemberId)) errs.currentMemberId = 'Membro inválido.';
    else v.currentMemberId = data.currentMemberId;
  }
  throwIf(errs, 'Revise os campos destacados (a squad precisa continuar completa, RN-68).');
  Object.assign(ws, v);
  addEvent(state, ctx, { type: 'settings.saved', text: 'Configurações da squad salvas.' });
  return ws;
}

function memberSave(state, data, ctx) {
  const ws = state.workspace;
  const errs = {};
  const m = memberErrors(errs, data || {}, ws.roles);
  throwIf(errs, 'Revise os dados do membro.');
  const idx = ws.members.findIndex((x) => x.id === m.id);
  const tl = tlRole(ws);
  if (idx >= 0 && ws.members[idx].roleId === tl.id && m.roleId !== tl.id && ws.members.filter((x) => x.roleId === tl.id).length === 1) {
    throw new ActionError('VALIDATION', 'Este é o único TL da squad. Cadastre outro TL antes de mudar o papel (RN-68).', { roleId: 'Único TL.' });
  }
  if (idx >= 0) ws.members[idx] = m; else ws.members.push(m);
  addEvent(state, ctx, { type: 'member.saved', text: `Membro ${m.name} ${idx >= 0 ? 'atualizado' : 'adicionado'}.` });
  return m;
}

function memberRemove(state, id, ctx) {
  const ws = state.workspace;
  const m = ws.members.find((x) => x.id === id);
  if (!m) throw new ActionError('NOT_FOUND', 'Membro não encontrado.');
  const tl = tlRole(ws);
  if (m.roleId === tl.id && ws.members.filter((x) => x.roleId === tl.id).length === 1) {
    throw new ActionError('VALIDATION', `${m.name} é o único TL da squad. Cadastre outro TL antes de remover (RN-68).`);
  }
  if (m.id === ws.currentMemberId) throw new ActionError('VALIDATION', `${m.name} está marcado como você. Indique outro membro antes de remover (RN-68).`);
  ws.members.splice(ws.members.indexOf(m), 1);
  addEvent(state, ctx, { type: 'member.removed', text: `Membro ${m.name} removido.` });
  return m;
}

function roleSave(state, data, ctx) {
  const ws = state.workspace;
  const d = data || {};
  const errs = {};
  const key = s(d.key);
  if (!/^[A-Za-z][A-Za-z0-9-]{1,15}$/.test(key)) errs.key = 'Sigla de 2 a 16 caracteres (ex.: UX).';
  else if (ws.roles.some((r) => r.key.toLowerCase() === key.toLowerCase() && r.id !== d.id)) errs.key = 'Já existe um papel com esta sigla.';
  const name = len(errs, 'name', d.name, 2, 40, 'Nome do papel');
  throwIf(errs);
  const existing = d.id ? ws.roles.find((r) => r.id === d.id) : null;
  if (existing && existing.builtin) throw new ActionError('VALIDATION', 'Papéis builtin não podem ser editados.');
  if (existing) Object.assign(existing, { key, name });
  else ws.roles.push({ id: uid(), key, name, builtin: false });
  addEvent(state, ctx, { type: 'role.saved', text: `Papel ${key} salvo.` });
  return true;
}

function roleRemove(state, id, ctx) {
  const ws = state.workspace;
  const r = ws.roles.find((x) => x.id === id);
  if (!r) throw new ActionError('NOT_FOUND', 'Papel não encontrado.');
  if (r.builtin) throw new ActionError('VALIDATION', 'Papéis builtin não podem ser removidos (RN-60).');
  const uses = (stages) => stages.some((st) => st.phases.some((p) => p.executorRoleId === id || p.approverRoleId === id));
  const inUse = ws.members.some((m) => m.roleId === id)
    || state.workflows.some((w) => (w.draft && uses(w.draft.stages)) || (!w.archived && w.versions.some((v) => uses(v.stages))));
  if (inUse) throw new ActionError('IN_USE', `O papel ${r.key} está em uso por membros, rascunhos ou versões publicadas.`);
  ws.roles.splice(ws.roles.indexOf(r), 1);
  addEvent(state, ctx, { type: 'role.removed', text: `Papel ${r.key} removido.` });
  return true;
}

module.exports = { checklist, setupSave, setupFillExample, setupComplete, settingsSave, memberSave, memberRemove, roleSave, roleRemove };
