'use strict';
// O que as webviews recebem: estado + dados derivados calculados no host (validações, diffs, migrações).
const wf = require('./workflow');
const catalog = require('./catalog');
const { previewMigration } = require('./migration');
const { checklist } = require('./workspace');
const { permissionsView } = require('./permissions');
const { instructionsOf, toolsOf, capsOf } = require('./instructions');
const capsMod = require('./capabilities');
const mf = require('./manifest');
const appsMod = require('./apps');
const changes = require('./changes');
const artifacts = require('./artifacts');

function buildView(state, listings) {
  const pending = !state.workspace.setupCompletedAt;
  const view = {
    setupRequired: pending,
    checklist: checklist(state),
    marketplace: listings,
    validations: {}, diffs: {}, migrations: {}, usage: {}, updates: {}, permissions: {},
  };
  // RN-65: com a squad pendente, nenhuma demanda ou evento é exposto.
  view.state = pending ? Object.assign({}, state, { demands: [], events: [] }) : state;
  if (pending) return view;

  for (const w of state.workflows) {
    if (!w.draft) continue;
    view.validations[w.id] = wf.validateWorkflow(w.draft.stages, state.catalog, state.workspace);
    const last = wf.latest(w);
    view.diffs[w.id] = wf.diffStages(last ? last.stages : null, w.draft.stages, state.catalog);
  }
  for (const d of state.demands) {
    if (d.status !== 'active') continue;
    const w = state.workflows.find((x) => x.id === d.workflow.id);
    const last = w && wf.latest(w);
    if (last && last.number > d.workflow.version) {
      try { view.migrations[d.id] = previewMigration(state, d, last.number); } catch (e) { /* versão ausente: sem banner */ }
    }
  }
  // Instruções efetivas (as do item ou as de exemplo, pela chave): mostradas no detalhe do catálogo.
  view.instructions = {};
  for (const a of state.catalog.agents) view.instructions[a.id] = instructionsOf('agent', a);
  for (const x of state.catalog.skills) view.instructions[x.id] = instructionsOf('skill', x);
  for (const a of state.catalog.agents) view.usage[a.id] = catalog.references(state, 'agent', a.id);
  for (const x of state.catalog.skills) view.usage[x.id] = catalog.references(state, 'skill', x.id);
  // 2.9: tipos de artefato — uso, seções de cada skill e tipo automático por chave de fase
  for (const t of state.catalog.artifactTypes || []) view.usage[t.id] = catalog.references(state, 'artifactType', t.id);
  view.skillSections = {};
  for (const x of state.catalog.skills) view.skillSections[x.id] = artifacts.sectionsOf(x);
  view.autoTypes = artifacts.PHASE_TYPE;
  // 3.0: ferramentas dos agentes, rascunho de exemplo até o PR e arquivos da mudança de cada fase que abre PR
  view.agentTools = {};
  for (const a of state.catalog.agents) view.agentTools[a.id] = toolsOf(a);
  // 3.2: capacidades lidas das definições (itens) e calculadas por fase (agente + skills)
  const brief = (m) => ({
    declared: m.declared, consumes: m.consumes, produces: m.produces, tools: m.tools, commands: m.commands, actions: m.actions,
    pr: m.pr, model: m.model, signals: m.signals || [], failBack: m.failBack || null, layout: m.layout.map((x) => ({ title: x.title, required: x.required })), warnings: m.warnings,
  });
  view.itemCaps = {};
  for (const a of state.catalog.agents) view.itemCaps[a.id] = brief(capsOf('agent', a));
  for (const k of state.catalog.skills) view.itemCaps[k.id] = brief(capsOf('skill', k));
  view.manifestKeys = mf.KEYS;
  view.manifestTools = Object.fromEntries(Object.entries(mf.TOOLS).map(([k, v]) => [k, v.label]));
  view.manifestActions = mf.ACTIONS;
  view.manifestPr = mf.PR_WHEN;
  const phaseBrief = (p) => {
    try {
      const c = capsMod.phaseCaps(state, p);
      return { consumes: c.consumes, produces: c.produces, typeName: c.type ? c.type.name : null, pr: c.pr, applies: c.applies, pauses: c.pauses, readsCode: c.readsCode, runsCommands: c.runsCommands, writesCode: c.writesCode, legacyPr: !!(p.pullRequest && p.pullRequest.enabled), warnings: c.warnings };
    } catch (e) { return null; }
  };
  view.phaseCaps = {};
  view.exampleDraft = {};
  for (const w of state.workflows) {
    const m = (view.phaseCaps[w.id] = {});
    for (const v of w.versions) { m[v.number] = {}; for (const st of v.stages) for (const p of st.phases) m[v.number][p.id] = phaseBrief(p); }
    if (w.draft) { m.draft = {}; for (const st of w.draft.stages || []) for (const p of st.phases || []) m.draft[p.id] = phaseBrief(p); }
    const last = wf.latest(w);
    // banner do pipeline de exemplo: a última versão ainda não escreve código, ou usa o "abrir PR" fixo da 3.0
    const phases = last ? last.stages.flatMap((st) => st.phases) : [];
    const modular = phases.some((p) => { const c = m[last.number][p.id]; return c && c.writesCode && !c.legacyPr; });
    view.exampleDraft[w.id] = w.key === 'ai-dlc-padrao' && !w.draft && !w.archived && !modular;
  }
  view.codeChanges = {};
  for (const d of state.demands) {
    const w = state.workflows.find((x) => x.id === d.workflow.id);
    const v = w && w.versions.find((x) => x.number === d.workflow.version);
    if (!v) continue;
    for (const st of v.stages) for (const p of st.phases) {
      const pc = view.phaseCaps[w.id] && view.phaseCaps[w.id][v.number] && view.phaseCaps[w.id][v.number][p.id];
      if (!pc || !pc.writesCode) continue;
      const inst = d.phases.find((i) => i.phaseId === p.id);
      const art = inst && inst.artifacts[inst.artifacts.length - 1];
      if (!art) continue;
      const groups = appsMod.filesByApp(art.content); // uma por aplicação (0.8.0) ou uma só
      const slug = (r) => appsMod.slugOfRepo(r) || r;
      (view.codeChanges[d.id] = view.codeChanges[d.id] || {})[p.id] = {
        artifactId: art.id, summary: appsMod.summaryAll(groups), errors: groups.flatMap((g) => g.errors.map((e) => (g.repo ? `${slug(g.repo)}: ${e}` : e))).slice(0, 10),
        files: groups.flatMap((g) => g.files.map((f) => ({ app: g.repo ? slug(g.repo) : null, path: f.path, action: f.action, lines: f.content ? f.content.split('\n').length - 1 : 0 }))),
      };
    }
  }
  view.updates = catalog.updatesAvailable(state.catalog, listings);
  view.permissions = permissionsView(state);
  view.cancel = require('./lifecycle').canCancel(state);
  return view;
}

module.exports = { buildView };
