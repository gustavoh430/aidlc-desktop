'use strict';
// Capacidades de uma fase (3.2), calculadas a partir do agente e das skills dela — não de campos da fase.
// A fase só diz QUEM executa e aprova, QUAL agente e QUAIS skills, em que ordem. O resto vem das definições:
//   consome / produz / layout / ferramentas / comandos / ao-concluir / pull-request.
// Fases antigas continuam funcionando: sem cabeçalho, valem as entradas da fase, o tipo de artefato e o
// "abrir PR" que a fase tinha.
const { capsOf } = require('./instructions');
const art = require('./artifacts');
const { TOOLS } = require('./manifest');

const READ_FNS = new Set(TOOLS['ler-codigo'].fns);

// Seção marcada como da skill nos tipos de exemplo (layouts lidos do texto não trazem a marca).
const BY_SKILL = new Set(art.BUILTIN.flatMap((t) => t.sections.filter((x) => x.bySkill).map((x) => x.key)));
const bySkill = (s) => !!(s && (s.bySkill || BY_SKILL.has(s.key)));

function itemsOf(catalog, def) {
  const agent = (catalog.agents || []).find((a) => a.id === def.agent.id) || null;
  const skills = (def.skills || []).map((r) => (catalog.skills || []).find((k) => k.id === r.id)).filter(Boolean);
  return { agent, skills };
}

function typeName(catalog, key) {
  const t = ((catalog && catalog.artifactTypes) || art.BUILTIN).find((x) => x.key === key) || art.BUILTIN.find((x) => x.key === key);
  return t ? t.name : key;
}

/**
 * @returns {{agent, skills, agentCaps, skillCaps[], consumes, produces, type, pr, applies, pauses, readsCode,
 *            runsCommands, writesCode, declared, warnings}}
 */
function phaseCaps(state, def) {
  const catalog = state.catalog || {};
  const { agent, skills } = itemsOf(catalog, def);
  const agentCaps = capsOf('agent', agent);
  const skillCaps = skills.map((k) => capsOf('skill', k));
  const all = [agentCaps, ...skillCaps];
  const names = [agent ? agent.name : 'agente', ...skills.map((k) => k.name)];
  const declared = all.some((m) => m.declared || m.layout.length);

  // Consome: o que o agente e as skills declaram (obrigatório se algum deles exige).
  const consumes = [];
  for (const m of all) for (const c of m.consumes) {
    const ex = consumes.find((x) => x.key === c.key);
    if (ex) ex.optional = ex.optional && c.optional; else consumes.push({ ...c });
  }
  // Produz e layout: os do agente; senão os das skills; senão o tipo de artefato da fase (legado).
  const legacy = art.typeForPhase(catalog, def);
  const produces = agentCaps.produces || (skillCaps.find((m) => m.produces) || {}).produces || (legacy ? legacy.key : null);
  let sections = agentCaps.layout.slice();
  // As seções das skills que o layout do agente não traz entram também (ex.: "architecture.md" só com a skill dela),
  // na ordem do tipo de artefato produzido quando ele as conhece.
  const agentHad = sections.length > 0;
  for (const m of skillCaps) for (const s of m.layout) if ((!agentHad || bySkill(s)) && !sections.some((x) => x.key === s.key)) sections.push(s);
  if (agentHad && produces) {
    const t = ((catalog.artifactTypes) || art.BUILTIN).find((x) => x.key === produces) || art.BUILTIN.find((x) => x.key === produces);
    if (t) {
      const pos = (k) => { const i = t.sections.findIndex((x) => x.key === k); return i < 0 ? 1e6 : i; };
      sections = sections.map((x, i) => [x, i]).sort((a, b) => (pos(a[0].key) - pos(b[0].key)) || (a[1] - b[1])).map((p) => p[0]);
    }
  }
  const type = sections.length
    ? { key: produces || def.key, name: produces ? typeName(catalog, produces) : def.name, sections, fromDefinition: true }
    : legacy;

  const pr = agentCaps.pr || (skillCaps.find((m) => m.pr) || {}).pr || (def.pullRequest && def.pullRequest.enabled ? 'ao-aprovar' : null);
  const applies = skillCaps.map((m, i) => (m.actions.includes('aplicar-no-workspace') ? names[i + 1] : null)).filter(Boolean);
  if (agentCaps.actions.includes('aplicar-no-workspace')) applies.unshift(names[0]);
  const pauses = all.map((m, i) => (m.actions.includes('pausar-para-aprovacao') ? names[i] : null)).filter(Boolean);
  const fns = new Set(all.flatMap((m) => m.fns));
  const readsCode = [...fns].some((f) => READ_FNS.has(f));
  const runsCommands = fns.has('executar_comando');
  const warnings = [];
  all.forEach((m, i) => m.warnings.forEach((w) => warnings.push(`${names[i]}: ${w}`)));
  if ((pr || applies.length) && !readsCode) warnings.push('A fase aplica código ou abre PR, mas ninguém nela lê o código: inclua "ferramentas: ler-codigo" no agente ou na skill.');
  return {
    agent, skills, agentCaps, skillCaps, names, consumes, produces, type, pr, applies, pauses, readsCode, runsCommands,
    writesCode: !!pr || applies.length > 0, perApp: all.some((m) => m.perApp), declared, warnings,
  };
}

