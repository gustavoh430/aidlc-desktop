'use strict';
// Confere o app.asar de um pacote do electron-builder (Ruling P14):
//   node apps/desktop/scripts/check-asar.js [caminho do app.asar]
// Sem argumento, procura o app.asar na pasta release/ (macOS e Windows). Sai com 1 se faltar o loader do Monaco
// se faltar src/github-oauth.json, os provedores, assets/tray/, se houver runtime nativo (copilot-sdk-<plataforma>, .node) ou se sobrar o `esm` do Monaco (o pacote só deve levar `min`).
// Também confere app.asar.unpacked (D5): o comando aidlc e o MCP rodam no Node da pessoa, que não lê asar. Exige @aidlc/cli, @aidlc/mcp e
// cada pacote do fechamento de dependências de @aidlc/cli (calculado pelos package.json instalados), sem módulo nativo.
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const RELEASE = path.join(__dirname, '..', 'release');
const LOADER = 'node_modules/monaco-editor/min/vs/loader.js';
const TRAY = 'assets/tray/';
const OAUTH = 'src/github-oauth.json'; // Client ID do login GitHub (Ruling Q1)
// Provedores (incremento 4): o JavaScript tem de estar no pacote.
const CLI = 'node_modules/@aidlc/cli/src/cli.js';
const MCP = 'node_modules/@aidlc/mcp/src/server.js';
const PROVEDORES = ['index', 'claude', 'copilot', 'cli'].map((n) => `node_modules/@aidlc/providers/src/${n}.js`);

// Incremento 6: processo utilitário das fases, atualizador e CSS dos temas gerado de tokens.json.
const WORKER = 'src/phase-worker.js';
const CSS = 'node_modules/@aidlc/ui/media/styles.css';
// Arquivos que updates.js carrega por caminho (daqui('electron-updater/out/...')) e a dependência que resolve a partir do electron-updater.
const UPDATER = ['package.json', 'out/main.js', 'out/electronHttpExecutor.js', 'out/providers/PrivateGitHubProvider.js'].map((f) => `node_modules/electron-updater/${f}`);
const BUILDER_UTIL = 'node_modules/builder-util-runtime/package.json';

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

// Sem módulo nativo (spec 6.5): vale também para dependências futuras e para app.asar.unpacked.
function semNativo(norm, problemas) {
  const rt = norm.filter((f) => /node_modules\/@microsoft\/copilot-sdk-[^/]+(\/|$)/.test(f));
  if (rt.length) problemas.push(`sem módulo nativo: ${rt.length} caminho(s) de copilot-sdk-<plataforma> (ex.: ${rt[0]})`);
  const nativos = norm.filter((f) => /\.node$/.test(f));
  if (nativos.length) problemas.push(`sem módulo nativo: ${nativos.length} arquivo(s) .node (ex.: ${nativos[0]})`);
}

