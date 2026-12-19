'use strict';
const artifacts = require('./artifacts');
const caps = require('./capabilities');
const { ActionError, uid, len, throwIf, addEvent } = require('./util');
const { flatten, getWorkflow, latest } = require('./workflow');
const { findAny } = require('./catalog');

const sigMod = require('./signals');

const DONE = (st) => st === 'approved' || st === 'skipped';
/** 0.11.0: a fase não segura o estágio (aprovada, pulada, ou falhou numa fase com "pode seguir se falhar"). */
const SETTLED = (inst, def) => DONE(inst.status) || (inst.status === 'failed' && !!def && def.onFail === 'seguir');

function findDemand(state, id) {
  const d = state.demands.find((x) => x.id === id);
  if (!d) throw new ActionError('NOT_FOUND', 'Demanda não encontrada.');
  return d;
}

function context(state, demand) {
  const wf = getWorkflow(state, demand.workflow.id);
  const version = wf.versions.find((v) => v.number === demand.workflow.version);
  if (!version) throw new ActionError('NOT_FOUND', 'Versão de workflow da demanda não encontrada.');
  return { wf, version, flat: flatten(version.stages) };
}

function phaseOf(state, demandId, phaseId) {
  const demand = findDemand(state, demandId);
  const ctxw = context(state, demand);
  const inst = demand.phases.find((p) => p.phaseId === phaseId);
  const f = ctxw.flat.find((x) => x.def.id === phaseId);
  if (!inst || !f) throw new ActionError('NOT_FOUND', 'Fase não encontrada nesta demanda.');
  return { demand, inst, def: f.def, stage: f.stage, stageIndex: f.stageIndex, ...ctxw };
}

function requireActive(demand) {
  if (demand.status === 'done') throw new ActionError('INVALID_TRANSITION', 'A demanda está concluída; nenhuma ação de execução é permitida (RN-47).');
}

function roleLabel(state, roleId) {
  const r = state.workspace.roles.find((x) => x.id === roleId);
  if (!r) return 'papel removido';
  const people = state.workspace.members.filter((m) => m.roleId === roleId).map((m) => m.name);
  return people.length ? `${r.key} (${people.join(', ')})` : r.key;
}

function currentMemberName(state) {
  const m = state.workspace.members.find((x) => x.id === state.workspace.currentMemberId);
  return m ? m.name : 'Usuário local';
}

