'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJsonStore } = require('../src/store');
const { createHost } = require('../src/host');
const { createConfig } = require('../src/config');
const { createFakeProvider } = require('@aidlc/providers');
const { TOURS } = require('@aidlc/engine/src/core/tour');

const AVISO_DEMO = 'AI-DLC: no modo demo isso fica desligado (nada vai para o repositório, o chat ou o editor). Saia do tour para usar.';

function montar(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-host-'));
  const pasta = path.join(dir, 'Área de Teste');
  fs.mkdirSync(pasta);
  const stateStore = createJsonStore(path.join(pasta, 'state.json'));
  const prefsStore = createJsonStore(path.join(pasta, 'prefs.json'));
  const enviadas = [];
  const logs = [];
  const ui = {
    calls: [],
    notify(l, t) { this.calls.push(['notify', l, t]); },
    confirm: async () => true,
    status(t) { this.calls.push(['status', t]); },
    openDocument(d) { this.calls.push(['openDocument', d]); },
    showConflict(c) { this.calls.push(['showConflict', c]); },
    closeDocument(id) { this.calls.push(['closeDocument', id]); },
    openLog(c) { this.calls.push(['openLog', c]); },
    openExternal(u) { this.calls.push(['openExternal', u]); },
    openSalvaged(items, r) { this.calls.push(['openSalvaged', items, r]); },
    showRepoFlow() { this.calls.push(['showRepoFlow']); },
    showChanges(c) { this.calls.push(['showChanges', c]); },
    accountChanged() { this.calls.push(['accountChanged']); },
    runEvent(ev) { this.calls.push(['runEvent', ev]); },
    confirmCommand: async (req) => { ui.calls.push(['confirmCommand', req]); return opts.confirmCommand === undefined ? false : opts.confirmCommand; },
    confirmEdit: async (req) => { ui.calls.push(['confirmEdit', req]); return opts.confirmEdit === undefined ? 'recusar' : opts.confirmEdit; },
    openChat(i) { this.calls.push(['openChat', i]); },
    askPause(p) { this.calls.push(['askPause', p]); },
    closePause(id) { this.calls.push(['closePause', id]); },
    showWindow() { this.calls.push(['showWindow']); },
    confirmDelivery: async (req) => { ui.calls.push(['confirmDelivery', req]); return opts.confirmDelivery === undefined ? false : opts.confirmDelivery; },
    turnsChanged(c) { this.calls.push(['turnsChanged', c]); },
    openTeams() { this.calls.push(['openTeams']); },
  };
  const config = createConfig(createJsonStore(path.join(pasta, 'config.json')));
  const host = createHost({
    stateStore, prefsStore,
    send: (kind, msg) => enviadas.push({ kind, msg }),
    confirm: async () => (opts.confirm === undefined ? true : opts.confirm),
    log: (c, l) => logs.push(l),
    ui, config,
    secrets: opts.secrets, github: opts.github, reveal: (p) => { ui.calls.push(['reveal', p]); },
    storageDir: path.join(dir, 'dados'), platform: process.platform, fetch: opts.fetch || (async () => { throw new Error('sem rede'); }),
    getProvider: opts.getProvider || (() => createFakeProvider()),
    acquireProvider: opts.acquireProvider, onUnauthorized: opts.onUnauthorized,
  });
  const limpar = async () => { host.dispose(); await stateStore.flush(); await prefsStore.flush(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { host, enviadas, logs, ui, config, pasta, stateStore, limpar };
}
const ready = (host) => host.handle('sidebar', { requestId: 'init', action: 'ready', payload: {}, stateRevision: 0 });
const tipos = (env, kind) => env.filter((e) => kind === undefined || e.kind === null || e.kind === kind).map((e) => e.msg.type);

test('init + ready: as duas telas recebem state e a sidebar recebe o status do tour', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.enviadas.length = 0;
    await ready(t.host);
    assert.ok(tipos(t.enviadas, 'sidebar').includes('state'));
    assert.ok(tipos(t.enviadas, 'panel').includes('state'));
    assert.ok(t.enviadas.some((e) => e.kind === 'sidebar' && e.msg.type === 'tour'));
  } finally { await t.limpar(); }
});

test('ação válida de LOCAL_ONLY (setup.fillExample) grava state.json válido', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    t.enviadas.length = 0;
    await t.host.handle('panel', { requestId: 'a1', action: 'setup.fillExample', payload: {}, stateRevision: 0 });
    await t.stateStore.flush();
    const bruto = fs.readFileSync(path.join(t.pasta, 'state.json'), 'utf8');
    assert.doesNotThrow(() => JSON.parse(bruto));
    assert.ok(tipos(t.enviadas).includes('state'));
  } finally { await t.limpar(); }
});

test('ação desconhecida: erro, sem chamar o motor', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    t.enviadas.length = 0;
    await t.host.handle('panel', { requestId: 'x', action: 'nao.existe', payload: {}, stateRevision: 0 });
    assert.equal(t.enviadas.length, 1);
    assert.deepEqual(t.enviadas[0], { kind: 'panel', msg: { type: 'error', requestId: 'x', message: 'Ação desconhecida.' } });
  } finally { await t.limpar(); }
});

test('phase.deliver não está na lista de ações das páginas: só o serviço de integração a chama', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    for (const kind of ['panel', 'sidebar']) {
      t.enviadas.length = 0;
      await t.host.handle(kind, { requestId: 'd1', action: 'phase.deliver', payload: { demandId: 'dm-pix-123', phaseId: 'ph-solution', content: 'x' }, stateRevision: 0 });
      assert.deepEqual(t.enviadas, [{ kind, msg: { type: 'error', requestId: 'd1', message: 'Ação desconhecida.' } }]);
    }
  } finally { await t.limpar(); }
});

test('mensagens que não são objeto simples são ignoradas', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.enviadas.length = 0;
    for (const m of [null, 'texto', []]) await t.host.handle('panel', m);
    assert.equal(t.enviadas.length, 0);
    assert.equal(t.logs.length, 3);
  } finally { await t.limpar(); }
});

