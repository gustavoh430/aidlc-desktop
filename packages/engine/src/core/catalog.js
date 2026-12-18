'use strict';
const { instructionsOf } = require('./instructions');
const { ensureArtifactTypes, typeForPhase, sectionsOf } = require('./artifacts');
const { ActionError, uid, KEY_RE, s, len, throwIf, semverCmp, bumpPatch, addEvent, isStr } = require('./util');

const KINDS = { agent: 'agents', skill: 'skills', artifactType: 'artifactTypes' };
const LABEL = { agent: 'Agente', skill: 'Skill', artifactType: 'Tipo de artefato' };

function listOf(state, kind) {
  const k = KINDS[kind];
  if (!k) throw new ActionError('VALIDATION', 'Tipo de item inválido.');
  if (kind === 'artifactType') ensureArtifactTypes(state.catalog);
  return state.catalog[k];
}

function findItem(state, kind, id) {
  const item = listOf(state, kind).find((x) => x.id === id);
  if (!item) throw new ActionError('NOT_FOUND', `${LABEL[kind]} não encontrado.`);
  return item;
}

function findAny(catalog, id) {
  return catalog.agents.find((a) => a.id === id) || catalog.skills.find((x) => x.id === id) || null;
}

/** RN-02: skill compatível se compartilha ao menos uma tag com o agente. */
function isCompatible(agent, skill) {
  if (!agent || !skill) return false;
  return skill.tags.some((t) => agent.compatibleSkillTags.includes(t));
}

/** Onde um item é usado: versões publicadas de workflows não arquivados e rascunhos (RN-04). */
function references(state, kind, id) {
  const out = [];
  const typeKey = kind === 'artifactType' ? ((state.catalog.artifactTypes || []).find((t) => t.id === id) || {}).key : null;
  const uses = (stages) => stages.some((st) => st.phases.some((p) => {
    if (kind === 'artifactType') { const t = typeForPhase(state.catalog, p); return !!t && t.key === typeKey; }
    return kind === 'agent' ? p.agent && p.agent.id === id : p.skills.some((x) => x.id === id);
  }));
  for (const wf of state.workflows) {
    if (wf.draft && uses(wf.draft.stages)) out.push(`${wf.name} (rascunho)`);
    if (wf.archived) continue;
    for (const v of wf.versions) if (uses(v.stages)) out.push(`${wf.name} v${v.number}`);
  }
  return out;
}

function cleanTags(errs, field, value, label, required) {
  const arr = Array.isArray(value) ? value : (isStr(value) ? value.split(',') : []);
  const tags = [...new Set(arr.map((t) => s(t).toLowerCase()).filter(Boolean))];
  if (required && tags.length === 0) errs[field] = `Informe ao menos uma ${label}.`;
  else if (tags.length > 10) errs[field] = `No máximo 10 ${label}s.`;
  else if (tags.some((t) => !KEY_RE.test(t) || t.length > 30)) errs[field] = `Use ${label}s em kebab-case (ex.: security, quality).`;
  return tags;
}

const MAX_DESCRIPTION = 2000;       // resumo mostrado nos cards
const MAX_INSTRUCTIONS = 100000;    // prompt do agente / corpo da skill (RN-06, revisada em D-19)
const MODEL_RE = /^[\w.:-]{1,60}$/;

/** Ferramentas que um agente pode usar no pipeline (RN-105): "codigo" = ler o repositório da aplicação. */
const TOOLS = ['codigo'];

