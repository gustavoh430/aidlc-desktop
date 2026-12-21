'use strict';
const { resolveContext, buildMessages } = require('./chat-context');
const { toolsFor } = require('./chat-tools');

function createChatService({ store, integration, leaseProvider, asLlm, model, log }) {
  const active = new Map();
  const error = (code, message) => ({ code, message });

  async function send(request, callbacks = {}) {
    const { conversationId: id, text } = request;
    const onError = value => callbacks.onError?.(value);
    if (typeof text !== 'string' || !text.trim()) return onError(error('BAD_INPUT', 'Escreva uma mensagem.'));
    if (active.has(id)) return onError(error('BUSY', 'A conversa já está respondendo.'));
    if (!store.get(id)) return onError(error('NOT_FOUND', 'Conversa não encontrada.'));
    const controller = new AbortController();
    active.set(id, controller);
    const signal = controller.signal;
    let lease;
    let partial = '';
    let stored = false;
    try {
      try {
        lease = leaseProvider();
        if (!lease?.provider) throw new Error('indisponível');
      } catch {
        return onError(error('NO_PROVIDER', 'Configure um provedor em Configurações para usar o chat.'));
      }
      const available = await lease.provider.available?.();
      if (available && !available.ok) return onError(error('NO_PROVIDER', 'Configure um provedor em Configurações para usar o chat.'));
      const history = store.get(id).messages;
      store.append(id, { role: 'pessoa', content: text });
      stored = true;
      const context = await resolveContext(request.context || [], integration);
      const tools = toolsFor({ mode: request.mode, providerKind: lease.provider.id, integration });
      if (tools) {
        tools.onResult = (name, args, result) => {
          if (signal.aborted) return;
          const card = { name, args, result, status: 'done' };
          store.append(id, { role: 'ferramenta', content: '', tool: card });
          callbacks.onTool?.(card);
        };
      }
      const system = 'Você é o agente do PACO. Responda em pt-BR, direto. Ferramentas disponíveis: ' + (tools?.defs.map(t => t.name).join(', ') || 'nenhuma');
      const llm = asLlm(lease.provider);
      const selected = await llm.pickModel(request.model || model(), signal);
      const result = await llm.stream(selected, buildMessages({system,context,history,question:text}), (_, chunk) => {
        if (signal.aborted) return;
        partial += chunk;
        callbacks.onDelta?.(chunk);
      }, () => signal.aborted, 180000, tools, signal);
      if (signal.aborted) throw new Error('cancelada');
      store.append(id, { role: 'agente', content: result });
      callbacks.onEnd?.({ text: result });
    } catch (err) {
      if (signal.aborted && stored) {
        const interrupted = partial + ' (interrompida)';
        store.append(id, { role: 'agente', content: interrupted });
        callbacks.onEnd?.({ text: interrupted });
      } else {
        log?.('Falha na resposta do chat.');
        onError(error(err.code || 'CHAT_ERROR', 'Não foi possível responder à mensagem.'));
      }
    } finally {
      active.delete(id);
      lease?.release?.();
    }
  }

  async function capabilities() {
    let lease;
    try {
      lease = leaseProvider();
      const agent = lease.provider.id !== 'cli';
      return { agent, ...(agent ? {} : { reason: 'CLI não oferece ferramentas.' }), models: await lease.provider.listModels() };
    } catch {
      return { agent: false, reason: 'Configure um provedor.', models: [] };
    } finally { lease?.release?.(); }
  }

  return { send, cancel(id) { active.get(id)?.abort(); }, busy: id => active.has(id), capabilities, cancelAll() { for (const controller of active.values()) controller.abort(); } };
}
module.exports = { createChatService };