test('reset recusado: "Restauração cancelada.", estado intacto', async () => {
  const t = montar({ confirm: false });
  try {
    await t.host.init();
    await ready(t.host);
    t.enviadas.length = 0;
    await t.host.handle('panel', { requestId: 'r', action: 'reset', payload: {}, stateRevision: 0 });
    assert.deepEqual(t.enviadas, [{ kind: 'panel', msg: { type: 'error', requestId: 'r', message: 'Restauração cancelada.' } }]);
  } finally { await t.limpar(); }
});

test('reset confirmado: o motor processa', async () => {
  const t = montar({ confirm: true });
  try {
    await t.host.init();
    await ready(t.host);
    t.enviadas.length = 0;
    await t.host.handle('panel', { requestId: 'r', action: 'reset', payload: {}, stateRevision: 0 });
    assert.ok(tipos(t.enviadas).includes('state'));
    assert.ok(!t.enviadas.some((e) => e.msg.type === 'error'));
  } finally { await t.limpar(); }
});

test('openChat fora do demo: sem demanda com conversa pronta, avisa e não abre janela', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openChat', query: '@aidlc /discovery ZZZ-999 ' });
    assert.deepEqual(t.enviadas, []);
    assert.ok(!t.ui.calls.some((c) => c[0] === 'openChat'));
    assert.ok(t.ui.calls.some((c) => c[0] === 'notify' && c[1] === 'info'));
  } finally { await t.limpar(); }
});

test('openChat: abre a conversa da demanda da chave, com o demandId vindo do estado', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    await t.host.handle('panel', { requestId: 'a', action: 'setup.fillExample', payload: {}, stateRevision: t.host.engine.revision });
    await t.host.handle('panel', { requestId: 'b', action: 'setup.complete', payload: {}, stateRevision: t.host.engine.revision });
    await t.host.handle('panel', { requestId: 'c', action: 'demand.create', payload: { title: 'Limite noturno', workflowId: 'wf-padrao' }, stateRevision: t.host.engine.revision });
    const d = t.host.engine.state.demands.find((x) => x.title === 'Limite noturno');
    t.ui.calls.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openChat', query: `@aidlc /discovery ${d.key} ` });
    assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'openChat'), [['openChat', { demandId: d.id }]]);
  } finally { await t.limpar(); }
});

test('openPanel navega só o painel; openSidebar só a sidebar', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.enviadas.length = 0;
    await t.host.handle('sidebar', { type: 'ui', command: 'openPanel', screen: 'settings' });
    assert.deepEqual(t.enviadas, [{ kind: 'panel', msg: { type: 'navigate', screen: 'settings', params: null } }]);
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openSidebar', screen: 'demands', params: { a: 1 } });
    assert.deepEqual(t.enviadas, [{ kind: 'sidebar', msg: { type: 'navigate', screen: 'demands', params: { a: 1 } } }]);
  } finally { await t.limpar(); }
});

test('focusDemand e ui desconhecido: sem envio', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'focusDemand', demandId: 'd1' });
    await t.host.handle('panel', { type: 'ui', command: 'qualquerCoisa' });
    assert.equal(t.enviadas.length, 0);
    assert.ok(t.logs.length >= 1);
  } finally { await t.limpar(); }
});

for (const tour of TOURS) {
  test(`tour ${tour.id}: start, openChat bloqueado na demo, exit volta ao estado real`, async () => {
    const t = montar();
    try {
      await t.host.init();
      await ready(t.host);
      t.enviadas.length = 0;
      await t.host.handle('sidebar', { type: 'ui', command: 'tour', op: 'start', tourId: tour.id });
      assert.ok(t.enviadas.some((e) => e.msg.type === 'navigate' || e.msg.type === 'state'), 'navigate ou state de demo');
      t.enviadas.length = 0;
      await t.host.handle('panel', { type: 'ui', command: 'openChat' });
      // O tour guia roda nas telas reais (sem demo): o openChat só avisa, sem erro nem janela.
      assert.deepEqual(t.enviadas, tour.guide ? [] : [{ kind: 'panel', msg: { type: 'error', requestId: null, message: AVISO_DEMO } }]);
      t.enviadas.length = 0;
      await t.host.handle('sidebar', { type: 'ui', command: 'tour', op: 'exit' });
      // guia (cadastro) roda nas telas reais: não há demo, então a saída só devolve a sidebar à lista de demandas.
      if (tour.guide) assert.ok(t.enviadas.some((e) => e.kind === 'sidebar' && e.msg.type === 'navigate'), 'sidebar volta');
      else assert.ok(t.enviadas.some((e) => e.msg.type === 'state'), 'state real volta');
    } finally { await t.limpar(); }
  });
}

test('state.json que não é um estado válido: vai para state.json.invalido e recomeça pelo exemplo', async () => {
  const t = montar();
  try {
    fs.writeFileSync(path.join(t.pasta, 'state.json'), '{"a":1}');
    await t.host.init();
    await ready(t.host);
    await t.stateStore.flush();
    assert.equal(fs.readFileSync(path.join(t.pasta, 'state.json.invalido'), 'utf8'), '{"a":1}');
    const novo = JSON.parse(fs.readFileSync(path.join(t.pasta, 'state.json'), 'utf8'));
    assert.notDeepEqual(novo, { a: 1 });
    for (const kind of ['sidebar', 'panel']) {
      const st = t.enviadas.find((e) => e.msg.type === 'state' && (e.kind === kind || e.kind === null));
      assert.ok(st && st.msg.view, `${kind} recebeu state`);
    }
    assert.equal(t.logs.filter((l) => l.includes('state.json.invalido')).length, 1);
  } finally { await t.limpar(); }
});

test('modo demo: ação desconhecida recebe erro e não chega ao tour', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    await t.host.handle('sidebar', { type: 'ui', command: 'tour', op: 'start', tourId: TOURS[0].id });
    t.enviadas.length = 0;
    await t.host.handle('panel', { requestId: 'z', action: 'nao.existe', payload: {} });
    assert.deepEqual(t.enviadas, [{ kind: 'panel', msg: { type: 'error', requestId: 'z', message: 'Ação desconhecida.' } }]);
  } finally { await t.limpar(); }
});

