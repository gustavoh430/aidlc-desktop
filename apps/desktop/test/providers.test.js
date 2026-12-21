'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createProviderRegistry } = require('../src/providers');
const { loginShellPath, mergePath } = require('../src/shell-env');
const { normalizarAcao, executarAcao } = require('../src/notice-action');

function prov(id) {
  return { id, disposed: 0, dispose() { this.disposed += 1; }, async listModels() { return [{ id: 'm1', name: 'M1', extra: 1 }, { id: '' }]; } };
}
function montar(valores, extra = {}) {
  const feitos = [];
  const settings = { values: { provider: 'copilot', cliCommand: 'codex exec -', ...valores }, get(k) { return this.values[k]; } };
  const fab = (id) => (deps) => { const p = prov(id); p.deps = deps; feitos.push(p); return p; };
  const reg = createProviderRegistry({ settings, platform: 'linux', factories: { copilot: fab('copilot'), claude: fab('claude'), cli: fab('cli'), falso: fab('falso') }, ...extra });
  return { reg, settings, feitos };
}

test('registry: cria na primeira chamada, reaproveita e troca descartando o anterior', () => {
  const { reg, settings, feitos } = montar({});
  assert.equal(feitos.length, 0, 'nada é criado na montagem');
  const a = reg.current();
  assert.equal(reg.current(), a);
  assert.equal(feitos.length, 1);
  settings.values.provider = 'claude';
  const b = reg.current();
  assert.notEqual(b, a);
  assert.equal(a.disposed, 1);
  settings.values.provider = 'cli';
  const c = reg.current();
  assert.equal(b.disposed, 1);
  assert.equal(c.deps.command, 'codex exec -');
  settings.values.cliCommand = 'cursor-agent -p';
  const d = reg.current();
  assert.equal(c.disposed, 1, 'trocar só o comando da CLI recria');
  assert.equal(d.deps.command, 'cursor-agent -p');
  settings.values.provider = 'valor-estranho';
  assert.equal(reg.current().deps.platform, 'linux', 'id inválido cai no padrão (copilot)');
  reg.dispose();
  assert.equal(feitos.at(-1).disposed, 1);
  reg.dispose(); // idempotente
});

test('registry: e2e=falso usa o provedor falso e ignora a configuração', () => {
  const { reg, settings, feitos } = montar({}, { e2e: 'falso' });
  settings.values.provider = 'claude';
  assert.equal(reg.current().id, 'falso');
  assert.equal(feitos.length, 1);
  const sem = montar({}, { e2e: null });
  assert.equal(sem.reg.current().id, 'copilot', 'sem a marca, o falso nunca entra');
  const real = createProviderRegistry({ settings: { get: (k) => ({ provider: 'copilot' })[k] }, e2e: 'falso' });
  assert.equal(real.current().id, 'falso', 'sem fábricas injetadas, o falso vem do pacote');
});

test('registry: nenhum SDK é carregado ao montar o registro nem pelo provedor que não foi escolhido', () => {
  const sdk = (k) => Object.keys(require.cache).some((f) => f.includes(`${k}`));
  assert.ok(!sdk('@anthropic-ai/sdk'), 'o SDK do Claude não foi carregado só por montar o registro');
  assert.ok(!sdk('@microsoft/copilot-sdk'), 'o SDK do Copilot também não');
  const reg = createProviderRegistry({ settings: { get: (k) => ({ provider: 'claude' })[k] } });
  assert.ok(!sdk('@anthropic-ai/sdk'), 'nem ao criar o registro');
  reg.current(); // cria o provedor (o SDK ainda só carrega na primeira chamada de rede)
  assert.ok(!sdk('@microsoft/copilot-sdk'), 'o Copilot continua fora quando se escolhe o Claude');
});

test('registry: Claude recebe o net.fetch do Electron; Copilot e CLI recebem o env', async () => {
  const chamadas = [];
  const net = { fetch: async (...a) => { chamadas.push(a); return 'ok'; } };
  const { reg, settings, feitos } = montar({ provider: 'claude' }, { net });
  const c = reg.current();
  assert.equal(await c.deps.fetch('https://x.test', { a: 1 }), 'ok');
  assert.deepEqual(chamadas, [['https://x.test', { a: 1 }]]);
  settings.values.provider = 'copilot';
  assert.equal(typeof reg.current().deps.env, 'object');
  assert.equal(feitos.length, 2);
});