/** Capacidades do passo i (0 = agente; 1.. = skills): acessos do agente + os da skill. */
function stepCaps(caps, i) {
  const own = i === 0 ? caps.agentCaps : caps.skillCaps[i - 1];
  const fns = new Set([...caps.agentCaps.fns, ...own.fns]);
  const commands = [...new Set([...caps.agentCaps.commands, ...own.commands])];
  return { own, fns: [...fns], commands, compile: own.compile || [], actions: own.actions, layout: own.layout, signals: own.signals || [], failBack: own.failBack || null };
}

/** Quem produziu o artefato aprovado de uma fase (provenance) ou, para artefatos antigos, a definição atual da fase. */
function producedBy(state, def, artifact) {
  if (artifact && artifact.provenance && artifact.provenance.produces) return artifact.provenance.produces;
  return phaseCaps(state, def).produces;
}

/**
 * Artefatos que a fase consome, achados na demanda: o último aprovado de cada chave, nas fases anteriores do workflow.
 * Sem "consome" declarado, valem as entradas da fase (legado).
 * @returns {{found:{key, optional, def, inst, artifact}[], missing:{key, optional}[], declared:boolean}}
 */
function consumedArtifacts(state, x, caps) {
  const c = caps || phaseCaps(state, x.def);
  const legacy = [];
  for (const inp of x.def.inputs || []) {
    const inst = x.demand.phases.find((i) => i.phaseId === inp.phaseId);
    const f = x.flat.find((y) => y.def.id === inp.phaseId);
    const a = inst && inst.artifacts.filter((z) => z.state === 'approved').pop();
    if (a && f) legacy.push({ key: producedBy(state, f.def, a), optional: !inp.required, def: f.def, inst, artifact: a });
  }
  if (!c.consumes.length) return { found: legacy, missing: [], unavailable: [], declared: false };
  const idx = x.flat.findIndex((f) => f.def.id === x.def.id);
  const before = x.flat.slice(0, idx < 0 ? x.flat.length : idx).reverse(); // a fase anterior mais próxima primeiro
  const found = [];
  const missing = [];
  for (const want of c.consumes) {
    let hit = null;
    for (const f of before) {
      const inst = x.demand.phases.find((i) => i.phaseId === f.def.id);
      const a = inst && inst.artifacts.filter((z) => z.state === 'approved').pop();
      if (a && producedBy(state, f.def, a) === want.key) { hit = { ...want, def: f.def, inst, artifact: a }; break; }
    }
    if (hit) found.push(hit); else missing.push(want);
  }
  // Workflows antigos: o que nenhuma fase deste workflow produz não bloqueia (fica como "indisponível").
  const producible = new Set(x.flat.map((f) => { try { return phaseCaps(state, f.def).produces; } catch (e) { return null; } }).filter(Boolean));
  const unavailable = missing.filter((m) => !producible.has(m.key));
  const blocking = missing.filter((m) => producible.has(m.key));
  // As entradas da fase (legado) continuam valendo junto do que foi declarado.
  for (const l of legacy) if (!found.some((f) => f.def.id === l.def.id)) found.push(l);
  return { found, missing: blocking, unavailable, declared: true };
}

/** Avisos de publicação do workflow: artefato consumido que nenhuma fase anterior produz (RN-112). */
function workflowWarnings(state, stages) {
  const out = [];
  const produced = new Set();
  const keysSoFar = new Set();
  for (const st of stages || []) {
    for (const def of st.phases || []) if (def.key) keysSoFar.add(def.key);
    const local = [];
    for (const def of st.phases || []) {
      let c;
      try { c = phaseCaps(state, def); } catch (e) { continue; }
      for (const w of c.warnings) out.push({ phaseId: def.id, field: 'definition', message: `${def.name}: ${w}` });
      // 0.11.0: "falha-volta-para" precisa apontar para esta fase ou uma anterior do workflow.
      [c.agentCaps, ...c.skillCaps].forEach((m, i) => {
        if (m.failBack && !keysSoFar.has(m.failBack)) out.push({ phaseId: def.id, field: 'definition', message: `${def.name}: ${c.names[i]} volta para "${m.failBack}" se falhar, mas não há fase com essa chave neste estágio ou antes; a falha fica na própria fase.` });
      });
      for (const want of c.consumes) {
        if (!want.optional && !produced.has(want.key)) out.push({ phaseId: def.id, field: 'consumes', message: `${def.name} consome "${want.key}", mas nenhuma fase anterior produz esse artefato.` });
      }
      if (c.produces) local.push(c.produces);
    }
    local.forEach((k) => produced.add(k));
  }
  return out;
}

module.exports = { phaseCaps, stepCaps, consumedArtifacts, producedBy, workflowWarnings, typeName };
