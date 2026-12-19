'use strict';
// Eventos da execução (porta `ui.runEvent`). Passos, ferramentas, comandos, notas e apps o serviço já escreve
// no canal `execucao`; aqui ficam o texto gerado (só chega com "Detalhe da execução: completo") e a abertura do log.

/** `log(canal, linha)`; `openLog(canal)`; `runInChat()` lê a configuração "Abrir o log da execução". */
function createRunEventSink({ log, openLog, runInChat }) {
  const buffers = new Map();
  const key = (ev) => `${ev.demandId || ''}|${ev.phaseId || ''}|${ev.index == null ? '' : ev.index}`;
  const line = (ev, text) => { if (text) log('execucao', `  ▸ ${ev.phaseId || ''}${ev.index == null ? '' : ` #${ev.index + 1}`}: ${text}`); };
  const flush = (k, ev) => { const rest = buffers.get(k); buffers.delete(k); line(ev, rest); };
  const flushPhase = (ev) => {
    const prefix = `${ev.demandId || ''}|${ev.phaseId || ''}|`;
    for (const [k, rest] of [...buffers]) if (k.startsWith(prefix)) { buffers.delete(k); line({ phaseId: ev.phaseId, index: k.slice(prefix.length) === '' ? null : Number(k.slice(prefix.length)) }, rest); }
  };
  return (ev) => {
    if (!ev) return;
    if (ev.type === 'plan' && runInChat()) openLog('execucao');
    else if (ev.type === 'text') {
      const k = key(ev);
      const parts = ((buffers.get(k) || '') + String(ev.chunk || '')).split(/\r?\n/);
      buffers.set(k, parts.pop());
      for (const p of parts) line(ev, p);
    } else if (ev.type === 'stepDone') flush(key(ev), ev);
    else if (ev.type === 'done' || ev.type === 'error') flushPhase(ev);
  };
}

module.exports = { createRunEventSink };
