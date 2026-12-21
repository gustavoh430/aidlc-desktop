'use strict';

const CONTEXT_MAX = 60 * 1024;

function truncate(text, max) {
  if (max <= 0) return '';
  const bytes = Buffer.from(text);
  if (bytes.length <= max) return text;
  let end = max;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString('utf8');
}

function contextOptions(status, focusedKey) {
  if (!status?.ok) return [];
  const demands = [...(status.demands || [])];
  const focused = demands.findIndex(d => d.key === focusedKey);
  if (focused > 0) demands.unshift(...demands.splice(focused, 1));
  const options = [];
  for (const demand of demands) {
    const demandKey = demand.key;
    options.push({ kind: 'demanda', label: `${demandKey} · ${demand.title}`, demandKey });
    for (const phase of demand.phases || []) {
      const phaseKey = phase.key;
      options.push({ kind: 'fase', label: `${demandKey} · ${phase.name}`, demandKey, phaseKey });
      if (phase.artifactVersion || ['review', 'approved'].includes(phase.status)) {
        options.push({ kind: 'artefato', label: `${demandKey} · Artefato de ${phase.name}${phase.artifactVersion ? ' v'+phase.artifactVersion : ''}`, demandKey, phaseKey });
      }
    }
  }
  return options;
}

async function resolveContext(items, integration) {
  const parts = [];
  for (const item of items) {
    try {
      if (item.kind === 'selecao') {
        parts.push(`## Seleção de ${item.fileName}\n${item.text}`);
      } else if (item.kind === 'artefato') {
        const result = await integration.readArtifact({ demanda: item.demandKey, fase: item.phaseKey });
        parts.push(`## ${item.demandKey} · ${item.phaseKey}\n${result.ok ? result.content : result.message}`);
      } else if (item.kind === 'demanda' || item.kind === 'fase') {
        const result = await integration.status({ demanda: item.demandKey });
        if (!result.ok) { parts.push(result.message || 'Contexto indisponível.'); continue; }
        const demand = result.demands.find(d => d.key === item.demandKey);
        if (!demand) { parts.push(`Demanda ${item.demandKey} indisponível.`); continue; }
        const phases = item.kind === 'fase' ? demand.phases.filter(p => p.key === item.phaseKey) : demand.phases;
        parts.push([`## ${demand.key} · ${demand.title}`, ...phases.map(p => `${p.name}: ${p.statusLabel || p.status}`)].join('\n'));
      }
    } catch {
      parts.push('Não foi possível obter o contexto solicitado.');
    }
  }
  const full = parts.join('\n\n');
  return { text: truncate(full, CONTEXT_MAX), cut: Buffer.byteLength(full) > CONTEXT_MAX };
}

function buildMessages({ system, context, history, question }) {
  const start = '# Contexto anexado\n';
  const middle = '\n\n# Conversa até aqui\n';
  const end = '\n\n# Pergunta\n' + question;
  const budget = CONTEXT_MAX - Buffer.byteLength(start + middle + end);
  const contextText = truncate(context.text || '', budget);
  const rows = history.map(message => {
    if (message.role === 'ferramenta') {
      return `Ferramenta ${message.tool?.name || ''}: ${String(message.tool?.result || '').slice(0, 2000)}`;
    }
    return `${message.role === 'pessoa' ? 'Pessoa' : 'Agente'}: ${message.content}`;
  });
  let remaining = budget - Buffer.byteLength(contextText);
  const selected = [];
  for (let index = rows.length - 1; index >= 0; index--) {
    const size = Buffer.byteLength(rows[index]) + (selected.length ? 1 : 0);
    if (size > remaining) break;
    selected.unshift(rows[index]);
    remaining -= size;
  }
  return [system, start + contextText + middle + selected.join('\n') + end];
}

module.exports = { CONTEXT_MAX, contextOptions, resolveContext, buildMessages };
