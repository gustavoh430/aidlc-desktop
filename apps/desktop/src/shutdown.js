'use strict';
// Saída e reinício seguros (incremento 6, T7). Não conhece o Electron: main.js passa as etapas.
//  - requestExit({ mode, prepare, flush, finish, restore }): uma saída por vez. prepare (bloqueios, consentimento dos
//    editores, stores, liberação) e flush (gravar e checar os stores) podem recusar ou falhar; aí restore devolve o app à
//    operação normal e o resultado é false. finish (fechar controle e bandeja, sair ou instalar) roda no máximo uma vez.
//  - confirmEditors + releaseConfirmed: liberarEditores dividido em duas partes. Primeiro a pessoa confirma todos os
//    editores com alterações (nada é liberado antes); depois, se o conjunto e o conteúdo não mudaram, todos são liberados.
//  - exitBlocker: reiniciar para atualizar espera execuções de fase (contador do host e processos da T3), entregas
//    (em curso, inclusive esperando a confirmação da pessoa; não há fila de entregas fora de uma chamada em curso) e
//    respostas do agente terminarem. É conferido no começo,
//    de novo depois das perguntas e outra vez logo antes do passo irreversível.

const MENSAGENS = Object.freeze({
  runs: 'Há uma execução de fase em andamento. Espere terminar ou cancele a execução antes de reiniciar.',
  deliveries: 'Há uma entrega em andamento. Espere terminar antes de reiniciar.',
  providers: 'O agente ainda está respondendo. Espere terminar antes de reiniciar.',
  changed: 'Os editores mudaram enquanto o app perguntava. Nada foi fechado; tente sair de novo.',
  closing: 'O AI-DLC Workbench está fechando. Tente de novo se o fechamento for cancelado.',
  writeFailed: 'Não foi possível gravar os dados do app. Nada foi fechado; confira o espaço e as permissões da pasta de dados e tente de novo.',
});

function createShutdown() {
  let atual = null; // a saída em andamento (promessa compartilhada pelos pedidos simultâneos)
  let finalizado = false;
  let fechando = false;

  function requestExit({ mode = 'normal', prepare, flush, finish, restore } = {}) {
    if (finalizado) return Promise.resolve(true);
    if (atual) return atual; // reentrada: o mesmo fechamento, prepare e finish não repetem
    fechando = true;
    const modo = mode === 'update' ? 'update' : 'normal';
    atual = (async () => {
      let ok = false;
      let erro = null;
      try {
        ok = (await prepare(modo)) === true;
        if (ok && flush) ok = (await flush(modo)) !== false; // flush também pode recusar (bloqueio de última hora)
      } catch (e) {
        ok = false;
        erro = e;
      }
      if (!ok) {
        fechando = false;
        atual = null;
        try { if (restore) await restore(erro); } catch { /* restaurar não pode travar o app */ }
        return false;
      }
      finalizado = true;
      await finish(modo);
      return true;
    })();
    return atual;
  }

  return { requestExit, closing: () => fechando, finished: () => finalizado };
}

const chave = (lista) => (lista || []).map((e) => `${e.id}\u0000${e.version}\u0000${e.dirty ? 1 : 0}`).sort().join('\u0001');

/**
 * Primeira parte: pergunta por cada editor com alterações, em sequência. Qualquer recusa devolve null e nada foi
 * liberado. Devolve o retrato (ids, versões e alterações) que releaseConfirmed confere antes de liberar.
 * freeze/unfreeze (opcionais): todos os editores do retrato ficam travados para entrada desde o início; só o editor da
 * pergunta da vez é destravado durante a pergunta (o diálogo dele já bloqueia a janela) e volta a travar em seguida.
 * Assim nada é digitado depois do consentimento. Quem chama destrava tudo ao restaurar.
 */
async function confirmEditors(lista, confirm, { freeze = () => {}, unfreeze = () => {} } = {}) {
  const retrato = (lista || []).map(({ id, version, dirty }) => ({ id, version, dirty: !!dirty }));
  for (const ed of retrato) freeze(ed);
  for (const ed of retrato) {
    if (!ed.dirty) continue;
    unfreeze(ed);
    let ok;
    try { ok = (await confirm(ed)) === true; } finally { freeze(ed); }
    if (!ok) return null;
  }
  return Object.freeze({ editores: retrato, chave: chave(retrato) });
}

/** Segunda parte: libera só se os editores abertos são os mesmos, com o mesmo conteúdo. Para na primeira recusa. */
async function releaseConfirmed(retrato, listaAtual, release) {
  if (!retrato || chave(listaAtual()) !== retrato.chave) return false;
  for (const ed of retrato.editores) {
    if ((await release(ed)) !== true) return false;
  }
  return true;
}

/** Motivo (pt-BR) que impede reiniciar para atualizar, ou null. A saída comum segue como antes. */
function exitBlocker(busy, mode) {
  if (mode !== 'update' || !busy) return null;
  if (busy.runs > 0 || busy.phaseJobs > 0) return MENSAGENS.runs; // contador do host e activeCount da ponte das fases (T3)
  if (busy.deliveries > 0) return MENSAGENS.deliveries;
  if (busy.providers > 0) return MENSAGENS.providers;
  return null;
}

// Comandos das páginas que nada começa durante o fechamento (docDirty segue: o fechamento confere os editores).
const BLOQUEADOS_NO_FECHAMENTO = new Set(['pauseDecide', 'docPublish', 'docRelease', 'chatSend', 'chatComplete', 'chatReopen', 'chatGenerate', 'prefsSave', 'githubLogin', 'githubLogout', 'chooseFolder', 'sync', 'listModels']);

/**
 * A recusa que a página recebe por um comando ignorado durante o fechamento, no formato que ela já trata; null quando a
 * página não espera resposta. Sem ela, a pausa ficaria com os botões desligados e a decisão se perderia.
 */
function respostaNoFechamento(cmd, { key, chatView, account } = {}) {
  const aviso = MENSAGENS.closing;
  switch (cmd) {
    case 'pauseDecide': return { type: 'pause.result', ok: false, motivo: aviso };
    case 'prefsSave': return { type: 'prefs.saved', key, error: aviso };
    case 'listModels': return { type: 'models', models: [] };
    case 'chatSend': case 'chatComplete': case 'chatReopen': case 'chatGenerate':
      return chatView ? { type: 'chat', view: { ...chatView, error: aviso } } : null;
    case 'githubLogin': return account ? { ...account, error: aviso } : null;
    default: return null;
  }
}

module.exports = { BLOQUEADOS_NO_FECHAMENTO, respostaNoFechamento, createShutdown, confirmEditors, releaseConfirmed, exitBlocker, MENSAGENS };
