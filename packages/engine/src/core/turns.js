'use strict';
// De quem é a vez em cada fase (puro, sem tela). Mesma regra de `turnOf` em packages/ui/media/ui.js:
// pronta/executando → executor; em revisão → aprovador; os outros estados não têm vez.
// A bandeja, as notificações, o Teams e o MCP usam isto fora da tela.
const { check } = require('./permissions');
const { flatten } = require('./workflow');

const KIND_BY_STATUS = { ready: 'execute', running: 'execute', review: 'approve' };
const INACTIVE = new Set(['done', 'canceled', 'cancelled']);

/**
 * @returns {{demandId, demandKey, demandTitle, phaseId, phaseKey, phaseName, kind: 'execute'|'approve',
 *   mine: boolean, open: boolean, roleKey: string, people: string[]}[]}
 */
function turnsFor(state) {
  const out = [];
  const roles = state.workspace.roles || [];
  const members = state.workspace.members || [];
  for (const d of state.demands || []) {
    if (INACTIVE.has(d.status)) continue;
    const wf = (state.workflows || []).find((w) => w.id === d.workflow.id);
    const version = wf && wf.versions.find((v) => v.number === d.workflow.version);
    if (!version) continue;
    for (const f of flatten(version.stages)) {
      const inst = d.phases.find((p) => p.phaseId === f.def.id);
      const kind = inst && KIND_BY_STATUS[inst.status];
      if (!kind) continue;
      const roleId = kind === 'execute' ? f.def.executorRoleId : f.def.approverRoleId;
      const role = roles.find((r) => r.id === roleId);
      const c = check(state, f.def, kind);
      out.push({
        demandId: d.id, demandKey: d.key, demandTitle: d.title,
        phaseId: f.def.id, phaseKey: f.def.key, phaseName: f.def.name,
        kind, mine: c.ok && !c.unstaffed, open: !!c.unstaffed,
        roleKey: role ? role.key : '?',
        people: members.filter((m) => m.roleId === roleId).map((m) => String(m.name).split(' ')[0]),
      });
    }
  }
  return out;
}

module.exports = { turnsFor };
