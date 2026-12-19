'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = path.dirname(require.resolve('@aidlc/ui/package.json'));
const ler = (f) => fs.readFileSync(path.join(UI, 'shell', f), 'utf8');
const CSP = "default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:";

// DOM mínimo (o mesmo contrato de shell.test.js).
function dom() {
  class El {
    constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.textContent = ''; this.hidden = false; this.className = ''; this.dataset = {}; }
    append(...n) { n.forEach((x) => this.children.push(x)); }
    appendChild(n) { this.children.push(n); return n; }
    replaceChildren(...n) { this.children = [...n]; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    text() { return this.textContent + this.children.map((c) => (c.text ? c.text() : String(c))).join(' '); }
  }
  const ids = {};
  const document = {
    createElement: (t) => new El(t),
    createTextNode: (t) => ({ text: () => t }),
    getElementById: (id) => (ids[id] = ids[id] || new El('div')),
    body: new El('body'),
  };
  const posts = [];
  let receber;
  const window = { aidlc: { post: (m) => posts.push(JSON.parse(JSON.stringify(m))), onMessage: (f) => { receber = f; } } };
  return { document, window, posts, ids, enviar: (m) => receber(m) };
}

test('página teams: CSP exata, só scripts app:, sem inline e sem innerHTML; manda só teamsReady', () => {
  const h = ler('teams.html');
  assert.ok(h.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`));
  assert.equal((h.match(/Content-Security-Policy/g) || []).length, 1);
  assert.ok(h.includes('<html lang="pt-BR">'));
  assert.ok(h.includes('<body class="teams">'));
  assert.ok(h.includes('<link rel="stylesheet" href="../media/styles.css">'));
  assert.ok(h.includes('<link rel="stylesheet" href="shell.css">'));
  const srcs = [...h.matchAll(/<script\b([^>]*)>/g)].map((m) => /src="([^"]+)"/.exec(m[1])[1]);
  assert.deepEqual(srcs, ['teams.js']);
  assert.equal([...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].filter((m) => m[1].trim()).length, 0);
  assert.ok(!/\son[a-z]+\s*=/i.test(h) && !/\sstyle\s*=/i.test(h) && !/unsafe-/.test(h));
  assert.ok(h.includes('Simulado: nada é enviado ao Teams.'));
  const js = ler('teams.js');
  assert.ok(!js.includes('innerHTML'));
  assert.ok(!/\.style\.cssText|setAttribute\(\s*['"]style/.test(js));
  const d = dom();
  vm.runInNewContext(js, { document: d.document, window: d.window, Date });
  assert.deepEqual(d.posts, [{ type: 'host', command: 'teamsReady' }]);
});

test('teams.js: mostra canal e diretas com textContent; lista vazia mostra "Nenhuma mensagem ainda."', () => {
  const d = dom();
  vm.runInNewContext(ler('teams.js'), { document: d.document, window: d.window, Date });
  d.enviar({ type: 'teams', channel: 'Squad Pix · Entregas', messages: [], direct: [] });
  assert.match(d.ids['canal-titulo'].textContent, /Canal Squad Pix · Entregas/);
  assert.equal(d.ids['canal-lista'].text().trim(), 'Nenhuma mensagem ainda.');
  assert.equal(d.ids['diretas-lista'].text().trim(), 'Nenhuma mensagem ainda.');
  d.enviar({
    type: 'teams', channel: '',
    messages: [{ at: '2026-12-19T10:00:00.000Z', text: '<b>Fase aprovada</b>' }],
    direct: [{ at: '2026-12-19T10:01:00.000Z', to: 'Ana, Bruno', text: 'Sua vez: PIX-1 · Discovery (executar).' }],
  });
  assert.match(d.ids['canal-titulo'].textContent, /Canal \(sem canal\)/);
  assert.match(d.ids['canal-lista'].text(), /<b>Fase aprovada<\/b>/);
  assert.match(d.ids['diretas-lista'].text(), /Ana, Bruno/);
  assert.match(d.ids['diretas-lista'].text(), /Sua vez: PIX-1/);
  assert.ok(!/Nenhuma mensagem/.test(d.ids['canal-lista'].text()));
});