async function configurar(t, opts = { gitOk: true }) {
  await t.host.init(opts);
  await ready(t.host);
  for (const action of ['setup.fillExample', 'setup.complete', 'settings.save']) {
    await t.stateStore.flush();
    const payload = action === 'settings.save' ? { ...t.stateStore.read().workspace, currentMemberId: 'mb-diego' } : {};
    const rev = t.enviadas.filter((e) => e.msg.type === 'state').at(-1)?.msg.revision ?? 0;
    await t.host.handle('panel', { requestId: action, action, payload, stateRevision: rev });
  }
}

test('host: editArtifact abre o documento editável para a Diego', async () => {
  const t = montar();
  try {
    await configurar(t);
    await t.host.handle('panel', { type: 'ui', command: 'editArtifact', demandId: 'dm-pix-200', phaseId: 'ph-quality' });
    const abertura = t.ui.calls.find((c) => c[0] === 'openDocument');
    assert.ok(abertura, JSON.stringify(t.ui.calls));
    assert.equal(abertura[1].readOnly, false);
    assert.equal(abertura[1].docId, 'dm-pix-200|ph-quality');
  } finally { await t.limpar(); }
});

test('host: openFailureLog sem falha avisa com info', async () => {
  const t = montar();
  try {
    await configurar(t);
    await t.host.handle('panel', { type: 'ui', command: 'openFailureLog', demandId: 'dm-pix-200', phaseId: 'ph-quality' });
    assert.ok(t.ui.calls.some((c) => c[0] === 'notify' && c[1] === 'info'));
  } finally { await t.limpar(); }
});

test('host: showTeamsLog abre a janela do Teams simulado', async () => {
  const t = montar();
  try {
    await t.host.init();
    await t.host.handle('panel', { type: 'ui', command: 'showTeamsLog' });
    assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'openTeams'), [['openTeams']]);
    assert.equal(t.ui.calls.filter((c) => c[0] === 'openLog').length, 0);
  } finally { await t.limpar(); }
});

test('host: no modo demo, editArtifact e os comandos do repositório dão AVISO_DEMO', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    await t.host.handle('sidebar', { type: 'ui', command: 'tour', op: 'start', tourId: TOURS.find((x) => !x.guide).id });
    for (const command of ['cloneRepo', 'recloneRepo', 'syncNow', 'codeDiff', 'openPr', 'addToWorkspace', 'openConfigFolder']) {
      t.enviadas.length = 0;
      await t.host.handle('panel', { type: 'ui', command });
      assert.equal(t.enviadas.at(-1).msg.message, AVISO_DEMO, command);
    }
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'editArtifact', demandId: 'a', phaseId: 'b' });
    assert.equal(t.enviadas.at(-1).msg.message, AVISO_DEMO);
    assert.ok(!t.ui.calls.some((c) => c[0] === 'openDocument'));
  } finally { await t.limpar(); }
});

test('host: statusNow é local sem repositório e onDocument roteia release', async () => {
  const t = montar();
  try {
    await configurar(t);
    assert.equal(t.host.statusNow().kind, 'local');
    await t.host.handle('panel', { type: 'ui', command: 'editArtifact', demandId: 'dm-pix-200', phaseId: 'ph-quality' });
    assert.equal(await t.host.onDocument('dm-pix-200|ph-quality', 'release', { dirty: false }), true);
  } finally { await t.limpar(); }
});

test('host: squadKeyNow e folderNow seguem a pasta escolhida (Foco 5)', async () => {
  const t = montar();
  try {
    assert.equal(t.host.squadKeyNow(), null);
    assert.equal(t.host.folderNow(), null);
    await t.host.init();
    const chave = t.host.squadKeyNow();
    assert.equal(typeof chave, 'string');
    assert.equal(t.host.folderNow(), null);
    const pasta = path.join(t.pasta, 'trabalho');
    fs.mkdirSync(pasta);
    assert.equal(t.config.setFolder(chave, pasta), null);
    assert.deepEqual(t.host.folderNow(), { path: pasta, exists: true });
    assert.match(t.host.statusNow().tooltip, /Pasta de trabalho: /);
    fs.rmdirSync(pasta);
    assert.equal(t.host.folderNow().exists, false);
    assert.match(t.host.statusNow().tooltip, /não encontrada/);
  } finally { await t.limpar(); }
});

// ---- Incremento 3, Task 4: cofre, repositório e entrega no host ----
const { createGithubAuth } = require('@aidlc/engine/src/host');

const fakeSecrets = (token = null) => {
  const s = { token, lost: false, cleared: 0, persistent: true, get: () => s.token, set: (t) => { s.token = t; }, clear: () => { s.token = null; s.cleared += 1; }, takeLost: () => { const v = s.lost; s.lost = false; return v; } };
  return s;
};
const respostaApi = (status, body = {}) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const gh = (fetch) => createGithubAuth({ fetch, clientId: 'cid-falso' });

test('host: nenhum comando ui fica adiado (openChat saiu da lista)', async () => {
  const t = montar();
  try {
    await configurar(t);
    t.enviadas.length = 0;
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'syncNow' });
    await t.host.handle('panel', { type: 'ui', command: 'codeDiff', demandId: 'nao', phaseId: 'existe' });
    assert.ok(!t.enviadas.some((e) => /ainda não está disponível/.test(e.msg.message || '')));
  } finally { await t.limpar(); }
});

test('host: openConfigFolder e addToWorkspace sem clone chamam clone; com clone, reveal', async () => {
  const t = montar();
  try {
    await configurar(t);
    t.ui.calls.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openConfigFolder' });
    assert.ok(t.ui.calls.some((c) => c[0] === 'notify'), 'sem repositório cadastrado, clone avisa');
    assert.ok(!t.ui.calls.some((c) => c[0] === 'reveal'));
    const raiz = path.join(t.pasta, 'clone');
    fs.mkdirSync(raiz);
    t.host.repoService.cloneRoot = () => raiz;
    t.ui.calls.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openConfigFolder' });
    await t.host.handle('panel', { type: 'ui', command: 'addToWorkspace' });
    assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'reveal'), [['reveal', raiz], ['reveal', raiz]]);
  } finally { await t.limpar(); }
});

