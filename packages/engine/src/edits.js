'use strict';
// Modo agente (incremento 7): o modelo edita o código por ferramentas durante o passo. Nada vai para o disco aqui:
// cada mudança autorizada fica pendente até o fim do passo, quando a pipeline a põe no artefato como bloco de
// arquivo e segue pelo caminho de sempre (conferência, branch aidlc/…, compilação, pausa e PR).
const fs = require('fs');
const path = require('path');
const { badPath, MAX_FILES } = require('./core/changes');
const { resolveInside } = require('./codebase');

const MAX_TOTAL = 400 * 1024; // caracteres pendentes por passo, como os blocos de texto
const EDIT_FNS = ['escrever_arquivo', 'editar_arquivo', 'remover_arquivo'];

const EDIT_DEFS = [
  { name: 'escrever_arquivo', description: 'Cria um arquivo ou substitui o conteúdo inteiro de um arquivo do repositório da aplicação. A pessoa autoriza cada arquivo. A mudança fica pendente e entra no artefato no fim do passo.',
    inputSchema: { type: 'object', required: ['caminho', 'conteudo'], properties: {
      caminho: { type: 'string', description: 'Caminho relativo à raiz, ex.: src/main/java/App.java' },
      conteudo: { type: 'string', description: 'Conteúdo COMPLETO do arquivo.' } } } },
  { name: 'editar_arquivo', description: 'Troca um trecho de um arquivo existente. O trecho atual precisa aparecer exatamente uma vez (inclua linhas vizinhas para torná-lo único). A pessoa autoriza cada arquivo.',
    inputSchema: { type: 'object', required: ['caminho', 'trecho_atual', 'trecho_novo'], properties: {
      caminho: { type: 'string' },
      trecho_atual: { type: 'string', description: 'Texto exato que está no arquivo hoje.' },
      trecho_novo: { type: 'string', description: 'Texto que entra no lugar.' } } } },
  { name: 'remover_arquivo', description: 'Remove um arquivo do repositório da aplicação. A pessoa autoriza.',
    inputSchema: { type: 'object', required: ['caminho'], properties: { caminho: { type: 'string' } } } },
];

class EditError extends Error {}

/** Caminho normalizado (barra normal, sem "./" no começo) ou erro. */
function cleanPath(root, p) {
  if (typeof p !== 'string') throw new EditError('informe "caminho" como texto');
  const clean = p.trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  const bad = badPath(clean);
  if (bad) throw new EditError(`${bad}: ${p}`);
  const abs = resolveInside(root, clean); // fora da raiz, .git e arquivos de segredo
  if (abs === root) throw new EditError('informe um arquivo, não a raiz');
  return clean;
}

const countLines = (s) => (s ? s.replace(/\n$/, '').split('\n').length : 0);
const countOf = (hay, needle) => { let n = 0; for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) n++; return n; };

/**
 * Mudanças pendentes de um passo.
 * exists(p): o arquivo existia no repositório antes da fase? (decide criar × alterar, como a conferência dos blocos)
 * confirm({ path, action, lines, bytes }) → true para autorizar; qualquer outra resposta, ou erro, é recusa.
 */
