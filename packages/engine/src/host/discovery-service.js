'use strict';
// Conversa de discovery com o PO (RN-73), extraída do participante @aidlc do chat da v2 (chat.js, que exige `vscode`).
// Mesmas ações do motor, mesma regra de papel (`perm.check(…, 'execute')`, RN-86) e mesmo prompt; o roteiro da fase
// serve de reserva quando o provedor falha. O motor não importa os provedores: `asLlm` e `getProvider` chegam por injeção.
// `getProvider()` devolve um empréstimo `{ provider, release() }`: cada pergunta o pega e o solta, e trocar o
// provedor em Configurações nunca derruba uma pergunta em andamento.
const { flatten } = require('../core/workflow');
const co = require('../core/collab');
const perm = require('../core/permissions');
const { checkPorts } = require('./ports');

const KEY_IN_TEXT = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/;
const DONE_WORDS = /^\s*(concluir|finalizar|encerrar|pronto|é isso|e isso|terminamos)\s*[.!]?\s*$/i;
const ASK_TIMEOUT_MS = 120 * 1000;
const TEXT_MAX = 4000;

function phasesOf(state, d) {
  const wf = state.workflows.find((w) => w.id === d.workflow.id);
  const version = wf && wf.versions.find((v) => v.number === d.workflow.version);
  return version ? flatten(version.stages).map((f) => ({ def: f.def, stage: f.stage, inst: d.phases.find((i) => i.phaseId === f.def.id) })) : [];
}

const isConv = (p) => p.def.conversation && p.def.conversation.enabled && p.inst;
/** A fase conversacional pronta (aberta ou concluída, ainda sem o artefato gerado). */
function convPhase(state, d) { return phasesOf(state, d).find((p) => isConv(p) && p.inst.status === 'ready') || null; }

function resolveDemand(state, text, focusedId, filter) {
  const m = KEY_IN_TEXT.exec(text || '');
  if (m) return state.demands.find((d) => d.key === m[1]) || null;
  const focused = state.demands.find((d) => d.id === focusedId);
  if (focused && (!filter || filter(focused))) return focused;
  const list = filter ? state.demands.filter(filter) : [];
  return list.length === 1 ? list[0] : (focused || null);
}

function strip(text, d) { return (text || '').replace(d ? d.key : /$^/, '').trim(); }

