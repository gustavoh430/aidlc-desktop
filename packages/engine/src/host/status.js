'use strict';
function statusOf(engine, opts) {
  const { demo, folder } = opts || {};
  const info = engine.info || {};
  let r;
  if (demo) r = { kind: 'demo', text: 'AI-DLC: modo demo', tooltip: 'Tour em andamento: nada é gravado.' };
  else if (!engine.repo || !engine.connected) r = { kind: 'local', text: 'AI-DLC: só nesta máquina', tooltip: 'Sem repositório da squad: os dados ficam só neste computador.' };
  else if (info.checking) r = { kind: 'sincronizando', text: 'AI-DLC: sincronizando…', tooltip: 'Sincronizando com o repositório.' };
  else if (info.pendingPush) r = { kind: 'push-pendente', text: 'AI-DLC: envio pendente', tooltip: info.lastError ? String(info.lastError) : 'Commit local feito; o envio será tentado de novo.' };
  else if (info.lastError) r = { kind: 'erro', text: 'AI-DLC: atenção', tooltip: String(info.lastError) };
  else {
    const d = info.lastSync ? new Date(info.lastSync) : null;
    const hhmm = d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
    r = { kind: 'sincronizado', text: ('AI-DLC: sincronizado ' + hhmm).trim(), tooltip: 'Sincronizado com o repositório.' };
  }
  if (folder) r.tooltip += (folder.exists === false ? '\nPasta de trabalho não encontrada: ' : '\nPasta de trabalho: ') + folder.path;
  return r;
}
module.exports = { statusOf };
