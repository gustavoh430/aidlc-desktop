'use strict';
// Confere o app.asar de um pacote do electron-builder (Ruling P14):
//   node apps/desktop/scripts/check-asar.js [caminho do app.asar]
// Sem argumento, procura o app.asar na pasta release/ (macOS e Windows). Sai com 1 se faltar o loader do Monaco
// se faltar src/github-oauth.json ou se sobrar algo de `esm` (o pacote só deve levar `min`).
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const RELEASE = path.join(__dirname, '..', 'release');
const LOADER = 'node_modules/monaco-editor/min/vs/loader.js';
const OAUTH = 'src/github-oauth.json'; // Client ID do login GitHub (Ruling Q1)

function acharAsar(dir) {
  if (!fs.existsSync(dir)) return null;
  const pilha = [dir];
  while (pilha.length) {
    const atual = pilha.pop();
    for (const e of fs.readdirSync(atual, { withFileTypes: true })) {
      const p = path.join(atual, e.name);
      if (e.isFile() && e.name === 'app.asar') return p;
      if (e.isDirectory() && !e.name.endsWith('.asar')) pilha.push(p);
    }
  }
  return null;
}

// Função pura para o teste: devolve a lista de problemas.
function verificar(lista) {
  const norm = lista.map((f) => f.replace(/\\/g, '/').replace(/^\//, ''));
  const problemas = [];
  if (!norm.includes(LOADER)) problemas.push(`falta ${LOADER}`);
  if (!norm.includes(OAUTH)) problemas.push(`falta ${OAUTH}`);
  const esm = norm.filter((f) => /(^|\/)esm\//.test(f));
  if (esm.length) problemas.push(`${esm.length} caminho(s) em /esm/ (ex.: ${esm[0]})`);
  const dev = norm.filter((f) => /node_modules\/monaco-editor\/dev\//.test(f));
  if (dev.length) problemas.push(`${dev.length} caminho(s) em monaco-editor/dev/ (ex.: ${dev[0]})`);
  return problemas;
}

function main() {
  const alvo = process.argv[2] ? path.resolve(process.argv[2]) : acharAsar(RELEASE);
  if (!alvo || !fs.existsSync(alvo)) {
    console.error('app.asar não encontrado. Rode `npm run dist -w @aidlc/desktop` antes ou passe o caminho.');
    process.exit(1);
  }
  const lista = asar.listPackage(alvo, { isPack: false });
  const problemas = verificar(lista);
  if (problemas.length) {
    for (const p of problemas) console.error(`ERRO: ${p}`);
    process.exit(1);
  }
  console.log(`OK: ${alvo} (${lista.length} entradas): loader do Monaco presente, nenhum caminho /esm/.`);
}

if (require.main === module) main();
module.exports = { verificar };
