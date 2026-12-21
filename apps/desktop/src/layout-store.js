'use strict';
// Layout da bancada (incremento 12): normaliza, lê e grava layout.json na pasta de dados.
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULTS, LIMITS, AREAS } = require('@aidlc/ui/media/workbench-layout.js');

const TETO = 10000; // nenhuma tela tem 10 mil px; o fit() ainda corta pelo máximo relativo

function padrao() {
  return { sidebar: DEFAULTS.sidebar, chat: DEFAULTS.chat, bottom: DEFAULTS.bottom, show: { ...DEFAULTS.show } };
}

/** Qualquer entrada vira um layout válido: números finitos e arredondados, booleanos de verdade. */
function normalizeLayout(raw) {
  const out = padrao();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const a of AREAS) {
    const n = raw[a];
    if (typeof n === 'number' && Number.isFinite(n)) out[a] = Math.round(Math.min(TETO, Math.max(LIMITS[a][0], n)));
  }
  const show = raw.show && typeof raw.show === 'object' ? raw.show : {};
  for (const a of AREAS) if (typeof show[a] === 'boolean') out.show[a] = show[a];
  return out;
}

function readLayout(file) {
  try {
    return normalizeLayout(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return padrao(); // ausente ou corrompido
  }
}

/** Escrita atômica: arquivo temporário na mesma pasta e rename. */
function writeLayout(file, layout) {
  const dados = JSON.stringify(normalizeLayout(layout), null, 2);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, dados);
  fs.renameSync(tmp, file);
}

module.exports = { normalizeLayout, readLayout, writeLayout };