function nextKey(state) {
  const counts = {};
  let max = 0;
  for (const d of state.demands) {
    const m = /^([A-Z][A-Z0-9]*)-(\d+)$/.exec(d.key);
    if (!m) continue;
    counts[m[1]] = (counts[m[1]] || 0) + 1;
  }
  const fromSquad = () => {
    const w = String(state.workspace.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^squad\s+/i, '').split(/\s+/)[0] || '';
    const k = w.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    return /^[A-Z]/.test(k) ? k : 'DEM';
  };
  const prefix = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || fromSquad();
  // Demandas canceladas saem do repositório, mas a chave delas não volta a ser usada (card do Jira, branches, PRs).
  const used = state.demands.map((d) => d.key).concat((state.workspace.canceledDemands || []).map((c) => c.key));
  for (const k of used) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(k);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}-${max + 1}`;
}

/** Papéis que podem cancelar uma demanda (se ninguém da squad tem nenhum deles, qualquer membro pode). */
const CANCEL_ROLES = ['TL', 'PO'];

function canCancel(state) {
  const roles = state.workspace.roles.filter((r) => CANCEL_ROLES.includes(r.key)).map((r) => r.id);
  const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId);
  if (!me) return { ok: false, reason: 'Indique quem é você em Configurações.' };
  if (roles.includes(me.roleId)) return { ok: true, reason: '' };
  if (!state.workspace.members.some((m) => roles.includes(m.roleId))) return { ok: true, reason: '' };
  return { ok: false, reason: `Só ${CANCEL_ROLES.join(' ou ')} cancela uma demanda (RN-118).` };
}

/**
 * RN-118: cancela a demanda e a apaga do repositório da squad (demanda, fases, artefatos, conversas e travas).
 * Exige digitar a chave da demanda; fica registrado quem cancelou, quando e por quê, e a chave não é reutilizada.
 */
function cancelDemand(state, data, ctx) {
  const d = findDemand(state, data && data.demandId);
  const perm = canCancel(state);
  if (!perm.ok) throw new ActionError('FORBIDDEN', perm.reason);
  if (String((data && data.confirmKey) || '').trim().toUpperCase() !== d.key) {
    throw new ActionError('VALIDATION', `Para cancelar, digite a chave da demanda (${d.key}).`, { confirmKey: `Digite ${d.key} para confirmar.` });
  }
  if (d.phases.some((p) => p.status === 'running')) {
    throw new ActionError('INVALID_TRANSITION', 'Há uma fase executando nesta demanda. Cancele a execução antes de cancelar a demanda.');
  }
  const reason = String((data && data.reason) || '').trim().slice(0, 300);
  const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId);
  state.demands = state.demands.filter((x) => x.id !== d.id);
  state.locks = (state.locks || []).filter((l) => l.demandId !== d.id);
  const log = Array.isArray(state.workspace.canceledDemands) ? state.workspace.canceledDemands : [];
  log.unshift({ key: d.key, title: d.title, canceledAt: ctx.now(), by: me ? me.name : '—', reason });
  state.workspace.canceledDemands = log.slice(0, 200);
  addEvent(state, ctx, { type: 'demand.canceled', text: `${d.key} cancelada por ${me ? me.name : '—'} e removida do repositório${reason ? `: ${reason}` : '.'}`, teams: true });
  return d;
}

// RN-40, RN-41
function createDemand(state, data, ctx) {
  const errs = {};
  const title = len(errs, 'title', data && data.title, 3, 120, 'Título');
  const wfId = (data && data.workflowId) || state.workspace.defaultWorkflowId;
  const wf = state.workflows.find((w) => w.id === wfId);
  if (!wf) errs.workflowId = 'Escolha um workflow.';
  else if (wf.archived) errs.workflowId = 'Workflow arquivado não aceita novas demandas.';
  else if (!latest(wf)) errs.workflowId = 'Este workflow ainda não tem versão publicada.';
  throwIf(errs);
  const v = latest(wf);
  const demand = {
    id: uid(), key: nextKey(state), title, createdAt: ctx.now(),
    workflow: { id: wf.id, version: v.number },
    phases: flatten(v.stages).map((f) => ({ phaseId: f.def.id, status: f.stageIndex === 0 ? 'ready' : 'locked', artifacts: [] })),
    currentStageId: v.stages[0].id, status: 'active',
  };
  state.demands.unshift(demand);
  addEvent(state, ctx, { type: 'demand.created', demandId: demand.id, text: `${demand.key} criada e fixada em ${wf.name} v${v.number}.` });
  return demand;
}

function missingInputs(demand, def, flat) {
  return (def.inputs || []).filter((i) => i.required).filter((i) => {
    const inst = demand.phases.find((p) => p.phaseId === i.phaseId);
    return !inst || inst.status !== 'approved';
  }).map((i) => (flat.find((f) => f.def.id === i.phaseId) || { def: { name: 'fase removida' } }).def.name);
}

/** Conferências comuns a quem vai gerar o artefato da fase: executar no app (startRun) ou entregar de fora (deliverExternal). */
function assertRunnable(state, x) {
  requireActive(x.demand);
  if (x.inst.status !== 'ready' && x.inst.status !== 'failed') throw new ActionError('INVALID_TRANSITION', `Só é possível executar uma fase pronta ou que falhou (estado atual: ${x.inst.status}).`);
  const conv = x.def.conversation;
  if (conv && conv.enabled && !(x.inst.conversation && x.inst.conversation.status === 'complete')) {
    throw new ActionError('INVALID_TRANSITION', `Conclua a conversa com o PO antes de gerar o artefato de ${x.def.name} (RN-73).`);
  }
  const miss = missingInputs(x.demand, x.def, x.flat);
  if (miss.length) throw new ActionError('INVALID_TRANSITION', `Entradas obrigatórias ainda não aprovadas: ${miss.join(', ')} (RN-43).`);
  // RN-112: os artefatos que o agente e as skills consomem precisam estar aprovados em fases anteriores.
  const cons = caps.consumedArtifacts(state, x);
  const req = cons.missing.filter((m) => !m.optional);
  if (req.length) throw new ActionError('INVALID_TRANSITION', `Faltam artefatos aprovados que o agente ou as skills de ${x.def.name} consomem: ${req.map((m) => m.key).join(', ')}. Aprove a fase que produz cada um (ou marque com "?" no cabeçalho para torná-lo opcional).`);
}

// RN-42, RN-43, RN-56
function startRun(state, demandId, phaseId, ctx, opts) {
  const o = opts || {};
  const x = phaseOf(state, demandId, phaseId);
  assertRunnable(state, x);
  const name = (rid) => (findAny(state.catalog, rid) || { name: rid }).name;
  const hasSkills = x.def.skills.length > 0;
  // 0.14.3: retomar do passo que falhou (o ponto de retomada da última falha) ou começar do início
  const cp = x.inst.status === 'failed' && o.resume && x.inst.resume ? x.inst.resume : null;
  if (!cp) delete x.inst.resume;
  delete x.inst.failure; // a nova execução decide; os relatórios a corrigir (toFix) vão para o prompt
  x.inst.status = 'running';
  x.inst.run = {
    startedAt: ctx.now(), progress: 0,
    steps: [{ kind: 'agent', refId: x.def.agent.id, name: name(x.def.agent.id), version: x.def.agent.version, status: 'running', progress: 0 }]
      .concat(x.def.skills.map((r, i) => ({ kind: 'skill', refId: r.id, name: name(r.id), version: r.version, status: i === 0 ? 'running' : 'queued', progress: 0 }))),
  };
  if (cp) {
    x.inst.run.resume = true;
    x.inst.run.resumeFrom = cp.stepName;
    x.inst.run.steps.forEach((st, i) => { if (i < cp.fromStep) { st.status = 'done'; st.progress = 100; } else st.status = i === cp.fromStep ? 'running' : 'queued'; });
  }
  const note = typeof o.note === 'string' ? o.note.trim() : '';
  if (note) x.inst.run.note = note; // sem limite: vai inteira para o modelo
  if (!hasSkills) x.inst.run.steps[0].status = 'running';
  addEvent(state, ctx, { type: 'phase.started', demandId, text: `${x.demand.key} · ${x.def.name}: ${cp ? `execução retomada de ${cp.stepName}` : 'execução iniciada'} (agente ${x.inst.run.steps[0].name}${hasSkills ? ` + ${x.def.skills.length} skill(s)` : ''})${note ? ', com orientação de quem executou' : ''}.` });
  ctx.effects.push({ type: 'run.start', demandId, phaseId, steps: x.inst.run.steps.length });
  return x;
}

function cancelRun(state, demandId, phaseId, ctx) {
  const x = phaseOf(state, demandId, phaseId);
  if (x.inst.status !== 'running') throw new ActionError('INVALID_TRANSITION', 'A fase não está em execução.');
  x.inst.status = 'ready';
  delete x.inst.run;
  addEvent(state, ctx, { type: 'phase.canceled', demandId, text: `${x.demand.key} · ${x.def.name}: execução cancelada; a fase voltou a pronta.` });
  ctx.effects.push({ type: 'run.stop', demandId, phaseId });
  return x;
}

/** RN-57: ao carregar, execuções interrompidas voltam a ready. */
function interruptRuns(state, ctx) {
  let n = 0;
  for (const d of state.demands) {
    for (const inst of d.phases) {
      if (inst.status !== 'running') continue;
      inst.status = 'ready';
      delete inst.run;
      n++;
      addEvent(state, ctx, { type: 'phase.interrupted', demandId: d.id, text: `${d.key}: execução interrompida (a extensão foi recarregada); a fase voltou a pronta.` });
    }
  }
  return n;
}

function render(tpl, vars) {
  return String(tpl).replace(/\{\{(\w+)\}\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

function transcript(conversation) {
  if (!conversation || !conversation.messages || !conversation.messages.length) return '_Sem conversa registrada._';
  return conversation.messages.map((m) => (m.role === 'po' ? `**PO (${m.by}):** ${m.text}` : `**Agente:** ${m.text}`)).join('\n\n');
}

/**
 * `generated`: resultado do pipeline real ({ content, model, steps }) ou texto; sem ele, usa o template (modo simulado).
 */
function completeRun(state, demandId, phaseId, ctx, generatedIn) {
  const gen = generatedIn && typeof generatedIn === 'object' ? generatedIn : { content: generatedIn };
  const generated = gen.content;
  const x = phaseOf(state, demandId, phaseId);
  if (x.inst.status !== 'running') return null; // cancelada no meio do caminho
  const run = x.inst.run;
  run.finishedAt = ctx.now();
  run.progress = 100;
  // 0.12.0: na falha, o passo que falhou fica "failed" e os seguintes "skipped" (não rodaram)
  const failAt = gen.failure ? run.steps.findIndex((st) => st.name === gen.failure.step) : -1;
  run.steps.forEach((st, i) => {
    if (failAt >= 0 && i === failAt) st.status = 'failed';
    else if (failAt >= 0 && i > failAt) { st.status = 'skipped'; st.progress = 0; } else { st.status = 'done'; st.progress = 100; }
  });
  const agentName = run.steps[0].name;
  const skillNames = run.steps.slice(1).map((st) => st.name);
  const approver = state.workspace.roles.find((r) => r.id === x.def.approverRoleId);
  const content = render(x.def.artifact.template, {
    phase: x.def.name, demandKey: x.demand.key, demandTitle: x.demand.title, workflow: x.wf.name, version: x.version.number,
    agent: `${agentName} ${run.steps[0].version}`, skills: skillNames.join(', ') || 'nenhuma',
    date: new Date(run.finishedAt).toLocaleString('pt-BR'), guidance: x.def.guidance || '—', approver: approver ? approver.key : '—',
  });
  let finalContent = content;
  const pc = caps.phaseCaps(state, x.def);
  const type = pc.type;
  if (type) { // modo simulado com tipo: o esqueleto já segue as seções do tipo
    finalContent = `# ${x.def.artifact.title} · ${x.demand.key}\n\n> Esqueleto simulado do tipo ${type.name} (sem modelo). Preencha cada seção.\n\n${type.sections.map((t) => `## ${t.title}\n\n_${t.guidance || (t.required ? 'Obrigatória.' : 'Opcional.')}_\n`).join('\n')}`;
  }
  const isConv = x.def.conversation && x.def.conversation.enabled;
  if (typeof generated === 'string' && generated.trim()) finalContent = generated.slice(0, 200 * 1024);
  else if (isConv) finalContent = `${content}\n## Conversa com o PO\n\n${transcript(x.inst.conversation)}\n`;
  const art = {
    id: uid(), version: x.inst.artifacts.length + 1, fileName: x.def.artifact.fileName, content: finalContent, createdAt: ctx.now(), state: 'draft',
    provenance: Object.assign({ workflowVersion: x.version.number, phaseKey: x.def.key, agent: agentName, skills: skillNames, simulated: !(typeof generated === 'string' && generated.trim()), model: typeof generated === 'string' && generated.trim() ? 'copilot' : undefined },
      gen.model ? { modelName: String(gen.model).slice(0, 80) } : {},
      gen.validation ? { validation: gen.validation } : {},
      gen.reads ? { codeReads: Number(gen.reads) || 0 } : {},
      pc.produces ? { produces: pc.produces } : {},
      gen.workspace && gen.workspace.branch ? { workspace: { branch: String(gen.workspace.branch).slice(0, 120), base: String(gen.workspace.base || '').slice(0, 120), files: (gen.workspace.files || []).slice(0, 60).map((f) => String(f).slice(0, 300)) } } : {},
      Array.isArray(gen.apps) && gen.apps.length ? { apps: gen.apps.slice(0, 12).map((a) => ({
        repo: String(a.repo || '').slice(0, 300), note: String(a.note || '').slice(0, 300), source: String(a.source || '').slice(0, 20), failed: String(a.failed || '').slice(0, 400),
        workspace: a.workspace && a.workspace.branch ? { branch: String(a.workspace.branch).slice(0, 120), base: String(a.workspace.base || '').slice(0, 120), files: (a.workspace.files || []).slice(0, 60).map((f) => String(f).slice(0, 300)) } : null,
        validation: a.validation ? { ok: !!a.validation.ok, missing: (a.validation.missing || []).slice(0, 20).map((m) => String(m).slice(0, 120)), code: a.validation.code || null } : null,
        reads: Number(a.reads) || 0,
      })) } : {},
      Array.isArray(gen.pauses) && gen.pauses.length ? { pauses: gen.pauses.slice(0, 10).map((p) => ({ step: String(p.step || '').slice(0, 60), by: String(p.by || '').slice(0, 60), at: String(p.at || ''), action: String(p.action || ''), note: String(p.note || '').slice(0, 300) })) } : {},
      Array.isArray(gen.commands) && gen.commands.length ? { commands: gen.commands.slice(0, 10).map((c) => ({ command: String(c.command || '').slice(0, 120), code: Number(c.code), ms: Number(c.ms) || 0 })) } : {},
      Array.isArray(gen.steps) ? { pipeline: gen.steps.slice(0, 20).map((st) => ({ name: String(st.name).slice(0, 60), chars: Number(st.chars) || 0, ms: Number(st.ms) || 0 })) } : {},
      Array.isArray(gen.signals) && gen.signals.length ? { signals: gen.signals.slice(0, 12).map(cleanSignal) } : {},
      run.note ? { retryNote: run.note } : {},
      run.resume ? { resumedFrom: run.resumeFrom } : {},
      gen.failure ? { failure: Object.assign(cleanSignal(gen.failure), {
        commands: (gen.failure.commands || []).slice(0, 3).map((c) => ({ command: String(c.command || '').slice(0, 160), code: c.code === null || c.code === undefined ? null : Number(c.code), tail: String(c.tail || '').slice(-2000) })),
      }) } : {}),
  };
  for (const a of x.inst.artifacts) if (a.state === 'draft') a.state = 'superseded';
  if (gen.failure) { // 0.11.0: o resultado fica guardado como "falhou", com o log; a fase não vai para revisão
    art.state = 'failed';
    x.inst.artifacts.push(art);
    markFailed(state, x, Object.assign({}, gen.failure, { log: gen.log, checkpoint: gen.checkpoint }), ctx, art);
    return art;
  }
  delete x.inst.resume;
  if (x.inst.toFix && x.inst.toFix.length) { // a falha que trouxe a demanda para cá foi tratada nesta execução
    art.provenance.fixes = x.inst.toFix.map((r) => ({ id: r.id, phaseName: r.phaseName, step: r.step, reason: r.reason }));
    delete x.inst.toFix;
  }
  clearReturns(x);
  x.inst.artifacts.push(art);
  x.inst.status = 'review';
  const warns = art.provenance.signals ? art.provenance.signals.filter((g) => g.level === 'atencao') : [];
  addEvent(state, ctx, { type: 'phase.review', demandId, text: `${x.demand.key} · ${x.def.name}: artefato ${art.fileName} v${art.version} pronto para revisão${warns.length ? ` com ${warns.length} advertência(s): ${warns.map(sigMod.signalLabel).join('; ')}` : ''}.` });
  // "pull-request: ao-concluir": o PR (rascunho) abre já, e a revisão da fase acontece sobre ele.
  if (pc.pr === 'ao-concluir' && !art.provenance.simulated) requestPullRequest(state, x, art, currentMemberName(state), ctx);
  return art;
}

