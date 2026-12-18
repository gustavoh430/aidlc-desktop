'use strict';
// 0.8.0: várias aplicações na mesma demanda, sem cadastro. Um artefato anterior (normalmente o Solution Design)
// lista os repositórios na seção "Aplicações impactadas"; a fase marcada com "por-aplicacao: sim" roda uma vez por
// repositório, em paralelo, e junta as partes num único artefato, com um marcador por aplicação.
const changes = require('./changes');

const SECTION_RE = /^##\s+(aplica[çc](?:õ|o)es|reposit[óo]rios)\s+(impactad|envolvid)/i;
const MARK_RE = /^<!--\s*aidlc:aplicacao\s+(\S+)\s*-->\s*$/;
const URL_RE = /(https?:\/\/[^\s`|)>\]]+|git@[^\s`|)>\]]+|ssh:\/\/[^\s`|)>\]]+)/;
const SLUG_RE = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/;

/** owner/repo a partir de um texto (URL https/ssh ou owner/repo). */
function slugOfRepo(v) {
  const s = String(v || '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = s.match(/[:/]([^/:\s]+\/[^/:\s]+)$/);
  if (/^(https?:|git@|ssh:)/.test(s)) return m ? m[1] : '';
  return SLUG_RE.test(s) ? s : '';
}

/**
 * Primeiro repositório citado numa linha: URL, `owner/repo` entre crases ou a primeira célula/palavra.
 * @returns {{repo, raw}|null}  repo = owner/repo para o GitHub; a URL para outros servidores
 */
function repoInLine(line) {
  const norm = (u) => { const v = u.replace(/[.,;:]+$/, '').replace(/\.git$/, ''); return /^(https?:\/\/|git@|ssh:\/\/(git@)?)github\.com[/:]/i.test(v) ? slugOfRepo(v) : v; };
  const url = line.match(URL_RE);
  if (url && slugOfRepo(url[1].replace(/[.,;:]+$/, ''))) return { repo: norm(url[1]), raw: url[1] };
  for (const m of line.matchAll(/`([^`\s]+)`/g)) if (slugOfRepo(m[1])) return { repo: norm(m[1]), raw: `\`${m[1]}\`` };
  const cell = line.startsWith('|') ? line.split('|')[1] : line.replace(/^\s*[-*]\s+/, '').split(/\s+/)[0];
  const c = String(cell || '').replace(/[*`]/g, '').replace(/[:,;]+$/, '').trim();
  return slugOfRepo(c) ? { repo: norm(c), raw: String(cell).trim() } : null;
}

/**
 * Lê a seção "## Aplicações impactadas" (ou "Repositórios envolvidos") de um Markdown.
 * @returns {{repo:string, slug:string, note:string}[]} sem repetidos (pelo owner/repo)
 */
function parseApps(markdown) {
  const lines = String(markdown || '').split('\n');
  const out = [];
  let inSec = false;
  for (const line of lines) {
    if (/^##\s/.test(line)) { inSec = SECTION_RE.test(line); continue; }
    if (!inSec || /^\s*\|?\s*:?-{3,}/.test(line)) continue;
    const hit = repoInLine(line);
    if (!hit) continue;
    const repo = hit.repo;
    const slug = slugOfRepo(repo).toLowerCase();
    if (!slug || out.some((a) => a.slug === slug)) continue;
    const cells = line.startsWith('|') ? line.split('|').map((c) => c.trim()).filter(Boolean) : [];
    const note = (cells.length > 1 ? cells.slice(1).join(' · ') : line.replace(hit.raw, '').replace(/^[\s\-*`:|—–]+/, '')).replace(/`/g, '').trim().slice(0, 300);
    out.push({ repo, slug, note });
  }
  return out;
}

/**
 * Aplicações da demanda: a lista do artefato aprovado mais recente (de uma fase anterior a esta) que tem a seção.
 * @returns {{apps, source:{phase, file, version}|null}}
 */
function appsFor(state, x) {
  const stages = x.version.stages;
  const myIdx = stages.findIndex((st) => st.phases.some((p) => p.id === x.def.id));
  const cands = [];
  stages.forEach((st, si) => {
    if (si >= myIdx) return;
    for (const p of st.phases) {
      const inst = x.demand.phases.find((i) => i.phaseId === p.id);
      const a = inst && inst.artifacts.filter((y) => y.state === 'approved').pop();
      if (a) cands.push({ p, a, si });
    }
  });
  cands.sort((m, n) => n.si - m.si);
  for (const c of cands) {
    const apps = parseApps(c.a.content);
    if (apps.length) return { apps, source: { phase: c.p.name, file: c.a.fileName, version: c.a.version } };
  }
  return { apps: [], source: null };
}

/** Junta as partes de cada aplicação num artefato só. */
function joinParts(title, key, parts) {
  const head = `# ${title} · ${key}\n\n> Mudança em ${parts.length} aplicação(ões): ${parts.map((p) => `\`${p.repo}\``).join(', ')}. Cada parte abaixo é de um repositório; o PR de cada um sai da própria parte.\n`;
  const body = parts.map((p) => {
    const content = String(p.content || '').replace(/^#\s[^\n]*\n+/, '');
    return `<!-- aidlc:aplicacao ${p.repo} -->\n# Aplicação \`${p.repo}\`\n\n${content.trim()}\n`;
  });
  return [head, ...body].join('\n');
}

/** Separa as partes; null quando o artefato não é de várias aplicações. */
function splitParts(content) {
  const lines = String(content || '').split('\n');
  const parts = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(MARK_RE);
    if (m) { cur = { repo: m[1], lines: [] }; parts.push(cur); continue; }
    if (cur) cur.lines.push(line);
  }
  if (!parts.length) return null;
  return parts.map((p) => ({ repo: p.repo, content: p.lines.join('\n').replace(/^# Aplicação `[^`]*`\s*\n+/, '').trim() + '\n' }));
}

/** Arquivos de código do artefato, por aplicação (uma entrada com repo null quando não há partes). */
function filesByApp(content) {
  const parts = splitParts(content);
  if (!parts) { const p = changes.parseChanges(content); return [{ repo: null, files: p.files, errors: p.errors }]; }
  return parts.map((pt) => { const p = changes.parseChanges(pt.content); return { repo: pt.repo, files: p.files, errors: p.errors }; });
}

/** Resumo de todos os arquivos ("api: 2 arquivos (…) · app: 1 arquivo (…)"). */
function summaryAll(groups) {
  if (groups.length === 1 && !groups[0].repo) return changes.summary(groups[0].files);
  return groups.map((g) => `${g.repo}: ${changes.summary(g.files)}`).join(' · ');
}

module.exports = { parseApps, appsFor, joinParts, splitParts, filesByApp, summaryAll, slugOfRepo };
