'use strict';
// Participante @aidlc do chat do Copilot: discovery conversacional com o PO (RN-73), status,
// abrir e editar artefatos. Usa o modelo escolhido no chat; sem modelo, segue o roteiro da fase.
const vscode = require('vscode');
const { flatten } = require('./core/workflow');
const co = require('./core/collab');
const perm = require('./core/permissions');
const { complete } = require('./copilot');
const changes = require('./core/changes');
const capsMod = require('./core/capabilities');
const appsMod = require('./core/apps');
const sigMod = require('./core/signals');
const lc = require('./core/lifecycle');

const KEY_IN_TEXT = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/;
const STATUS_PT = { locked: 'bloqueada', ready: 'pronta', running: 'executando', review: 'em revisão', approved: 'aprovada', skipped: 'pulada', failed: 'falhou' };
const DONE_WORDS = /^\s*(concluir|finalizar|encerrar|pronto|é isso|e isso|terminamos)\s*[.!]?\s*$/i;

function versionOf(state, d) {
  const wf = state.workflows.find((w) => w.id === d.workflow.id);
  return { wf, version: wf && wf.versions.find((v) => v.number === d.workflow.version) };
}

function resolveDemand(state, text, host, filter) {
  const m = KEY_IN_TEXT.exec(text || '');
  if (m) return state.demands.find((d) => d.key === m[1]) || null;
  const focused = state.demands.find((d) => d.id === host.focusedDemandId);
  if (focused && (!filter || filter(focused))) return focused;
  const list = filter ? state.demands.filter(filter) : [];
  return list.length === 1 ? list[0] : (focused || null);
}

function phases(state, d) {
  const { version } = versionOf(state, d);
  return version ? flatten(version.stages).map((f) => ({ def: f.def, stage: f.stage, inst: d.phases.find((i) => i.phaseId === f.def.id) })) : [];
}

function convPhase(state, d) {
  return phases(state, d).find((p) => p.def.conversation && p.def.conversation.enabled && p.inst && p.inst.status === 'ready') || null;
}

function phaseByText(state, d, text) {
  const t = (text || '').toLowerCase();
  const all = phases(state, d).filter((p) => p.inst && p.inst.artifacts.length);
  return all.find((p) => t.includes(p.def.key.toLowerCase()) || t.includes(p.def.name.toLowerCase()))
    || all.find((p) => p.inst.status === 'review') || all[all.length - 1] || null;
}

const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function strip(text, d) { return (text || '').replace(d ? d.key : /$^/, '').trim(); }

function lockText(state, d, phaseId) {
  const l = co.activeLock(state, d.id, phaseId, new Date().toISOString());
  return l ? ` · ✎ ${l.memberName} editando até ${new Date(l.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : '';
}

function register(context, host) {
  const participant = vscode.chat.createChatParticipant('aidlcFig.chat', async (request, chatContext, stream, token) => {
    const engine = host.engine;
    const state = engine.state;
    if (!state) { stream.markdown('O estado do AI-DLC está inválido. Abra a extensão para restaurar.'); return {}; }
    if (!state.workspace.setupCompletedAt) {
      stream.markdown('Antes de usar o `@aidlc`, cadastre a squad na extensão.');
      stream.button({ command: 'aidlcFig.openPanel', title: 'Cadastrar squad' });
      return {};
    }
    const cmd = request.command || '';
    if (!engine.connected && cmd !== 'status') {
      stream.markdown(`O repositório Git da squad${state.workspace.repo ? ` (\`${state.workspace.repo}\`)` : ''} ainda não está conectado. Conversas, demandas e artefatos só são registrados depois de conectar, para nada ficar só nesta máquina.`);
      stream.button({ command: 'aidlcFig.connectRepo', title: 'Conectar ao repositório' });
      return {};
    }
    try {
      if (cmd === 'status') return status(state, engine, stream, request.prompt, host);
      if (cmd === 'executar') return await runCmd(stream, request, host, token);
      if (cmd === 'abrir') return await openCmd(state, stream, request.prompt, host);
      if (cmd === 'editar') return await editCmd(state, stream, request, host, token);
      if (cmd === 'discovery') return await discovery(stream, request, host, token);
      // Sem comando: continua a conversa de discovery se houver uma aberta; senão, ajuda.
      const d = resolveDemand(state, request.prompt, host, (x) => !!convPhase(state, x));
      const cp = d && convPhase(state, d);
      if (cp && cp.inst.conversation && cp.inst.conversation.status !== 'complete' && cp.inst.conversation.messages.length) return await discovery(stream, request, host, token);
      return help(state, stream, host);
    } catch (e) {
      stream.markdown(`**Não foi possível concluir:** ${e.message}`);
      return {};
    }
  });
  participant.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.svg');
  participant.followupProvider = {
    provideFollowups(result) {
      if (result && result.metadata && result.metadata.demandKey && result.metadata.kind === 'discovery') {
        return [{ prompt: `${result.metadata.demandKey} concluir`, label: 'Concluir a conversa', command: 'discovery' }];
      }
      return [];
    },
  };
  context.subscriptions.push(participant);
}

function help(state, stream, host) {
  stream.markdown([
    '**@aidlc** trabalha com as demandas da squad, que ficam versionadas no repositório Git.',
    '',
    '- `/executar PIX-201 inception`: executa a fase aqui, no modelo escolhido neste chat. Você acompanha cada passo (agente e skills), as leituras do código da aplicação e o texto gerado; no fim, o artefato vai para revisão. O botão **Executar** da barra lateral abre este comando.',
    '- `/discovery PIX-201`: conversa guiada com o PO para completar o Discovery. Responda às perguntas; quando o roteiro estiver coberto, conclua e gere a história.',
    '- `/status`: estágio e fase de cada demanda, travas e sincronização.',
    '- `/abrir PIX-200 quality`: abre o artefato no editor (arquivo real do repositório).',
    '- `/editar PIX-200 inclua cenário de timeout`: o Copilot reescreve o artefato com trava; você revisa e salva para publicar a nova versão.',
    '',
    'Você também pode abrir qualquer arquivo em `.aidlc/demands/<ID>/artefatos/` e pedir mudanças ao Copilot (Edits/Agent). Ao começar a editar, a extensão pega a trava; ao salvar (Ctrl+S), vira uma nova versão para revisão.',
  ].join('\n'));
  if (!host.engine.connected) stream.markdown('\n\n> O repositório ainda não está conectado: as mudanças ficam só nesta máquina.');
  return {};
}

function status(state, engine, stream, prompt, host) {
  const only = KEY_IN_TEXT.exec(prompt || '');
  const ds = state.demands.filter((d) => (only ? d.key === only[1] : d.status === 'active'));
  const r = engine.info;
  stream.markdown(engine.connected
    ? `Repositório conectado${r.lastSync ? `, última sincronização às ${new Date(r.lastSync).toLocaleTimeString('pt-BR')}` : ''}${r.pendingPush ? ' · **push pendente**' : ''}${r.lastError ? ` · ⚠ ${r.lastError}` : ''}.\n\n`
    : 'Repositório não conectado (somente local).\n\n');
  if (!ds.length) { stream.markdown('Nenhuma demanda ativa.'); return {}; }
  for (const d of ds) {
    const { wf, version } = versionOf(state, d);
    const st = version && version.stages.find((s) => s.id === d.currentStageId);
    stream.markdown(`### ${d.key} · ${d.title}\n${wf ? wf.name : ''} v${d.workflow.version} · ${d.status === 'done' ? 'concluída' : `estágio **${st ? st.name : '?'}**`}\n\n`);
    for (const p of phases(state, d)) {
      if (!p.inst || p.inst.status === 'locked') continue;
      const last = p.inst.artifacts[p.inst.artifacts.length - 1];
      stream.markdown(`- ${p.def.name}: ${STATUS_PT[p.inst.status]}${last ? ` · ${last.fileName} v${last.version}` : ''}${lockText(state, d, p.def.id)}\n`);
    }
  }
  void host;
  return {};
}