test('registry: o env dos provedores leva o PATH do shell de login mesclado (Q9)', async () => {
  const env = { PATH: '/usr/bin:/bin', HOME: '/h' };
  const { reg, settings, feitos } = montar({ provider: 'copilot' }, { env: () => env });
  // o PATH é mesclado depois da montagem do registro e antes da primeira execução (main.js: aplicarPath)
  const login = await loginShellPath({ platform: 'darwin', env: { SHELL: '/bin/zsh' }, exec: async () => ({ stdout: '__AIDLC__/opt/homebrew/bin:/usr/bin__AIDLC__' }) });
  env.PATH = mergePath(login, env.PATH, ':');
  const p = reg.current();
  assert.equal(p.deps.env.PATH, '/opt/homebrew/bin:/usr/bin:/bin');
  settings.values.provider = 'cli';
  assert.equal(reg.current().deps.env.PATH, '/opt/homebrew/bin:/usr/bin:/bin');
  p.deps.env.PATH = 'mexido';
  assert.equal(env.PATH, '/opt/homebrew/bin:/usr/bin:/bin', 'o provedor recebe uma cópia');
  assert.equal(feitos.length, 2);
});

test('registry: listModels devolve { id, name } e erro vira lista vazia, registrado uma vez', async () => {
  const logs = [];
  const { reg, settings, feitos } = montar({}, { log: (l) => logs.push(l) });
  assert.deepEqual(await reg.listModels(), [{ id: 'm1', name: 'M1' }]);
  feitos[0].listModels = async () => { throw new Error('sem login\ndetalhe'); };
  assert.deepEqual(await reg.listModels(), []);
  assert.deepEqual(await reg.listModels(), []);
  assert.deepEqual(logs, ['lista de modelos indisponível: sem login']);
  settings.values.provider = 'claude';
  feitos.length = 0;
  const reg2 = createProviderRegistry({ settings, factories: { claude: () => { throw new Error('boom'); } } });
  assert.deepEqual(await reg2.listModels(), [], 'falha ao criar também vira lista vazia');
});

test('aviso: só { url } do GitHub e o comando openFailureLog são aceitos', async () => {
  const safeUrl = (u) => (typeof u === 'string' && u.startsWith('https://github.com/') ? u : null);
  assert.deepEqual(normalizarAcao({ label: 'Abrir', url: 'https://github.com/a/b/pull/1' }, safeUrl), { label: 'Abrir', url: 'https://github.com/a/b/pull/1' });
  assert.equal(normalizarAcao({ label: 'Abrir', url: 'https://outro.test/' }, safeUrl), null);
  assert.deepEqual(normalizarAcao({ label: 'Log', command: 'openFailureLog', demandId: 'd', phaseId: 'p' }, safeUrl), { label: 'Log', command: 'openFailureLog', demandId: 'd', phaseId: 'p' });
  for (const ruim of [{ label: 'x', command: 'cloneRepo', demandId: 'd', phaseId: 'p' }, { label: 'x', command: 'openFailureLog' }, { label: '', command: 'openFailureLog', demandId: 'd', phaseId: 'p' }, null]) {
    assert.equal(normalizarAcao(ruim, safeUrl), null);
  }
  const chamadas = [];
  const ctx = { host: { handle: async (k, m) => { chamadas.push([k, m]); } }, openExternal: (u) => chamadas.push(['url', u]), safeUrl };
  await executarAcao({ label: 'Log', command: 'openFailureLog', demandId: 'd', phaseId: 'p' }, ctx);
  await executarAcao({ label: 'x', command: 'syncNow', demandId: 'd', phaseId: 'p' }, ctx); // forma não guardada por normalizarAcao: ainda assim ignorada
  await executarAcao({ label: 'PR', url: 'https://github.com/a/b/pull/1' }, ctx);
  assert.deepEqual(chamadas, [['panel', { type: 'ui', command: 'openFailureLog', demandId: 'd', phaseId: 'p' }], ['url', 'https://github.com/a/b/pull/1']]);
});

test('registry: acquire mantém o provedor trocado vivo até soltar; sair descarta tudo', () => {
  const { reg, settings } = montar({});
  const l1 = reg.acquire();
  settings.values.provider = 'claude';
  const novo = reg.current();
  assert.notEqual(novo, l1.provider);
  assert.equal(l1.provider.disposed, 0, 'em uso: não é descartado na troca');
  l1.release();
  l1.release(); // idempotente
  assert.equal(l1.provider.disposed, 1);
  const l2 = reg.acquire();
  settings.values.provider = 'copilot';
  reg.current();
  reg.dispose();
  assert.equal(l2.provider.disposed, 1, 'dispose na saída descarta também o que estava em uso');
  l2.release();
  assert.equal(l2.provider.disposed, 1, 'sem descarte duplo');
});

