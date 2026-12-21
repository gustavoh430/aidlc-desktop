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
    assert.ok(h.includes('<title>PACO</title>'));
    assert.ok(h.includes(`<body class="${kind}">`));
    assert.ok(h.includes('<div id="app" aria-live="off"></div>'));
    assert.ok(h.includes('<div id="toast" role="status" aria-live="polite"></div>'));
    assert.ok(h.includes('<div id="sr" class="sr-only" aria-live="polite"></div>'));
    assert.ok(h.includes('<link rel="stylesheet" href="../media/styles.css">'));
    const srcs = [...h.matchAll(/<script\b([^>]*)>/g)].map((m) => {
      assert.ok(!/<script\b[^>]*>\s*[^<\s]/.test(h), 'sem script embutido');
      return /src="([^"]+)"/.exec(m[1])[1];
    });
    assert.deepEqual(srcs, ['channel.js', '../media/icons.js', '../media/ui.js', '../media/tour.js', `../media/${kind}.js`, 'boot.js']);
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

const NOVAS = { status: 'status', log: 'log', prefs: 'prefs', pause: 'pause', chat: 'chat' };

for (const kind of Object.keys(NOVAS)) {
  test(`página ${kind}: CSP exata, só scripts app:, sem inline e sem innerHTML`, () => {
    const h = ler(`${kind}.html`);
    assert.ok(h.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`));
    assert.equal((h.match(/Content-Security-Policy/g) || []).length, 1);
    assert.ok(h.includes('<html lang="pt-BR">'));
    assert.ok(h.includes('<meta charset="UTF-8">'));
    assert.ok(h.includes(`<body class="${kind}">`));
    assert.ok(h.includes('<link rel="stylesheet" href="../media/styles.css">'));
    assert.ok(h.includes('<link rel="stylesheet" href="shell.css">'));
    const srcs = [...h.matchAll(/<script\b([^>]*)>/g)].map((m) => /src="([^"]+)"/.exec(m[1])[1]);
    assert.deepEqual(srcs, kind === 'status' || kind === 'log' ? [`${kind}.js`, 'boot.js'] : [`${kind}.js`]); // incremento 12: status e log são montáveis
    assert.equal([...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim()).length, 0);
    assert.ok(!/\son[a-z]+\s*=/i.test(h), 'sem atributos on*=');
    assert.ok(!/\sstyle\s*=/i.test(h), 'sem atributo style (style-src app:)');
    assert.ok(!/unsafe-/.test(h));
    const js = ler(`${kind}.js`);
    assert.ok(!js.includes('innerHTML'), 'sem innerHTML');
    assert.ok(!/\.style\.cssText|setAttribute\(\s*['"]style/.test(js), 'sem estilo inline (style-src app:)');
  });
}

test('shell.css existe e usa as variáveis de media/styles.css', () => {
  const c = ler('shell.css');
  assert.ok(c.includes('var(--bg)') && c.includes('var(--fg)'));
  assert.ok(!c.includes('@import') && !/url\(\s*['"]?https?:/.test(c));
});

// Executa o script da página num DOM mínimo para conferir o contrato das mensagens.
function dom() {
  class El {
    constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.textContent = ''; this.hidden = false; this.value = ''; this.checked = false; this.className = ''; this.classList = { add: (c) => { this.className += ' ' + c; }, toggle: () => {} }; this.dataset = {}; this.style = {}; }
    append(...n) { n.forEach((x) => this.children.push(x)); }
    appendChild(n) { this.children.push(n); return n; }
    replaceChildren(...n) { this.children = [...n]; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    removeAttribute(k) { delete this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    get firstChild() { return this.children[0] || null; }
    get lastElementChild() { return this.children[this.children.length - 1] || null; }
    get childElementCount() { return this.children.length; }
    get scrollHeight() { return 100; }
    get clientHeight() { return 50; }
    get scrollTop() { return 0; }
    set scrollTop(v) {}
    set title(v) { this.attrs.title = v; }
    get title() { return this.attrs.title; }
    text() { return this.textContent + this.children.map((c) => (c.text ? c.text() : String(c))).join(''); }
    querySelector(sel) { return sel[0] === '#' && this.ids ? this.ids[sel.slice(1)] || null : null; }
    find(fn, acc = []) { if (fn(this)) acc.push(this); this.children.forEach((c) => c.find && c.find(fn, acc)); return acc; }
  }
  const ids = {};
  const body = new El('body');
  // As páginas isoladas trazem a marcação: o querySelector('#id') do corpo acha (ou cria) o elemento pelo id.
  body.ids = new Proxy(ids, { get: (t, id) => (t[id] = t[id] || new El('div')) });
  const document = {
    createElement: (t) => new El(t),
    createTextNode: (t) => ({ text: () => t }),
    getElementById: (id) => (ids[id] = ids[id] || new El('div')),
    addEventListener() {},
    body,
  };
  const posts = [];
  let receber;
  const window = { aidlc: { post: (m) => posts.push(JSON.parse(JSON.stringify(m))), onMessage: (f) => { receber = f; } }, addEventListener() {} };
  return { document, window, posts, ids, enviar: (m) => receber(m) };
}

test('status.js: pede statusReady, mostra o texto e o tooltip, e os botões mandam comandos', () => {
  const d = dom();
  d.document.body.className = 'status';
  vm.runInNewContext(ler('status.js') + '\n' + ler('boot.js'), { document: d.document, window: d.window, setTimeout, clearTimeout });
  assert.deepEqual(d.posts, [{ type: 'host', command: 'statusReady' }]);
  d.enviar({ type: 'status', text: 'AI-DLC: só nesta máquina', tooltip: 'dica', kind: 'local', transient: false, folderMissing: false });
  assert.equal(d.ids.status.textContent, 'AI-DLC: só nesta máquina');
  assert.equal(d.ids.status.attrs.title, 'dica');
  assert.equal(d.ids.pasta.hidden, true);
  d.enviar({ type: 'status', text: 'x', tooltip: '', kind: 'local', transient: false, folderMissing: true });
  assert.equal(d.ids.pasta.hidden, false);
  assert.match(d.ids.pasta.text(), /pasta não encontrada/);
  for (const [id, command] of [['btn-log', 'openLog'], ['btn-prefs', 'openPrefs'], ['btn-pasta', 'chooseFolder'], ['btn-outra', 'chooseFolder']]) {
    d.ids[id].listeners.click[0]();
    assert.deepEqual(d.posts.at(-1), { type: 'host', command });
  }
});

test('status.js: clicar no texto manda sync; o botão de ação aparece só com rótulo e manda noticeAction (R4)', () => {
  const d = dom();
  d.document.body.className = 'status';
  vm.runInNewContext(ler('status.js') + '\n' + ler('boot.js'), { document: d.document, window: d.window, setTimeout, clearTimeout });
  d.ids.status.listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'sync' });
  d.enviar({ type: 'statusAction', label: 'Abrir PR' });
  assert.equal(d.ids['btn-acao'].textContent, 'Abrir PR');
  assert.equal(d.ids['btn-acao'].hidden, false);
  d.ids['btn-acao'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'noticeAction' });
  d.enviar({ type: 'statusAction', label: null });
  assert.equal(d.ids['btn-acao'].hidden, true);
  assert.equal(d.ids['btn-acao'].textContent, '');
  // A mensagem de ação não mexe no texto da barra.
  d.enviar({ type: 'status', text: 'AI-DLC: sincronizado 10:00', tooltip: '', kind: 'sincronizado', transient: false, folderMissing: false });
  d.enviar({ type: 'statusAction', label: 'x' });
  assert.equal(d.ids.status.textContent, 'AI-DLC: sincronizado 10:00');
});

test('log.js: pede logReady, mostra linhas, acrescenta ao vivo e troca de canal', () => {
  const d = dom();
  d.document.body.className = 'log';
  vm.runInNewContext(ler('log.js') + '\n' + ler('boot.js'), { document: d.document, window: d.window, Date, setTimeout });
  assert.deepEqual(d.posts, [{ type: 'host', command: 'logReady' }]);
  d.enviar({ type: 'log', channel: 'git', lines: [{ at: '2026-12-18T10:00:00.000Z', channel: 'git', text: 'um' }] });
  assert.equal(d.ids.canal.value, 'git');
  assert.match(d.ids.linhas.text(), /um/);
  d.enviar({ type: 'log.line', line: { at: '2026-12-18T10:00:01.000Z', channel: 'git', text: 'dois' } });
  assert.match(d.ids.linhas.text(), /dois/);
  d.ids.canal.value = 'teams';
  d.ids.canal.listeners.change[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'logChannel', channel: 'teams' });
});

test('prefs.js: monta 9 campos, mostra problemas e salva ao mudar', () => {
  const d = dom();
  vm.runInNewContext(ler('prefs.js'), { document: d.document, window: d.window });
  assert.deepEqual(d.posts, [{ type: 'host', command: 'prefsReady' }]);
  const schema = {
    copilotGeneration: { type: 'boolean', default: true, label: 'Geração com IA', description: 'a' },
    model: { type: 'string', default: 'auto', min: 1, max: 60, label: 'Modelo', description: 'b' },
    provider: { type: 'enum', default: 'copilot', values: ['copilot', 'claude', 'cli'], label: 'Provedor de IA', description: 'p' },
    cliCommand: { type: 'string', default: 'x', min: 1, max: 300, label: 'Comando da CLI', description: 'q' },
    parallelApps: { type: 'integer', default: 3, min: 1, max: 6, label: 'Aplicações em paralelo', description: 'c' },
    chatDetail: { type: 'enum', default: 'resumo', values: ['resumo', 'completo'], label: 'Detalhe da execução', description: 'd' },
    runInChat: { type: 'boolean', default: true, label: 'Executar com acompanhamento', description: 'e' },
    notifyTurn: { type: 'boolean', default: true, label: 'Avisar quando for sua vez', description: 'f' },
    closeToTray: { type: 'boolean', default: true, label: 'Manter na bandeja ao fechar', description: 'g' },
  };
  const values = { copilotGeneration: true, model: 'auto', provider: 'copilot', cliCommand: 'x', parallelApps: 3, chatDetail: 'resumo', runInChat: true, notifyTurn: true, closeToTray: true };
  d.enviar({ type: 'prefs', schema, values, problems: ['Aplicações em paralelo: valor inválido, usando o padrão (3).'], folder: { path: '/x/y', exists: true } });
  const campos = d.ids.campos.find((e) => e.dataset && e.dataset.key);
  assert.equal(campos.length, 9);
  // abrir a página pede os modelos; o datalist começa vazio e só a mensagem "models" o preenche
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'listModels' });
  const lista = d.ids.campos.find((e) => e.tag === 'datalist');
  assert.equal(lista.length, 1);
  assert.equal(lista[0].children.length, 0);
  const modelo = campos.find((e) => e.dataset.key === 'model');
  assert.equal(modelo.attrs.list, lista[0].id);
  d.enviar({ type: 'models', models: [{ id: 'gpt-4.1', name: 'GPT-4.1' }, { id: '<b>x</b>', name: '<b>x</b>' }] });
  assert.deepEqual(lista[0].children.map((o) => [o.value, o.textContent]), [['gpt-4.1', 'GPT-4.1'], ['<b>x</b>', '<b>x</b>']]);
  const prov = campos.find((e) => e.dataset.key === 'provider');
  const antes = d.posts.length;
  prov.value = 'claude';
  prov.listeners.change[0]();
  assert.deepEqual(d.posts.slice(antes), [{ type: 'host', command: 'prefsSave', key: 'provider', value: 'claude' }, { type: 'host', command: 'listModels' }]);
  assert.match(d.ids.problemas.text(), /valor inválido/);
  assert.match(d.ids.pasta.text(), /\/x\/y/);
  assert.match(d.ids.aviso.text(), /valem para as próximas execuções de fase/);
  const num = campos.find((e) => e.dataset.key === 'parallelApps');
  num.value = '4';
  num.listeners.change[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'prefsSave', key: 'parallelApps', value: 4 });
  d.enviar({ type: 'prefs.saved', key: 'parallelApps', error: 'Erro tal' });
  assert.match(d.ids.campos.text(), /Erro tal/);
});

// Rulings P7 e P8: editor.html tem a própria CSP (estática, sem nonce) e o MonacoEnvironment não é definido.
const CSP_EDITOR = "default-src 'none'; script-src app:; style-src app: 'unsafe-inline'; img-src app: data:; font-src app: data:; worker-src blob:";

test('editor.html: CSP exata do Ruling P7 e unsafe-inline só no style-src', () => {
  const h = ler('editor.html');
  assert.ok(h.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP_EDITOR}">`));
  assert.equal((h.match(/Content-Security-Policy/g) || []).length, 1);
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(h)[1];
  const diretivas = csp.split(';').map((d) => d.trim());
  assert.deepEqual(diretivas.filter((d) => d.includes("'unsafe-")), ["style-src app: 'unsafe-inline'"]);
  assert.ok(!/nonce/i.test(h));
  assert.ok(h.includes('<html lang="pt-BR">'));
});

