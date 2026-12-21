'use strict';
const { resolveContext, buildMessages } = require('./chat-context');
const { toolsFor } = require('./chat-tools');

function createChatService({ store, integration, leaseProvider, asLlm, model, log, member, confirm, dispatchAs }) {
  const active = new Map();
  const pending = new Set();
  const permissions = new Map();
  const mutating = new Set();
  const error = (code, message) => ({ code, message });

  async function run(request, callbacks = {}) {
    const { conversationId: id, text } = request;
    let stored = false;
    const onError = value => callbacks.onError?.({...value, stored});
    if (typeof text !== 'string' || !text.trim()) return onError(error('BAD_INPUT', 'Escreva uma mensagem.'));
    if (active.has(id)) return onError(error('BUSY', 'A conversa já está respondendo.'));
    if (!store.get(id)) return onError(error('NOT_FOUND', 'Conversa não encontrada.'));
    const currentMember=member?.();
    const controller = new AbortController();
    active.set(id, controller);
    const signal = controller.signal;
    let lease;
    let partial = '';
    const live = () => active.get(id) === controller && !signal.aborted;
    const abortable = promise => new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Error('cancelada'));
      const abort = () => reject(new Error('cancelada'));
      signal.addEventListener('abort', abort, {once:true});
      Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    });
    const turnTimeout = request.mode === 'agente' ? 780000 : 180000;
    const timer = setTimeout(() => controller.abort(), turnTimeout);
    const operations = new Set();
    try {
      try {
        lease = leaseProvider();
        if (!lease?.provider) throw new Error('indisponível');
      } catch {
        return onError(error('NO_PROVIDER', 'Configure um provedor em Configurações para usar o chat.'));
      }
      const available = await abortable(lease.provider.available?.());
      if (available && !available.ok) return onError(error('NO_PROVIDER', 'Configure um provedor em Configurações para usar o chat.'));
      const history = store.get(id).messages;
      store.append(id, { role: 'pessoa', content: text });
      stored = true;
      const context = await abortable(resolveContext(request.context || [], integration));
      if(context.cut) callbacks.onNotice?.('Parte do contexto foi cortada para caber no limite.');
      const key=id+'|'+(currentMember?.id||'')+'|'+(currentMember?.epoch||0);
      if(!permissions.has(key))permissions.set(key,new Set());
      const tools = toolsFor({ mode: request.mode, providerKind: lease.provider.id, integration, member:currentMember, conversationId:id, permissions:permissions.get(key), confirm, dispatchAs, signal, log, onCard: card => { if (['feita','recusada','erro'].includes(card.status)) store.append(id,{role:'ferramenta',content:card.summary+' · '+card.status,tool:{name:card.tool,status:card.status,result:card.result||''}}); if(active.get(id)===controller) callbacks.onTool?.(card); } });
      if (tools) {
        const invoke=tools.invoke;
        tools.invoke=(name,args)=>{
          if(!live())return Promise.resolve('Operação cancelada.');
          const operation=invoke(name,args);
          if(request.mode==='agente' && !['ler_status','ler_proximo_passo','ler_artefato','listar_demandas','abrir_demanda'].includes(name)){
            operations.add(operation);mutating.add(operation);
            operation.then(()=>{operations.delete(operation);mutating.delete(operation);},()=>{operations.delete(operation);mutating.delete(operation);});
          }
          return operation;
        };
        tools.onResult = (name, args, result) => {
          if (!live() || (request.mode==='agente' && !['ler_status','ler_proximo_passo','ler_artefato','listar_demandas'].includes(name))) return;
          const card = { name, args, result, status: 'done' };
          store.append(id, { role: 'ferramenta', content: '', tool: card });
          callbacks.onTool?.(card);
        };
      }
      const system = 'Você é o agente do PACO. Responda em pt-BR, direto. Ferramentas disponíveis: ' + (tools?.defs.map(t => t.name).join(', ') || 'nenhuma');
      const llm = asLlm(lease.provider);
      const selected = await llm.pickModel(request.model || model(), signal);
      const messages = buildMessages({system,context,history,question:text});
      if (!context.cut && context.text && !messages[1].includes(context.text)) callbacks.onNotice?.('Parte do contexto foi cortada para caber no limite.');
      const result = await llm.stream(selected, messages, (_, chunk) => {
        if (!live()) return;
        partial += chunk;
        callbacks.onDelta?.(chunk);
      }, () => signal.aborted, turnTimeout, tools, signal);
      await Promise.allSettled([...operations]);
      if (signal.aborted) throw new Error('cancelada');
      store.append(id, { role: 'agente', content: result });
      callbacks.onEnd?.({ text: result });
    } catch (err) {
      const canceled=signal.aborted;
      controller.abort();
      await Promise.allSettled([...operations]);
      if (canceled && !stored) {
        onError(error('CANCELED', 'Resposta interrompida.'));
      } else if (canceled && stored) {
        const interrupted = partial + ' (interrompida)';
        store.append(id, { role: 'agente', content: interrupted });
        callbacks.onEnd?.({ text: interrupted });
      } else {
        log?.('Falha na resposta do chat.');
        onError(error(err.code || 'CHAT_ERROR', 'Não foi possível responder à mensagem.'));
      }
    } finally {
      clearTimeout(timer);
      active.delete(id);
      controller.abort();
      lease?.release?.();
    }
  }

  function send(request, callbacks) {
    const operation = run(request, callbacks);
    pending.add(operation);
    operation.then(()=>pending.delete(operation),()=>pending.delete(operation));
    return operation;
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

  return { send, isActing:()=>mutating.size>0, invalidatePermissions(){permissions.clear();}, cancel(id) { active.get(id)?.abort(); }, busy: id => active.has(id), capabilities, async cancelAll() { for (const controller of active.values()) controller.abort(); await Promise.allSettled([...pending]); } };
}
module.exports = { createChatService };