/** Cria ou edita agente/skill local: metadados e instruções enviadas ao modelo (RN-01, RN-03, RN-06). */
function saveItem(state, kind, data, ctx) {
  const list = listOf(state, kind);
  const d = data || {};
  const existing = d.id ? list.find((x) => x.id === d.id) : null;
  if (d.id && !existing) throw new ActionError('NOT_FOUND', `${LABEL[kind]} não encontrado.`);
  // 0.10.0: os itens de exemplo moram no repositório da squad e são dela: dá para editar (o arquivo .md muda).
  if (existing && existing.origin !== 'local' && existing.origin !== 'builtin') {
    throw new ActionError('VALIDATION', 'Itens do marketplace ou do Harness são somente leitura. Use "Duplicar como local".');
  }
  const errs = {};
  const key = s(d.key).toLowerCase();
  if (!KEY_RE.test(key) || key.length < 3 || key.length > 48) errs.key = 'Chave em kebab-case, de 3 a 48 caracteres (ex.: checklist-pix).';
  else if (list.some((x) => x.key === key && x.id !== d.id)) errs.key = 'Já existe um item com esta chave no catálogo.';
  const name = len(errs, 'name', d.name, 2, 60, 'Nome');
  const description = len(errs, 'description', d.description, 0, MAX_DESCRIPTION, 'Descrição');
  const instructions = typeof d.instructions === 'string' ? d.instructions.replace(/\r\n/g, '\n').trim() : '';
  if (instructions.length > MAX_INSTRUCTIONS) errs.instructions = `Instruções com no máximo ${MAX_INSTRUCTIONS.toLocaleString('pt-BR')} caracteres.`;
  const item = existing || { id: uid(), origin: 'local', version: '0.1.0', status: 'active' };
  if (kind === 'agent') {
    const tags = cleanTags(errs, 'compatibleSkillTags', d.compatibleSkillTags, 'tag', true);
    const roleKeys = Array.isArray(d.suggestedRoleKeys) ? d.suggestedRoleKeys.filter(isStr) : [];
    const known = new Set(state.workspace.roles.map((r) => r.key));
    if (roleKeys.some((r) => !known.has(r))) errs.suggestedRoleKeys = 'Papel desconhecido.';
    const model = s(d.model);
    if (model && !MODEL_RE.test(model)) errs.model = 'Use o identificador da família do modelo (ex.: gpt-4.1, claude-sonnet-4).';
    throwIf(errs, 'Revise os campos destacados.');
    const tools = Array.isArray(d.tools) ? [...new Set(d.tools.filter((t) => TOOLS.includes(t)))] : []; // RN-105
    Object.assign(item, { key, name, description, instructions, model, tools, compatibleSkillTags: tags, suggestedRoleKeys: roleKeys });
  } else {
    const tags = cleanTags(errs, 'tags', d.tags, 'tag', true);
    const inputs = cleanList(errs, 'inputs', d.inputs);
    const outputs = cleanList(errs, 'outputs', d.outputs);
    throwIf(errs, 'Revise os campos destacados.');
    const secs = Array.isArray(d.sections) ? [...new Set(d.sections.filter(isStr).map((x) => x.trim()))] : [];
    if (secs.length > 60 || secs.some((x) => !/^[a-z0-9-]{1,48}\/[a-z0-9-]{1,80}$/.test(x))) errs.sections = 'Seções inválidas: use tipo/seção.';
    throwIf(errs, 'Revise os campos destacados.');
    Object.assign(item, { key, name, description, instructions, tags, inputs, outputs, sections: secs });
  }
  if (existing) item.version = bumpPatch(item.version);
  else list.push(item);
  addEvent(state, ctx, { type: `${kind}.saved`, text: `${LABEL[kind]} local ${name} ${existing ? 'atualizado' : 'criado'} (v${item.version}).` });
  return item;
}

function cleanList(errs, field, value) {
  const arr = Array.isArray(value) ? value : (isStr(value) ? value.split(',') : []);
  const out = arr.map((x) => s(x)).filter(Boolean);
  if (out.length > 10 || out.some((x) => x.length > 60)) errs[field] = 'No máximo 10 itens de até 60 caracteres.';
  return out;
}

function toggleDeprecated(state, kind, id, ctx) {
  const item = findItem(state, kind, id);
  item.status = item.status === 'deprecated' ? 'active' : 'deprecated';
  addEvent(state, ctx, { type: `${kind}.status`, text: `${item.name} ${item.status === 'deprecated' ? 'marcado como deprecated' : 'reativado'}.` });
  return item;
}

function removeItem(state, kind, id, ctx) {
  const item = findItem(state, kind, id);
  const refs = references(state, kind, id);
  if (refs.length) {
    throw new ActionError('IN_USE', `${item.name} está em uso por: ${refs.join(', ')}. Marque como deprecated em vez de remover.`, null, { refs });
  }
  const list = listOf(state, kind);
  list.splice(list.indexOf(item), 1);
  addEvent(state, ctx, { type: `${kind}.removed`, text: `${item.name} ${item.origin === 'marketplace' ? 'desinstalado' : 'removido'} do catálogo.` });
  return item;
}

function duplicateAsLocal(state, kind, id, ctx) {
  const src = findItem(state, kind, id);
  const list = listOf(state, kind);
  let key = `${src.key}-local`.slice(0, 48);
  for (let n = 2; list.some((x) => x.key === key); n++) key = `${src.key}-local-${n}`.slice(0, 48);
  const copy = JSON.parse(JSON.stringify(src));
  if (kind !== 'artifactType') copy.instructions = instructionsOf(kind, src); // a cópia local leva as instruções efetivas
  if (kind === 'skill') copy.sections = sectionsOf(src).slice();
  if (kind === 'agent') copy.tools = require('./instructions').toolsOf(src).slice();
  Object.assign(copy, { id: uid(), key, name: `${src.name} (local)`.slice(0, 60), version: '0.1.0', origin: 'local', status: 'active' });
  delete copy.source;
  list.push(copy);
  addEvent(state, ctx, { type: `${kind}.duplicated`, text: `${src.name} duplicado como local (${key}).` });
  return copy;
}