// Função pura para o teste: devolve a lista de problemas.
function verificar(lista) {
  const norm = lista.map((f) => f.replace(/\\/g, '/').replace(/^\//, ''));
  const problemas = [];
  if (!norm.includes(LOADER)) problemas.push(`falta ${LOADER}`);
  if (!norm.includes(OAUTH)) problemas.push(`falta ${OAUTH}`);
  for (const f of PROVEDORES) if (!norm.includes(f)) problemas.push(`falta ${f.replace('node_modules/@aidlc/', '')}`);
  if (!norm.some((f) => f.startsWith(TRAY))) problemas.push(`falta ${TRAY}`);
  if (!norm.includes(WORKER)) problemas.push(`falta ${WORKER}`);
  for (const f of UPDATER) if (!norm.includes(f)) problemas.push(`falta ${f} (electron-updater, carregado por src/updates.js)`);
  if (!norm.includes(BUILDER_UTIL) && !norm.includes(`node_modules/electron-updater/${BUILDER_UTIL}`)) problemas.push(`falta ${BUILDER_UTIL} (dependência de electron-updater)`);
  if (!norm.includes(CSS)) problemas.push(`falta ${CSS}`);
  semNativo(norm, problemas);
  // Só o esm do Monaco (33 MB) é proibido; dependências como @babel/runtime e json-schema-to-ts (via @anthropic-ai/sdk) têm esm/ legítimo.
  const esm = norm.filter((f) => /node_modules\/monaco-editor\/esm\//.test(f));
  if (esm.length) problemas.push(`${esm.length} caminho(s) em monaco-editor/esm/ (ex.: ${esm[0]})`);
  const dev = norm.filter((f) => /node_modules\/monaco-editor\/dev\//.test(f));
  if (dev.length) problemas.push(`${dev.length} caminho(s) em monaco-editor/dev/ (ex.: ${dev[0]})`);
  return problemas;
}

// Bloco de temas gerado por `npm run tokens` entre /* tokens:start */ e /* tokens:end */; `texto` é o styles.css do pacote.
function verificarCss(texto, erro) {
  if (typeof texto !== 'string') return [`não foi possível ler styles.css do pacote${erro ? `: ${erro}` : ''}`];
  const ini = texto.indexOf('/* tokens:start */');
  if (ini < 0) return ['styles.css sem o bloco gerado dos temas (falta /* tokens:start */)'];
  const fim = texto.indexOf('/* tokens:end */', ini);
  if (fim < 0) return ['styles.css com o bloco dos temas truncado (falta /* tokens:end */)'];
  const corpo = texto.slice(ini + '/* tokens:start */'.length, fim);
  if (!/--[\w-]+\s*:/.test(corpo)) return ['styles.css com o bloco gerado dos temas vazio (nenhuma variável)'];
  return [];
}

// O @electron/asar divide o caminho interno por path.sep (filesystem.js): no Windows, com `/` o arquivo não é achado.
// `sep` e `extract` são injetáveis para o teste cobrir o Windows no macOS. Devolve [texto, erro].
function lerCss(alvo, { sep = path.sep, extract = asar.extractFile } = {}) {
  try { return [extract(alvo, CSS.split('/').join(sep)).toString('utf8'), null]; } catch (e) { return [null, e && e.message ? e.message : String(e)]; }
}

// Pacotes (caminhos relativos a `raiz`, como node_modules/<nome>) que `inicial` precisa: dependencies, optionalDependencies
// e peerDependencies que estejam instaladas, resolvidas como o Node faz (subindo pelas pastas node_modules).
function fechamentoDeps(raiz, inicial) {
  const achar = (nome, de) => {
    for (let d = de; ; d = path.dirname(d)) {
      const dir = path.join(d, 'node_modules', ...nome.split('/'));
      if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
      if (path.dirname(d) === d || path.resolve(d) === path.resolve(raiz)) return null;
    }
  };
  const vistos = new Map();
  const visitar = (nome, de) => {
    const dir = achar(nome, de);
    if (!dir || vistos.has(dir)) return;
    vistos.set(dir, true);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    for (const campo of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const dep of Object.keys(pkg[campo] || {})) visitar(dep, dir);
    }
  };
  visitar(inicial, raiz);
  return [...vistos.keys()].map((d) => path.relative(raiz, d).split(path.sep).join('/')).sort();
}

// `lista`: arquivos de app.asar.unpacked; `fechamento`: saída de fechamentoDeps.
function verificarUnpacked(lista, fechamento) {
  const norm = lista.map((f) => f.replace(/\\/g, '/').replace(/^\//, ''));
  const problemas = [];
  for (const f of [CLI, MCP]) if (!norm.includes(f)) problemas.push(`falta app.asar.unpacked/${f}`);
  for (const pkg of fechamento) {
    if (!norm.includes(`${pkg}/package.json`)) problemas.push(`falta app.asar.unpacked/${pkg} (acrescente "${pkg}/**/*" ao asarUnpack de electron-builder.yml)`);
  }
  semNativo(norm, problemas);
  return problemas;
}

function listarDisco(dir) {
  const out = [];
  const pilha = [dir];
  while (pilha.length) {
    const atual = pilha.pop();
    for (const e of fs.readdirSync(atual, { withFileTypes: true })) {
      const p = path.join(atual, e.name);
      if (e.isDirectory()) pilha.push(p);
      else out.push(path.relative(dir, p).split(path.sep).join('/'));
    }
  }
  return out;
}

function main() {
  const alvo = process.argv[2] ? path.resolve(process.argv[2]) : acharAsar(RELEASE);
  if (!alvo || !fs.existsSync(alvo)) {
    console.error('app.asar não encontrado. Rode `npm run dist -w @aidlc/desktop` antes ou passe o caminho.');
    process.exit(1);
  }
  const lista = asar.listPackage(alvo, { isPack: false });
  const problemas = verificar(lista);
  if (!problemas.some((p) => p.includes('styles.css'))) {
    problemas.push(...verificarCss(...lerCss(alvo)));
  }
  const unpacked = `${alvo}.unpacked`;
  const todos = fechamentoDeps(path.join(__dirname, '..', '..', '..'), '@aidlc/cli');
  // O electron-builder (coletor npm, workspaces) não leva dependências aninhadas por conflito de versão (node_modules/<a>/node_modules/<b>):
  // nem no asar. Essas não têm o que desempacotar; aviso. Se estiverem no asar, ficam no fechamento exigido.
  const noAsar = new Set(lista.map((f) => f.replace(/\\/g, '/').replace(/^\//, '')));
  const fechamento = todos.filter((p) => !/node_modules\/.+node_modules\//.test(p) || noAsar.has(`${p}/package.json`));
  for (const p of todos) if (!fechamento.includes(p)) console.warn(`AVISO: ${p} não foi empacotada pelo electron-builder (dependência aninhada).`);
  if (!fs.existsSync(unpacked)) problemas.push(`falta ${path.basename(unpacked)} (asarUnpack)`);
  else problemas.push(...verificarUnpacked(listarDisco(unpacked), fechamento));
  if (problemas.length) {
    for (const p of problemas) console.error(`ERRO: ${p}`);
    process.exit(1);
  }
  console.log(`OK: ${alvo} (${lista.length} entradas): loader do Monaco presente, nenhum esm do Monaco, provedores, phase-worker, electron-updater, CSS dos temas e assets/tray presentes, app.asar.unpacked com o comando aidlc, o MCP e ${fechamento.length} pacotes do fechamento, nenhum módulo nativo.`);
}

if (require.main === module) main();
module.exports = { verificar, verificarUnpacked, fechamentoDeps, verificarCss, lerCss };