const EXTERNAL_MAX_BYTES = 200 * 1024; // 204 800 bytes UTF-8

/** Texto de uma linha, sem controle nem formatação Unicode (bidi, largura zero), até 60 caracteres (sem partir emoji); vazio vira "agente externo". */
function cleanSource(v) {
  const t = typeof v === 'string'
    ? Array.from(v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim()).slice(0, 60).join('').trim()
    : '';
  return t || 'agente externo';
}

/**
 * Um agente externo (MCP, linha de comando) entrega o artefato da fase. Mesmas conferências de startRun; a fase vai para
 * "Em revisão" e NUNCA abre o PR aqui: com "pull-request: ao-concluir", ele sai em `approve`, depois da revisão humana.
 */
function deliverExternal(state, demandId, phaseId, data, ctx) {
  const x = phaseOf(state, demandId, phaseId);
  assertRunnable(state, x);
  const content = data && typeof data.content === 'string' ? data.content : '';
  const bytes = Buffer.byteLength(content, 'utf8');
  if (!content.trim() || bytes < 1 || bytes > EXTERNAL_MAX_BYTES) throw new ActionError('VALIDATION', 'O conteúdo do artefato precisa ter de 1 byte a 200 KB.');
  const pc = caps.phaseCaps(state, x.def);
  if (pc.type) {
    const v = artifacts.validate(content, pc.type);
    if (!v.ok) throw new ActionError('VALIDATION', `Faltam seções obrigatórias: ${v.missing.join(', ')}.`);
  }
  const source = cleanSource(data && data.source);
  const art = {
    id: uid(), version: x.inst.artifacts.length + 1, fileName: x.def.artifact.fileName, content, createdAt: ctx.now(), state: 'draft',
    provenance: Object.assign({ workflowVersion: x.version.number, phaseKey: x.def.key, agent: 'externo', skills: [], simulated: false, external: { source } },
      pc.produces ? { produces: pc.produces } : {}),
  };
  for (const a of x.inst.artifacts) if (a.state === 'draft') a.state = 'superseded';
  delete x.inst.failure;
  delete x.inst.resume;
  delete x.inst.run;
  if (x.inst.toFix && x.inst.toFix.length) {
    art.provenance.fixes = x.inst.toFix.map((r) => ({ id: r.id, phaseName: r.phaseName, step: r.step, reason: r.reason }));
    delete x.inst.toFix;
  }
  clearReturns(x);
  x.inst.artifacts.push(art);
  x.inst.status = 'review';
  addEvent(state, ctx, { type: 'phase.review', demandId, text: `${x.demand.key} · ${x.def.name}: artefato ${art.fileName} v${art.version} entregue por ${source} (agente externo) e pronto para revisão.` });
  return art;
}