async function openCmd(state, stream, prompt, host) {
  const d = resolveDemand(state, prompt, host);
  if (!d) { stream.markdown('Diga qual demanda, por exemplo `/abrir PIX-200`.'); return {}; }
  const p = phaseByText(state, d, strip(prompt, d));
  if (!p) { stream.markdown(`${d.key} ainda não tem artefatos.`); return {}; }
  const uri = await host.openArtifactFile(d.id, p.def.id);
  stream.markdown(`Abri **${p.def.name}** de ${d.key}${lockText(state, d, p.def.id)}.`);
  if (uri) stream.reference(uri);
  stream.markdown('\n\nAo começar a editar, a extensão pega a trava (2 h). Salve com Ctrl+S para publicar a nova versão para revisão.');
  return {};
}

async function editCmd(state, stream, request, host, token) {
  const d = resolveDemand(state, request.prompt, host);
  if (!d) { stream.markdown('Diga a demanda e o que mudar, por exemplo `/editar PIX-200 inclua cenário de timeout`.'); return {}; }
  const p = phaseByText(state, d, strip(request.prompt, d));
  if (!p) { stream.markdown(`${d.key} ainda não tem artefatos para editar.`); return {}; }
  const instruction = strip(request.prompt, d).replace(new RegExp(`(${esc(p.def.key)}|${esc(p.def.name)})`, 'i'), '').trim();
  if (instruction.length < 3) { stream.markdown('Diga o que mudar no artefato.'); return {}; }
  const pe = perm.check(state, p.def, 'execute');
  if (!pe.ok) { stream.markdown(`**Não foi possível editar:** ${pe.reason}`); return {}; }
  stream.progress(`Pegando a trava de ${p.def.name}…`);
  const lock = await host.act('artifact.lock', { demandId: d.id, phaseId: p.def.id });
  if (!lock.ok) { stream.markdown(`**Não foi possível editar:** ${lock.error.message}`); return {}; }
  const last = p.inst.artifacts[p.inst.artifacts.length - 1];
  stream.progress('Reescrevendo com o Copilot…');
  const text = await complete(request.model, [
    `Você edita o artefato "${p.def.artifact.title}" da demanda ${d.key} (${d.title}) no ciclo AI-DLC.`,
    `Pedido de alteração: ${instruction}`,
    'Aplique só o que foi pedido e preserve o restante. Responda somente com o Markdown completo do artefato, sem comentários.',
    '--- ARTEFATO ATUAL ---', last.content,
  ].join('\n\n'), token);
  const content = text.replace(/^```(?:markdown|md)?\n([\s\S]*)\n```$/m, '$1');
  const uri = await host.applyToArtifact(d.id, p.def.id, content);
  stream.markdown(`Apliquei a alteração em **${p.def.artifact.fileName}** (ainda não salvo). Revise no editor e salve (Ctrl+S) para publicar a v${last.version + 1} para revisão de ${p.def.approverRoleId ? 'quem aprova a fase' : 'aprovação'}. Para desistir, use **Liberar trava** no título do editor.`);
  if (uri) stream.reference(uri);
  return {};
}