test('host: cloneRepo, recloneRepo e syncNow chegam ao repo-service; codeDiff e openPr, ao delivery', async () => {
  const t = montar();
  try {
    await configurar(t);
    const visto = [];
    t.host.repoService.clone = async () => { visto.push('clone'); return { ok: true }; };
    t.host.repoService.reclone = async () => { visto.push('reclone'); return true; };
    t.host.repoService.syncNow = async () => { visto.push('sync'); return { ok: true }; };
    t.host.delivery.showChanges = async (d, f) => { visto.push(['diff', d, f]); };
    t.host.delivery.openPr = (d, f, r) => { visto.push(['pr', d, f, r]); };
    for (const command of ['cloneRepo', 'recloneRepo', 'syncNow']) await t.host.handle('panel', { type: 'ui', command });
    await t.host.handle('panel', { type: 'ui', command: 'codeDiff', demandId: 'd1', phaseId: 'p1' });
    await t.host.handle('panel', { type: 'ui', command: 'openPr', demandId: 'd1', phaseId: 'p1', repo: 'o/r' });
    await t.host.handle('panel', { type: 'ui', command: 'codeDiff', demandId: 3 });
    assert.deepEqual(visto, ['clone', 'reclone', 'sync', ['diff', 'd1', 'p1'], ['pr', 'd1', 'p1', 'o/r']]);
  } finally { await t.limpar(); }
});

test('host: efeito pr.open do motor chega ao delivery', async () => {
  const t = montar();
  try {
    await configurar(t);
    const vistos = [];
    t.host.delivery.onEffect = (ef) => { vistos.push(ef); };
    // o motor chama o onEffect do host; força o efeito pelo mesmo caminho
    t.host.engine.o.onEffect({ type: 'pr.open', demandId: 'd', phaseId: 'p' });
    assert.deepEqual(vistos, [{ type: 'pr.open', demandId: 'd', phaseId: 'p' }]);
  } finally { await t.limpar(); }
});

test('host: repo.connect com demanda só local guarda a cópia e abre os artefatos ANTES de repassar a ação', async () => {
  const t = montar();
  try {
    await configurar(t);
    await t.stateStore.flush();
    const rev = t.enviadas.filter((e) => e.msg.type === 'state').at(-1).msg.revision;
    const doEstado = t.stateStore.read().demands.filter((d) => d.phases.some((p) => (p.artifacts || []).length));
    assert.ok(doEstado.length, 'o exemplo tem demanda com artefato');
    const chaves = doEstado.map((d) => d.key);
    t.host.repoService.localOnlyKeys = () => chaves;
    const copia = path.join(t.pasta, 'state.antes-da-conexao.json');
    const eventos = [];
    t.ui.openSalvaged = (items, r) => { eventos.push({ e: 'salvo', items, r, copia: fs.existsSync(copia) }); };
    const original = t.host.engine.handle.bind(t.host.engine);
    t.host.engine.handle = (m) => { if (m.action === 'repo.connect') eventos.push({ e: 'acao', copia: fs.existsSync(copia), salvos: eventos.filter((x) => x.e === 'salvo').length }); return original(m); };
    await t.host.handle('panel', { requestId: 'c1', action: 'repo.connect', payload: {}, stateRevision: rev });
    assert.deepEqual(eventos.map((x) => x.e), ['salvo', 'acao']);
    assert.equal(eventos[0].copia, true, 'a cópia já existia quando os artefatos abriram');
    assert.ok(eventos[0].items.length >= 1 && eventos[0].items.every((i) => i.name && i.content));
    assert.ok(chaves.some((k) => eventos[0].items[0].name.startsWith(k)));
    assert.equal(eventos[1].copia, true);
    assert.equal(eventos[1].salvos, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(copia, 'utf8')).demands.map((d) => d.key), t.stateStore.read().demands.map((d) => d.key));
  } finally { await t.limpar(); }
});

test('host: repo.connect sem demanda só local não cria cópia', async () => {
  const t = montar();
  try {
    await configurar(t);
    t.host.repoService.localOnlyKeys = () => [];
    await t.host.handle('panel', { requestId: 'c2', action: 'repo.connect', payload: {}, stateRevision: 0 });
    assert.ok(!fs.existsSync(path.join(t.pasta, 'state.antes-da-conexao.json')));
  } finally { await t.limpar(); }
});

test('host: whoami 401 apaga o token e avisa; erro de rede mantém', async () => {
  const s401 = fakeSecrets('gho_falso123');
  const a = montar({ secrets: s401, github: gh(respostaApi(401)) });
  try {
    await a.host.init({ gitOk: false });
    await a.host.refreshAccount();
    assert.equal(s401.token, null);
    assert.ok(s401.cleared >= 1);
    assert.ok(a.ui.calls.some((c) => c[0] === 'notify' && /expirou|revogada/.test(c[2])));
    assert.equal(a.host.account().login, null);
  } finally { await a.limpar(); }
  const sNet = fakeSecrets('gho_falso123');
  const b = montar({ secrets: sNet, github: gh(async () => { throw new Error('sem rede'); }) });
  try {
    await b.host.init({ gitOk: false });
    await b.host.refreshAccount();
    assert.equal(sNet.token, 'gho_falso123');
    assert.equal(sNet.cleared, 0);
  } finally { await b.limpar(); }
});

test('host: account() com token válido traz o login e avisa a interface', async () => {
  const s = fakeSecrets('gho_falso123');
  const t = montar({ secrets: s, github: gh(respostaApi(200, { login: 'pessoa-teste' })) });
  try {
    await t.host.init({ gitOk: false });
    await t.host.refreshAccount();
    assert.deepEqual(t.host.account(), { configured: true, persistent: true, login: 'pessoa-teste' });
    assert.ok(t.ui.calls.some((c) => c[0] === 'accountChanged'));
  } finally { await t.limpar(); }
  const sem = montar();
  try { assert.deepEqual(sem.host.account(), { configured: false, persistent: false, login: null }); } finally { await sem.limpar(); }
});