/** O pipeline real falhou (sem modelo, sem permissão, tempo esgotado…): a fase fica "Falhou" (0.11.0), sem artefato. */
function failRun(state, demandId, phaseId, ctx, error) {
  const x = phaseOf(state, demandId, phaseId);
  if (x.inst.status !== 'running') return null;
  const e = error && typeof error === 'object' ? error : { message: String(error || 'erro desconhecido') };
  const run = x.inst.run;
  // 0.14.3: o passo que falhou fica "failed" e aparece na tela (antes a execução sumia e só dizia "execução")
  let at = -1;
  if (run && e.step) {
    at = Number.isInteger(e.stepIndex) && run.steps[e.stepIndex] && run.steps[e.stepIndex].name === e.step ? e.stepIndex : run.steps.findIndex((st) => st.name === e.step);
  }
  if (run && at >= 0) {
    run.finishedAt = ctx.now();
    run.steps.forEach((st, i) => {
      if (i < at) { st.status = 'done'; st.progress = 100; } else if (i === at) st.status = 'failed'; else { st.status = 'skipped'; st.progress = 0; }
    });
  } else delete x.inst.run;
  markFailed(state, x, { level: 'falha', cause: 'execucao', reason: String(e.message || 'erro desconhecido'), step: at >= 0 ? e.step : '', kind: at >= 0 ? (e.kind === 'agent' ? 'agent' : 'skill') : 'execucao',
    itemKey: e.itemKey || '', failBack: null, problems: e.problems, excerpt: e.excerpt, log: e.log, checkpoint: e.checkpoint, note: run && run.note }, ctx, null);
  return x;
}

