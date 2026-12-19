'use strict';
// Texto pt-BR legível para cada método do canal (sem cores: o CLI reaproveita).

const KIND_PT = { execute: 'executar', approve: 'revisar' };
const kindPt = (k) => KIND_PT[k] || String(k || '');
const people = (p) => (Array.isArray(p) && p.length ? p.join(', ') : 'ninguém definido');

function formatStatus(r) {
  const demands = (r && r.demands) || [];
  if (!demands.length) return 'Nenhuma demanda na squad.';
  const out = [];
  for (const d of demands) {
    out.push(`${d.key} — ${d.title}`);
    for (const f of d.phases || []) {
      let line = `${d.key} · ${f.name}: ${f.statusLabel || f.status}`;
      if (f.turn) line += f.turn.mine ? ` — Sua vez (${kindPt(f.turn.kind)})` : ` — vez de ${people(f.turn.people)}`;
      out.push(line);
    }
  }
  return out.join('\n');
}

function formatNextStep(r) {
  const items = (r && r.items) || [];
  if (!items.length) return 'Nada esperando por você.';
  return items.map((it, i) => {
    const lines = [`${i + 1}. ${it.demandKey} · ${it.phaseName} (${kindPt(it.kind)})${it.mine ? ' — Sua vez' : ` — vez de ${people(it.people)}`}`];
    if (it.running) lines.push(`   ${it.note || 'em execução no app'}`);
    if (it.guidance) lines.push(`   ${it.guidance}`);
    if (it.artifact) {
      lines.push(`   Artefato: ${it.artifact.fileName}`);
      for (const s of it.artifact.sections || []) {
        lines.push(`   - ${s.title}${s.required ? ' (obrigatória)' : ''}${s.guidance ? `: ${s.guidance}` : ''}`);
      }
    }
    if (it.inputs && it.inputs.length) {
      lines.push('   Entradas:');
      for (const n of it.inputs) lines.push(`   - ${n.phaseName}: ${n.fileName} v${n.version}`);
    }
    if (it.how) lines.push(`   Como: ${it.how}`);
    return lines.join('\n');
  }).join('\n');
}

function formatReadArtifact(r) {
  return `${r.fileName} v${r.version} (${r.state})\n\n${r.content == null ? '' : r.content}`;
}

function formatResult(method, result) {
  const r = result || {};
  switch (method) {
    case 'status': return formatStatus(r);
    case 'nextStep': return formatNextStep(r);
    case 'readArtifact': return formatReadArtifact(r);
    case 'deliver': return `Artefato v${r.version} entregue; a fase está em revisão.`;
    case 'open': return 'AI-DLC Workbench aberto.';
    case 'ping': return 'AI-DLC Workbench respondeu.';
    default: return JSON.stringify(result ?? {}, null, 2);
  }
}

module.exports = { formatResult };
