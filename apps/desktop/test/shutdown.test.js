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
    busy: { runs: 0, deliveries: 0, providers: 0, phaseJobs: 0, ...busy },
    stores,
    congelados: new Set(),
    digitacoesPerdidas: 0,
  };
  // Digitar num editor: travado (setEnabled(false)) não recebe a tecla; livre, o conteúdo muda.
  f.digitar = (id) => {
    if (f.congelados.has(id)) return false;
    const ed = f.editores.get(id);
    ed.texto = (ed.texto || '') + 'x';
    if (ed.liberadoConsentido) f.digitacoesPerdidas += 1; // texto digitado depois do consentimento
    return true;
  };
  f.lista = () => [...f.editores.values()].filter((e) => e.aberto).map(({ id, dirty, version }) => ({ id, dirty, version }));
  f.abertos = () => [...f.editores.values()].filter((e) => e.aberto).length;
  f.confirmar = async (ed) => {
    f.perguntas.push(ed.id);
    const r = respostas.length ? respostas.shift() : true;
    if (r) f.editores.get(ed.id).liberadoConsentido = true;
    return r;
  };
  f.liberar = async (ed) => {
    if (!f.consentimentoCompleto) f.liberacoesAntesDoConsentimento += 1;
    f.liberacoes.push(ed.id);
    f.editores.get(ed.id).aberto = false;
    return true;
  };
  // Como main.js: regrava o valor atual depois de uma falha e só então confere.
  f.checarStores = () => Promise.all(f.stores.map(async (s) => { await s.retryFailed(); await s.flushChecked(); }));
  f.travas = { freeze: (ed) => f.congelados.add(ed.id), unfreeze: (ed) => f.congelados.delete(ed.id) };
  // O mesmo roteiro do main.js: bloqueios → consentimento de todos → stores → liberação → (flush) stores de novo.
  f.opts = (mode = 'normal') => ({
    mode,
    prepare: async (m) => {
      const motivo = exitBlocker(f.busy, m);
      if (motivo) { f.avisos.push(motivo); return false; }
      const snap = await confirmEditors(f.lista(), f.confirmar, f.travas);
      if (!snap) return false;
      const deNovo = exitBlocker(f.busy, m); // depois das perguntas
      if (deNovo) { f.avisos.push(deNovo); return false; }
      f.consentimentoCompleto = true;
      await f.checarStores();
      return releaseConfirmed(snap, f.lista, f.liberar);
    },
    flush: async (m) => {
      await f.checarStores();
      const ultimo = exitBlocker(f.busy, m); // logo antes do passo irreversível
      if (ultimo) { f.avisos.push(ultimo); return false; }
      return true;
    },
    finish: async (m) => {
      f.controle += 1;
      f.bandeja += 1;
      if (m === 'update') f.instalacoes += 1; // quitAndInstall, sem app.exit antes
      else f.saidas.push(0);
    },
    restore: (e) => { f.restaurado += 1; f.congelados.clear(); if (e) f.avisos.push(String(e.message)); },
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

// ---------- Fix round 1 ----------
test('I1: editores ficam travados desde o consentimento; digitar enquanto outra pergunta está aberta não chega', async () => {
  const f = fixture();
  const conf = f.confirmar;
  const tentativas = [];
  f.confirmar = async (ed) => {
    // durante a pergunta do editor "b", a pessoa tenta digitar no "a" (já consentido) e no próprio "b"
    if (ed.id === 'b') tentativas.push(f.digitar('a'));
    // o editor da pergunta da vez não está travado pelo fechamento (o diálogo dele é que bloqueia)
    tentativas.push(f.congelados.has(ed.id));
    return conf(ed);
  };
  assert.equal(await createShutdown().requestExit(f.opts()), true);
  assert.deepEqual(tentativas, [false, false, false], 'a tecla no editor consentido não chega');
  assert.equal(f.digitacoesPerdidas, 0);
  assert.deepEqual(f.liberacoes, ['a', 'b']);
});

test('I1: editor limpo também fica travado durante as perguntas; cancelar destrava todos', async () => {
  const f = fixture({ respostas: [false] });
  f.editores.set('c', { id: 'c', dirty: false, version: 1, aberto: true });
  let durante = null;
  const conf = f.confirmar;
  f.confirmar = async (ed) => { durante = [...f.congelados].sort(); return conf(ed); };
  assert.equal(await createShutdown().requestExit(f.opts()), false);
  assert.deepEqual(durante, ['b', 'c'], 'só o editor da pergunta fica livre');
  assert.deepEqual([...f.congelados], [], 'restore destrava todos');
  assert.equal(f.digitar('a'), true);
  assert.equal(f.abertos(), 3);
});

test('I2: falha passageira de gravação: a primeira saída aborta e a seguinte, com o disco de volta, conclui', async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-shutdown-'));
  try {
    const bloqueio = path.join(raiz, 'disco');
    fs.writeFileSync(bloqueio, 'x');
    const store = createJsonStore(path.join(bloqueio, 'prefs.json'));
    await assert.rejects(store.write({ tour: 'feito' }));
    const f = fixture({ stores: [store], respostas: [true, true, true, true] });
    const sd = createShutdown();
    assert.equal(await sd.requestExit(f.opts()), false, 'falha que continua: aborta com o aviso');
    assert.equal(f.avisos.length, 1);
    assert.equal(f.controle, 0);
    fs.rmSync(bloqueio); // o disco voltou; nenhuma ação regravou o store
    assert.equal(await sd.requestExit(f.opts()), true, 'a saída regrava o valor atual e conclui');
    assert.deepEqual(store.read(), { tour: 'feito' });
    assert.deepEqual(f.saidas, [0]);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('I3: processos de fase ativos (activeCount da T3) bloqueiam o reinício', async () => {
  assert.equal(exitBlocker({ runs: 0, deliveries: 0, providers: 0, phaseJobs: 1 }, 'update'), MENSAGENS.runs);
  const f = fixture({ busy: { phaseJobs: 1 } });
  assert.equal(await createShutdown().requestExit(f.opts('update')), false);
  assert.deepEqual(f.perguntas, []);
  assert.equal(f.instalacoes, 0);
});

test('I3: uma execução que começa durante as perguntas aborta antes de liberar qualquer editor', async () => {
  const f = fixture();
  const conf = f.confirmar;
  f.confirmar = async (ed) => { if (ed.id === 'b') f.busy.runs = 1; return conf(ed); };
  assert.equal(await createShutdown().requestExit(f.opts('update')), false);
  assert.deepEqual(f.liberacoes, []);
  assert.equal(f.abertos(), 2);
  assert.equal(f.instalacoes, 0);
  assert.deepEqual(f.avisos, [MENSAGENS.runs]);
});

test('I3: entrega que entra na fila logo antes do passo irreversível ainda bloqueia (flush recusa, finish não roda)', async () => {
  const f = fixture();
  const lib = f.liberar;
  f.liberar = async (ed) => { const r = await lib(ed); if (ed.id === 'b') f.busy.deliveries = 1; return r; };
  assert.equal(await createShutdown().requestExit(f.opts('update')), false);
  assert.equal(f.instalacoes, 0);
  assert.equal(f.controle, 0);
  assert.equal(f.bandeja, 0);
  assert.deepEqual(f.avisos, [MENSAGENS.deliveries]);
  assert.equal(f.restaurado, 1);
});

// ---------- Fix round 2 ----------
test('N1: durante o fechamento, comandos ignorados cuja página espera resposta recebem uma recusa no formato que a página já trata', () => {
  const { BLOQUEADOS_NO_FECHAMENTO, respostaNoFechamento } = require('../src/shutdown');
  const aviso = MENSAGENS.closing;
  assert.equal(aviso, 'O AI-DLC Workbench está fechando. Tente de novo se o fechamento for cancelado.');
  assert.ok(BLOQUEADOS_NO_FECHAMENTO.has('pauseDecide'));
  // pause.js desabilita os botões antes de mandar e só os reabilita com pause.result ok:false
  assert.deepEqual(respostaNoFechamento('pauseDecide', {}), { type: 'pause.result', ok: false, motivo: aviso });
  // prefs.js mostra o erro do campo com prefs.saved; models vazio só tira as sugestões
  assert.deepEqual(respostaNoFechamento('prefsSave', { key: 'model' }), { type: 'prefs.saved', key: 'model', error: aviso });
  assert.deepEqual(respostaNoFechamento('listModels', {}), { type: 'models', models: [] });
  // chat.js desenha a visão com `error`
  const v = { status: 'open', messages: [] };
  for (const c of ['chatSend', 'chatComplete', 'chatReopen', 'chatGenerate']) {
    assert.deepEqual(respostaNoFechamento(c, { chatView: v }), { type: 'chat', view: { status: 'open', messages: [], error: aviso } });
  }
  assert.deepEqual(v, { status: 'open', messages: [] }, 'a visão original não muda');
  // a conta mostra o erro (a página de Configurações redesenha a conta com `error`)
  assert.deepEqual(respostaNoFechamento('githubLogin', { account: { type: 'account', configured: true } }), { type: 'account', configured: true, error: aviso });
  // páginas que não esperam resposta: nada a mandar
  for (const c of ['docPublish', 'docRelease', 'githubLogout', 'chooseFolder', 'sync']) assert.equal(respostaNoFechamento(c, {}), null, c);
  // todo comando bloqueado tem uma decisão explícita
  for (const c of BLOQUEADOS_NO_FECHAMENTO) assert.notEqual(respostaNoFechamento(c, { key: 'k', chatView: {}, account: {} }), undefined, c);
});