const LOG_MAX = 100 * 1024;
const CHECKPOINT_MAX = 250 * 1024;

function cleanSignal(g) {
  const t = (v, n) => String(v || '').slice(0, n);
  return { level: g.level === 'falha' ? 'falha' : 'atencao', cause: g.cause ? t(g.cause, 20) : null, reason: t(g.reason, 4000), step: t(g.step, 80), kind: t(g.kind, 20), itemKey: t(g.itemKey, 60), repo: t(g.repo, 200) || undefined, forced: !!g.forced || undefined };
}

const pushFix = (inst, report) => { inst.toFix = (inst.toFix || []).concat(report).slice(-3); };
const clearReturns = (x) => { delete x.inst.returns; };

/**
 * RN-122 a RN-124: a execução falhou. A fase fica "Falhou" e segura o estágio, salvo se o workflow permitir seguir.
 * Falha por causa do código num item com "falha-volta-para" devolve a demanda àquela fase, com o relatório (até 3 vezes).
 */
function markFailed(state, x, f, ctx, art) {
  const { demand } = x;
  const report = sigMod.failureReport(Object.assign({}, f, { id: uid(), at: ctx.now(), phaseKey: x.def.key, phaseName: x.def.name }));
  x.inst.status = 'failed';
  x.inst.failure = { at: ctx.now(), step: report.step, kind: report.kind, cause: report.cause, reason: report.reason, repo: report.repo || undefined, artifactId: art ? art.id : null };
  // 0.14.3: log completo da execução (para "Ver o log completo") e os problemas um a um
  if (report.problems.length) x.inst.failure.problems = report.problems;
  if (f.log) x.inst.failure.log = String(f.log).slice(-LOG_MAX);
  const runNote = f.note || (x.inst.run && x.inst.run.note);
  if (runNote) x.inst.failure.note = runNote;
  // ponto de retomada: só quando a falha fica nesta fase (decidido abaixo) e o rascunho cabe no estado
  const cp = f.checkpoint && JSON.stringify(f.checkpoint).length <= CHECKPOINT_MAX ? f.checkpoint : null;
  if (cp) x.inst.resume = cp; else delete x.inst.resume;
  const where = report.step ? `${report.kind === 'agent' ? 'agente' : 'skill'} ${report.step}` : 'execução';
  const head = `Falha: ${demand.key} · ${x.def.name} falhou (${where}: ${report.reason.slice(0, 200)})`;
  if (x.def.onFail === 'seguir') { // RN-123: o workflow permite seguir mesmo com falha
    x.inst.failure.passed = true;
    addEvent(state, ctx, { type: 'phase.failed', demandId: demand.id, teams: true, text: `${head}. O workflow permite seguir: o estágio não fica preso por ela.` });
    closeStage(state, x, ctx);
    return;
  }
  let target = null;
  let note = '';
  if (report.cause === 'codigo' && f.failBack) {
    target = x.flat.find((y) => y.def.key === f.failBack && y.stageIndex <= x.stageIndex) || null;
    if (!target) note = ` A fase "${f.failBack}" indicada para a volta não existe antes desta; a falha fica aqui.`;
  }
  if (target && target.def.id !== x.def.id) {
    const k = f.itemKey || f.step || 'execucao';
    const n = (x.inst.returns && x.inst.returns[k]) || 0;
    if (n >= sigMod.MAX_RETURNS) { note = ` Já voltou ${n} vezes para ${target.def.name} por esta falha: a volta automática parou, decida o próximo passo.`; target = null; }
    else x.inst.returns = Object.assign({}, x.inst.returns, { [k]: n + 1 });
  }
  if (target && target.def.id !== x.def.id) delete x.inst.resume; // voltou para outra fase: esta roda do início depois
  if (!target || target.def.id === x.def.id) { // fica na própria fase; o relatório vai para a próxima execução dela
    pushFix(x.inst, report);
    addEvent(state, ctx, { type: 'phase.failed', demandId: demand.id, teams: true, text: `${head}. A fase fica "Falhou" e o próximo estágio não é liberado; corrija e execute de novo (o log vai junto).${note} Para ${roleLabel(state, x.def.executorRoleId)}.` });
    return;
  }
  // RN-124: volta para a fase indicada, levando o relatório; as fases depois dela voltam a bloqueadas.
  const tInst = demand.phases.find((i) => i.phaseId === target.def.id);
  pushFix(tInst, report);
  const later = x.flat.filter((y) => y.stageIndex > target.stageIndex);
  for (const y of later) {
    const inst = demand.phases.find((i) => i.phaseId === y.def.id);
    if (!inst || inst === x.inst) continue;
    if (inst.status === 'running') ctx.effects.push({ type: 'run.stop', demandId: demand.id, phaseId: inst.phaseId });
    inst.status = 'locked';
    delete inst.run;
    delete inst.skippedReason;
    for (const a of inst.artifacts) if (a.state === 'approved' || a.state === 'draft') a.state = 'superseded';
  }
  if (x.stageIndex > target.stageIndex) x.inst.status = 'locked'; // a fase que falhou volta a rodar depois da correção
  state.locks = (state.locks || []).filter((l) => !(l.demandId === demand.id && later.some((y) => y.def.id === l.phaseId)));
  const last = tInst.artifacts[tInst.artifacts.length - 1];
  if (last && last.state === 'approved') { last.state = 'returned'; last.decision = { by: 'pipeline', at: ctx.now(), note: `Falha em ${x.def.name}: ${report.reason}`.slice(0, 500) }; }
  tInst.status = 'ready';
  delete tInst.skippedReason;
  delete tInst.run;
  x.inst.failure.returnedTo = target.def.key || target.def.name;
  demand.status = 'active';
  demand.currentStageId = target.stage.id;
  const n = x.inst.returns[f.itemKey || f.step || 'execucao'];
  addEvent(state, ctx, { type: 'phase.failback', demandId: demand.id, teams: true,
    text: `${head}. A demanda voltou para ${target.def.name} com o log da falha (volta ${n} de ${sigMod.MAX_RETURNS})${later.length ? `; as fases seguintes voltaram a bloqueadas` : ''}. Para ${roleLabel(state, target.def.executorRoleId)}.` });
}

