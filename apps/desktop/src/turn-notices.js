'use strict';
// Quais notificações "Sua vez" mostrar para as vezes novas (puro, sem Electron).
// Só as minhas; acima de `max`, as primeiras e uma notificação-resumo (sem demandId) para não inundar a tela.

function planTurnNotices(added, { max = 3 } = {}) {
  const mine = (Array.isArray(added) ? added : []).filter((t) => t && t.mine);
  const out = mine.slice(0, max).map((t) => ({
    title: `Sua vez · ${t.demandKey}`,
    body: `${t.phaseName}: ${t.kind === 'approve' ? 'revisar' : 'executar'}`,
    demandId: t.demandId,
  }));
  const resto = mine.length - out.length;
  if (resto > 0) out.push({ title: `Sua vez em mais ${resto} ${resto === 1 ? 'fase' : 'fases'}`, body: 'Abra o AI-DLC Workbench para ver.' });
  return out;
}

module.exports = { planTurnNotices };
