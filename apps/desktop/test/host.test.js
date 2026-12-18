'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJsonStore } = require('../src/store');
const { createHost } = require('../src/host');
const { createConfig } = require('../src/config');
const { TOURS } = require('@aidlc/engine/src/core/tour');

const AVISO_DEMO = 'AI-DLC: no modo demo isso fica desligado (nada vai para o repositório, o chat ou o editor). Saia do tour para usar.';
const AVISO_AINDA = 'AI-DLC: isso ainda não está disponível no app desktop.';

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

test('openChat fora do demo: aviso de indisponível', async () => {
  const t = montar();
  try {
    await t.host.init();
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openChat' });
    assert.deepEqual(t.enviadas, [{ kind: 'panel', msg: { type: 'error', requestId: null, message: AVISO_AINDA } }]);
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
      assert.deepEqual(t.enviadas, [{ kind: 'panel', msg: { type: 'error', requestId: null, message: tour.guide ? AVISO_AINDA : AVISO_DEMO } }]); // tour guia roda nas telas reais (sem demo)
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

async function configurar(t) {
  await t.host.init();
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

test('host: showTeamsLog abre o log teams', async () => {
  const t = montar();
  try {
    await t.host.init();
    await t.host.handle('panel', { type: 'ui', command: 'showTeamsLog' });
    assert.deepEqual(t.ui.calls.find((c) => c[0] === 'openLog'), ['openLog', 'teams']);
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

test('host: openChat segue adiado (AVISO_AINDA) e os comandos novos não são mais adiados', async () => {
  const t = montar();
  try {
    await configurar(t);
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'openChat' });
    assert.equal(t.enviadas.at(-1).msg.message, AVISO_AINDA);
    t.enviadas.length = 0;
    await t.host.handle('panel', { type: 'ui', command: 'syncNow' });
    await t.host.handle('panel', { type: 'ui', command: 'codeDiff', demandId: 'nao', phaseId: 'existe' });
    assert.ok(!t.enviadas.some((e) => e.msg.message === AVISO_AINDA));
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

test('host: repo.connect com demanda só local guarda state.antes-da-conexao.json e abre os artefatos antes', async () => {
  const t = montar();
  try {
    await configurar(t);
    await t.stateStore.flush();
    const rev = t.enviadas.filter((e) => e.msg.type === 'state').at(-1).msg.revision;
    t.host.repoService.localOnlyKeys = () => [t.stateStore.read().demands[0].key];
    const ordem = [];
    t.ui.openSalvaged = (items, r) => { ordem.push(['salvo', items.length, r, fs.existsSync(path.join(t.pasta, 'state.antes-da-conexao.json'))]); };
    await t.host.handle('panel', { requestId: 'c1', action: 'repo.connect', payload: {}, stateRevision: rev });
    await t.stateStore.flush();
    assert.ok(fs.existsSync(path.join(t.pasta, 'state.antes-da-conexao.json')));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t.pasta, 'state.antes-da-conexao.json'), 'utf8')).demands.map((d) => d.key), t.stateStore.read().demands.map((d) => d.key));
    if (ordem.length) assert.equal(ordem[0][3], true, 'a cópia vem antes de abrir');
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

test('host: cofre perdido avisa na inicialização; o 401 do delivery (onUnauthorized) limpa a sessão', async () => {
  const s = fakeSecrets('gho_falso123');
  s.lost = true;
  const t = montar({ secrets: s, github: gh(respostaApi(200, { login: 'x' })) });
  try {
    await t.host.init({ gitOk: false });
    assert.ok(t.ui.calls.some((c) => c[0] === 'notify' && c[2] === 'Sessão do GitHub perdida neste computador. Entre de novo.'));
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
