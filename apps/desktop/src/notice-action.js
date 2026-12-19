'use strict';
// Ação do aviso da barra de status (R4): ou abre uma URL do GitHub, ou executa UM comando fixo do host.
// Nada que venha de fora do aviso entra aqui: a forma de comando só vale para `openFailureLog`.
const COMANDOS_DO_AVISO = new Set(['openFailureLog']);

/** `{ label, url }` | `{ label, command, demandId, phaseId }` → forma guardada, ou null. */
function normalizarAcao(action, safeUrl) {
  if (!action || typeof action.label !== 'string' || !action.label) return null;
  if (typeof action.command === 'string') {
    if (!COMANDOS_DO_AVISO.has(action.command)) return null;
    if (typeof action.demandId !== 'string' || typeof action.phaseId !== 'string') return null;
    return { label: action.label, command: action.command, demandId: action.demandId, phaseId: action.phaseId };
  }
  const url = safeUrl(action.url);
  return url ? { label: action.label, url } : null;
}

/** Executa a ação guardada: comando pelo `host.handle` (painel), URL pelo `openExternal`. */
async function executarAcao(a, { host, openExternal, safeUrl }) {
  if (!a) return;
  if (a.command) {
    if (!COMANDOS_DO_AVISO.has(a.command)) return;
    await host.handle('panel', { type: 'ui', command: a.command, demandId: a.demandId, phaseId: a.phaseId });
    return;
  }
  const u = safeUrl(a.url);
  if (u) openExternal(u);
}

module.exports = { normalizarAcao, executarAcao, COMANDOS_DO_AVISO };