test('editor.html: scripts externos, loader do Monaco e sem código embutido', () => {
  const h = ler('editor.html');
  const srcs = [...h.matchAll(/<script\b([^>]*)>/g)].map((m) => /src="([^"]+)"/.exec(m[1])[1]);
  assert.deepEqual(srcs, ['../monaco/vs/nls/lang/pt-br.js', '../monaco/vs/loader.js', 'editor.js']);
  assert.equal([...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim()).length, 0);
  assert.ok(!/\son[a-z]+\s*=/i.test(h));
});

test('editor.js: configura o loader, pt-br, sem MonacoEnvironment, sem innerHTML', () => {
  const j = ler('editor.js');
  assert.ok(j.includes("paths: { vs: '../monaco/vs' }"));
  assert.ok(!j.includes('availableLanguages: {'), 'o plugin vs/nls travaria o require (pt-br.js não é módulo AMD)');
  assert.ok(j.includes("require(['vs/editor/editor.main']"));
  assert.ok(!/MonacoEnvironment\s*=/.test(j));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(j));
});

test('changes.html: mesma CSP do editor, scripts externos e sem código embutido', () => {
  const h = ler('changes.html');
  assert.ok(h.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP_EDITOR}">`));
  assert.equal((h.match(/Content-Security-Policy/g) || []).length, 1);
  assert.ok(!/nonce/i.test(h));
  assert.ok(h.includes('<html lang="pt-BR">'));
  const srcs = [...h.matchAll(/<script\b([^>]*)>/g)].map((m) => /src="([^"]+)"/.exec(m[1])[1]);
  assert.deepEqual(srcs, ['../monaco/vs/nls/lang/pt-br.js', '../monaco/vs/loader.js', 'changes.js']);
  assert.equal([...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim()).length, 0);
  assert.ok(!/\son[a-z]+\s*=/i.test(h));
});

