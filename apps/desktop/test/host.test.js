'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJsonStore } = require('../src/store');
const { createHost } = require('../src/host');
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
  const host = createHost({
    stateStore, prefsStore,
    send: (kind, msg) => enviadas.push({ kind, msg }),
    confirm: async () => (opts.confirm === undefined ? true : opts.confirm),
    log: (l) => logs.push(l),
  });
  const limpar = async () => { host.dispose(); await stateStore.flush(); await prefsStore.flush(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { host, enviadas, logs, pasta, stateStore, limpar };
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
