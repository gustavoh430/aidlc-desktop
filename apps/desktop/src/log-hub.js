'use strict';
// Log em anel com canais, máscara de segredos e assinantes. Sem Electron: o main.js liga `write` ao electron-log.
const CANAIS = new Set(['app', 'git', 'execucao', 'teams']);
const SEGREDOS = [
  [/gh[pousr]_[A-Za-z0-9]{20,}/g, '«segredo»'],
  [/github_pat_[A-Za-z0-9_]{20,}/g, '«segredo»'],
  [/sk-ant-[A-Za-z0-9_-]{10,}/g, '«segredo»'],
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@'], // URL com usuário:senha
  [/(Authorization\s*:\s*(?:(?:Basic|Token|Bearer|Digest|Negotiate)\s+)?)\S+/gi, '$1«segredo»'],
  [/Bearer\s+\S+/gi, 'Bearer «segredo»'],
  [/\btoken\s+(?:(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{8,}|[A-Za-z0-9._~+/=-]{20,})/gi, 'token «segredo»'], // valor com dígito, ou longo
];

function mascarar(texto) {
  let t = String(texto);
  for (const [re, por] of SEGREDOS) t = t.replace(re, por);
  return t;
}

function createLogHub({ write = () => {}, max = 2000 } = {}) {
  const linhas = [];
  const assinantes = new Set();

  function log(channel, text) {
    const canal = CANAIS.has(channel) ? channel : 'app';
    const linha = { at: new Date().toISOString(), channel: canal, text: mascarar(text) };
    linhas.push(linha);
    while (linhas.length > max) linhas.shift();
    try { write(`[${canal}] ${linha.text}`); } catch (e) { /* o log nunca derruba o app */ }
    for (const fn of [...assinantes]) {
      try { fn(linha); } catch (e) { /* idem */ }
    }
  }

  const lines = (channel) => (channel ? linhas.filter((l) => l.channel === channel) : linhas.slice());

  function subscribe(fn) {
    assinantes.add(fn);
    return () => { assinantes.delete(fn); };
  }

  return { log, lines, subscribe };
}

module.exports = { createLogHub };