// ---------- Marketplace simulado (RN-07..09) ----------

function searchMarketplace(listings, q) {
  const query = s(q && q.query).toLowerCase();
  return listings.filter((l) => {
    if (q && q.kind && q.kind !== 'all' && l.kind !== q.kind) return false;
    if (q && q.tag && !(l.tags || []).concat(l.compatibleSkillTags || []).includes(q.tag)) return false;
    if (q && q.verifiedOnly && !l.publisher.verified) return false;
    if (!query) return true;
    return [l.name, l.key, l.description, l.publisher.name].concat(l.tags || []).join(' ').toLowerCase().includes(query);
  });
}

function itemFromListing(listing, ctx) {
  const base = {
    id: uid(), key: listing.key, name: listing.name, description: listing.description, version: listing.version,
    origin: 'marketplace', source: { listingId: listing.id, publisher: listing.publisher.name, installedAt: ctx.now() },
    status: 'active',
  };
  // 0.10.0: a definição instalada vai para o repositório da squad (.aidlc/agentes|skills/<chave>.md)
  const def = require('./instructions').builtinDefinition(listing.kind, listing.key);
  if (def) base.instructions = def;
  if (listing.kind === 'agent') {
    return Object.assign(base, { suggestedRoleKeys: listing.suggestedRoleKeys || [], compatibleSkillTags: listing.compatibleSkillTags || [] });
  }
  return Object.assign(base, { tags: listing.tags || [], inputs: [], outputs: [] });
}

function install(state, listingId, recommendedSkillIds, ctx) {
  const listing = (ctx.listings || []).find((l) => l.id === listingId);
  if (!listing) throw new ActionError('NOT_FOUND', 'Item do marketplace não encontrado.');
  const list = listOf(state, listing.kind);
  const existing = list.find((x) => x.key === listing.key);
  if (existing) {
    throw new ActionError('CONFLICT', `Já existe ${listing.kind === 'agent' ? 'um agente' : 'uma skill'} com a chave "${listing.key}" no catálogo.`, null, { existingId: existing.id, kind: listing.kind });
  }
  const added = [itemFromListing(listing, ctx)];
  list.push(added[0]);
  const skipped = [];
  if (listing.kind === 'agent' && Array.isArray(recommendedSkillIds)) {
    const allowed = new Set((listing.recommendedSkillKeys || []).map((k) => `mk-${k}`));
    for (const sid of recommendedSkillIds) {
      if (!allowed.has(sid)) continue;
      const sl = ctx.listings.find((l) => l.id === sid && l.kind === 'skill');
      if (!sl) continue;
      if (state.catalog.skills.some((x) => x.key === sl.key)) { skipped.push(sl.name); continue; }
      const item = itemFromListing(sl, ctx);
      state.catalog.skills.push(item);
      added.push(item);
    }
  }
  addEvent(state, ctx, {
    type: 'marketplace.installed',
    text: `Instalado do marketplace (simulado): ${added.map((a) => `${a.name} ${a.version}`).join(', ')}${skipped.length ? `. Já instaladas: ${skipped.join(', ')}` : ''}.`,
  });
  return { added, skipped };
}

function updatesAvailable(catalog, listings) {
  const out = {};
  for (const item of catalog.agents.concat(catalog.skills)) {
    if (item.origin !== 'marketplace' || !item.source) continue;
    const l = listings.find((x) => x.id === item.source.listingId);
    if (l && semverCmp(l.version, item.version) > 0) out[item.id] = { version: l.version, changelog: l.changelog };
  }
  return out;
}

function updateItem(state, kind, id, ctx) {
  const item = findItem(state, kind, id);
  const upd = updatesAvailable({ agents: kind === 'agent' ? [item] : [], skills: kind === 'skill' ? [item] : [] }, ctx.listings || [])[id];
  if (!upd) throw new ActionError('INVALID_TRANSITION', 'Não há atualização disponível para este item.');
  const from = item.version;
  const listing = ctx.listings.find((x) => x.id === item.source.listingId);
  item.version = listing.version;
  item.description = listing.description;
  if (kind === 'agent') item.compatibleSkillTags = listing.compatibleSkillTags || item.compatibleSkillTags;
  else item.tags = listing.tags || item.tags;
  item.source.updatedAt = ctx.now();
  addEvent(state, ctx, { type: `${kind}.updated`, text: `${item.name} atualizado de ${from} para ${item.version}. Versões publicadas continuam travadas (RN-09).` });
  return item;
}

module.exports = { TOOLS,
  findItem, findAny, isCompatible, references, saveItem, toggleDeprecated, removeItem, duplicateAsLocal,
  searchMarketplace, install, updatesAvailable, updateItem,
};
