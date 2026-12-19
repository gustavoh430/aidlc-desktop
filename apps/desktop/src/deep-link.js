'use strict';
// Links aidlc:// (Task 7). Só navegam dentro do app: nunca abrem URL nem arquivo.
const MAX = 200;
const CHAVE = /^[A-Z][A-Z0-9]{0,9}-\d{1,6}$/i;

/** → { kind: 'open' } | { kind: 'demand', key } | null. Aceita só aidlc://abrir e aidlc://demanda/<CHAVE> (barra final opcional). */
function parseDeepLink(raw) {
  if (typeof raw !== 'string' || raw.length > MAX) return null;
  if (raw.includes('%') || raw.includes('..') || raw.includes('?') || raw.includes('#') || raw.includes('\\')) return null;
  const m = /^aidlc:\/\/([^/]*)(?:\/(.*))?$/i.exec(raw);
  if (!m) return null;
  const host = m[1].toLowerCase();
  let rest = m[2] === undefined ? '' : m[2];
  if (rest.endsWith('/')) rest = rest.slice(0, -1);
  if (rest.includes('/')) return null;
  if (host === 'abrir') return rest === '' ? { kind: 'open' } : null;
  if (host === 'demanda' && CHAVE.test(rest)) return { kind: 'demand', key: rest.toUpperCase() };
  return null;
}

/** Guarda os links até `ready()` e depois aplica na hora, na ordem de chegada. Um `apply` que falha não derruba os outros. */
function createLinkQueue({ apply }) {
  let pronto = false;
  const fila = [];
  const aplicar = (raw) => { try { const r = apply(raw); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch (e) { /* o apply registra o próprio erro */ } };
  return {
    push(raw) { if (pronto) aplicar(raw); else fila.push(raw); },
    ready() {
      if (pronto) return;
      pronto = true;
      while (fila.length) aplicar(fila.shift());
    },
  };
}

/** Primeiro item do argv que começa com `aidlc:`. */
function linkDoArgv(argv) {
  return (Array.isArray(argv) ? argv : []).find((a) => typeof a === 'string' && /^aidlc:/i.test(a)) || null;
}

module.exports = { parseDeepLink, createLinkQueue, linkDoArgv, MAX };
