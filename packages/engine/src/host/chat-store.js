'use strict';
// Conversas do chat guardadas num arquivo JSON (chats.json no userData). Sem Electron.
// A escrita é atômica (tmp + rename) e serializada por uma fila de promessas; a leitura é síncrona, na criação.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LIMITS = { conversations: 200, messages: 200, userText: 8000, title: 60 };
const ROLES = new Set(['pessoa', 'agente', 'ferramenta']);
const TITULO_PADRAO = 'Nova conversa';

function erro(code, message) { const e = new Error(message); e.code = code; return e; }

function tituloDe(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!t) return TITULO_PADRAO;
  if (t.length <= LIMITS.title) return t;
  const corte = t.slice(0, LIMITS.title - 1);
  const espaco = corte.lastIndexOf(' ');
  return `${(espaco > 20 ? corte.slice(0, espaco) : corte).replace(/[\s,.;:]+$/, '')}…`;
}

function ler(file) {
  let bruto;
  try { bruto = fs.readFileSync(file, 'utf8'); } catch { return []; }
  try {
    const dados = JSON.parse(bruto);
    if (!dados || !Array.isArray(dados.conversations)) throw new Error('formato');
    return dados.conversations.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages));
  } catch {
    try { fs.writeFileSync(`${file}.corrompido`, bruto); } catch { /* sem cópia, segue vazio */ }
    return [];
  }
}

function createChatStore({ file, now = () => Date.now(), newId = () => crypto.randomUUID() }) {
  let conversas = ler(file);
  let fila = Promise.resolve();
  let failure = null;

  const clone = (c) => (c ? JSON.parse(JSON.stringify(c)) : null);
  const achar = (id) => conversas.find((c) => c.id === id) || null;
  const exigir = (id) => { const c = achar(id); if (!c) throw erro('NOT_FOUND', 'Conversa não encontrada.'); return c; };

  function gravar() {
    const texto = JSON.stringify({ version: 1, conversations: conversas });
    fila = fila.then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, texto);
      await fs.promises.rename(tmp, file);
      failure = null;
    }).catch(error => { failure = error; });
  }

  function aparar() {
    if (conversas.length <= LIMITS.conversations) return;
    conversas.sort((a, b) => b.updatedAt - a.updatedAt);
    conversas = conversas.slice(0, LIMITS.conversations);
  }

  return {
    list() {
      return conversas.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt }));
    },
    get(id) { return clone(achar(id)); },
    create() {
      const t = now();
      const c = { id: String(newId()), title: TITULO_PADRAO, createdAt: t, updatedAt: t, messages: [] };
      conversas.push(c);
      aparar();
      gravar();
      return clone(c);
    },
    append(id, message) {
      const c = exigir(id);
      const m = message || {};
      if (!ROLES.has(m.role)) throw erro('BAD_INPUT', 'Papel de mensagem inválido.');
      const content = String(m.content == null ? '' : m.content);
      if (m.role === 'pessoa' && content.length > LIMITS.userText) throw erro('TOO_LONG', `A mensagem passa de ${LIMITS.userText} caracteres.`);
      const msg = { role: m.role, content, at: now() };
      if (m.tool) msg.tool = { name: String(m.tool.name || ''), args: m.tool.args || {}, status: String(m.tool.status || ''), result: m.tool.result == null ? '' : String(m.tool.result) };
      if (m.role === 'pessoa' && c.title === TITULO_PADRAO && !c.messages.some((x) => x.role === 'pessoa')) c.title = tituloDe(content);
      c.messages.push(msg);
      if (c.messages.length > LIMITS.messages) c.messages.splice(0, c.messages.length - LIMITS.messages);
      c.updatedAt = msg.at;
      gravar();
      return clone(c);
    },
    rename(id, title) {
      const c = exigir(id);
      const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.title);
      if (!t) throw erro('BAD_INPUT', 'Título vazio.');
      c.title = t;
      gravar();
      return clone(c);
    },
    remove(id) {
      const n = conversas.length;
      conversas = conversas.filter((c) => c.id !== id);
      if (conversas.length === n) return false;
      gravar();
      return true;
    },
    /** Espera as gravações pendentes (testes e saída do app). */
    async flush() { await fila; if (failure) throw failure; },
    async retryFailed() { await fila; if (failure) gravar(); await fila; },
  };
}

module.exports = { createChatStore, LIMITS, tituloDe };