function closeStage(state, x, ctx) {
  const { demand, version } = x;
  const idx = version.stages.findIndex((st) => st.id === demand.currentStageId);
  const stage = version.stages[idx];
  if (!stage) return;
  const inst = (p) => demand.phases.find((i) => i.phaseId === p.id);
  const pending = stage.phases.filter((p) => !SETTLED(inst(p), p));
  if (pending.length) {
    addEvent(state, ctx, { type: 'stage.waiting', demandId: demand.id, text: `${demand.key} · ${x.def.name} concluída; estágio ${stage.name} aguardando: ${pending.map((p) => p.name).join(', ')}.` });
    return;
  }
  const next = version.stages[idx + 1];
  if (!next) {
    demand.status = 'done';
    demand.currentStageId = null;
    addEvent(state, ctx, { type: 'demand.done', demandId: demand.id, teams: true, text: `Conclusão: ${demand.key} · ${demand.title} foi concluída. Aviso para o time.` });
    return;
  }
  next.phases.forEach((p) => { inst(p).status = 'ready'; });
  demand.currentStageId = next.id;
  const roles = [...new Set(next.phases.map((p) => p.executorRoleId))];
  for (const rid of roles) {
    const phases = next.phases.filter((p) => p.executorRoleId === rid).map((p) => p.name).join(', ');
    addEvent(state, ctx, { type: 'handoff', demandId: demand.id, teams: true, text: `Handoff ${demand.key}: estágio ${stage.name} concluído → para ${roleLabel(state, rid)}: ${phases} pronta(s).` });
  }
}

