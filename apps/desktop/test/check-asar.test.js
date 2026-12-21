'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verificar, verificarUnpacked, fechamentoDeps, verificarCss, lerCss } = require('../scripts/check-asar');

const L = '/node_modules/monaco-editor/min/vs/loader.js';
const O = '/src/github-oauth.json';

const P = ['index', 'claude', 'copilot', 'cli'].map((n) => `/node_modules/@aidlc/providers/src/${n}.js`);
const TRAY = '/assets/tray/trayTemplate.png';
const WORKER = '/src/phase-worker.js';
const UPD = ['package.json', 'out/main.js', 'out/electronHttpExecutor.js', 'out/providers/PrivateGitHubProvider.js'].map((f) => `/node_modules/electron-updater/${f}`);
const BUR = '/node_modules/builder-util-runtime/package.json';
const CSS = '/node_modules/@aidlc/ui/media/styles.css';
const OK = [L, O, TRAY, ...P, WORKER, ...UPD, BUR, CSS];

test('check-asar: pacote correto não tem problemas', () => {
  assert.deepEqual(verificar([...OK, '/src/main.js', '/node_modules/monaco-editor/LICENSE']), []);
});

test('check-asar: falta o loader', () => {
  assert.equal(verificar(OK.filter((f) => f !== L)).length, 1);
});

test('check-asar: qualquer caminho /esm/ ou monaco-editor/dev é erro', () => {
  assert.equal(verificar([...OK, '/node_modules/monaco-editor/esm/vs/editor.js']).length, 1);
  assert.equal(verificar([...OK, '\\node_modules\\monaco-editor\\dev\\vs\\x.js']).length, 1);
});

test('check-asar: falta src/github-oauth.json', () => {
  assert.deepEqual(verificar(OK.filter((f) => f !== O)), ['falta src/github-oauth.json']);
});

test('check-asar: sem providers/src/claude.js é erro', () => {
  const sem = OK.filter((f) => !f.endsWith('/claude.js'));
  assert.deepEqual(verificar(sem), ['falta providers/src/claude.js']);
});