test('changes.js: Monaco só leitura, pt-br, sem MonacoEnvironment, sem innerHTML, manda só changesReady', () => {
  const j = ler('changes.js');
  assert.ok(j.includes("paths: { vs: '../monaco/vs' }"));
  assert.ok(j.includes("require(['vs/editor/editor.main']"));
  assert.ok(j.includes('createDiffEditor') && j.includes('readOnly: true'));
  assert.ok(!/MonacoEnvironment\s*=/.test(j));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(j));
  assert.deepEqual([...j.matchAll(/command: '(\w+)'/g)].map((m) => m[1]), ['changesReady']);
});

test('prefs.js: seção "Conta do GitHub" mostra cada estado e manda só comandos', () => {
  const d = dom();
  vm.runInNewContext(ler('prefs.js'), { document: d.document, window: d.window });
  const achar = (id) => d.ids['conta-corpo'].find((e) => e.id === id)[0];
  // Sem login: botão de entrar.
  d.enviar({ type: 'account', configured: true, persistent: true, login: null });
  achar('btn-entrar-github').listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'githubLogin' });
  assert.equal(d.ids['conta-corpo'].find((e) => e.id === 'conta-cofre').length, 0);
  // Código pendente: código grande, copiar, abrir, aguardando e cancelar.
  d.enviar({ type: 'account', configured: true, persistent: true, login: null, pending: { userCode: 'AB12-CD34', verificationUri: 'https://github.com/login/device', expiresAt: 1 } });
  assert.equal(achar('conta-codigo').textContent, 'AB12-CD34');
  assert.equal(achar('conta-aguardando').textContent, 'Aguardando a confirmação no GitHub…');
  for (const [id, command] of [['btn-copiar-codigo', 'githubCopyCode'], ['btn-abrir-github', 'githubOpen'], ['btn-cancelar-login', 'githubCancel']]) {
    achar(id).listeners.click[0]();
    assert.deepEqual(d.posts.at(-1), { type: 'host', command });
  }
  assert.equal(achar('btn-abrir-github').textContent, 'Abrir github.com/login/device');
  // Conectado: login e botão Sair.
  d.enviar({ type: 'account', configured: true, persistent: false, login: 'diego-reis' });
  assert.equal(achar('conta-estado').textContent, 'Conectado como @diego-reis');
  assert.equal(achar('conta-cofre').textContent, 'O login vale só até fechar o app (sem cofre do sistema)');
  achar('btn-sair-github').listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'githubLogout' });
  // Sem Client ID: só a mensagem, nenhum botão.
  d.enviar({ type: 'account', configured: false, persistent: true, login: null, error: 'Login do GitHub ainda não configurado neste build.' });
  assert.equal(achar('conta-erro').textContent, 'Login do GitHub ainda não configurado neste build.');
  assert.equal(d.ids['conta-corpo'].find((e) => e.tag === 'button').length, 0);
});