async function nextQuestion(model, def, conv, d, token) {
  const answered = conv.messages.filter((m) => m.role === 'po').length;
  const script = def.conversation.questions || [];
  if (!model) {
    if (answered >= script.length) return { done: true, text: 'Cobrimos todas as perguntas do roteiro.' };
    return { done: false, text: script[answered] };
  }
  const prompt = [
    `Você é o agente de discovery do ciclo AI-DLC, conversando com o PO sobre a demanda ${d.key}: "${d.title}".`,
    `Objetivo: reunir informações para escrever a história de usuário com critérios de aceite. Orientação da fase: ${def.guidance}`,
    `Roteiro que precisa ser coberto:\n${script.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    `Conversa até agora:\n${conv.messages.length ? conv.messages.map((m) => `${m.role === 'po' ? 'PO' : 'Agente'}: ${m.text}`).join('\n') : '(ainda não começou)'}`,
    'Faça UMA próxima pergunta, curta e específica, em português do Brasil: aprofunde a última resposta se ela for vaga, ou avance para um item do roteiro ainda não coberto.',
    `Se todos os itens do roteiro já tiverem resposta suficiente${answered < 3 ? ' (e o PO já tiver respondido ao menos 3 vezes)' : ''}, responda começando com "PRONTO:" seguido de um resumo em até 5 tópicos do que foi entendido.`,
    'Responda só com a pergunta (ou com PRONTO: e o resumo).',
  ].join('\n\n');
  const text = await complete(model, prompt, token);
  if (/^PRONTO:/i.test(text) && answered >= 3) return { done: true, text: text.replace(/^PRONTO:\s*/i, '') };
  return { done: false, text: text.replace(/^PRONTO:\s*/i, '') };
}

async function discovery(stream, request, host, token) {
  const engine = host.engine;
  let state = engine.state;
  const d0 = resolveDemand(state, request.prompt, host, (x) => !!convPhase(state, x));
  if (!d0) {
    const open = state.demands.filter((x) => convPhase(state, x)).map((x) => x.key);
    stream.markdown(open.length ? `Qual demanda? Abertas para conversa: ${open.map((k) => `\`${k}\``).join(', ')}. Ex.: \`/discovery ${open[0]}\`.` : 'Nenhuma demanda tem fase de discovery pronta para conversa. Crie uma demanda ou devolva o Discovery.');
    return {};
  }
  const cp = convPhase(state, d0);
  if (!cp) {
    stream.markdown(`${d0.key} não tem fase conversacional pronta (ela pode já ter sido executada; para complementar, devolva a fase no lifecycle).`);
    return {};
  }
  const ids = { demandId: d0.id, phaseId: cp.def.id };
  const pe = perm.check(state, cp.def, 'execute'); // RN-86: a conversa é do papel executor (PO no padrão)
  if (!pe.ok) { stream.markdown(`**${d0.key}:** ${pe.reason} Peça para quem tem o papel conduzir a conversa; você acompanha pelo lifecycle.`); return {}; }
  let conv = cp.inst.conversation || { status: 'open', messages: [] };
  const said = strip(request.prompt, d0);

  if (conv.status === 'complete') {
    if (/reabrir|complementar/i.test(said)) {
      const r = await host.act('discovery.reopen', ids);
      if (!r.ok) { stream.markdown(r.error.message); return {}; }
      conv = engine.state.demands.find((x) => x.id === d0.id).phases.find((i) => i.phaseId === cp.def.id).conversation;
    } else {
      stream.markdown(`A conversa de ${d0.key} já foi concluída (${conv.messages.filter((m) => m.role === 'po').length} respostas do PO).`);
      stream.button({ command: 'aidlcFig.runPhase', arguments: [d0.id, cp.def.id], title: `Gerar ${cp.def.artifact.title}` });
      stream.markdown('\n\nPara complementar, escreva `/discovery ' + d0.key + ' reabrir`.');
      return {};
    }
  }

  if (said && DONE_WORDS.test(said)) {
    const r = await host.act('discovery.complete', ids);
    if (!r.ok) { stream.markdown(r.error.message); return { metadata: { demandKey: d0.key, kind: 'discovery' } }; }
    stream.markdown(`Conversa de **${d0.key}** concluída e registrada no repositório. Agora o agente pode gerar a história a partir dela.`);
    stream.button({ command: 'aidlcFig.runPhase', arguments: [d0.id, cp.def.id], title: `Gerar ${cp.def.artifact.title}` });
    return {};
  }

  if (said && conv.messages.length) {
    const r = await host.act('discovery.answer', { ...ids, text: said });
    if (!r.ok) { stream.markdown(`**Não registrei a resposta:** ${r.error.message}`); return {}; }
  } else if (said && !conv.messages.length) {
    // Primeira mensagem já com contexto: registra como fala do PO antes da primeira pergunta.
    const r = await host.act('discovery.answer', { ...ids, text: said });
    if (!r.ok) { stream.markdown(`**Não registrei a resposta:** ${r.error.message}`); return {}; }
  }
  state = engine.state;
  const inst = state.demands.find((x) => x.id === d0.id).phases.find((i) => i.phaseId === cp.def.id);
  conv = inst.conversation || { status: 'open', messages: [] };
  if (!conv.messages.length) stream.markdown(`Vamos completar o **Discovery de ${d0.key}** · _${d0.title}_. Vou fazer algumas perguntas; responda aqui mesmo. Quando quiser encerrar, escreva **concluir**.\n\n`);

  stream.progress('Pensando na próxima pergunta…');
  let q;
  try { q = await nextQuestion(request.model, cp.def, conv, d0, token); } catch (e) { q = await nextQuestion(null, cp.def, conv, d0, token); }
  const n = conv.messages.filter((m) => m.role === 'po').length;
  if (q.done) {
    stream.markdown(`**Resumo do que entendi:**\n\n${q.text}\n\nSe estiver certo, conclua a conversa e gere a história.`);
    stream.button({ command: 'aidlcFig.discoveryComplete', arguments: [d0.id, cp.def.id], title: 'Concluir conversa' });
    return { metadata: { demandKey: d0.key, kind: 'discovery' } };
  }
  const r = await host.act('discovery.ask', { ...ids, text: q.text });
  if (!r.ok) { stream.markdown(r.error.message); return {}; }
  stream.markdown(`**${q.text}**`);
  stream.markdown(`\n\n_${n} resposta(s) registradas${n >= co.minAnswers(cp.def) ? ' · já é possível concluir' : ''}. Responda com \`@aidlc\` em seguida._`);
  return { metadata: { demandKey: d0.key, kind: 'discovery' } };
}

