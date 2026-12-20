'use strict';
// Incremento 6, T7: reinício e saída seguros. Fixtures locais (editores, stores e serviços) com dublês, sem Electron.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShutdown, confirmEditors, releaseConfirmed, exitBlocker, MENSAGENS } = require('../src/shutdown');
const { createJsonStore } = require('../src/store');

// Um "app" de mentira: editores abertos, stores, serviços ocupados, controle e bandeja.
function fixture({ respostas = [], busy = {}, stores = [] } = {}) {
  const f = {
    editores: new Map([
      ['a', { id: 'a', dirty: true, version: 1, aberto: true }],
      ['b', { id: 'b', dirty: true, version: 1, aberto: true }],
    ]),
    perguntas: [],
    liberacoes: [],
    liberacoesAntesDoConsentimento: 0,
    consentimentoCompleto: false,
    avisos: [],
    restaurado: 0,
    controle: 0,
    bandeja: 0,
    saidas: [],
    instalacoes: 0,
    busy: { runs: 0, deliveries: 0, providers: 0, ...busy },
    stores,
  };
  f.lista = () => [...f.editores.values()].filter((e) => e.aberto).map(({ id, dirty, version }) => ({ id, dirty, version }));
  f.abertos = () => [...f.editores.values()].filter((e) => e.aberto).length;
  f.confirmar = async (ed) => { f.perguntas.push(ed.id); return respostas.length ? respostas.shift() : true; };
  f.liberar = async (ed) => {
    if (!f.consentimentoCompleto) f.liberacoesAntesDoConsentimento += 1;
    f.liberacoes.push(ed.id);
    f.editores.get(ed.id).aberto = false;
    return true;
  };
  f.checarStores = () => Promise.all(f.stores.map((s) => s.flushChecked()));
  // O mesmo roteiro do main.js: bloqueios → consentimento de todos → stores → liberação → (flush) stores de novo.
  f.opts = (mode = 'normal') => ({
    mode,
    prepare: async (m) => {
      const motivo = exitBlocker(f.busy, m);
      if (motivo) { f.avisos.push(motivo); return false; }
      const snap = await confirmEditors(f.lista(), f.confirmar);
      if (!snap) return false;
      f.consentimentoCompleto = true;
      await f.checarStores();
      return releaseConfirmed(snap, f.lista, f.liberar);
    },
    flush: async () => { await f.checarStores(); },
    finish: async (m) => {
      f.controle += 1;
      f.bandeja += 1;
      if (m === 'update') f.instalacoes += 1; // quitAndInstall, sem app.exit antes
      else f.saidas.push(0);
    },
    restore: (e) => { f.restaurado += 1; if (e) f.avisos.push(String(e.message)); },
  });
  return f;
}

