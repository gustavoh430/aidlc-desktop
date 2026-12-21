'use strict';
// Mudanças de código dentro de um artefato (RN-106). Formato, um bloco por arquivo:
//
//   ### `src/main/java/App.java` (alterar)
//   ```java
//   …conteúdo COMPLETO do arquivo depois da mudança…
//   ```
//
// Ações: criar, alterar (conteúdo completo) e remover (sem bloco). Para arquivos que contêm ``` use ```` (4 crases).
// 0.14.2: criar e alterar gravam o arquivo inteiro do mesmo jeito, então a ação certa sai do repositório (existe →
// alterar; não existe → criar) e não trava a fase. Arquivo repetido no rascunho: vale o último bloco (o passo mais recente).
// Funções puras: o artefato aprovado é a fonte do commit do PR.

const HEAD = /^###\s+`?([^`\s]+?)`?\s*\((criar|alterar|remover)\)\s*$/i;
const OPEN = /^(\s*)(`{3,}|~{3,})(.*)$/;
const MAX_FILES = 40;
const MAX_TOTAL = 400 * 1024;

function badPath(p) {
  if (!p || p.length > 300) return 'caminho vazio ou longo demais';
  if (/^[/\\]|^[A-Za-z]:/.test(p)) return 'caminho absoluto';
  if (p.split(/[\\/]/).some((s) => s === '..' || s === '')) return 'caminho com ".." ou barras repetidas';
  if (p.split('/').includes('.git')) return 'a pasta .git não pode ser alterada';
  if (/[\u0000-\u001f]/.test(p)) return 'caractere inválido';
  return '';
}

/** Lê os blocos de arquivo do Markdown. Devolve { files: [{path, action, content, lang}], errors: [] }. */
function parseChanges(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const files = [];
  const errors = [];
  let outerFence = null; // ignora cabeçalhos dentro de blocos de código que não são de arquivo
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (outerFence) { if (closes(line, outerFence)) outerFence = null; continue; }
    const h = HEAD.exec(line);
    if (!h) { const o = OPEN.exec(line); if (o) outerFence = o[2]; continue; }
    const p = h[1].replace(/^\.\//, '');
    const action = h[2].toLowerCase();
    const bad = badPath(p);
    if (bad) { errors.push(`${p}: ${bad}`); continue; }
    const prev = files.findIndex((f) => f.path === p);
    if (prev >= 0) files.splice(prev, 1); // repetido: vale o último bloco
    if (action === 'remover') { files.push({ path: p, action, content: '', lang: '' }); continue; }
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const o = j < lines.length && OPEN.exec(lines[j]);
    if (!o) { errors.push(`${p}: falta o bloco de código com o conteúdo completo do arquivo`); continue; }
    const fence = o[2];
    const body = [];
    let k = j + 1;
    for (; k < lines.length; k++) { if (closes(lines[k], fence)) break; body.push(lines[k]); }
    if (k >= lines.length) { errors.push(`${p}: o bloco de código não foi fechado`); i = lines.length; break; }
    files.push({ path: p, action, content: `${body.join('\n')}\n`, lang: o[3].trim().split(/\s+/)[0] || '' });
    i = k;
  }
  if (files.length > MAX_FILES) errors.push(`mudança com ${files.length} arquivos; o máximo é ${MAX_FILES}`);
  const total = files.reduce((a, f) => a + f.content.length, 0);
  if (total > MAX_TOTAL) errors.push(`mudança com ${Math.round(total / 1024)} KB; o máximo é ${MAX_TOTAL / 1024} KB`);
  return { files, errors };
}

function closes(line, fence) {
  const t = line.trim();
  return t.length >= fence.length && t[0] === fence[0] && new RegExp(`^\\${fence[0]}{${fence.length},}$`).test(t);
}

/**
 * Confere a mudança contra o repositório: `exists(path)` → boolean. Devolve a lista de problemas.
 * criar/alterar: a ação é corrigida pela existência do arquivo (não é problema); remover: o arquivo precisa existir.
 */
function checkAgainst(parsed, exists) {
  const problems = parsed.errors.slice();
  for (const f of parsed.files) {
    const ex = exists(f.path);
    if (f.action === 'remover') { if (!ex) problems.push(`${f.path}: marcado como remover, mas não existe no repositório`); continue; }
    f.action = ex ? 'alterar' : 'criar';
  }
  if (!parsed.files.length) problems.push('nenhum arquivo de código no artefato');
  return problems;
}

/** Resumo de uma linha: "3 arquivos (1 criar, 2 alterar)". */
function summary(files) {
  const n = (a) => files.filter((f) => f.action === a).length;
  const parts = ['criar', 'alterar', 'remover'].filter((a) => n(a)).map((a) => `${n(a)} ${a}`);
  return `${files.length} arquivo${files.length === 1 ? '' : 's'}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/** Onde está cada bloco de arquivo no Markdown: { path, start, end } (linhas, inclusive). */
function blockRanges(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let outerFence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (outerFence) { if (closes(line, outerFence)) outerFence = null; continue; }
    const h = HEAD.exec(line);
    if (!h) { const o = OPEN.exec(line); if (o) outerFence = o[2]; continue; }
    const p = h[1].replace(/^\.\//, '');
    if (h[2].toLowerCase() === 'remover') { out.push({ path: p, start: i, end: i }); continue; }
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const o = j < lines.length && OPEN.exec(lines[j]);
    if (!o) { out.push({ path: p, start: i, end: i }); continue; }
    let k = j + 1;
    for (; k < lines.length; k++) if (closes(lines[k], o[2])) break;
    out.push({ path: p, start: i, end: Math.min(k, lines.length - 1) });
    i = k;
  }
  return { lines, ranges: out };
}

/** Bloco de um arquivo no formato obrigatório (cerca maior que qualquer sequência de crases do conteúdo). */
function renderBlock(f) {
  if (f.action === 'remover') return [`### \`${f.path}\` (remover)`];
  const runs = (String(f.content).match(/`{3,}/g) || []).map((x) => x.length);
  const fence = '`'.repeat(Math.max(3, ...runs.map((n) => n + 1)));
  const body = String(f.content).replace(/\n$/, '');
  return [`### \`${f.path}\` (${f.action === 'criar' ? 'criar' : 'alterar'})`, `${fence}${f.lang || ''}`, ...body.split('\n'), fence];
}

/**
 * 0.14.4: põe os arquivos corrigidos no rascunho. O bloco do mesmo arquivo é trocado (e as repetições somem);
 * arquivo novo entra depois do último bloco de arquivo. Assim o artefato continua com um bloco por arquivo.
 */
function upsertBlocks(md, files, opts) {
  let text = String(md || '').replace(/\r\n/g, '\n');
  const section = opts && opts.section ? String(opts.section).trim().toLowerCase() : '';
  const isH2 = (l) => /^##(?!#)\s+/.test(l);
  for (const f of files || []) {
    const { lines, ranges } = blockRanges(text);
    const same = ranges.filter((r) => r.path === f.path);
    const block = renderBlock(f);
    if (same.length) {
      const keep = same[same.length - 1];
      for (const r of same.slice(0, -1).reverse()) lines.splice(r.start, r.end - r.start + 1);
      const shift = same.slice(0, -1).reduce((a, r) => a + (r.end - r.start + 1), 0);
      lines.splice(keep.start - shift, keep.end - keep.start + 1, ...block);
      text = lines.join('\n');
      continue;
    }
    // incremento 7: com opts.section, o arquivo novo entra no fim dessa seção (a de código do passo), se ela existir
    const at = section ? lines.findIndex((l, k) => isH2(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === section && !ranges.some((r) => k > r.start && k <= r.end)) : -1;
    if (at >= 0) {
      let end = lines.findIndex((l, k) => k > at && isH2(l) && !ranges.some((r) => k > r.start && k <= r.end));
      if (end < 0) end = lines.length;
      while (end > at + 1 && !lines[end - 1].trim()) end--;
      lines.splice(end, 0, '', ...block, ...(end < lines.length ? [''] : []));
    } else if (ranges.length) {
      const last = ranges[ranges.length - 1];
      lines.splice(last.end + 1, 0, '', ...block);
    } else {
      lines.push('', ...block);
    }
    text = lines.join('\n');
  }
  return text;
}

module.exports = { parseChanges, checkAgainst, summary, badPath, upsertBlocks, blockRanges, MAX_FILES };