// RN-44
function approve(state, demandId, phaseId, ctx) {
  const x = phaseOf(state, demandId, phaseId);
  requireActive(x.demand);
  const art = x.inst.artifacts[x.inst.artifacts.length - 1];
  if (x.inst.status !== 'review' || !art || art.state !== 'draft') throw new ActionError('INVALID_TRANSITION', 'Só é possível aprovar uma fase em revisão com artefato em rascunho.');
  const by = currentMemberName(state);
  art.state = 'approved';
  art.decision = { by, at: ctx.now(), note: '' };
  x.inst.status = 'approved';
  addEvent(state, ctx, { type: 'phase.approved', demandId, teams: true, text: `Aprovação: ${x.demand.key} · ${x.def.name} aprovada por ${by}. Para ${roleLabel(state, x.def.executorRoleId)}.` });
  const pc = caps.phaseCaps(state, x.def);
  if (pc.pr === 'ao-aprovar' || (pc.pr === 'ao-concluir' && !(x.inst.pr && (x.inst.pr.status === 'open' || x.inst.pr.status === 'pushed')))) requestPullRequest(state, x, art, by, ctx);
  closeStage(state, x, ctx);
  return x;
}

// RN-108: aprovar a fase que abre PR dispara, nesta máquina, a criação da branch, o commit, o push e o PR.
function requestPullRequest(state, x, art, by, ctx) {
  // por aplicação: só as que têm arquivos de código na parte delas (as sem tarefas ou que falharam ficam de fora)
  const apps = art.provenance && art.provenance.apps ? require('./apps').filesByApp(art.content).filter((g) => g.repo && g.files.length).map((g) => g.repo) : [];
  const prev = x.inst.pr && x.inst.pr.artifactId === art.id && x.inst.pr.apps ? x.inst.pr.apps : {};
  x.inst.pr = { status: 'pending', artifactId: art.id, artifactVersion: art.version, requestedBy: by, requestedAt: ctx.now() };
  if (apps.length) { // 0.8.0: um PR por aplicação; os já abertos numa tentativa anterior ficam
    x.inst.pr.expected = apps;
    x.inst.pr.apps = {};
    for (const r of apps) if (prev[r] && (prev[r].status === 'open' || prev[r].status === 'pushed')) x.inst.pr.apps[r] = prev[r];
  }
  ctx.effects.push({ type: 'pr.open', demandId: x.demand.id, phaseId: x.def.id });
}

/** Tentar de novo um PR que falhou (ou que ficou pendente porque a máquina fechou no meio). */
function retryPullRequest(state, demandId, phaseId, ctx) {
  const x = phaseOf(state, demandId, phaseId);
  const pc = caps.phaseCaps(state, x.def);
  const art = pc.pr === 'ao-concluir' && x.inst.status === 'review' ? x.inst.artifacts[x.inst.artifacts.length - 1] : x.inst.artifacts.filter((a) => a.state === 'approved').pop();
  if (!pc.pr || !art || (x.inst.status !== 'approved' && !(pc.pr === 'ao-concluir' && x.inst.status === 'review'))) throw new ActionError('INVALID_TRANSITION', 'Só uma fase que abre PR (aprovada, ou em revisão com "pull-request: ao-concluir") pode tentar de novo.');
  if (x.inst.pr && x.inst.pr.status === 'open') throw new ActionError('INVALID_TRANSITION', x.inst.pr.expected ? 'Os PRs de todas as aplicações já foram abertos.' : 'O PR desta fase já foi aberto.');
  requestPullRequest(state, x, art, currentMemberName(state), ctx);
  return x;
}

/** Resultado da criação do PR (mutação interna do host). */
function setPullRequest(state, demandId, phaseId, ctx, r) {
  const x = phaseOf(state, demandId, phaseId);
  const prev = x.inst.pr || {};
  const t = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  if (r.app && prev.expected) { // uma das aplicações
    const one = r.error
      ? { status: 'failed', error: t(r.error, 400), at: ctx.now(), branch: t(r.branch, 120), compareUrl: t(r.compareUrl, 2000) || undefined }
      : { status: r.url ? 'open' : 'pushed', url: t(r.url, 300), number: Number(r.number) || null, branch: t(r.branch, 120), base: t(r.base, 120), repo: t(r.repo, 200), draft: !!r.draft, files: Number(r.files) || 0, compareUrl: t(r.compareUrl, 2000) || undefined, at: ctx.now() };
    const apps = Object.assign({}, prev.apps, { [r.app]: one });
    const list = prev.expected.map((k) => apps[k]);
    const status = list.some((a) => !a) ? 'pending' : list.some((a) => a.status === 'failed') ? 'failed' : list.every((a) => a.status === 'open') ? 'open' : 'pushed';
    const first = list.find((a) => a && a.url) || list.find((a) => a && a.compareUrl) || {};
    x.inst.pr = Object.assign({}, prev, { apps, status, url: first.url || undefined, compareUrl: first.compareUrl || undefined, branch: first.branch || prev.branch, base: first.base || prev.base,
      error: list.filter((a) => a && a.status === 'failed').map((a, i) => a.error).join(' · ') || undefined, at: ctx.now() });
    const slug = String(r.app).replace(/^.*[/:]([^/:]+\/[^/:]+)$/, '$1');
    addEvent(state, ctx, r.error
      ? { type: 'pr.failed', demandId, text: `${x.demand.key} · ${x.def.name} · ${slug}: não foi possível abrir o PR (${t(r.error, 200)}).` }
      : { type: 'pr.opened', demandId, teams: true, text: r.url ? `${x.demand.key} · ${x.def.name} · ${slug}: PR #${r.number} aberto${r.draft ? ' como rascunho' : ''} (${r.branch} → ${r.base}): ${r.url}` : `${x.demand.key} · ${x.def.name} · ${slug}: branch ${r.branch} enviada; abra o PR pela página de comparação.` });
    return x;
  }
  if (r.error) {
    x.inst.pr = Object.assign({}, prev, { status: 'failed', error: t(r.error, 400), at: ctx.now(), branch: t(r.branch, 120) || prev.branch, compareUrl: t(r.compareUrl, 2000) || undefined });
    addEvent(state, ctx, { type: 'pr.failed', demandId, text: `${x.demand.key} · ${x.def.name}: não foi possível abrir o PR (${t(r.error, 200)}).` });
    return x;
  }
  x.inst.pr = Object.assign({}, prev, {
    status: r.url ? 'open' : 'pushed', url: t(r.url, 300), number: Number(r.number) || null, branch: t(r.branch, 120), base: t(r.base, 120),
    repo: t(r.repo, 200), draft: !!r.draft, files: Number(r.files) || 0, compareUrl: t(r.compareUrl, 2000) || undefined, at: ctx.now(), error: undefined,
  });
  addEvent(state, ctx, { type: 'pr.opened', demandId, teams: true, text: r.url
    ? `${x.demand.key} · ${x.def.name}: PR #${r.number} aberto${r.draft ? ' como rascunho' : ''} em ${r.repo} (${r.branch} → ${r.base}): ${r.url}`
    : `${x.demand.key} · ${x.def.name}: branch ${r.branch} enviada para ${r.repo || 'o remoto'}; abra o PR pela página de comparação.` });
  return x;
}