// ------------------------------------------------------------------ /executar: a fase roda no chat

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FENCE = /^\s*(`{3,}|~{3,})/;

/** Fecha um bloco de código que o modelo deixou aberto, para o texto seguinte do chat não cair dentro dele. */
function openFence(text) {
  let open = null;
  for (const line of text.split('\n')) {
    const m = FENCE.exec(line);
    if (!m) continue;
    if (!open) open = m[1];
    else if (m[1][0] === open[0] && m[1].length >= open.length && /^\s*[`~]+\s*$/.test(line)) open = null;
  }
  return open;
}

function toolLine(name, input) {
  const i = input || {};
  if (name === 'ler_arquivo') return `Lendo \`${i.caminho || i.path || '?'}\`${i.linha_inicial ? ` (linhas ${i.linha_inicial}–${i.linha_final || 'fim'})` : ''}`;
  if (name === 'buscar_no_codigo') return `Buscando “${String(i.texto || i.query || '').slice(0, 80)}”${i.pasta ? ` em \`${i.pasta}\`` : ''}`;
  if (name === 'listar_arquivos') return `Listando \`${i.pasta || i.caminho || '.'}\``;
  return `${name} ${JSON.stringify(i).slice(0, 120)}`;
}

/** Espelho da execução no chat: recebe os eventos do pipeline e escreve no stream. */
/**
 * Mostra a execução no chat. detail "resumo" (padrão): uma linha por passo, com leituras, tamanho e tempo; o texto do
 * modelo não é transmitido (o chat fica leve e a fase não espera o render de milhares de pedaços de Markdown).
 * detail "completo": o texto de cada passo em tempo real, como na 0.6.1.
 */