function buildPrompt(def, conv, d, answered) {
  const script = def.conversation.questions || [];
  return [
    `Você é o agente de discovery do ciclo AI-DLC, conversando com o PO sobre a demanda ${d.key}: "${d.title}".`,
    `Objetivo: reunir informações para escrever a história de usuário com critérios de aceite. Orientação da fase: ${def.guidance}`,
    `Roteiro que precisa ser coberto:\n${script.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    `Conversa até agora:\n${conv.messages.length ? conv.messages.map((m) => `${m.role === 'po' ? 'PO' : 'Agente'}: ${m.text}`).join('\n') : '(ainda não começou)'}`,
    'Faça UMA próxima pergunta, curta e específica, em português do Brasil: aprofunde a última resposta se ela for vaga, ou avance para um item do roteiro ainda não coberto.',
    `Se todos os itens do roteiro já tiverem resposta suficiente${answered < 3 ? ' (e o PO já tiver respondido ao menos 3 vezes)' : ''}, responda começando com "PRONTO:" seguido de um resumo em até 5 tópicos do que foi entendido.`,
    'Responda só com a pergunta (ou com PRONTO: e o resumo).',
  ].join('\n\n');
}

function createDiscoveryService({ engine, act, asLlm, getProvider, log, model }) {
  checkPorts({ act, asLlm, getProvider }, ['act', 'asLlm', 'getProvider']);
  const say = (l) => { if (typeof log === 'function') log(l); };
  const busy = new Set(); // demandId com uma pergunta em andamento
  const summaries = new Map(); // demandId -> resumo "PRONTO:" mostrado, ainda não gravado (como no chat da v2)

  const demandOf = (id) => engine.state.demands.find((x) => x.id === id) || null;
  const convOf = (cp) => cp.inst.conversation || { status: 'open', messages: [] };
  const answers = (conv) => conv.messages.filter((m) => m.role === 'po').length;

  /** Fase conversacional da demanda, com o motivo de ela não aceitar mais conversa. */
  function lookup(demandId) {
    const state = engine.state;
    const d = demandOf(demandId);
    if (!d) return { state, d: null, cp: null, any: null };
    const cp = convPhase(state, d);
    return { state, d, cp, any: cp || phasesOf(state, d).find(isConv) || null };
  }

  function view(demandId, error) {
    const { state, d, cp, any } = lookup(demandId);
    if (!d) return { demandKey: '', title: '', messages: [], status: 'unavailable', canComplete: false, artifactTitle: '', error: error || 'Demanda não encontrada.' };
    const base = { demandKey: d.key, title: d.title, messages: [], canComplete: false, artifactTitle: any && any.def.artifact ? any.def.artifact.title : '' };
    if (!cp) {
      const conv = any && any.inst.conversation;
      const out = { ...base, messages: conv ? conv.messages.map(({ role, text }) => ({ role, text })) : [], status: any ? 'generated' : 'unavailable' };
      if (error) out.error = error;
      return out;
    }
    const conv = convOf(cp);
    const pe = perm.check(state, cp.def, 'execute');
    const out = { ...base, messages: conv.messages.map(({ role, text }) => ({ role, text })), status: conv.status === 'complete' ? 'complete' : 'open' };
    out.canComplete = out.status === 'open' && pe.ok && answers(conv) >= co.minAnswers(cp.def);
    if (!pe.ok) { out.readOnly = true; out.error = pe.reason; }
    if (error) out.error = error;
    if (summaries.has(demandId) && out.status === 'open') out.summary = summaries.get(demandId);
    return out;
  }

  /** Qual demanda a chave/consulta do comando "Conversar com o agente" abre. */
  function resolve(query, focusedId) {
    const state = engine.state;
    const d = resolveDemand(state, query, focusedId, (x) => !!convPhase(state, x));
    if (!d) {
      const open = state.demands.filter((x) => convPhase(state, x)).map((x) => x.key);
      return { message: open.length ? `AI-DLC: qual demanda? Abertas para conversa: ${open.join(', ')}.` : 'AI-DLC: nenhuma demanda tem fase de discovery pronta para conversa. Crie uma demanda ou devolva o Discovery.' };
    }
    if (!convPhase(state, d)) return { message: `AI-DLC: ${d.key} não tem fase conversacional pronta (ela pode já ter sido executada; para complementar, devolva a fase no lifecycle).` };
    return { demandId: d.id };
  }

  function phaseId(demandId) {
    const { cp, any } = lookup(demandId);
    const p = cp || any;
    return p ? p.def.id : null;
  }

  async function ask(def, conv, d) {
    const script = def.conversation.questions || [];
    const answered = answers(conv);
    const fromScript = () => (answered >= script.length ? { done: true, text: 'Cobrimos todas as perguntas do roteiro.' } : { done: false, text: script[answered] });
    let lease = null;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), ASK_TIMEOUT_MS);
    try {
      lease = getProvider();
      const provider = lease && lease.provider ? lease.provider : lease;
      const llm = asLlm(provider);
      const picked = await llm.pickModel(typeof model === 'function' ? model() : null);
      const raw = await provider.complete(picked, buildPrompt(def, conv, d, answered), { signal: ac.signal });
      const text = String(raw || '').trim();
      if (!text) throw new Error('resposta vazia');
      const done = /^PRONTO:/i.test(text) && answered >= 3;
      return { done, text: text.replace(/^PRONTO:\s*/i, '') };
    } catch (e) {
      say(`discovery: provedor indisponível (${String((e && e.message) || e).split(/\r?\n/)[0].slice(0, 200)}); seguindo o roteiro da fase.`);
      return fromScript();
    } finally {
      clearTimeout(timer);
      if (lease && typeof lease.release === 'function') lease.release();
    }
  }

  /** Uma fala do PO (ou a abertura, com texto vazio): grava a resposta e pede a próxima pergunta. */
  async function send(demandId, rawText) {
    if (busy.has(demandId)) return view(demandId, 'Aguarde a pergunta anterior terminar.');
    busy.add(demandId);
    try {
      const { state, d, cp } = lookup(demandId);
      if (!d) return view(demandId);
      if (!cp) return view(demandId, 'Esta fase não está mais aberta para conversa.');
      const pe = perm.check(state, cp.def, 'execute'); // RN-86: a conversa é do papel executor (PO no padrão)
      if (!pe.ok) return view(demandId, pe.reason);
      const text = typeof rawText === 'string' ? rawText : '';
      if (text.length > TEXT_MAX) return view(demandId, `A mensagem passa de ${TEXT_MAX} caracteres.`);
      const conv = convOf(cp);
      const said = strip(text, d);
      const ids = { demandId: d.id, phaseId: cp.def.id };
      if (conv.status === 'complete') return view(demandId, said ? 'A conversa já foi concluída. Reabra para complementar.' : undefined);
      if (said && DONE_WORDS.test(said)) return complete(demandId);
      if (said) {
        const r = await act('discovery.answer', { ...ids, text: said });
        if (!r.ok) return view(demandId, `Não registrei a resposta: ${r.error.message}`);
        summaries.delete(demandId);
      }
      const fresh = lookup(demandId);
      if (!fresh.cp) return view(demandId, 'Esta fase não está mais aberta para conversa.');
      const c2 = convOf(fresh.cp);
      const q = await ask(fresh.cp.def, c2, d);
      if (q.done) { summaries.set(demandId, q.text); return view(demandId); }
      const r = await act('discovery.ask', { ...ids, text: q.text });
      if (!r.ok) return view(demandId, r.error.message);
      return view(demandId);
    } finally { busy.delete(demandId); }
  }

  async function complete(demandId) {
    const { state, d, cp } = lookup(demandId);
    if (!d) return view(demandId);
    if (!cp) return view(demandId, 'Esta fase não está mais aberta para conversa.');
    const pe = perm.check(state, cp.def, 'execute');
    if (!pe.ok) return view(demandId, pe.reason);
    const r = await act('discovery.complete', { demandId: d.id, phaseId: cp.def.id });
    if (!r.ok) return view(demandId, r.error.message);
    summaries.delete(demandId);
    return view(demandId);
  }

  async function reopen(demandId) {
    const { state, d, cp } = lookup(demandId);
    if (!d) return view(demandId);
    if (!cp) return view(demandId, 'Esta fase não está mais aberta para conversa.');
    const pe = perm.check(state, cp.def, 'execute');
    if (!pe.ok) return view(demandId, pe.reason);
    const r = await act('discovery.reopen', { demandId: d.id, phaseId: cp.def.id });
    if (!r.ok) return view(demandId, r.error.message);
    return view(demandId);
  }

  return { view, send, complete, reopen, resolve, phaseId, isBusy: (id) => busy.has(id) };
}

module.exports = { createDiscoveryService, resolveDemand, convPhase, strip, DONE_WORDS, buildPrompt };
