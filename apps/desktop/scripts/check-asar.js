'use strict';
// Confere o app.asar de um pacote do electron-builder (Ruling P14):
//   node apps/desktop/scripts/check-asar.js [caminho do app.asar]
// Sem argumento, procura o app.asar na pasta release/ (macOS e Windows). Sai com 1 se faltar o loader do Monaco
// se faltar src/github-oauth.json, os provedores, se houver runtime nativo (copilot-sdk-<plataforma>, .node) ou se sobrar o `esm` do Monaco (o pacote só deve levar `min`).
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const RELEASE = path.join(__dirname, '..', 'release');
const LOADER = 'node_modules/monaco-editor/min/vs/loader.js';
const OAUTH = 'src/github-oauth.json'; // Client ID do login GitHub (Ruling Q1)
// Provedores (incremento 4): o JavaScript tem de estar no pacote.
const PROVEDORES = ['index', 'claude', 'copilot', 'cli'].map((n) => `node_modules/@aidlc/providers/src/${n}.js`);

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
  for (const f of PROVEDORES) if (!norm.includes(f)) problemas.push(`falta ${f.replace('node_modules/@aidlc/', '')}`);
  // Sem módulo nativo (spec 6.5): vale também para dependências futuras.
  const rt = norm.filter((f) => /node_modules\/@microsoft\/copilot-sdk-[^/]+(\/|$)/.test(f));
  if (rt.length) problemas.push(`sem módulo nativo: ${rt.length} caminho(s) de copilot-sdk-<plataforma> (ex.: ${rt[0]})`);
  const nativos = norm.filter((f) => /\.node$/.test(f));
  if (nativos.length) problemas.push(`sem módulo nativo: ${nativos.length} arquivo(s) .node (ex.: ${nativos[0]})`);
  // Só o esm do Monaco (33 MB) é proibido; dependências como @babel/runtime e json-schema-to-ts (via @anthropic-ai/sdk) têm esm/ legítimo.
  const esm = norm.filter((f) => /node_modules\/monaco-editor\/esm\//.test(f));
  if (esm.length) problemas.push(`${esm.length} caminho(s) em monaco-editor/esm/ (ex.: ${esm[0]})`);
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
  console.log(`OK: ${alvo} (${lista.length} entradas): loader do Monaco presente, nenhum esm do Monaco, provedores presentes, nenhum módulo nativo.`);
}

if (require.main === module) main();
module.exports = { verificar };