test('host: trocar o provedor durante a execução não a interrompe; o antigo é descartado ao fim', async () => {
  const { createHost } = require('../src/host');
  const { createFakeProvider } = require('@aidlc/providers');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { createJsonStore } = require('../src/store');
  const { createConfig } = require('../src/config');
  const { dispatch } = require('@aidlc/engine/src/core/actions');
  const { buildFixture, MARKETPLACE } = require('@aidlc/engine/src/core/fixture');
  const { makeCtx } = require('@aidlc/engine/src/core/util');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-troca-'));
  const settings = { values: { provider: 'copilot' }, get(k) { return this.values[k]; } };
  let libera;
  let emUso = false;
  const portao = new Promise((r) => { libera = r; });
  const fabrica = (id) => () => {
    const base = createFakeProvider();
    const p = { ...base, id, disposed: 0, dispose() { this.disposed += 1; } };
    if (id === 'copilot') p.stream = async (...a) => { emUso = true; await portao; return base.stream(...a); };
    return p;
  };
  const reg = createProviderRegistry({ settings, factories: { copilot: fabrica('copilot'), claude: fabrica('claude') } });
  const ui = { notify() {}, confirm: async () => true, status() {}, openDocument() {}, showConflict() {}, closeDocument() {}, openLog() {}, openExternal() {}, openSalvaged() {}, showRepoFlow() {}, showChanges() {}, accountChanged() {}, runEvent() {}, confirmCommand: async () => false, askPause() {}, closePause() {}, showWindow() {}, confirmDelivery: async () => false, turnsChanged() {}, openTeams() {}, confirmEdit: async () => 'recusar' };
  const stateStore = createJsonStore(path.join(dir, 'state.json'));
  const host = createHost({ stateStore, prefsStore: createJsonStore(path.join(dir, 'p.json')), send() {}, confirm: async () => true, log() {}, ui, config: createConfig(createJsonStore(path.join(dir, 'c.json'))), storageDir: path.join(dir, 'd'), platform: process.platform, getProvider: () => reg.current(), acquireProvider: () => reg.acquire() });
  try {
    let s = buildFixture();
    for (const a of ['setup.fillExample', 'setup.complete']) s = dispatch(s, a, {}, makeCtx({ listings: MARKETPLACE })).state;
    s.workspace.currentMemberId = 'mb-bruno';
    await stateStore.write(s);
    await host.init({ gitOk: false });
    await host.handle('panel', { requestId: 'r', action: 'phase.run', payload: { demandId: 'dm-pix-123', phaseId: 'ph-solution' }, stateRevision: host.engine.revision });
    const antigo = reg.current();
    for (let i = 0; i < 200 && !emUso; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(emUso, 'a execução chegou ao provedor');
    settings.values.provider = 'claude'; // a tela de Configurações pediu a lista de modelos do novo provedor
    reg.current();
    assert.equal(antigo.disposed, 0, 'a execução ainda usa o antigo');
    libera();
    const fase = async () => host.engine.state.demands.find((d) => d.id === 'dm-pix-123').phases.find((p) => p.phaseId === 'ph-solution');
    for (let i = 0; i < 300 && (await fase()).status !== 'review'; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal((await fase()).status, 'review', 'a execução terminou com o provedor antigo');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(antigo.disposed, 1, 'descartado logo depois do fim');
  } finally { host.dispose(); await stateStore.flush(); fs.rmSync(dir, { recursive: true, force: true }); reg.dispose(); }
});

test('CLI: cwdDoCodigo devolve a raiz do código só se for uma pasta; senão undefined (pasta temporária)', () => {
  const { cwdDoCodigo } = require('../src/providers');
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cwd-'));
  const arq = path.join(dir, 'a.txt');
  fs.writeFileSync(arq, 'x');
  try {
    assert.equal(cwdDoCodigo(() => dir), dir);
    assert.equal(cwdDoCodigo(() => arq), undefined);
    assert.equal(cwdDoCodigo(() => path.join(dir, 'nada')), undefined);
    assert.equal(cwdDoCodigo(() => null), undefined);
    assert.equal(cwdDoCodigo(() => { throw new Error('x'); }), undefined);
    const { reg } = montar({ provider: 'cli' }, { cwdFor: () => cwdDoCodigo(() => dir) });
    assert.equal(reg.current().deps.cwdFor(), dir);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