function chatSink(stream, model, detail) {
  const full = detail === 'completo';
  const sk = { model, ended: false, buf: '', reads: 0, steps: 0, detail: full ? 'completo' : 'resumo', cur: null };
  if (!full) return summarySink(stream, sk);
  const summary = summarySink(stream, Object.assign({}, sk));
  let multi = false;
  const close = () => { const f = openFence(sk.buf); if (f) stream.markdown(`\n${f}\n`); sk.buf = ''; };
  sk.emit = (ev) => {
    // várias aplicações em paralelo: o texto se misturaria; o modo completo vira resumo nesta execução
    if (ev.type === 'plan' && ev.apps && ev.apps.length) multi = true;
    if (multi) {
      summary.emit(ev);
      if (ev.type === 'tool') sk.reads += 1;
      if (ev.type === 'done') { sk.result = ev; sk.ended = true; }
      if (ev.type === 'error') { sk.error = ev.message; sk.ended = true; }
      return;
    }
    if (ev.type === 'plan') {
      stream.markdown(`**${ev.label}** · pipeline com ${ev.names.length} passo(s): ${ev.names.join(' → ')}.\n\n`);
      if (ev.reads) stream.markdown(ev.code ? `O agente lê o código de \`${ev.code}\` (somente leitura).\n\n` : 'Nenhuma pasta da aplicação aberta: o agente trabalha só com as entradas.\n\n');
      const facts = [];
      if (ev.consumes && ev.consumes.length) facts.push(`consome ${ev.consumes.map((k) => `\`${k}\``).join(', ')}`);
      if (ev.produces) facts.push(`produz \`${ev.produces}\``);
      if (ev.applies && ev.applies.length) facts.push(`aplica no repositório da máquina em: ${ev.applies.join(', ')}`);
      if (ev.commands) facts.push('roda comandos permitidos (com confirmação)');
      if (ev.pauses && ev.pauses.length) facts.push(`pausa para aprovação em: ${ev.pauses.join(', ')}`);
      if (ev.pr) facts.push(ev.pr === 'ao-aprovar' ? 'abre o PR quando a fase for aprovada' : 'abre o PR ao concluir');
      if (facts.length) stream.markdown(`Definido nos agentes e skills: ${facts.join('; ')}.\n\n`);
    } else if (ev.type === 'step') {
      close();
      sk.steps += 1;
      const title = ev.index >= 0 ? `Passo ${ev.index + 1}/${ev.total} · ${ev.name}` : ev.name;
      stream.progress(`${title}…`);
      stream.markdown(`\n\n---\n#### ${title}\n_Modelo: ${ev.model || 'Copilot'}_\n\n`);
    } else if (ev.type === 'tool') {
      sk.reads += 1;
      const line = toolLine(ev.name, ev.input);
      if (openFence(sk.buf)) stream.progress(line);
      else stream.markdown(`> ${line}\n\n`);
    } else if (ev.type === 'text') {
      sk.buf += ev.chunk;
      stream.markdown(ev.chunk);
    } else if (ev.type === 'stepDone') {
      close();
      stream.markdown(`\n\n_${ev.chars} caracteres em ${Math.max(1, Math.round(ev.ms / 1000))} s._\n`);
    } else if (ev.type === 'applied') {
      close();
      stream.markdown(`\n\n**Aplicado no repositório da máquina** · branch \`${ev.branch}\`${ev.created ? ` (nova, a partir de \`${ev.base}\`)` : ''}, sem commit:\n${ev.files.slice(0, 20).map((f) => `- \`${f.path}\` (${f.action})`).join('\n')}\n`);
    } else if (ev.type === 'command') {
      if (ev.start) stream.progress(`Executando ${ev.command}…`);
      else if (ev.refused) stream.markdown(`\n> Comando \`${ev.command}\` não autorizado.\n\n`);
      else if (!openFence(sk.buf)) stream.markdown(`\n> \`${ev.command}\` terminou com código ${ev.code} em ${Math.max(1, Math.round(ev.ms / 1000))} s\n\n`);
    } else if (ev.type === 'note') {
      close();
      stream.markdown(`\n> ${ev.message}\n\n`);
    } else if (ev.type === 'pause') {
      close();
      stream.markdown(`\n\n**Pausa para aprovação** · "${ev.name}" terminou${ev.applied.length ? ` e ${ev.applied.length} arquivo(s) estão aplicados no repositório` : ''}. Confira e decida:\n\n`);
      stream.button({ command: 'aidlcFig.pauseDecision', arguments: [ev.id, 'continue'], title: 'Aprovar e continuar' });
      stream.button({ command: 'aidlcFig.pauseDecision', arguments: [ev.id, 'redo'], title: 'Refazer com nota' });
      stream.button({ command: 'aidlcFig.pauseDecision', arguments: [ev.id, 'stop'], title: 'Parar' });
      stream.progress('Aguardando aprovação…');
    } else if (ev.type === 'done') {
      close();
      sk.result = ev;
      sk.ended = true;
    } else if (ev.type === 'error') {
      close();
      sk.error = ev.message;
      sk.ended = true;
    }
  };
  return sk;
}

