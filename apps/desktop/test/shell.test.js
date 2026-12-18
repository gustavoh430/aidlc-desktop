'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = path.dirname(require.resolve('@aidlc/ui/package.json'));
const ler = (f) => fs.readFileSync(path.join(UI, 'shell', f), 'utf8');
const CSP = "default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:";

for (const kind of ['sidebar', 'panel']) {
  test(`página ${kind}: CSP, estrutura e scripts`, () => {
    const h = ler(`${kind}.html`);
    assert.ok(h.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`));
    assert.equal((h.match(/Content-Security-Policy/g) || []).length, 1);
    assert.ok(h.includes('<html lang="pt-BR">'));
    assert.ok(h.includes('<meta charset="UTF-8">'));
    assert.ok(h.includes('<meta name="viewport" content="width=device-width, initial-scale=1.0">'));
    assert.ok(h.includes('<title>AI-DLC Workbench</title>'));
    assert.ok(h.includes(`<body class="${kind}">`));
    assert.ok(h.includes('<div id="app" aria-live="off"></div>'));
    assert.ok(h.includes('<div id="toast" role="status" aria-live="polite"></div>'));
    assert.ok(h.includes('<div id="sr" class="sr-only" aria-live="polite"></div>'));
    assert.ok(h.includes('<link rel="stylesheet" href="../media/styles.css">'));
    const srcs = [...h.matchAll(/<script\b([^>]*)>/g)].map((m) => {
      assert.ok(!/<script\b[^>]*>\s*[^<\s]/.test(h), 'sem script embutido');
      return /src="([^"]+)"/.exec(m[1])[1];
    });
    assert.deepEqual(srcs, ['channel.js', '../media/ui.js', '../media/tour.js', `../media/${kind}.js`]);
    assert.equal([...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim()).length, 0);
    assert.ok(!/\son[a-z]+\s*=/i.test(h), 'sem atributos on*=');
  });
}

function rodar({ aidlc, vscode, body = 'panel' } = {}) {
  const store = new Map();
  const despachados = [];
  class MessageEvent { constructor(type, init) { this.type = type; this.data = init && init.data; } }
  const window = { dispatchEvent: (e) => despachados.push(e) };
  if (aidlc) window.aidlc = aidlc;
  if (vscode) window.acquireVsCodeApi = vscode;
  const ctx = {
    window, MessageEvent,
    document: { body: { className: body } },
    sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
  };
  vm.runInNewContext(ler('channel.js'), ctx);
  return { window, store, despachados };
}

test('channel.js com aidlc: post, estado e mensagens', () => {
  const posts = [];
  let cb;
  const { window, store, despachados } = rodar({
    aidlc: { post: (m) => posts.push(m), onMessage: (f) => { cb = f; } },
  });
  const api = window.acquireVsCodeApi();
  api.postMessage({ type: 'x', n: 1 });
  assert.deepEqual(posts, [{ type: 'x', n: 1 }]);
  assert.equal(api.getState(), undefined);
  api.setState({ a: [1, 2] });
  assert.ok(store.has('aidlc-panel'));
  assert.equal(JSON.stringify(api.getState()), JSON.stringify({ a: [1, 2] }));
  cb({ type: 'state', v: 3 });
  assert.equal(despachados.length, 1);
  assert.equal(despachados[0].type, 'message');
  assert.deepEqual(despachados[0].data, { type: 'state', v: 3 });
});

test('channel.js: chave de estado segue a classe do body', () => {
  const { window, store } = rodar({ aidlc: { post() {}, onMessage() {} }, body: 'sidebar' });
  window.acquireVsCodeApi().setState(1);
  assert.ok(store.has('aidlc-sidebar'));
});

test('channel.js: canal do VS Code permanece intacto', () => {
  const original = () => 'vscode';
  const { window } = rodar({ vscode: original });
  assert.equal(window.acquireVsCodeApi, original);
});

test('channel.js: sem canal nenhum, não define acquireVsCodeApi', () => {
  const { window } = rodar();
  assert.equal(window.acquireVsCodeApi, undefined);
});

test('channel.js não usa innerHTML', () => {
  assert.ok(!ler('channel.js').includes('innerHTML'));
});