test('host: cofre ilegível de verdade avisa uma vez na inicialização e apaga o arquivo', async () => {
  const { createSecretStore } = require('../src/secrets');
  const dirCofre = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cofre-'));
  const file = path.join(dirCofre, 'github.bin');
  fs.writeFileSync(file, 'lixo');
  const secrets = createSecretStore({ safeStorage: { isEncryptionAvailable: () => true, decryptString: () => { throw new Error('negado'); }, encryptString: (x) => Buffer.from(x) }, file });
  const t = montar({ secrets, github: gh(respostaApi(200, { login: 'x' })) });
  try {
    await t.host.init({ gitOk: false });
    const avisos = t.ui.calls.filter((c) => c[0] === 'notify' && c[2] === 'Sessão do GitHub perdida neste computador. Entre de novo.');
    assert.equal(avisos.length, 1);
    assert.ok(!fs.existsSync(file));
  } finally { await t.limpar(); }
});

test('host: promptConnect fica quieto sem repositório cadastrado e usa "clone do repositório"', async () => {
  const t = montar();
  try {
    await configurar(t);
    t.ui.calls.length = 0;
    const gravar = async (repo) => { const st = t.stateStore.read(); st.workspace.repo = repo; await t.stateStore.write(st); };
    await gravar('');
    await t.host.init({ gitOk: true });
    await t.host.settled();
    assert.ok(!t.ui.calls.some((c) => c[0] === 'notify' && /AI-DLC: o app ainda não tem/.test(c[2])));
    await gravar('org/squad');
    t.ui.calls.length = 0;
    await t.host.init({ gitOk: true });
    await t.host.settled();
    assert.ok(t.ui.calls.some((c) => c[0] === 'notify' && /clone do repositório org\/squad\./.test(c[2])), JSON.stringify(t.ui.calls));
  } finally { await t.limpar(); }
});

test('host: init({ gitOk:false }) não conecta; com gitOk conecta em segundo plano', async () => {
  const t = montar();
  try {
    let n = 0;
    t.host.repoService.autoConnect = async () => { n += 1; };
    await t.host.init({ gitOk: false, gitMessage: 'Instale o Git e abra o app de novo.' });
    await t.host.settled();
    assert.equal(n, 0);
    assert.ok(t.ui.calls.some((c) => c[0] === 'notify' && c[2] === 'Instale o Git e abra o app de novo.'));
  } finally { await t.limpar(); }
});

test('host: onRemote vira aviso "AI-DLC · equipe"', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.host.engine.o.onRemote(['Diego aprovou X']);
    t.host.engine.o.onRemote(['a', 'b', 'c', 'd']);
    const msgs = t.ui.calls.filter((c) => c[0] === 'notify').map((c) => c[2]);
    assert.ok(msgs.includes('AI-DLC · equipe: Diego aprovou X'));
    assert.ok(msgs.includes('AI-DLC · equipe: 4 atualizações: a · b · c…'));
  } finally { await t.limpar(); }
});

test('sem Git: comandos do repositório e o rebind pós-salvar só avisam e nunca tocam o repo-service (Q9)', async () => {
  const t = montar();
  try {
    await configurar(t, { gitOk: false, gitMessage: 'Instale o Git e abra o app de novo.' });
    const chamadas = [];
    for (const n of ['clone', 'reclone', 'syncNow', 'rebind', 'autoConnect']) t.host.repoService[n] = async () => { chamadas.push(n); return { ok: true }; };
    t.host.delivery.showChanges = async () => { chamadas.push('showChanges'); };
    t.host.delivery.onEffect = () => { chamadas.push('onEffect'); };
    for (const command of ['cloneRepo', 'recloneRepo', 'syncNow', 'addToWorkspace', 'openConfigFolder', 'codeDiff']) {
      t.ui.calls.length = 0;
      await t.host.handle('panel', { type: 'ui', command, demandId: 'd', phaseId: 'p' });
      assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'notify'), [['notify', 'warn', 'Instale o Git e abra o app de novo.']], command);
    }
    t.host.engine.o.onEffect({ type: 'pr.open', demandId: 'd', phaseId: 'p' });
    assert.deepEqual(chamadas, []);
  } finally { await t.limpar(); }
});

test('sem Git e com clone antigo no disco: nada é ligado, a ação local funciona e repo.* só avisa (Q9)', async () => {
  const t = montar();
  try {
    await configurar(t, { gitOk: true });
    const repo = t.stateStore.read().workspace.repo || 'org/squad';
    const st = t.stateStore.read(); st.workspace.repo = repo; await t.stateStore.write(st);
    const { managedParents } = require('@aidlc/engine/src/git/repo');
    const [pai] = managedParents(repo, { storageDir: path.join(path.dirname(t.pasta), 'dados'), platform: process.platform });
    fs.mkdirSync(path.join(pai, 'squad', '.git'), { recursive: true }); // clone gerenciado antigo
    const { Repo } = require('@aidlc/engine/src/git/repo');
    const abertos = [];
    const orig = Repo.prototype.check;
    Repo.prototype.check = async function () { abertos.push('check'); return orig.apply(this, arguments); };
    try {
      await t.host.init({ gitOk: false, gitMessage: 'Instale o Git e abra o app de novo.' });
      await t.host.settled();
      assert.equal(t.host.engine.repo, null);
      assert.equal(t.host.engine.o.requireRepo, false);
      t.ui.calls.length = 0;
      const rev = t.host.engine.revision;
      await t.host.handle('panel', { requestId: 'c1', action: 'demand.create', payload: { title: 'Pix por biometria', workflowId: 'wf-padrao' }, stateRevision: rev });
      assert.ok(!t.enviadas.some((e) => e.msg.type === 'error'), JSON.stringify(t.enviadas.filter((e) => e.msg.type === 'error')));
      for (const action of ['repo.check', 'repo.connect', 'repo.init', 'repo.sync']) {
        t.ui.calls.length = 0;
        await t.host.handle('panel', { requestId: action, action, payload: {}, stateRevision: t.host.engine.revision });
        assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'notify'), [['notify', 'warn', 'Instale o Git e abra o app de novo.']], action);
      }
      assert.deepEqual(abertos, []);
    } finally { Repo.prototype.check = orig; }
  } finally { await t.limpar(); }
});