function summarySink(stream, sk) {
  const secs = (ms) => `${Math.max(1, Math.round(ms / 1000))} s`;
  const curs = new Map(); // passo em andamento por aplicação (várias rodam em paralelo)
  let lastProgress = 0;
  sk.emit = (ev) => {
    if (ev.type === 'plan') {
      const extra = [];
      if (ev.reads) extra.push(ev.code ? `lê o código de \`${ev.code}\`` : 'sem pasta da aplicação aberta');
      if (ev.applies && ev.applies.length) extra.push('aplica no repositório da máquina');
      if (ev.commands) extra.push('roda comandos com confirmação');
      if (ev.pauses && ev.pauses.length) extra.push(`pausa em ${ev.pauses.join(', ')}`);
      if (ev.pr) extra.push(ev.pr === 'ao-aprovar' ? 'PR ao aprovar' : 'PR ao concluir');
      stream.markdown(`**${ev.label}** · ${ev.names.length} passo(s)${extra.length ? ` · ${extra.join(' · ')}` : ''}\n\n`);
      if (ev.apps && ev.apps.length) stream.markdown(`Aplicações (de ${ev.appsSource ? `${ev.appsSource.phase} v${ev.appsSource.version}` : 'um artefato anterior'}), em paralelo: ${ev.apps.map((a) => `\`${a}\``).join(', ')}\n\n`);
    } else if (ev.type === 'app') {
      const where = ev.source === 'clone' ? 'clone da extensão' : 'pasta aberta';
      if (ev.status === 'resolving') stream.progress(`${ev.repo}: localizando ou clonando o repositório…`);
      else if (ev.status === 'running') stream.markdown(`- \`${ev.repo}\`: trabalhando no ${where}\n`);
      else if (ev.status === 'done') stream.markdown(`- \`${ev.repo}\`: concluída\n`);
      else if (ev.status === 'failed') stream.markdown(`- \`${ev.repo}\`: **falhou** · ${ev.error}\n`);
    } else if (ev.type === 'step') {
      sk.steps += 1;
      const c = { title: `${ev.app ? `${ev.app} · ` : ''}${ev.index >= 0 ? `Passo ${ev.index + 1}/${ev.total} · ${ev.name}` : ev.name}`, reads: 0, model: ev.model };
      curs.set(ev.app || '', c);
      sk.cur = c;
      stream.progress(`${c.title}…`);
    } else if (ev.type === 'tool') {
      sk.reads += 1;
      const c = curs.get(ev.app || '');
      if (c) c.reads += 1;
      stream.progress(`${c ? `${c.title} · ` : ''}${toolLine(ev.name, ev.input)}`);
    } else if (ev.type === 'text') {
      const now = Date.now();
      const c = curs.get(ev.app || '');
      if (now - lastProgress > 1500 && c) { lastProgress = now; stream.progress(`${c.title} · escrevendo…`); }
    } else if (ev.type === 'stepDone') {
      const c = curs.get(ev.app || '') || { title: `${ev.app ? `${ev.app} · ` : ''}Passo ${ev.index + 1}`, reads: 0 };
      const facts = [`${ev.chars.toLocaleString('pt-BR')} caracteres`, secs(ev.ms)];
      if (c.reads) facts.unshift(`${c.reads} leitura(s)`);
      stream.markdown(`- ✓ ${c.title} · ${facts.join(' · ')}\n`);
      curs.delete(ev.app || '');
      sk.cur = null;
    } else if (ev.type === 'applied') {
      stream.markdown(`- ${ev.app ? `\`${ev.app}\`: a` : 'A'}plicado na branch \`${ev.branch}\`${ev.created ? ` (nova, a partir de \`${ev.base}\`)` : ''}, sem commit: ${ev.files.length} arquivo(s)\n`);
    } else if (ev.type === 'command') {
      const pre = ev.app ? `${ev.app}: ` : '';
      if (ev.start) stream.progress(`${pre}executando ${ev.command}…`);
      else if (ev.refused) stream.markdown(`- ${pre}comando \`${ev.command}\` não autorizado\n`);
      else stream.markdown(`- ${pre}\`${ev.command}\` → código ${ev.code} em ${secs(ev.ms)}\n`);
    } else if (ev.type === 'note') {
      stream.markdown(`- ${ev.app ? `${ev.app}: ` : ''}${ev.message}\n`);
    } else if (ev.type === 'pause') {
      stream.markdown(`\n**Pausa para aprovação** · "${ev.name}" terminou${ev.applied.length ? `; ${ev.applied.length} arquivo(s) aplicados no repositório` : ''}. Confira e decida:\n\n`);
      stream.button({ command: 'aidlcFig.pauseDecision', arguments: [ev.id, 'continue'], title: 'Aprovar e continuar' });
      stream.button({ command: 'aidlcFig.pauseDecision', arguments: [ev.id, 'redo'], title: 'Refazer com nota' });
      stream.button({ command: 'aidlcFig.pauseDecision', arguments: [ev.id, 'stop'], title: 'Parar' });
      stream.progress('Aguardando aprovação…');
    } else if (ev.type === 'done') {
      sk.result = ev;
      sk.ended = true;
    } else if (ev.type === 'error') {
      sk.error = ev.message;
      sk.ended = true;
    }
  };
  return sk;
}

function pickRunPhase(state, d, text) {
  const all = phases(state, d).filter((p) => p.inst);
  const t = (text || '').trim().toLowerCase();
  if (t) {
    const hit = all.find((p) => t === p.def.key.toLowerCase() || t === p.def.name.toLowerCase())
      || all.find((p) => t.includes(p.def.key.toLowerCase()) || t.includes(p.def.name.toLowerCase()));
    if (hit) return hit;
  }
  return all.find((p) => p.inst.status === 'running')
    || all.find((p) => (p.inst.status === 'ready' || p.inst.status === 'failed') && perm.check(state, p.def, 'execute').ok)
    || all.find((p) => p.inst.status === 'ready' || p.inst.status === 'failed') || null;
}