test('cancelar preserva editores', async () => {
  // recusa no segundo editor: nada é liberado, nada é finalizado
  const cancelled = fixture({ respostas: [true, false] });
  const { requestExit } = createShutdown();
  let finishCalls = 0;
  const o = cancelled.opts();
  const fin = o.finish;
  o.finish = async (m) => { finishCalls += 1; return fin(m); };
  assert.equal(await requestExit(o), false); assert.equal(finishCalls, 0);
  const openEditorsAfterSecondDeclines = cancelled.abertos();
  assert.equal(openEditorsAfterSecondDeclines, 2);
  const releasesBeforeConsent = cancelled.liberacoesAntesDoConsentimento;
  assert.equal(releasesBeforeConsent, 0);
  assert.deepEqual(cancelled.liberacoes, []);
  assert.deepEqual(cancelled.perguntas, ['a', 'b']);
  assert.equal(cancelled.restaurado, 1);

  // provedor ainda respondendo: reiniciar para atualizar é recusado antes de qualquer pergunta
  const providerPending = fixture({ busy: { providers: 1 } });
  assert.equal(await createShutdown().requestExit(providerPending.opts('update')), false);
  assert.deepEqual(providerPending.perguntas, []);
  assert.equal(providerPending.abertos(), 2);
  assert.deepEqual(providerPending.avisos, [MENSAGENS.providers]);

  // escrita real recusada por diretório inválido
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-shutdown-'));
  try {
    const bloqueio = path.join(raiz, 'Área bloqueada');
    fs.writeFileSync(bloqueio, 'não é pasta');
    const store = createJsonStore(path.join(bloqueio, 'state.json'));
    await assert.rejects(store.write({ a: 1 }));
    await assert.rejects(store.flushChecked()); // após escrita real recusada por diretório inválido
    const writeFailed = fixture({ stores: [store] });
    assert.equal(await createShutdown().requestExit(writeFailed.opts()), false);
    assert.equal(writeFailed.controle, 0);
    assert.equal(writeFailed.bandeja, 0);
    assert.deepEqual(writeFailed.saidas, []);
    assert.deepEqual(writeFailed.liberacoes, [], 'os stores são checados antes de liberar os editores');
    assert.equal(writeFailed.abertos(), 2);
    assert.equal(writeFailed.restaurado, 1);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('saída comum: libera todos, checa os stores, fecha controle e bandeja uma vez e sai', async () => {
  const f = fixture();
  const sd = createShutdown();
  assert.equal(await sd.requestExit(f.opts()), true);
  assert.deepEqual(f.liberacoes, ['a', 'b']);
  assert.equal(f.abertos(), 0);
  assert.equal(f.controle, 1);
  assert.equal(f.bandeja, 1);
  assert.deepEqual(f.saidas, [0]);
  assert.equal(f.instalacoes, 0);
  assert.equal(f.restaurado, 0);
  // depois de finalizar, outro pedido não finaliza de novo
  assert.equal(await sd.requestExit(f.opts()), true);
  assert.equal(f.controle, 1);
  assert.deepEqual(f.saidas, [0]);
});

test('reentrada: dois pedidos simultâneos dividem a mesma execução; prepare e finish rodam uma vez', async () => {
  const sd = createShutdown();
  let prepares = 0;
  let finishes = 0;
  let solta;
  const portao = new Promise((r) => { solta = r; });
  const o = {
    mode: 'normal',
    prepare: async () => { prepares += 1; await portao; return true; },
    flush: async () => {},
    finish: async () => { finishes += 1; },
  };
  const p1 = sd.requestExit(o);
  const p2 = sd.requestExit({ ...o, mode: 'update' });
  assert.equal(sd.closing(), true, 'durante o fechamento, novas operações ficam bloqueadas');
  solta();
  assert.deepEqual(await Promise.all([p1, p2]), [true, true]);
  assert.equal(prepares, 1);
  assert.equal(finishes, 1);
});

test('recusa restaura a operação normal e permite um novo pedido depois', async () => {
  const sd = createShutdown();
  let restaurou = 0;
  let resposta = false;
  const o = { prepare: async () => resposta, flush: async () => {}, finish: async () => {}, restore: () => { restaurou += 1; } };
  assert.equal(await sd.requestExit(o), false);
  assert.equal(sd.closing(), false);
  assert.equal(restaurou, 1);
  resposta = true;
  assert.equal(await sd.requestExit(o), true);
  assert.equal(restaurou, 1);
});

test('falha de escrita depois de salvar o estado (flush) aborta sem fechar controle nem bandeja', async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-shutdown-'));
  try {
    const bloqueio = path.join(raiz, 'pasta');
    fs.writeFileSync(bloqueio, 'x');
    const ruim = createJsonStore(path.join(bloqueio, 'config.json'));
    const f = fixture();
    const o = f.opts();
    // os stores estão bons na checagem de antes; a gravação do estado depois da liberação falha
    o.flush = async () => { await ruim.write({ x: 1 }).catch(() => {}); await ruim.flushChecked(); };
    assert.equal(await createShutdown().requestExit(o), false);
    assert.equal(f.controle, 0);
    assert.equal(f.bandeja, 0);
    assert.deepEqual(f.saidas, []);
    assert.equal(f.restaurado, 1);
    assert.equal(f.avisos.length, 1, 'o motivo da falha chega ao restore para o aviso');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('prepare que lança aborta e restaura', async () => {
  const sd = createShutdown();
  let erro = null;
  const r = await sd.requestExit({ prepare: async () => { throw new Error('falhou'); }, flush: async () => {}, finish: async () => { throw new Error('não deveria'); }, restore: (e) => { erro = e; } });
  assert.equal(r, false);
  assert.equal(erro.message, 'falhou');
  assert.equal(sd.closing(), false);
});

test('modo update: chama a instalação no finish, sem saída antecipada', async () => {
  const f = fixture({ respostas: [true, true] });
  assert.equal(await createShutdown().requestExit(f.opts('update')), true);
  assert.equal(f.instalacoes, 1);
  assert.deepEqual(f.saidas, []);
  assert.equal(f.controle, 1);
});

test('reinício bloqueado durante execução de fase ou entrega pendente; saída comum não bloqueia', async () => {
  assert.equal(exitBlocker({ runs: 1, deliveries: 0, providers: 0 }, 'update'), MENSAGENS.runs);
  assert.equal(exitBlocker({ runs: 0, deliveries: 2, providers: 0 }, 'update'), MENSAGENS.deliveries);
  assert.equal(exitBlocker({ runs: 0, deliveries: 0, providers: 1 }, 'update'), MENSAGENS.providers);
  assert.equal(exitBlocker({ runs: 0, deliveries: 0, providers: 0 }, 'update'), null);
  assert.equal(exitBlocker({ runs: 1, deliveries: 1, providers: 1 }, 'normal'), null);
  assert.equal(exitBlocker(undefined, 'update'), null);
  const f = fixture({ busy: { runs: 1 } });
  assert.equal(await createShutdown().requestExit(f.opts('update')), false);
  assert.equal(f.abertos(), 2);
  assert.equal(f.instalacoes, 0);
});

test('editor que muda (conteúdo ou conjunto) entre o consentimento e a liberação aborta sem liberar nenhum', async () => {
  // conteúdo: a versão do editor "b" muda enquanto a pergunta está aberta
  const f = fixture();
  f.confirmar = async (ed) => { f.perguntas.push(ed.id); if (ed.id === 'b') f.editores.get('a').version += 1; return true; };
  assert.equal(await createShutdown().requestExit(f.opts()), false);
  assert.deepEqual(f.liberacoes, []);
  assert.equal(f.abertos(), 2);
  // conjunto: um editor novo abre durante a pergunta
  const g = fixture();
  g.confirmar = async (ed) => { if (ed.id === 'a') g.editores.set('c', { id: 'c', dirty: false, version: 1, aberto: true }); return true; };
  assert.equal(await createShutdown().requestExit(g.opts()), false);
  assert.deepEqual(g.liberacoes, []);
  assert.equal(g.abertos(), 3);
});

test('confirmEditors só pergunta pelos editores com alterações; releaseConfirmed para na primeira liberação recusada', async () => {
  const perguntas = [];
  const snap = await confirmEditors([{ id: 'x', dirty: false, version: 1 }, { id: 'y', dirty: true, version: 3 }], async (ed) => { perguntas.push(ed.id); return true; });
  assert.deepEqual(perguntas, ['y']);
  assert.ok(snap);
  const lista = [{ id: 'x', dirty: false, version: 1 }, { id: 'y', dirty: true, version: 3 }];
  const liberados = [];
  assert.equal(await releaseConfirmed(snap, () => lista, async (ed) => { liberados.push(ed.id); return ed.id !== 'x'; }), false);
  assert.deepEqual(liberados, ['x']);
  assert.equal(await confirmEditors([], async () => false).then((s) => !!s), true, 'sem editores, não há o que perguntar');
});