// ---------- Execução real com o provedor do registry (Task 7a) ----------
const { dispatch } = require('@aidlc/engine/src/core/actions');
const { buildFixture, MARKETPLACE } = require('@aidlc/engine/src/core/fixture');
const { makeCtx } = require('@aidlc/engine/src/core/util');

async function prontoParaExecutar(t) {
  let s = buildFixture();
  for (const a of ['setup.fillExample', 'setup.complete']) s = dispatch(s, a, {}, makeCtx({ listings: MARKETPLACE })).state;
  s.workspace.currentMemberId = 'mb-bruno';
  await t.stateStore.write(s);
  await t.host.init({ gitOk: false });
  await ready(t.host);
}
async function esperaFase(t, status, demandId = 'dm-pix-123', phaseId = 'ph-solution') {
  for (let i = 0; i < 300; i++) {
    const d = t.host.engine.state.demands.find((x) => x.id === demandId);
    const inst = d.phases.find((p) => p.phaseId === phaseId);
    if (inst.status === status) return inst;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`a fase não chegou a "${status}": ${JSON.stringify(t.host.engine.state.demands[0].phases.map((p) => p.status))}`);
}
const rodar = (t, id = 'ph-solution') => t.host.handle('panel', { requestId: 'run', action: 'phase.run', payload: { demandId: 'dm-pix-123', phaseId: id }, stateRevision: t.host.engine.revision });

test('host: o pipeline usa o provedor do registry (falso) e a fase ganha o artefato', async () => {
  const t = montar({ getProvider: () => createFakeProvider() });
  try {
    await prontoParaExecutar(t);
    await rodar(t);
    assert.ok(!t.enviadas.some((e) => e.msg.type === 'error'), JSON.stringify(t.enviadas.filter((e) => e.msg.type === 'error')));
    const inst = await esperaFase(t, 'review');
    const art = inst.artifacts[inst.artifacts.length - 1];
    assert.ok(art.content.startsWith('# '));
    assert.equal(art.provenance.simulated, false);
    assert.ok(t.ui.calls.some((c) => c[0] === 'runEvent' && c[1].type === 'plan'), 'o plano da execução vai para a porta runEvent');
    assert.ok(t.logs.some((l) => /pipeline com \d+ passo/.test(l)));
  } finally { await t.limpar(); }
});

test('host: provedor que falha (getProvider lança, indisponível ou rejeita) deixa a fase "Falhou" com o motivo, sem rejeição não tratada', async () => {
  const soltas = [];
  const onRej = (e) => soltas.push(e);
  process.on('unhandledRejection', onRej);
  try {
    const casos = [
      ['getProvider lança', () => { throw new Error('SDK ausente'); }, /SDK ausente/],
      ['indisponível', () => ({ available: async () => ({ ok: false, motivo: 'Claude: entre com "ant auth login"' }) }), /ant auth login/],
      ['available rejeita', () => ({ available: async () => { throw new Error('queda de rede'); } }), /queda de rede/],
    ];
    for (const [nome, getProvider, motivo] of casos) {
      const t = montar({ getProvider });
      try {
        await prontoParaExecutar(t);
        await rodar(t);
        const inst = await esperaFase(t, 'failed');
        assert.match(inst.failure.reason, motivo, nome);
        assert.ok(t.host.engine.state.events.some((ev) => ev.type === 'phase.failed' && motivo.test(ev.text)), nome);
        assert.ok(t.ui.calls.some((c) => c[0] === 'notify' && c[1] === 'warn' && /a execução de PIX-123 · .* falhou/.test(c[2])), nome);
        assert.ok(t.ui.calls.some((c) => c[0] === 'runEvent' && c[1].type === 'error'), nome);
      } finally { await t.limpar(); }
    }
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(soltas, []);
  } finally { process.off('unhandledRejection', onRej); }
});

test('host: "Geração com IA" desligada não chama o provedor', async () => {
  let chamado = 0;
  const t = montar({ getProvider: () => { chamado += 1; return createFakeProvider(); } });
  try {
    t.config.setSetting('copilotGeneration', false);
    await prontoParaExecutar(t);
    await rodar(t);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(chamado, 0);
  } finally { await t.limpar(); }
});

test('host: as portas novas da execução são conferidas na montagem', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-host-portas-'));
  try {
    const mk = (ui, getProvider) => () => createHost({
      stateStore: createJsonStore(path.join(dir, 's.json')), prefsStore: createJsonStore(path.join(dir, 'p.json')), send() {}, confirm: async () => true, log() {},
      ui, config: createConfig(createJsonStore(path.join(dir, 'c.json'))), storageDir: dir, platform: process.platform, getProvider,
    });
    assert.throws(mk({ notify() {} }, () => null), /Portas faltando: ui\.runEvent, ui\.confirmCommand, ui\.askPause, ui\.closePause/);
    assert.throws(mk({ notify() {}, runEvent() {}, confirmCommand() {}, askPause() {}, closePause() {} }, undefined), /Portas faltando: getProvider/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('host: expõe o serviço de integração; open mostra a janela e navega a barra lateral', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    assert.equal(typeof t.host.integration.status, 'function');
    await t.host.handle('sidebar', { requestId: 'ex', action: 'setup.fillExample', payload: {}, stateRevision: t.host.engine.revision });
    await t.host.handle('sidebar', { requestId: 'co', action: 'setup.complete', payload: {}, stateRevision: t.host.engine.revision });
    await t.host.handle('sidebar', { requestId: 'dc', action: 'demand.create', payload: { title: 'Limite noturno', workflowId: 'wf-padrao' }, stateRevision: t.host.engine.revision });
    const st = await t.host.integration.status({});
    assert.equal(st.ok, true);
    assert.ok(st.demands.length > 0);
    t.ui.calls.length = 0; t.enviadas.length = 0;
    const key = st.demands[0].key;
    assert.deepEqual(await t.host.integration.open({ demanda: key }), { ok: true });
    assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'showWindow'), [['showWindow']]);
    const id = t.host.engine.state.demands.find((d) => d.key === key).id;
    assert.deepEqual(t.enviadas.filter((e) => e.msg.type === 'navigate'), [{ kind: 'sidebar', msg: { type: 'navigate', screen: 'lifecycle', params: { demandId: id } } }]);
    // sem demanda: só mostra a janela
    t.ui.calls.length = 0; t.enviadas.length = 0;
    await t.host.integration.open({});
    assert.deepEqual(t.ui.calls.filter((c) => c[0] === 'showWindow'), [['showWindow']]);
    assert.equal(t.enviadas.filter((e) => e.msg.type === 'navigate').length, 0);
  } finally { await t.limpar(); }
});