async function runCmd(stream, request, host, token) {
  const engine = host.engine;
  let state = engine.state;
  const runnable = (x) => phases(state, x).some((p) => p.inst && (p.inst.status === 'ready' || p.inst.status === 'failed' || p.inst.status === 'running'));
  const d = resolveDemand(state, request.prompt, host, runnable);
  if (!d) {
    const open = state.demands.filter(runnable).map((x) => x.key);
    stream.markdown(open.length ? `Qual demanda? Com fase pronta: ${open.map((k) => `\`${k}\``).join(', ')}. Ex.: \`/executar ${open[0]}\`.` : 'Nenhuma demanda tem fase pronta para executar.');
    return {};
  }
  // 0.14.3: "/executar CORE-3 implementacao -- orientação" → o texto depois de "--" vai inteiro para o modelo
  const raw = strip(request.prompt, d);
  const cut = raw.search(/(^|\s)--(\s|$)/);
  const phaseText = cut >= 0 ? raw.slice(0, cut) : raw;
  const typedNote = cut >= 0 ? raw.slice(cut).replace(/^\s*--\s*/, '').trim() : '';
  const p = pickRunPhase(state, d, phaseText);
  if (!p) { stream.markdown(`Nenhuma fase de ${d.key} está pronta para executar.`); return {}; }
  if (p.inst.status !== 'ready' && p.inst.status !== 'running' && p.inst.status !== 'failed') {
    stream.markdown(`**${p.def.name}** de ${d.key} está ${STATUS_PT[p.inst.status] || p.inst.status}; só fases prontas ou que falharam podem ser executadas.`);
    return {};
  }
  const ids = { demandId: d.id, phaseId: p.def.id };
  // botões (Retomar, Executar do início, Com orientação) deixam as opções guardadas; digitado no chat: retoma se der
  const given = host.takeRunOpts ? host.takeRunOpts(d.id, p.def.id) : null;
  const fromStart = /\bdo in[ií]cio\b/i.test(phaseText);
  const opts = {
    resume: given ? !!given.resume : (p.inst.status === 'failed' && !!p.inst.resume && !fromStart),
    note: [given && given.note ? given.note : '', typedNote].filter(Boolean).join('\n\n'),
  };
  const key = `${d.id}|${p.def.id}`;
  if (host.chatRuns.has(key)) { stream.markdown(`**${p.def.name}** de ${d.key} já está sendo acompanhada em outra conversa do chat.`); return {}; }
  if (!host.realRuns()) {
    const r = await host.act('phase.run', ids);
    stream.markdown(r.ok ? `Executando **${p.def.name}** de ${d.key} em modo simulado (\`aidlcFig.copilotGeneration\` está desligado): o artefato será o esqueleto do tipo, sem chamar o modelo.` : `**Não foi possível executar:** ${r.error.message}`);
    return {};
  }
  const sk = chatSink(stream, request.model, host.chatDetail ? host.chatDetail() : 'resumo');
  host.chatRuns.set(key, sk);
  const statusNow = () => {
    const dd = host.engine.state.demands.find((x) => x.id === d.id);
    const inst = dd && dd.phases.find((i) => i.phaseId === p.def.id);
    return inst ? inst.status : null;
  };
  const sub = token.onCancellationRequested(() => { if (statusNow() === 'running') host.act('phase.cancel', ids); });
  try {
    if (p.inst.status === 'running') {
      stream.markdown(`**${p.def.name}** de ${d.key} já está em execução; acompanho daqui a partir do próximo passo.\n\n`);
    } else {
      const how = p.inst.status === 'failed' && opts.resume && p.inst.resume ? ` a partir de **${p.inst.resume.stepName}** (os passos anteriores ficam como estavam)` : p.inst.status === 'failed' ? ' do início' : '';
      stream.markdown(`Executando **${p.def.name}** de ${d.key}${how}${opts.note ? ', com a sua orientação,' : ''} · _${d.title}_ no modelo **${request.model && (/^(copilot\/)?auto$/i.test(request.model.id || '') || /^auto$/i.test(request.model.family || '')) ? 'Auto (Copilot)' : request.model ? request.model.name : 'Copilot'}**.\n\n`);
      const r = await host.act('phase.run', Object.assign({}, ids, opts));
      if (!r.ok) { stream.markdown(`**Não foi possível executar:** ${r.error.message}`); return {}; }
    }
    // espera o pipeline terminar (ou a fase sair de "executando" por outro caminho, como cancelar na barra lateral)
    while (!sk.ended && statusNow() === 'running' && !token.isCancellationRequested) await sleep(400);
    for (let i = 0; i < 60 && statusNow() === 'running' && !token.isCancellationRequested; i += 1) await sleep(250);
    if (token.isCancellationRequested) { stream.markdown('\n\n**Execução cancelada.** A fase voltou a pronta.'); return {}; }
    state = host.engine.state;
    const dd = state.demands.find((x) => x.id === d.id);
    const inst = dd && dd.phases.find((i) => i.phaseId === p.def.id);
    if (sk.error || (inst && inst.failure && inst.status !== 'review')) { // 0.11.0: a fase fica "Falhou" (ou a demanda voltou)
      stream.markdown(`\n\n${failureText(state, dd || d, p.def, inst, sk.error)}`);
      if (inst && inst.status === 'failed') {
        if (inst.resume) stream.button({ command: 'aidlcFig.runPhase', arguments: [d.id, p.def.id, { resume: true }], title: `Retomar de ${inst.resume.stepName}` });
        stream.button({ command: 'aidlcFig.runPhase', arguments: [d.id, p.def.id, { resume: false }], title: inst.resume ? 'Executar do início' : 'Executar de novo' });
      }
      if (inst && inst.failure) stream.button({ command: 'aidlcFig.openFailureLog', arguments: [d.id, p.def.id], title: 'Ver o log completo' });
      return {};
    }
    const art = inst && inst.artifacts[inst.artifacts.length - 1];
    const lines = [sk.detail === 'completo' ? '\n\n---\n### Resultado' : '\n**Resultado**'];
    if (inst && inst.status === 'review' && art) {
      const warns = ((art.provenance && art.provenance.signals) || []).filter((g) => g.level === 'atencao');
      for (const g of warns) lines.push(`- ⚠ **Atenção** · ${sigMod.signalLabel(g)}`);
      const val = art.provenance && art.provenance.validation;
      lines.push(`Artefato **${art.fileName} v${art.version}** gerado por ${sk.result ? sk.result.model : 'Copilot'} (${art.content.length} caracteres) e enviado para revisão${p.def.approverRoleId ? ' de quem aprova a fase' : ''}.`);
      if (sk.reads) lines.push(`- Leituras do código: ${sk.reads}`);
      if (val) lines.push(`- Seções do tipo: ${val.missing && val.missing.length ? `faltando ${val.missing.join(', ')}` : `${val.checked} de ${val.checked} presentes`}`);
      const pc = capsMod.phaseCaps(state, p.def);
      if (pc.writesCode) {
        const groups = appsMod.filesByApp(art.content);
        const nFiles = groups.reduce((a, g) => a + g.files.length, 0);
        lines.push(nFiles ? `- Código: ${appsMod.summaryAll(groups)}` : '- Código: **nenhum arquivo no formato esperado**; o PR não terá mudanças. Rejeite com uma nota ou rode de novo.');
        for (const g of groups) for (const f of g.files.slice(0, 15)) lines.push(`  - \`${g.repo ? `${appsMod.slugOfRepo(g.repo) || g.repo}: ` : ''}${f.path}\` (${f.action})`);
        for (const a of (art.provenance && art.provenance.apps) || []) {
          const sl = appsMod.slugOfRepo(a.repo) || a.repo;
          lines.push(a.failed ? `- \`${sl}\`: **falhou** (${a.failed})` : a.workspace ? `- \`${sl}\`: aplicado na branch \`${a.workspace.branch}\` (${a.source === 'clone' ? 'clone da extensão' : 'pasta aberta'}), sem commit` : `- \`${sl}\`: nenhuma mudança aplicada`);
        }
        if (val && val.code && val.code.problems && val.code.problems.length) lines.push(`- Conferência: ${val.code.problems.slice(0, 5).join('; ')}`);
        const ws = art.provenance && art.provenance.workspace;
        if (ws) lines.push(`- Aplicado no repositório da máquina, branch \`${ws.branch}\` (a partir de \`${ws.base}\`), sem commit: confira no editor e ajuste se precisar.`);
        const cmds = (art.provenance && art.provenance.commands) || [];
        for (const c of cmds) lines.push(`- Comando: \`${c.command}\` → código ${c.code}`);
        const ps = (art.provenance && art.provenance.pauses) || [];
        for (const x of ps) lines.push(`- Pausa em ${x.step}: ${x.action === 'continue' ? 'aprovada' : x.action}${x.by ? ` por ${x.by}` : ''}${x.note ? ` ("${x.note}")` : ''}`);
        const nApps = ((art.provenance && art.provenance.apps) || []).length;
        if (pc.pr === 'ao-aprovar') lines.push(nApps > 1 ? `\nRevise e aprove a fase na barra lateral (**Aprovar e abrir PR**): abre um PR em cada repositório, ligados entre si.` : '\nRevise e, para abrir o PR, aprove a fase na barra lateral (**Aprovar e abrir PR**).');
        else if (pc.pr === 'ao-concluir') lines.push('\nO PR (rascunho) está sendo aberto agora; a revisão da fase acontece sobre ele.');
      }
    } else {
      lines.push(`A fase está ${STATUS_PT[inst && inst.status] || 'em outro estado'}. Veja a barra lateral.`);
    }
    stream.markdown(lines.join('\n'));
    if (art) stream.button({ command: 'aidlcFig.chatOpenArtifact', arguments: [d.id, p.def.id], title: 'Abrir artefato' });
    if (art && capsMod.phaseCaps(state, p.def).writesCode) stream.button({ command: 'aidlcFig.chatCodeDiff', arguments: [d.id, p.def.id], title: 'Ver mudanças (diff)' });
    stream.button({ command: 'aidlcFig.chatReview', arguments: [d.id], title: 'Revisar na barra lateral' });
    return { metadata: { demandKey: d.key, kind: 'run' } };
  } finally {
    sub.dispose();
    host.chatRuns.delete(key);
  }
}

