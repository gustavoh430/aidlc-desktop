'use strict';
// Duas janelas do VS Code com a extensão gravando no MESMO clone (ex.: a janela de desenvolvimento e a do VSIX).
// A janela com o estado velho não pode sobrescrever o que a outra gravou: recarrega e pede para tentar de novo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');
const { Engine } = require('../src/engine');
const { Repo } = require('../src/git/repo');

const g = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();

function makeEngine(dir) {
  let stored;
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); },
    repo: new Repo(dir), requireRepo: true, onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {}, onRemote: () => {},
  });
  e.call = (action, payload) => e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
  e.ok = async (action, payload) => { const r = await e.call(action, payload); assert.ok(r.ok, `${action}: ${r.error && r.error.message}`); return r.result; };
  return e;
}
const titles = (e) => e.state.demands.map((d) => d.title);

test('duas janelas no mesmo clone: a de estado velho recarrega em vez de sobrescrever', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-same-'));
  const origin = path.join(tmp, 'origin.git');
  fs.mkdirSync(origin);
  g(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = path.join(tmp, 'clone');
  g(tmp, 'clone', '-q', origin, dir);
  g(dir, 'config', 'user.name', 'Bruno');
  g(dir, 'config', 'user.email', 'bruno@exemplo.test');
  g(dir, 'checkout', '-q', '-B', 'main');
  const A = makeEngine(dir);
  const B = makeEngine(dir);
  t.after(() => { A.dispose(); B.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });

  await A.init();
  await A.ok('setup.fillExample');
  await A.ok('setup.complete');
  await A.ok('settings.save', Object.assign({}, A.state.workspace, { repo: 'gustavo/outro-repo' }));
  await A.call('repo.connect', {});
  await A.ok('repo.connect', { adopt: true });
  await B.init();
  await B.autoConnect();
  assert.equal(B.connected, true);
  await B.ok('setup.save', { step: 2, data: { members: B.state.workspace.members, currentMemberId: 'mb-bruno' } });
  await B.ok('setup.complete');

  await B.ok('demand.create', { title: 'Criada na janela B', workflowId: 'wf-padrao' });
  const headB = g(dir, 'rev-parse', 'HEAD');
  // A janela A ainda não sabe da demanda de B
  assert.ok(!titles(A).includes('Criada na janela B'));
  const r = await A.call('demand.create', { title: 'Criada na janela A', workflowId: 'wf-padrao' });
  assert.equal(r.error.code, 'STALE_STATE');
  assert.match(r.error.message, /Outra janela do VS Code/);
  assert.equal(g(dir, 'rev-parse', 'HEAD'), headB, 'nada foi gravado por cima');
  assert.ok(titles(A).includes('Criada na janela B'), 'A recarregou do repositório');
  // Tentando de novo, grava normalmente e preserva a demanda de B
  await A.ok('demand.create', { title: 'Criada na janela A', workflowId: 'wf-padrao' });
  const files = g(dir, 'ls-files', '.aidlc/demands');
  assert.equal(A.state.demands.filter((d) => /Criada na janela/.test(d.title)).length, 2);
  assert.ok(files.split('\n').filter((l) => l.endsWith('demand.json')).length >= 2);
  // Agora é B que está velha
  const r2 = await B.call('phase.skip', { demandId: B.state.demands[0].id, phaseId: 'ph-discovery', reason: 'teste' });
  assert.equal(r2.error.code, 'STALE_STATE');
  assert.match(r2.error.message, /Outra janela do VS Code/);
  assert.ok(titles(B).includes('Criada na janela A'));
});

test('chat: o espelho da execução escreve passos, leituras e texto e fecha blocos abertos', () => {
  const orig = Module._load;
  Module._load = function (req, ...a) { return req === 'vscode' ? {} : orig.call(this, req, ...a); };
  let chat;
  try { chat = require('../src/chat'); } finally { Module._load = orig; }
  assert.equal(chat.openFence('a\n```java\nclass A {}\n'), '```');
  assert.equal(chat.openFence('a\n````md\n```\nx\n```\n````\n'), null);
  assert.equal(chat.openFence('````md\n```\nx\n'), '````');
  assert.match(chat.toolLine('ler_arquivo', { caminho: 'pom.xml', linha_inicial: 1, linha_final: 40 }), /Lendo `pom.xml` \(linhas 1–40\)/);
  assert.match(chat.toolLine('buscar_no_codigo', { texto: 'LoginController' }), /Buscando “LoginController”/);

  const out = [];
  const progress = [];
  const stream = { markdown: (x) => out.push(x), progress: (x) => progress.push(x) };
  const sk = chat.chatSink(stream, { name: 'GPT-5' }, 'completo');
  sk.emit({ type: 'plan', label: 'CORE-1 · Implementação (PR)', names: ['agente Software Engineer', 'skill Implementar mudança'], reads: true, code: 'loginproject', opensPr: true });
  sk.emit({ type: 'step', index: 0, total: 2, name: 'agente Software Engineer', model: 'GPT-5' });
  sk.emit({ type: 'tool', name: 'ler_arquivo', input: { caminho: 'pom.xml' } });
  sk.emit({ type: 'text', index: 0, chunk: '### `src/A.java` (alterar)\n```java\nclass A {' });
  sk.emit({ type: 'tool', name: 'buscar_no_codigo', input: { texto: 'A' } }); // dentro do bloco: vai para o progresso
  sk.emit({ type: 'stepDone', index: 0, chars: 40, ms: 1200 });
  sk.emit({ type: 'done', model: 'GPT-5', chars: 40 });
  const all = out.join('');
  assert.match(all, /pipeline com 2 passo\(s\): agente Software Engineer → skill Implementar mudança/);
  assert.match(all, /lê o código de `loginproject`/);
  assert.match(all, /#### Passo 1\/2 · agente Software Engineer\n_Modelo: GPT-5_/);
  assert.match(all, /> Lendo `pom.xml`/);
  assert.match(all, /class A \{\n```\n/, 'o bloco aberto pelo modelo foi fechado');
  assert.ok(progress.some((x) => /Buscando/.test(x)));
  assert.equal(sk.ended, true);
  assert.equal(sk.model.name, 'GPT-5');
});
