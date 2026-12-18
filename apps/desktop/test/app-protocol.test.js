'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveAppUrl, contentType } = require('../src/app-protocol');

let raiz, uiRoot;
before(() => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-proto-'));
  uiRoot = path.join(raiz, 'Área de Teste');
  fs.mkdirSync(path.join(uiRoot, 'shell'), { recursive: true });
  fs.mkdirSync(path.join(uiRoot, 'media', 'fonts'), { recursive: true });
  fs.writeFileSync(path.join(uiRoot, 'shell', 'sidebar.html'), '<html></html>');
  fs.writeFileSync(path.join(uiRoot, 'media', 'ui.js'), '');
  fs.writeFileSync(path.join(uiRoot, 'package.json'), '{}');
});
after(() => fs.rmSync(raiz, { recursive: true, force: true }));

test('resolve página de shell', () => {
  assert.equal(resolveAppUrl('app://ui/shell/sidebar.html', uiRoot), path.join(uiRoot, 'shell', 'sidebar.html'));
});

test('resolve fonte em media/fonts', () => {
  assert.equal(
    resolveAppUrl('app://ui/media/fonts/ibm-plex-sans-400.woff2', uiRoot),
    path.join(uiRoot, 'media', 'fonts', 'ibm-plex-sans-400.woff2')
  );
});

for (const url of [
  'app://ui/../package.json',
  'app://ui/shell/%2e%2e/%2e%2e/package.json',
  'app://ui/media/..%2fpackage.json',
  'app://ui/media/..\\package.json',
  'app://outro/shell/sidebar.html',
  'app://ui/test/x.js',
  'app://ui/shell/',
  'file:///etc/passwd',
]) {
  test(`rejeita ${url}`, () => assert.equal(resolveAppUrl(url, uiRoot), null));
}

test('contentType conhecidos e padrão', () => {
  assert.equal(contentType('a.html'), 'text/html; charset=utf-8');
  assert.equal(contentType('a.js'), 'text/javascript; charset=utf-8');
  assert.equal(contentType('a.css'), 'text/css; charset=utf-8');
  assert.equal(contentType('a.svg'), 'image/svg+xml');
  assert.equal(contentType('a.woff2'), 'font/woff2');
  assert.equal(contentType('a.bin'), 'application/octet-stream');
});

test('resolve o Monaco dentro de roots.monaco', () => {
  const monaco = path.join(raiz, 'node_modules', 'monaco-editor', 'min');
  const roots = { monaco };
  assert.equal(resolveAppUrl('app://ui/monaco/vs/loader.js', uiRoot, roots), path.join(monaco, 'vs', 'loader.js'));
  assert.equal(
    resolveAppUrl('app://ui/monaco/vs/assets/editor.worker-AbC.js?x=1', uiRoot, roots),
    path.join(monaco, 'vs', 'assets', 'editor.worker-AbC.js')
  );
});

test('monaco sem roots.monaco não resolve', () => {
  assert.equal(resolveAppUrl('app://ui/monaco/vs/loader.js', uiRoot), null);
  assert.equal(resolveAppUrl('app://ui/monaco/vs/loader.js', uiRoot, {}), null);
});

for (const url of [
  'app://ui/monaco/../package.json',
  'app://ui/monaco/vs/%2e%2e/%2e%2e/package.json',
  'app://ui/monaco/vs/..%2f..%2fpackage.json',
  'app://ui/monaco/vs/..\\..\\package.json',
  'app://ui/monaco/',
  'app://ui/monaco',
]) {
  test(`monaco rejeita ${url}`, () => {
    assert.equal(resolveAppUrl(url, uiRoot, { monaco: path.join(raiz, 'm', 'min') }), null);
  });
}

test('roots.monaco não abre as outras raízes nem permite raiz arbitrária', () => {
  const roots = { monaco: path.join(raiz, 'm', 'min'), outra: '/etc' };
  assert.equal(resolveAppUrl('app://ui/outra/passwd', uiRoot, roots), null);
  assert.equal(resolveAppUrl('app://ui/shell/sidebar.html', uiRoot, roots), path.join(uiRoot, 'shell', 'sidebar.html'));
});
