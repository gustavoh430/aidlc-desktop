'use strict';
const lc = require('../core/lifecycle');
const co = require('../core/collab');
const { failureLogDoc } = require('../core/signals');
const { checkPorts } = require('./ports');

const hhmm = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const idOf = (demandId, phaseId) => `${demandId}|${phaseId}`;
const split = (docId) => { const i = String(docId).indexOf('|'); return i < 0 ? null : [docId.slice(0, i), docId.slice(i + 1)]; };

function createArtifactService({ engine, act, ui, now = () => new Date() }) {
  checkPorts({ ui }, ['ui.notify', 'ui.confirm', 'ui.status', 'ui.openDocument', 'ui.showConflict', 'ui.closeDocument']);
  const bases = new Map();

  function find(demandId, phaseId) {
    try {
      const x = lc.phaseOf(engine.state, demandId, phaseId);
      const last = x.inst.artifacts && x.inst.artifacts[x.inst.artifacts.length - 1];
      return last ? { ...x, last } : null;
    } catch (e) { return null; }
  }

  async function open(demandId, phaseId) {
    const x = find(demandId, phaseId);
    if (!x) return;
    await ui.openDocument({
      docId: idOf(demandId, phaseId), title: `${x.demand.key} · ${x.last.fileName} (v${x.last.version})`,
      language: 'markdown', content: x.last.content, readOnly: true,
    });
  }

  async function onDocEffect(effect) {
    if (!effect || effect.type !== 'doc.open') return;
    await ui.openDocument({ docId: `doc:${effect.title}`, title: effect.title, language: 'markdown', content: effect.content, readOnly: true });
  }

  async function edit(demandId, phaseId) {
    const r = await act('artifact.lock', { demandId, phaseId });
    if (!r.ok) { ui.notify('warn', r.error.message); return; }
    const x = find(demandId, phaseId);
    if (!x) return;
    const lock = r.result.lock;
    const docId = idOf(demandId, phaseId);
    if (!bases.has(docId)) bases.set(docId, lock.baseVersion);
    await ui.openDocument({
      docId, title: `${x.demand.key} · ${x.last.fileName} (v${x.last.version})`, language: 'markdown',
      content: x.last.content, readOnly: false, lock: { memberName: lock.memberName, expiresAt: lock.expiresAt },
    });
    ui.status(`AI-DLC: trava sua até ${hhmm(lock.expiresAt)}. Publique para gerar a nova versão.`, 8000);
  }

  async function publish(docId, content) {
    const ids = split(docId);
    if (!ids) return { ok: false };
    const [demandId, phaseId] = ids;
    const x = find(demandId, phaseId);
    if (!x) return { ok: false };
    if (content === x.last.content) { ui.notify('info', 'Nada mudou no artefato desde a última versão.'); return { ok: false }; }
    const conflict = (message) => {
      bases.set(docId, x.last.version);
      ui.showConflict({ docId, title: `${x.last.fileName}: versão atual ↔ sua edição`, theirs: x.last.content, mine: content, message });
      ui.notify('warn', `Sua edição não foi publicada: ${message} Suas alterações estão à direita do diff; ajuste e publique de novo.`);
      return { ok: false };
    };
    if (!bases.has(docId)) return conflict('Não sei de qual versão esta edição partiu. Compare com a versão atual e publique de novo.');
    const l = co.activeLock(engine.state, demandId, phaseId, now().toISOString());
    if (!l || l.memberId !== co.me(engine.state).id) {
      const r = await act('artifact.lock', { demandId, phaseId });
      if (!r.ok) return conflict(r.error.message);
    }
    const r = await act('artifact.saveVersion', { demandId, phaseId, content, baseVersion: bases.get(docId), via: 'editor' });
    if (!r.ok) {
      // Texto vazio ou grande demais não é conflito de versão: avisa e mantém a edição e a base.
      if (r.error && r.error.code === 'VALIDATION') { ui.notify('warn', 'Não deu para publicar: ' + r.error.message); return { ok: false }; }
      return conflict(r.error.message);
    }
    bases.delete(docId);
    ui.closeDocument(docId);
    ui.notify('info', `${x.demand.key} · ${x.last.fileName}: v${r.result.version} publicada para revisão. Trava liberada.`);
    return { ok: true };
  }

  async function release(docId, { dirty } = {}) {
    if (dirty && !(await ui.confirm('Descartar as alterações não salvas e liberar a trava?', 'Descartar e liberar'))) return false;
    const ids = split(docId);
    if (!ids) return false;
    const [demandId, phaseId] = ids;
    const r = await act('artifact.unlock', { demandId, phaseId });
    bases.delete(docId);
    ui.closeDocument(docId);
    if (r.ok) ui.status('AI-DLC: trava liberada.', 5000);
    else ui.notify('warn', r.error.message);
    return true;
  }

  async function openFailureLog(demandId, phaseId) {
    let x;
    try { x = lc.phaseOf(engine.state, demandId, phaseId); } catch (e) { return; }
    if (!x.inst.failure) { ui.notify('info', 'AI-DLC: esta fase não tem falha registrada.'); return; }
    await ui.openDocument({
      docId: `falha:${idOf(demandId, phaseId)}`, title: `Log da falha · ${x.demand.key} · ${x.def.name}`, language: 'markdown',
      content: failureLogDoc(x.demand.key, x.def.name, x.inst), readOnly: true,
    });
  }

  return { open, onDocEffect, edit, publish, release, openFailureLog };
}
module.exports = { createArtifactService };