test('github-oauth.json existe com clientId (Client ID público do GitHub App)', () => {
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'github-oauth.json'), 'utf8'));
  assert.equal(typeof j.clientId, 'string');
});

test('página pause: CSP exata, sem innerHTML; manda só pauseReady/pauseDecide', () => {
  const j = ler('pause.js');
  assert.ok(!j.includes('innerHTML'));
  const d = dom();
  vm.runInNewContext(j, { document: d.document, window: d.window });
  assert.deepEqual(d.posts, [{ type: 'host', command: 'pauseReady' }]);
  d.enviar({ type: 'pause', label: 'PIX-1 · Discovery', name: 'Validar build', applied: ['src/A.java', '<b>x</b>'] });
  assert.match(d.ids.titulo.textContent, /Validar build/);
  assert.equal(d.ids['aplicados-secao'].hidden, false);
  assert.deepEqual(d.ids.aplicados.children.map((li) => li.textContent), ['src/A.java', '<b>x</b>']);
  // Refazer sem nota (ou só espaços) não envia.
  d.ids.nota.value = '   ';
  d.ids['btn-refazer'].listeners.click[0]();
  assert.equal(d.posts.length, 1);
  assert.match(d.ids.erro.textContent, /Diga o que ajustar/);
  // Nota grande demais não envia.
  d.ids.nota.value = 'x'.repeat(2001);
  d.ids['btn-refazer'].listeners.click[0]();
  assert.equal(d.posts.length, 1);
  // Refazer com nota envia a nota aparada; a decisão recusada libera os botões de novo.
  d.ids.nota.value = '  mais testes  ';
  d.ids['btn-refazer'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'pauseDecide', action: 'redo', note: 'mais testes' });
  assert.equal(d.ids['btn-parar'].disabled, true);
  d.enviar({ type: 'pause.result', ok: false, motivo: 'esta pausa já foi decidida' });
  assert.equal(d.ids['btn-parar'].disabled, false);
  assert.equal(d.ids.erro.textContent, 'esta pausa já foi decidida');
  // Continuar e Parar não levam nota.
  d.ids['btn-continuar'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'pauseDecide', action: 'continue', note: '' });
  d.ids['btn-parar'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'pauseDecide', action: 'stop', note: '' });
  for (const p of d.posts) assert.ok(p.type === 'host' && ['pauseReady', 'pauseDecide'].includes(p.command));
});