function createEditStage({ root, exists, confirm }) {
  const pending = new Map(); // caminho → { path, action, content }

  function diskOf(p) {
    const abs = path.join(root, p);
    try {
      if (!fs.statSync(abs).isFile()) return null;
      return fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    } catch { return null; }
  }
  /** Conteúdo atual visto pelo modelo: o pendente; null se removido; senão o disco. */
  function current(p) {
    const e = pending.get(p);
    if (e) return e.action === 'remover' ? null : e.content;
    return diskOf(p);
  }
  function total(except) {
    let n = 0;
    for (const e of pending.values()) if (e.path !== except) n += (e.content || '').length;
    return n;
  }

  async function ask(entry) {
    let ok = false;
    try { ok = (await confirm({ path: entry.path, action: entry.action, lines: countLines(entry.content), bytes: Buffer.byteLength(entry.content || '') })) === true; } catch { ok = false; }
    return ok;
  }

  async function put(p, content) {
    if (!pending.has(p) && pending.size >= MAX_FILES) throw new EditError(`limite de ${MAX_FILES} arquivos por passo atingido`);
    if (total(p) + content.length > MAX_TOTAL) throw new EditError(`mudança grande demais: o passo passaria de ${MAX_TOTAL / 1024} KB`);
    const entry = { path: p, action: exists(p) ? 'alterar' : 'criar', content };
    if (!(await ask(entry))) return `A pessoa não autorizou alterar ${p}. Continue sem esta mudança e registre isso no artefato.`;
    pending.set(p, entry);
    return `Pendente: ${p} (${entry.action}, ${countLines(content)} linha(s)). Entra no artefato e no repositório no fim do passo.`;
  }

  const impl = {
    async escrever_arquivo(input) {
      const p = cleanPath(root, input.caminho);
      if (typeof input.conteudo !== 'string') throw new EditError('informe "conteudo" como texto');
      return put(p, input.conteudo.replace(/\r\n/g, '\n'));
    },
    async editar_arquivo(input) {
      const p = cleanPath(root, input.caminho);
      if (typeof input.trecho_atual !== 'string' || !input.trecho_atual || typeof input.trecho_novo !== 'string') throw new EditError('informe "trecho_atual" (não vazio) e "trecho_novo" como texto');
      const now = current(p);
      if (now == null) throw new EditError(`o arquivo não existe: ${p} (use escrever_arquivo para criar)`);
      const from = input.trecho_atual.replace(/\r\n/g, '\n');
      const n = countOf(now, from);
      if (!n) throw new EditError(`o trecho atual não foi encontrado em ${p}; leia o arquivo de novo e copie o texto exato`);
      if (n > 1) throw new EditError(`o trecho atual aparece ${n} vezes em ${p}; inclua linhas vizinhas para torná-lo único`);
      const i = now.indexOf(from);
      return put(p, now.slice(0, i) + input.trecho_novo.replace(/\r\n/g, '\n') + now.slice(i + from.length));
    },
    async remover_arquivo(input) {
      const p = cleanPath(root, input.caminho);
      const e = pending.get(p);
      if (e && e.action === 'criar') { pending.delete(p); return `Mudança pendente descartada: ${p} não será criado.`; }
      if (current(p) == null) throw new EditError(`o arquivo não existe: ${p}`);
      if (!exists(p)) throw new EditError(`${p} foi criado nesta fase; escreva-o de novo com o conteúdo certo em vez de removê-lo`);
      if (!pending.has(p) && pending.size >= MAX_FILES) throw new EditError(`limite de ${MAX_FILES} arquivos por passo atingido`);
      const entry = { path: p, action: 'remover', content: '' };
      if (!(await ask(entry))) return `A pessoa não autorizou remover ${p}. Continue sem esta mudança e registre isso no artefato.`;
      pending.set(p, entry);
      return `Pendente: ${p} (remover). Sai do repositório no fim do passo.`;
    },
  };

  return {
    defs: EDIT_DEFS,
    has: (name) => EDIT_FNS.includes(name),
    /** Erros viram texto para o modelo, como nas ferramentas de leitura. */
    async invoke(name, input) {
      const fn = impl[name];
      if (!fn) return `Ferramenta desconhecida: ${name}.`;
      try { return await fn(input || {}); } catch (e) { return `Erro: ${e.message}`; }
    },
    /** undefined: nada pendente (vale o disco); null: removido neste passo; texto: conteúdo pendente. */
    read(p) {
      let key;
      try { key = cleanPath(root, p); } catch { return undefined; }
      const e = pending.get(key);
      if (!e) return undefined;
      return e.action === 'remover' ? null : e.content;
    },
    files: () => [...pending.values()].map((e) => ({ ...e })),
    drain() { const out = [...pending.values()]; pending.clear(); return out; },
  };
}

module.exports = { createEditStage, EDIT_FNS, EDIT_DEFS, MAX_TOTAL };