test('check-asar: runtime nativo do Copilot ou qualquer .node é erro (sem módulo nativo, spec 6.5)', () => {
  const rt = '/node_modules/@microsoft/copilot-sdk-darwin-arm64/package.json';
  assert.equal(verificar([...OK, rt]).length, 1);
  assert.match(verificar([...OK, rt])[0], /copilot-sdk-darwin-arm64/);
  const node = '/node_modules/@koromix/koffi-darwin-arm64/koffi.node';
  assert.equal(verificar([...OK, node]).length, 1);
  assert.match(verificar([...OK, node.replace(/\//g, '\\')])[0], /sem módulo nativo/);
  // o JavaScript do SDK pode ficar
  assert.deepEqual(verificar([...OK, '/node_modules/@microsoft/copilot-sdk/dist/index.js']), []);
});

test('check-asar: esm/ de outras dependências é permitido', () => {
  assert.deepEqual(verificar([...OK, '/node_modules/@babel/runtime/helpers/esm/x.js']), []);
});

test('check-asar: sem assets/tray/ no pacote é erro', () => {
  assert.deepEqual(verificar(OK.filter((f) => f !== TRAY)), ['falta assets/tray/']);
});

test('pacote sem worker é recusado', () => {
  const problemas = verificar(OK.filter((f) => f !== WORKER));
  assert.deepEqual(problemas, ['falta src/phase-worker.js']);
});

test('pacote sem electron-updater (ou sem um arquivo interno que o updates.js carrega) é recusado', () => {
  for (const f of UPD) {
    const r = verificar(OK.filter((x) => x !== f));
    assert.equal(r.length, 1, f);
    assert.match(r[0], /electron-updater/);
  }
  assert.match(verificar(OK.filter((f) => f !== BUR))[0], /builder-util-runtime/);
});

test('verificarCss: bloco gerado dos temas presente é aceito; ausente, vazio ou truncado é recusado', () => {
  const bom = 'a{}\n/* tokens:start */\n:root {\n  --bg: #000;\n}\n/* tokens:end */\nb{}';
  assert.deepEqual(verificarCss(bom), []);
  assert.match(verificarCss('a{}')[0], /tokens:start/);
  assert.match(verificarCss('/* tokens:start */\n/* tokens:end */')[0], /vazio/);
  assert.match(verificarCss('/* tokens:start */\n:root { --bg: #000; }')[0], /tokens:end/);
  assert.match(verificarCss(null)[0], /styles\.css/);
});

test('pacote sem styles.css de @aidlc/ui é recusado', () => {
  assert.deepEqual(verificar(OK.filter((f) => f !== CSS)), ['falta node_modules/@aidlc/ui/media/styles.css']);
});

// --- app.asar.unpacked (D5): o Node comum não lê asar ---
const FECH = ['node_modules/@aidlc/cli', 'node_modules/@aidlc/mcp', 'node_modules/zod', 'node_modules/express'];
const U = [
  '/node_modules/@aidlc/cli/src/cli.js',
  '/node_modules/@aidlc/mcp/src/server.js',
  ...FECH.map((p) => `/${p}/package.json`),
];

test('unpacked: pacote correto não tem problemas', () => {
  assert.deepEqual(verificarUnpacked(U, FECH), []);
});

test('unpacked: falta cli.js ou server.js', () => {
  assert.deepEqual(verificarUnpacked(U.filter((f) => !f.endsWith('/cli.js')), FECH), ['falta app.asar.unpacked/node_modules/@aidlc/cli/src/cli.js']);
  assert.deepEqual(verificarUnpacked(U.filter((f) => !f.endsWith('/server.js')), FECH), ['falta app.asar.unpacked/node_modules/@aidlc/mcp/src/server.js']);
});

test('unpacked: dependência do fechamento fora da lista falha com o nome dela', () => {
  const r = verificarUnpacked(U.filter((f) => !f.includes('/express/')), FECH);
  assert.equal(r.length, 1);
  assert.match(r[0], /express/);
  assert.match(r[0], /asarUnpack/);
});

test('unpacked: caminhos do Windows com barra invertida', () => {
  assert.deepEqual(verificarUnpacked(U.map((f) => f.replace(/\//g, '\\')), FECH), []);
});

test('unpacked: .node e runtime nativo do Copilot também são erro', () => {
  assert.match(verificarUnpacked([...U, '/node_modules/x/build/x.node'], FECH)[0], /sem módulo nativo/);
  assert.match(verificarUnpacked([...U, '/node_modules/@microsoft/copilot-sdk-win32-x64/a.js'], FECH)[0], /sem módulo nativo/);
});

// --- fechamento de dependências, calculado pelos package.json instalados ---
function pacote(raiz, nome, pkg) {
  const dir = path.join(raiz, 'node_modules', ...nome.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: nome, version: '1.0.0', ...pkg }));
}

test('fechamentoDeps: dependencies, optionalDependencies e peer instaladas; ignora o que não está instalado', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-fech-'));
  try {
    pacote(raiz, '@aidlc/cli', { dependencies: { '@aidlc/mcp': '0.0.0' } });
    pacote(raiz, '@aidlc/mcp', { dependencies: { sdk: '1', zod: '4' } });
    pacote(raiz, 'sdk', { optionalDependencies: { opt: '1', ausente: '1' }, peerDependencies: { par: '1', 'par-ausente': '1' } });
    pacote(raiz, 'zod', {});
    pacote(raiz, 'opt', {});
    pacote(raiz, 'par', { dependencies: { zod: '4' } });
    pacote(raiz, 'solto', {});
    assert.deepEqual(fechamentoDeps(raiz, '@aidlc/cli'), [
      'node_modules/@aidlc/cli', 'node_modules/@aidlc/mcp', 'node_modules/opt', 'node_modules/par', 'node_modules/sdk', 'node_modules/zod',
    ]);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('fechamentoDeps: dependência aninhada tem o caminho aninhado', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-fech-'));
  try {
    pacote(raiz, 'a', { dependencies: { b: '2' } });
    pacote(raiz, 'b', {});
    pacote(path.join(raiz, 'node_modules', 'a'), 'b', { version: '1' });
    assert.deepEqual(fechamentoDeps(raiz, 'a'), ['node_modules/a', 'node_modules/a/node_modules/b']);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('lerCss: lê o CSS de um app.asar real com o separador da plataforma', async () => {
  const asar = require('@electron/asar');
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-asar-'));
  try {
    const src = path.join(raiz, 'src');
    fs.mkdirSync(path.join(src, 'node_modules', '@aidlc', 'ui', 'media'), { recursive: true });
    const css = '/* tokens:start */\n:root { --bg: #000; }\n/* tokens:end */\n';
    fs.writeFileSync(path.join(src, 'node_modules', '@aidlc', 'ui', 'media', 'styles.css'), css);
    const alvo = path.join(raiz, 'app.asar');
    await asar.createPackage(src, alvo);
    const [texto, erro] = lerCss(alvo);
    assert.equal(erro, null);
    assert.deepEqual(verificarCss(texto, erro), []);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('lerCss: converte o caminho interno para o separador injetado (Windows) e informa o motivo da falha', () => {
  const vistos = [];
  const [t, e] = lerCss('x.asar', { sep: '\\', extract: (a, p) => { vistos.push(p); return Buffer.from('ok'); } });
  assert.equal(t, 'ok'); assert.equal(e, null);
  assert.deepEqual(vistos, ['node_modules\\@aidlc\\ui\\media\\styles.css']);
  const [t2, e2] = lerCss('x.asar', { extract: () => { throw new Error('não achado'); } });
  assert.equal(t2, null);
  assert.match(verificarCss(t2, e2)[0], /não foi possível ler styles\.css do pacote: não achado/);
});