// RN-45
function reject(state, demandId, phaseId, note, ctx) {
  const x = phaseOf(state, demandId, phaseId);
  requireActive(x.demand);
  const errs = {};
  const text = len(errs, 'note', note, 3, 500, 'Nota da rejeição');
  throwIf(errs);
  const art = x.inst.artifacts[x.inst.artifacts.length - 1];
  if (x.inst.status !== 'review' || !art || art.state !== 'draft') throw new ActionError('INVALID_TRANSITION', 'Só é possível rejeitar uma fase em revisão.');
  const by = currentMemberName(state);
  art.state = 'rejected';
  art.decision = { by, at: ctx.now(), note: text };
  x.inst.status = 'ready';
  delete x.inst.run;
  addEvent(state, ctx, { type: 'phase.rejected', demandId, teams: true, text: `Rejeição: ${x.demand.key} · ${x.def.name} rejeitada por ${by}: "${text}". Para ${roleLabel(state, x.def.executorRoleId)}; só esta fase volta a pronta.` });
  return x;
}

// RN-46
function skip(state, demandId, phaseId, reason, ctx) {
  const x = phaseOf(state, demandId, phaseId);
  requireActive(x.demand);
  if (!x.def.optional) throw new ActionError('INVALID_TRANSITION', 'Só fases opcionais podem ser puladas.');
  if (x.inst.status !== 'ready') throw new ActionError('INVALID_TRANSITION', 'Só é possível pular uma fase pronta.');
  const errs = {};
  const text = len(errs, 'reason', reason, 3, 500, 'Justificativa');
  throwIf(errs);
  x.inst.status = 'skipped';
  x.inst.skippedReason = text;
  delete x.inst.run;
  addEvent(state, ctx, { type: 'phase.skipped', demandId, text: `${x.demand.key} · ${x.def.name} pulada por ${currentMemberName(state)}: "${text}".` });
  closeStage(state, x, ctx);
  return x;
}

/** Recalcula estágio atual e status a partir das fases (usado ao ler do Git, onde não são gravados). */
function recompute(state, demand) {
  let ctxw;
  try { ctxw = context(state, demand); } catch (e) { return demand; }
  const inst = (p) => demand.phases.find((i) => i.phaseId === p.id) || { status: 'locked' };
  const open = ctxw.version.stages.find((st) => st.phases.some((p) => !SETTLED(inst(p), p)));
  demand.currentStageId = open ? open.id : null;
  demand.status = open ? 'active' : 'done';
  // Os estágios anteriores estão concluídos: uma fase do estágio atual que ficou "bloqueada" (ex.: o arquivo
  // dela foi sobrescrito por outra janela ou veio de uma versão antiga) volta a pronta, como no handoff.
  if (open) for (const p of open.phases) { const i = demand.phases.find((x) => x.phaseId === p.id); if (i && i.status === 'locked') i.status = 'ready'; }
  return demand;
}

function findArtifact(state, demandId, artifactId) {
  const demand = findDemand(state, demandId);
  for (const inst of demand.phases) {
    const a = inst.artifacts.find((x) => x.id === artifactId);
    if (a) return { demand, inst, artifact: a };
  }
  throw new ActionError('NOT_FOUND', 'Artefato não encontrado.');
}

function demandProgress(demand) {
  const done = demand.phases.filter((p) => DONE(p.status)).length;
  return { done, total: demand.phases.length, pct: demand.phases.length ? Math.round((done / demand.phases.length) * 100) : 0 };
}

module.exports = {
  retryPullRequest, setPullRequest,
  DONE, SETTLED, markFailed, findDemand, context, phaseOf, createDemand, cancelDemand, canCancel, CANCEL_ROLES, startRun, assertRunnable, deliverExternal, cleanSource, cancelRun, interruptRuns, completeRun, failRun, approve, reject, skip,
  findArtifact, demandProgress, missingInputs, nextKey, roleLabel, transcript, recompute,
};