test('host: entrega externa recusada durante o tour (modo demonstração); sem showWindow/confirmDelivery a montagem falha', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    await t.host.handle('sidebar', { type: 'ui', command: 'tour', op: 'start', tourId: TOURS.find((x) => !x.guide).id });
    const r = await t.host.integration.deliver({ demanda: 'X', fase: 'y', conteudo: 'z' });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'DEMO');
    assert.equal(t.ui.calls.filter((c) => c[0] === 'confirmDelivery').length, 0);
  } finally { await t.limpar(); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-host-'));
  try {
    const ui = { notify() {}, confirm: async () => true, runEvent() {}, confirmCommand: async () => false, askPause() {}, closePause() {} };
    assert.throws(() => createHost({
      stateStore: createJsonStore(path.join(dir, 's.json')), prefsStore: createJsonStore(path.join(dir, 'p.json')),
      send() {}, confirm: async () => true, log() {}, ui, config: createConfig(createJsonStore(path.join(dir, 'c.json'))),
      getProvider: () => createFakeProvider(),
    }), /Portas faltando: ui\.showWindow, ui\.confirmDelivery/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- Bandeja e "Sua vez" (Task 8) ----------
const vezes = (t) => t.ui.calls.filter((c) => c[0] === 'turnsChanged').map((c) => c[1]);

test('host: abrir o app não notifica (a primeira leitura é a base); a nova vez depois de uma ação chega uma vez', async () => {
  const t = montar({ getProvider: () => createFakeProvider() });
  try {
    await prontoParaExecutar(t);
    assert.ok(vezes(t).every((v) => v.added.length === 0), 'nada novo ao abrir');
    t.ui.calls.length = 0;
    await rodar(t);
    await esperaFase(t, 'review');
    await new Promise((r) => setTimeout(r, 100));
    const novas = vezes(t).filter((v) => v.added.length);
    assert.equal(novas.length, 1, JSON.stringify(vezes(t).map((v) => v.added.map((a) => a.phaseId + ':' + a.kind))));
    assert.deepEqual(novas[0].added.map((a) => [a.phaseId, a.kind]), [['ph-solution', 'approve']]);
    assert.ok(Array.isArray(novas[0].turns) && Array.isArray(novas[0].removed));
  } finally { await t.limpar(); }
});

test('host: modo demonstração (tour) não emite vezes e a leitura seguinte é uma nova base', async () => {
  const t = montar({ getProvider: () => createFakeProvider() });
  try {
    await prontoParaExecutar(t);
    await t.host.handle('sidebar', { type: 'ui', command: 'tour', op: 'start', tourId: TOURS.find((x) => !x.guide).id });
    t.ui.calls.length = 0;
    await t.host.engine.handle({ requestId: 'r', action: 'phase.run', payload: { demandId: 'dm-pix-123', phaseId: 'ph-solution' }, stateRevision: t.host.engine.revision });
    await esperaFase(t, 'review');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(vezes(t), []);
  } finally { await t.limpar(); }
});

test('host: trocar o membro atual atualiza a bandeja (mine muda) sem vezes novas para notificar', async () => {
  const t = montar();
  try {
    await prontoParaExecutar(t); // mb-bruno
    const antes = t.host.engine.state.workspace.currentMemberId;
    t.ui.calls.length = 0;
    const outro = t.host.engine.state.workspace.members.find((m) => m.id !== antes).id;
    await t.host.handle('sidebar', { requestId: 'sw', action: 'settings.save', payload: { ...t.host.engine.state.workspace, currentMemberId: outro }, stateRevision: t.host.engine.revision });
    await new Promise((r) => setTimeout(r, 100));
    assert.notEqual(t.host.engine.state.workspace.currentMemberId, antes, 'o membro mudou');
    const v = vezes(t);
    assert.equal(v.length, 1);
    assert.deepEqual(v[0].added, []);
    assert.deepEqual(v[0].removed, []);
    assert.ok(v[0].turns.length > 0 && v[0].turns.some((x) => x.mine !== undefined));
  } finally { await t.limpar(); }
});

test('host: nova vez gera mensagem direta para as pessoas do papel e linha no log teams', async () => {
  const t = montar({ getProvider: () => createFakeProvider() });
  try {
    await prontoParaExecutar(t);
    assert.deepEqual(t.host.teamsNow().direct, []);
    t.logs.length = 0;
    await rodar(t);
    await esperaFase(t, 'review');
    await new Promise((r) => setTimeout(r, 100));
    const tn = t.host.teamsNow();
    assert.equal(tn.type, 'teams');
    assert.equal(tn.direct.length, 1);
    assert.match(tn.direct[0].text, /^Sua vez: .+ · .+ \(revisar\)\.$/);
    assert.ok(tn.direct[0].to.length > 0 && typeof tn.direct[0].at === 'string');
    assert.ok(t.logs.some((l) => /^\[Teams simulado → mensagem direta para .+\] Sua vez: .+ \(revisar\)\.$/.test(l)));
    assert.ok(tn.messages.every((m) => typeof m.text === 'string' && typeof m.at === 'string') && tn.messages.length <= 100);
  } finally { await t.limpar(); }
});

// ---------- Incremento 6, T7: contadores do fechamento e bloqueio de operações ----------
test('host: o contador de execuções liga antes da checagem de disponibilidade e desliga no finally', async () => {
  let solta;
  const portao = new Promise((r) => { solta = r; });
  let perguntou = 0;
  const base = createFakeProvider();
  const provider = { ...base, available: async () => { perguntou += 1; await portao; return { ok: true }; } };
  const t = montar({ getProvider: () => provider });
  try {
    await prontoParaExecutar(t);
    assert.deepEqual(t.host.busy(), { runs: 0, deliveries: 0, providers: 0 });
    await rodar(t);
    for (let i = 0; i < 100 && !perguntou; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(perguntou, 1);
    assert.equal(t.host.busy().runs, 1, 'a execução conta enquanto a disponibilidade ainda está sendo checada');
    solta();
    await esperaFase(t, 'review');
    for (let i = 0; i < 100 && t.host.busy().runs; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(t.host.busy().runs, 0);
  } finally { solta(); await t.limpar(); }
});

test('host: execução que falha também solta o contador', async () => {
  const t = montar({ getProvider: () => ({ available: async () => ({ ok: false, motivo: 'fora do ar' }) }) });
  try {
    await prontoParaExecutar(t);
    await rodar(t);
    await esperaFase(t, 'failed');
    for (let i = 0; i < 100 && t.host.busy().runs; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(t.host.busy().runs, 0);
  } finally { await t.limpar(); }
});

test('host: entregas (PR do motor e entrega externa) contam até terminar', async () => {
  const t = montar();
  try {
    await configurar(t);
    let fimPr;
    t.host.delivery.onEffect = () => new Promise((r) => { fimPr = r; });
    t.host.engine.o.onEffect({ type: 'pr.open', demandId: 'd', phaseId: 'p' });
    assert.equal(t.host.busy().deliveries, 1);
    fimPr();
    await new Promise((r) => setImmediate(r));
    assert.equal(t.host.busy().deliveries, 0);
    // entrega externa: conta do pedido até a resposta (aqui, recusada)
    const p = t.host.integration.deliver({ demanda: 'NAO-EXISTE', fase: 'x', conteudo: '# a' });
    assert.equal(t.host.busy().deliveries, 1);
    const r = await p;
    assert.equal(r.ok, false);
    assert.equal(t.host.busy().deliveries, 0);
  } finally { await t.limpar(); }
});

test('host: empréstimo do provedor (conversa) conta até o release', async () => {
  let release;
  const t = montar({ acquireProvider: () => ({ provider: createFakeProvider(), release() { release = (release || 0) + 1; } }) });
  try {
    await t.host.init({ gitOk: false });
    const lease = t.host.leaseProvider();
    assert.equal(t.host.busy().providers, 1);
    lease.release();
    lease.release(); // idempotente
    assert.equal(t.host.busy().providers, 0);
    assert.equal(release, 1);
  } finally { await t.limpar(); }
});

test('host: durante o fechamento, ações e entregas novas são recusadas; ready e navegação seguem', async () => {
  const t = montar();
  try {
    await t.host.init();
    await ready(t.host);
    t.host.setClosing(true);
    assert.equal(t.host.isClosing(), true);
    t.enviadas.length = 0;
    const rev = t.host.engine.revision;
    await t.host.handle('sidebar', { requestId: 'ex', action: 'setup.fillExample', payload: {}, stateRevision: rev });
    assert.equal(t.host.engine.revision, rev, 'nada chegou ao motor');
    assert.deepEqual(t.enviadas.filter((e) => e.msg.type === 'error').map((e) => e.msg.message), ['O AI-DLC Workbench está fechando. Tente de novo se o fechamento for cancelado.']);
    t.enviadas.length = 0;
    await ready(t.host);
    assert.ok(tipos(t.enviadas, 'sidebar').includes('state'));
    await t.host.handle('panel', { type: 'ui', command: 'openPanel', screen: 'x' });
    assert.ok(t.enviadas.some((e) => e.msg.type === 'navigate'));
    t.ui.calls.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'syncNow' });
    assert.equal(t.enviadas.filter((e) => e.msg.type === 'error').length, 1);
    const r = await t.host.integration.deliver({ demanda: 'X', fase: 'y', conteudo: 'z' });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'CLOSING');
    assert.equal(t.ui.calls.filter((c) => c[0] === 'confirmDelivery').length, 0);
    t.host.setClosing(false);
    await t.host.handle('sidebar', { requestId: 'ex', action: 'setup.fillExample', payload: {}, stateRevision: t.host.engine.revision });
    assert.ok(t.host.engine.revision > rev, 'cancelado o fechamento, a operação normal volta');
  } finally { await t.limpar(); }
});

test('host: 401 do GitHub chama onUnauthorized (o atualizador invalida a sessão)', async () => {
  const s401 = fakeSecrets('gho_falso123');
  let invalidou = 0;
  const a = montar({ secrets: s401, github: gh(respostaApi(401)), onUnauthorized: () => { invalidou += 1; } });
  try {
    await a.host.init({ gitOk: false });
    await a.host.refreshAccount();
    assert.ok(invalidou >= 1);
  } finally { await a.limpar(); }
});

test('host: entrega externa esperando a confirmação da pessoa (diálogo aberto) conta como pendente', async () => {
  let responde;
  const t = montar();
  try {
    await prontoParaExecutar(t);
    t.ui.confirmDelivery = (req) => { t.ui.calls.push(['confirmDelivery', req]); return new Promise((r) => { responde = r; }); };
    const prox = await t.host.integration.nextStep({ demanda: 'PIX-123' });
    const item = prox.items.find((i) => i.artifact);
    const conteudo = [`# ${item.artifact.fileName}`, ...item.artifact.sections.map((x) => `\n## ${x.title}\n\nTexto entregue pelo agente.`)].join('\n');
    const p = t.host.integration.deliver({ demanda: 'PIX-123', fase: item.phaseKey, conteudo, cliente: 'agente-teste' });
    for (let i = 0; i < 100 && !responde; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(responde, 'o diálogo de confirmação abriu');
    assert.equal(t.host.busy().deliveries, 1, 'esperando a confirmação ainda é entrega pendente');
    responde(false);
    const r = await p;
    assert.equal(r.code, 'DECLINED');
    assert.equal(t.host.busy().deliveries, 0);
  } finally { if (responde) responde(false); await t.limpar(); }
});