/** Mensagem da falha (0.11.0): onde falhou, por quê e o que acontece agora. */
function failureText(state, d, def, inst, error) {
  const f = (inst && inst.failure) || { reason: error || 'erro desconhecido', kind: 'execucao' };
  const where = f.step ? `${f.kind === 'agent' ? 'agente' : 'skill'} **${f.step}**` : 'execução';
  const out = [`**Falhou** (${where}${f.repo ? ` · \`${f.repo}\`` : ''}): ${f.reason || error}.`];
  if (f.returnedTo) {
    let back = null;
    try { back = lc.context(state, d).flat.find((y) => y.def.key === f.returnedTo); } catch (e) { /* workflow ausente */ }
    out.push(`A demanda voltou para **${back ? back.def.name : f.returnedTo}** com o log da falha; as fases seguintes ficaram bloqueadas. Corrija rodando \`/executar ${d.key} ${f.returnedTo}\`.`);
  } else if (f.passed) {
    out.push('O workflow permite seguir mesmo com falha nesta fase: o estágio não ficou preso por ela.');
  } else {
    out.push(`A fase fica **Falhou** e o próximo estágio não é liberado. ${f.cause === 'codigo' ? 'Corrija' : 'Resolva o problema'} e rode \`/executar ${d.key} ${def.key}\` de novo: o log da falha vai junto para o agente${inst && inst.resume ? `, e a execução retoma de **${inst.resume.stepName}**` : ''}. Para orientar o agente, escreva depois de \`--\`: \`/executar ${d.key} ${def.key} -- o que fazer\`.`);
  }
  return out.join(' ');
}

module.exports = { register, openFence, toolLine, chatSink };
