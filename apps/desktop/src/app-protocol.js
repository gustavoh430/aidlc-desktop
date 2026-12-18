'use strict';
const path = require('node:path');

// `monaco` não é uma pasta de uiRoot: vem de roots.monaco (a pasta `min` do monaco-editor, Ruling P9).
const RAIZES = new Set(['shell', 'media', 'monaco']);
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function resolveAppUrl(url, uiRoot, roots = {}) {
  if (typeof url !== 'string') return null;
  const m = /^app:\/\/([^/?#]*)(\/[^?#]*)?(?:[?#].*)?$/.exec(url);
  if (!m || m[1] !== 'ui' || !m[2]) return null;
  const partes = m[2].slice(1).split('/');
  const segmentos = [];
  for (const bruto of partes) {
    let seg;
    try {
      seg = decodeURIComponent(bruto);
    } catch {
      return null;
    }
    if (!seg || seg === '.' || seg === '..' || /[\\/\0]/.test(seg)) return null;
    segmentos.push(seg);
  }
  if (segmentos.length < 2 || !RAIZES.has(segmentos[0])) return null;
  let raiz = path.resolve(uiRoot);
  let resto = segmentos;
  if (segmentos[0] === 'monaco') {
    if (!roots || typeof roots.monaco !== 'string' || !roots.monaco) return null;
    raiz = path.resolve(roots.monaco);
    resto = segmentos.slice(1);
  }
  const alvo = path.resolve(raiz, ...resto);
  if (!alvo.startsWith(raiz + path.sep)) return null;
  return alvo;
}

function contentType(filePath) {
  return TIPOS[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

module.exports = { resolveAppUrl, contentType };
