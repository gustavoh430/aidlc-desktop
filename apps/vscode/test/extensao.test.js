'use strict';
// Extensão fina do VS Code (incremento 10) com um `vscode` falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createExtension, TOKEN_KEY } = require('../src/extension');

function fakeVscode(o = {}) {
  const calls = { info: [], warn: [], error: [], picks: [], opened: [], shown: [], output: [] };
  const commands = new Map();
  const config = Object.assign({ servidor: '', intervaloSegundos: 60 }, o.config);
  const picks = (o.picks || []).slice();
  const inputs = (o.inputs || []).slice();
  const vscode = {
    StatusBarAlignment: { Left: 1 },
    window: {
      createOutputChannel: () => ({ clear() { calls.output.length = 0; }, appendLine: (t) => calls.output.push(t), show() {}, dispose() {} }),
      createStatusBarItem: () => ({ text: '', tooltip: '', command: '', show() {}, dispose() {} }),
      showInformationMessage: (m) => { calls.info.push(m); },
      showWarningMessage: async (m, opts, ...btns) => { calls.warn.push(m); return o.confirm && btns.length ? o.confirm(m) : undefined; },
      showErrorMessage: (m) => { calls.error.push(m); },
      showQuickPick: async (items, opts) => { calls.picks.push({ items, opts }); const f = picks.shift(); return f ? f(items) : undefined; },
      showInputBox: async (opts) => inputs.shift(),
      showTextDocument: async (doc) => { calls.shown.push(doc); },
      activeTextEditor: o.editorText === undefined ? undefined : { document: { getText: () => o.editorText } },
    },
    workspace: {
      getConfiguration: () => ({ get: (k) => config[k] }),
      openTextDocument: async (x) => { calls.opened.push(x); return x; },
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
    commands: { registerCommand: (name, fn) => { commands.set(name, fn); return { dispose() {} }; } },
  };
  const secrets = new Map();
  const context = { subscriptions: [], secrets: { get: async (k) => secrets.get(k), store: async (k, v) => { secrets.set(k, v); }, delete: async (k) => { secrets.delete(k); } } };
  return { vscode, context, calls, commands, secrets, config };
}

const ITEMS = [
  { demandKey: 'PIX-1', phaseKey: 'discovery', phaseName: 'Discovery', kind: 'execute', mine: true, roleKey: 'PO', people: ['Bruno'], artifact: { fileName: 'discovery.md', sections: [{ title: 'Problema', required: true, guidance: 'o que dói' }] } },
  { demandKey: 'PIX-2', phaseKey: 'inception', phaseName: 'Inception', kind: 'approve', mine: false, roleKey: 'TL', people: ['Carla'] },
];

function fakeClient(log, over = {}) {
  return {
    call: async (method, params) => {
      log.push([method, params]);
      if (over[method]) return over[method](params);
      if (method === 'nextStep') return { items: ITEMS };
      if (method === 'readArtifact') return { content: '# Lido', version: 2 };
      if (method === 'deliver') return { version: 3 };
      if (method === 'status') return { demands: [{ key: 'PIX-1', title: 'Pix', phases: [{ name: 'Discovery', statusLabel: 'pronta', turn: { mine: true, kind: 'execute' } }] }] };
      return {};
    },
  };
}

const deps = (client, extra = {}) => Object.assign({ createClient: () => client, createHttpClient: () => client, controlFile: () => '/x/control.json', setInterval: () => 1, clearInterval() {} }, extra);
const flush = () => new Promise((r) => setImmediate(r));

test('ativação: registra os comandos e a barra mostra a sua vez', async () => {
  const f = fakeVscode();
  const log = [];
  const ext = createExtension(f.vscode, f.context, deps(fakeClient(log)));
  await flush();
  assert.deepEqual([...f.commands.keys()].sort(), ['aidlc.abrir', 'aidlc.definirToken', 'aidlc.entregar', 'aidlc.ler', 'aidlc.proximo', 'aidlc.status']);
  const pkg = require('../package.json');
  assert.deepEqual(pkg.contributes.commands.map((c) => c.command).sort(), [...f.commands.keys()].sort(), 'package.json declara os mesmos comandos');
  await ext.refresh();
  ext.dispose();
});

test('barra de status: contagem, nada pendente e app fechado', async () => {
  const f = fakeVscode();
  let mode = 'itens';
  const client = { call: async () => { if (mode === 'fechado') throw new Error('O AI-DLC Workbench não está aberto.'); return { items: mode === 'itens' ? ITEMS : [] }; } };
  const bar = {};
  f.vscode.window.createStatusBarItem = () => Object.assign(bar, { show() {}, dispose() {} });
  const ext = createExtension(f.vscode, f.context, deps(client));
  await ext.refresh();
  assert.equal(bar.text, '$(bell-dot) AI-DLC: 1 na sua vez');
  assert.match(bar.tooltip, /PIX-1 · Discovery \(executar\)/);
  mode = 'vazio';
  await ext.refresh();
  assert.equal(bar.text, '$(check) AI-DLC');
  mode = 'fechado';
  await ext.refresh();
  assert.equal(bar.text, '$(debug-disconnect) AI-DLC');
  assert.match(bar.tooltip, /não está aberto/);
  assert.equal(bar.command, 'aidlc.proximo');
});

test('próximo passo: "Começar o artefato" abre o esqueleto com as seções', async () => {
  const f = fakeVscode({ picks: [(items) => items[0], () => 'Começar o artefato'] });
  createExtension(f.vscode, f.context, deps(fakeClient([])));
  await f.commands.get('aidlc.proximo')();
  assert.equal(f.calls.opened.length, 1);
  assert.equal(f.calls.opened[0].language, 'markdown');
  assert.match(f.calls.opened[0].content, /^# Discovery · PIX-1\n\n## Problema\n\n<!-- obrigatória: o que dói -->/);
});

test('ler: pergunta demanda e fase e abre o conteúdo', async () => {
  const log = [];
  const f = fakeVscode({ inputs: ['PIX-1', 'discovery'] });
  createExtension(f.vscode, f.context, deps(fakeClient(log)));
  await f.commands.get('aidlc.ler')();
  assert.deepEqual(log.find((l) => l[0] === 'readArtifact')[1], { demanda: 'PIX-1', fase: 'discovery' });
  assert.equal(f.calls.opened[0].content, '# Lido');
});

test('entregar: só fases minhas para executar, com confirmação; cancelar não entrega', async () => {
  for (const aceita of [true, false]) {
    const log = [];
    const f = fakeVscode({ editorText: '# Meu artefato\n', picks: [(items) => items[0]], confirm: () => (aceita ? 'Entregar' : undefined) });
    createExtension(f.vscode, f.context, deps(fakeClient(log)));
    await f.commands.get('aidlc.entregar')();
    const pick = f.calls.picks[0];
    assert.deepEqual(pick.items.map((i) => i.item.demandKey), ['PIX-1'], 'só a fase minha de executar');
    assert.match(f.calls.warn[0], /Entregar 0,0 KB como o artefato de Discovery da PIX-1/);
    const entregou = log.find((l) => l[0] === 'deliver');
    if (aceita) {
      assert.deepEqual(entregou[1], { demanda: 'PIX-1', fase: 'discovery', conteudo: '# Meu artefato\n', cliente: 'VS Code' });
      assert.match(f.calls.info[0], /versão 3/);
    } else assert.equal(entregou, undefined);
  }
});

test('entregar: sem editor, vazio ou grande demais não chama o app', async () => {
  for (const [texto, re] of [[undefined, /abra o arquivo/], ['  ', /vazio/], ['x'.repeat(204801), /200 KB/]]) {
    const log = [];
    const f = fakeVscode({ editorText: texto });
    createExtension(f.vscode, f.context, deps(fakeClient(log)));
    await f.commands.get('aidlc.entregar')();
    assert.match(f.calls.warn[0], re);
    assert.ok(!log.some((l) => l[0] === 'deliver'));
  }
});

test('erro do app vira mensagem; o comando não lança', async () => {
  const f = fakeVscode();
  createExtension(f.vscode, f.context, deps(fakeClient([], { status: () => { throw new Error('Cadastre a squad no app antes.'); } })));
  await f.commands.get('aidlc.status')();
  assert.deepEqual(f.calls.error, ['AI-DLC: Cadastre a squad no app antes.']);
});

test('com aidlc.servidor, usa o cliente HTTP com o token do cofre; sem, o canal local', async () => {
  const usados = [];
  const client = fakeClient([]);
  const mk = (config) => {
    const f = fakeVscode({ config, inputs: ['  aidlc_token_teste_123  '] });
    createExtension(f.vscode, f.context, deps(client, {
      createClient: (o) => { usados.push(['local', o.controlFile]); return client; },
      createHttpClient: (o) => { usados.push(['http', o.url, o.token]); return client; },
    }));
    return f;
  };
  mk({});
  await flush();
  assert.deepEqual(usados.pop(), ['local', '/x/control.json']);
  const f = mk({ servidor: 'https://aidlc.exemplo.test' });
  await flush();
  assert.deepEqual(usados.pop(), ['http', 'https://aidlc.exemplo.test', undefined]);
  await f.commands.get('aidlc.definirToken')();
  assert.equal(f.secrets.get(TOKEN_KEY), 'aidlc_token_teste_123');
  assert.deepEqual(usados.pop(), ['http', 'https://aidlc.exemplo.test', 'aidlc_token_teste_123']);
  await f.commands.get('aidlc.abrir')();
  assert.match(f.calls.info.pop(), /abra o app na sua máquina/);
});

test('ponta a ponta com o serviço da squad (HTTP real)', async () => {
  const { dispatch } = require('@aidlc/engine/src/core/actions');
  const { buildFixture, MARKETPLACE } = require('@aidlc/engine/src/core/fixture');
  const { makeCtx } = require('@aidlc/engine/src/core/util');
  const { issueToken, readConfig } = require('@aidlc/server/src/config');
  const { createSquadService } = require('@aidlc/server/src/service');
  const { createHttpServer } = require('@aidlc/server/src/http');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-vscode-'));
  let s = buildFixture();
  for (const a of ['setup.fillExample', 'setup.complete']) s = dispatch(s, a, {}, makeCtx({ listings: MARKETPLACE })).state;
  fs.writeFileSync(path.join(d, 'state.json'), JSON.stringify(s));
  const cfg = path.join(d, 'servico.json');
  const token = issueToken(cfg, 'mb-bruno');
  const { config } = readConfig(cfg);
  const service = createSquadService({ statePath: path.join(d, 'state.json'), config });
  await service.init();
  const web = createHttpServer({ service, config });
  const { port } = await web.listen(0, '127.0.0.1');
  try {
    const f = fakeVscode({ config: { servidor: `http://127.0.0.1:${port}` } });
    f.secrets.set(TOKEN_KEY, token);
    const ext = createExtension(f.vscode, f.context, { setInterval: () => 1, clearInterval() {} });
    const items = await ext.refresh();
    assert.ok(items.length > 0);
    await f.commands.get('aidlc.status')();
    assert.equal(f.calls.error.length, 0, f.calls.error.join('\n'));
    assert.match(f.calls.output.join('\n'), /·/);
  } finally { await web.close(); service.close(); }
});