test('página chat: só comandos chat*, sem action, sem innerHTML; mostra a conversa com textContent', () => {
  const j = ler('chat.js');
  assert.ok(!j.includes('innerHTML'));
  const d = dom();
  vm.runInNewContext(j, { document: d.document, window: d.window });
  assert.deepEqual(d.posts, [{ type: 'host', command: 'chatReady' }]);
  d.enviar({ type: 'chat', view: { demandKey: 'PIX-1', title: 'Limite', messages: [{ role: 'agent', text: '<b>Qual?</b>' }], status: 'open', canComplete: false, artifactTitle: 'História' } });
  assert.match(d.ids.titulo.textContent, /PIX-1/);
  assert.equal(d.ids.mensagens.children.length, 1);
  assert.equal(d.ids.mensagens.children[0].children[1].textContent, '<b>Qual?</b>');
  assert.equal(d.ids['btn-concluir'].disabled, true);
  assert.equal(d.ids['btn-gerar'].hidden, true);
  // Enviar: texto aparado, campo limpo, só `chatSend` com `text`; vazio não envia.
  d.ids.texto.value = '   ';
  d.ids['btn-enviar'].listeners.click[0]();
  assert.equal(d.posts.length, 1);
  d.ids.texto.value = '  O cliente quer limite.  ';
  d.ids['btn-enviar'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'chatSend', text: 'O cliente quer limite.' });
  assert.equal(d.ids.texto.value, '');
  // Ocupado: nada novo sai até a visão voltar.
  d.enviar({ type: 'chat.busy', busy: true });
  assert.equal(d.ids['btn-enviar'].disabled, true);
  d.ids.texto.value = 'outra';
  d.ids['btn-enviar'].listeners.click[0]();
  assert.equal(d.posts.length, 2);
  d.enviar({ type: 'chat', view: { demandKey: 'PIX-1', title: 'Limite', messages: [], status: 'open', canComplete: true, summary: 'Resumo', artifactTitle: 'História' } });
  assert.equal(d.ids['resumo-secao'].hidden, false);
  assert.equal(d.ids.resumo.textContent, 'Resumo');
  d.ids['btn-concluir'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'chatComplete' });
  d.enviar({ type: 'chat', view: { demandKey: 'PIX-1', title: 'Limite', messages: [], status: 'complete', canComplete: false, artifactTitle: 'História' } });
  assert.equal(d.ids['btn-gerar'].hidden, false);
  assert.equal(d.ids['btn-gerar'].textContent, 'Gerar História');
  d.ids['btn-gerar'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'chatGenerate' });
  d.ids['btn-reabrir'].listeners.click[0]();
  assert.deepEqual(d.posts.at(-1), { type: 'host', command: 'chatReopen' });
  // Quem não é executor: nada para escrever.
  d.enviar({ type: 'chat', view: { demandKey: 'PIX-1', title: 'Limite', messages: [], status: 'open', readOnly: true, error: 'Fase do PO.', canComplete: false } });
  assert.equal(d.ids.texto.disabled, true);
  assert.equal(d.ids.erro.textContent, 'Fase do PO.');
  for (const p of d.posts) assert.ok(p.type === 'host' && !('action' in p) && ['chatReady', 'chatSend', 'chatComplete', 'chatReopen', 'chatGenerate'].includes(p.command));
});

test('os textos da interface não mandam o usuário a um chat @aidlc nem a configurações do VS Code', () => {
  for (const f of ['sidebar.js', 'panel.js']) {
    const fonte = fs.readFileSync(path.join(UI, 'media', f), 'utf8');
    assert.ok(!/chat @aidlc/.test(fonte), `${f}: "chat @aidlc"`);
    assert.ok(!/aidlcFig\.model|modelo do Copilot/.test(fonte), `${f}: configuração do VS Code`);
  }
});
