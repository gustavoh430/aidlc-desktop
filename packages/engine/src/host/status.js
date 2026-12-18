'use strict';
function statusOf(engine, opts) {
  const { demo, folder } = opts || {};
  const info = engine.info || {};
  let r;
  if (demo) r = { kind: 'demo', text: 'AI-DLC: modo demo', tooltip: 'Tour em andamento: nada é gravado.' };
  else if (!engine.repo || !engine.connected) r = { kind: 'local', text: 'AI-DLC: só nesta máquina', tooltip: 'Sem repositório da squad: os dados ficam só neste computador.' };
  else if (info.lastError) r = { kind: 'erro', text: 'AI-DLC: atenção', tooltip: String(info.lastError) };
  else if (info.pendingPush) r = { kind: 'push-pendente', text: 'AI-DLC: envio pendente', tooltip: 'Commit local feito; o envio será tentado de novo.' };
  else {
    const hhmm = info.lastSync ? new Date(info.lastSync).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
    r = { kind: 'sincronizado', text: ('AI-DLC: sincronizado ' + hhmm).trim(), tooltip: 'Sincronizado com o repositório.' };
  }
  if (folder) r.tooltip += (folder.exists === false ? '\nPasta de trabalho não encontrada: ' : '\nPasta de trabalho: ') + folder.path;
  return r;
}
module.exports = { statusOf };
