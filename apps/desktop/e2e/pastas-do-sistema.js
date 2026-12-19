'use strict';
// No Windows os clones gerenciados e as worktrees do PR vão para %LOCALAPPDATA%\aidlc\{r,a,w}, de propósito num caminho curto
// (repo.js: managedParents). O e2e aponta LOCALAPPDATA e APPDATA para pastas temporárias, para não sujar as do runner,
// mas curtas como as reais: uma pasta ao lado do userData (já fundo, com acento) estourava o limite de caminho do Windows.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const porUserData = new Map();

/** Mesmo userData, mesmas pastas: os testes recalculam a raiz gerenciada com o LOCALAPPDATA devolvido aqui. */
function pastasDoSistema(userData) {
  if (!porUserData.has(userData)) {
    porUserData.set(userData, {
      LOCALAPPDATA: fs.mkdtempSync(path.join(os.tmpdir(), 'al-')),
      APPDATA: fs.mkdtempSync(path.join(os.tmpdir(), 'ar-')),
    });
  }
  return porUserData.get(userData);
}

module.exports = { pastasDoSistema };
