'use strict';
const path = require('node:path');

const RAIZES = new Set(['shell', 'media']);
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function resolveAppUrl(url, uiRoot) {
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
  const raiz = path.resolve(uiRoot);
  const alvo = path.resolve(raiz, ...segmentos);
  if (!alvo.startsWith(raiz + path.sep)) return null;
  return alvo;
}

function contentType(filePath) {
  return TIPOS[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

module.exports = { resolveAppUrl, contentType };
