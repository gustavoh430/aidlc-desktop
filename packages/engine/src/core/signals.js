'use strict';
// Sinais do resultado de um passo (0.11.0, RN-122 a RN-124).
//
// O agente ou a skill que declara "sinais:" no cabeçalho termina a resposta com UMA linha:
//   SINAL: ok
//   SINAL: atencao | 3 riscos altos sem mitigação (R-02, R-04, R-05)
//   SINAL: falha | causa: codigo | 3 erros de compilação em UsersService.java
// A pipe tira a linha do artefato e guarda o sinal. Além do que o modelo diz, a pipe decide sozinha:
//   comando com código de saída ≠ 0 → falha (causa codigo); comando recusado ou com tempo esgotado → falha (causa ambiente).
// Funções puras, sem vscode.

const LEVELS = { ok: 'ok', atencao: 'atencao', atenção: 'atencao', warning: 'atencao', falha: 'falha', erro: 'falha' };
const LINE = /^\s*(?:\*\*)?SINAL(?:\*\*)?\s*:\s*(.+?)\s*$/i;
const MAX_RETURNS = 3; // voltas automáticas para o mesmo item antes de pedir decisão humana
const TAIL = 6000;
const REASON = 4000; // 0.14.3: o motivo inteiro (a lista de problemas vai à parte)

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Texto que a pipe acrescenta ao prompt de um passo que declara "sinais:". */
function signalSpec(signals) {
  const allowed = (signals || []).filter((s) => s === 'falha' || s === 'atencao');
  if (!allowed.length) return '';
  return [
    '## Sinal do resultado (obrigatório)',
    'Na ÚLTIMA linha da resposta, escreva exatamente uma destas linhas, seguindo os critérios da seção "Quando sinalizar" das suas instruções:',
    '- `SINAL: ok`',
    allowed.includes('atencao') ? '- `SINAL: atencao | <o que o revisor deve olhar, em uma frase, com os IDs>`' : '',
    allowed.includes('falha') ? '- `SINAL: falha | causa: codigo | <o que falhou, em uma frase>` quando o problema está no código ou nos artefatos (erro de compilação, teste quebrado)' : '',
    allowed.includes('falha') ? '- `SINAL: falha | causa: ambiente | <o que falhou>` quando o problema está fora do código (sem acesso, sem JDK, sem rede, comando não autorizado)' : '',
    'Não use outro formato. Na dúvida entre ok e falha, é falha: o resultado não segue adiante até alguém corrigir.',
  ].filter(Boolean).join('\n');
}

/**
 * Tira a linha "SINAL:" do texto (a última que aparecer) e devolve { text, signal }.
 * signal = { level: ok|atencao|falha, cause: codigo|ambiente|null, reason } ou null.
 */
function takeSignal(text) {
  const lines = String(text || '').split('\n');
  let found = null;
  let idx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = LINE.exec(lines[i].replace(/^`+|`+$/g, ''));
    if (m) { found = m[1]; idx = i; break; }
  }
  if (idx < 0) return { text: String(text || ''), signal: null };
  lines.splice(idx, 1);
  const parts = found.replace(/`/g, '').split('|').map((x) => x.trim()).filter(Boolean);
  const level = LEVELS[norm(parts.shift())] || null;
  if (!level) return { text: lines.join('\n').trimEnd(), signal: null };
  let cause = null;
  const rest = [];
  for (const p of parts) {
    const c = /^causa\s*:\s*(.+)$/i.exec(p);
    if (c) { const v = norm(c[1]); cause = /^amb/.test(v) ? 'ambiente' : 'codigo'; } else rest.push(p);
  }
  if (level === 'falha' && !cause) cause = 'codigo';
  return { text: lines.join('\n').trimEnd(), signal: { level, cause: level === 'falha' ? cause : null, reason: rest.join(' | ').slice(0, 400) } };
}

/**
 * Resultado de um passo: junta o sinal do modelo com os comandos que ele rodou.
 * commands: [{ command, code, refused, timedOut, tail }]. Devolve o sinal final ou null (ok).
 */
function stepOutcome(signal, commands) {
  const cmds = commands || [];
  const refused = cmds.filter((c) => c.refused);
  const timed = cmds.filter((c) => c.timedOut);
  const broken = cmds.filter((c) => !c.refused && c.code !== null && c.code !== undefined && Number(c.code) !== 0);
  if (signal && signal.level === 'falha') return signal;
  if (refused.length || timed.length) {
    const what = refused.length ? `a pessoa não autorizou rodar ${refused.map((c) => `\`${c.command}\``).join(', ')}` : `tempo esgotado em ${timed.map((c) => `\`${c.command}\``).join(', ')}`;
    return { level: 'falha', cause: 'ambiente', reason: what, forced: true };
  }
  if (broken.length) {
    return { level: 'falha', cause: 'codigo', reason: `${broken.map((c) => `\`${c.command}\` terminou com código ${c.code}`).join('; ')}${signal && signal.reason ? ` (${signal.reason})` : ''}`, forced: true };
  }
  return signal && signal.level === 'atencao' ? signal : null;
}

/** Relatório de falha que vai para a fase que precisa corrigir (e para o histórico). */
function failureReport(o) {
  const s = (v, n) => String(v || '').slice(0, n);
  return {
    id: s(o.id, 40), at: s(o.at, 40),
    phaseKey: s(o.phaseKey, 60), phaseName: s(o.phaseName, 80),
    step: s(o.step, 80), kind: o.kind === 'agent' ? 'agent' : o.kind === 'skill' ? 'skill' : 'execucao', itemKey: s(o.itemKey, 60),
    cause: o.cause === 'ambiente' ? 'ambiente' : o.cause === 'codigo' ? 'codigo' : 'execucao',
    reason: s(o.reason, REASON),
    repo: s(o.repo, 200),
    problems: (o.problems || []).slice(0, 200).map((p) => s(p, 1000)),
    commands: (o.commands || []).slice(0, 5).map((c) => ({ command: s(c.command, 160), code: c.code === null || c.code === undefined ? null : Number(c.code), tail: s(c.tail, TAIL) })),
    excerpt: s(o.excerpt, TAIL),
  };
}

/** Relatórios pendentes em Markdown, para o prompt da fase que corrige. */
function reportsForPrompt(list) {
  if (!list || !list.length) return '';
  const one = (r) => [
    `### ${r.phaseName || r.phaseKey} · ${r.step || 'execução'}${r.repo ? ` · \`${r.repo}\`` : ''} (${r.at ? new Date(r.at).toLocaleString('pt-BR') : ''})`,
    `- Causa: ${r.cause === 'codigo' ? 'código' : r.cause}`,
    `- O que falhou: ${r.reason || '—'}`,
    ...(r.problems && r.problems.length ? ['- Problemas encontrados:', ...r.problems.map((p) => `  - ${p}`)] : []),
    ...r.commands.map((c) => `- Comando \`${c.command}\` → código ${c.code === null ? '—' : c.code}${c.tail ? `\n\n\`\`\`\`text\n${c.tail}\n\`\`\`\`` : ''}`),
    r.excerpt ? `\nDiagnóstico do passo que falhou:\n\n\`\`\`\`markdown\n${r.excerpt}\n\`\`\`\`` : '',
  ].filter(Boolean).join('\n');
  return [
    '## Falha a corrigir (prioridade)',
    'Uma execução anterior falhou e a demanda voltou para esta fase. Corrija a causa abaixo nesta entrega, além do que a fase já pede. Cite a correção na Rastreabilidade (ou em "Riscos e pontos de revisão") como "Corrige falha de <passo>".',
    ...list.map(one),
  ].join('\n\n');
}

/** Texto curto para o ícone ⚠ e para as mensagens: "Solution Architect · skill Avaliar riscos: 3 riscos altos". */
function signalLabel(sig) {
  const who = sig.kind === 'agent' ? `agente ${sig.step}` : sig.kind === 'skill' ? `skill ${sig.step}` : (sig.step || 'execução');
  return `${sig.repo ? `${sig.repo} · ` : ''}${who}: ${sig.reason || (sig.level === 'falha' ? 'falhou' : 'pede atenção')}`;
}

/**
 * 0.14.3: o log completo da falha, em Markdown, para abrir no editor ("Ver o log completo").
 * `inst` = instância da fase (failure, toFix, resume, artifacts); `phaseName`, `demandKey` para o título.
 */
function failureLogDoc(demandKey, phaseName, inst) {
  const f = (inst && inst.failure) || {};
  const when = f.at ? new Date(f.at).toLocaleString('pt-BR') : '';
  const where = f.step ? `${f.kind === 'agent' ? 'agente' : 'skill'} ${f.step}` : 'execução (antes dos passos)';
  const rep = ((inst && inst.toFix) || []).slice().reverse().find((r) => r.phaseName === phaseName) || null;
  const art = inst && f.artifactId ? (inst.artifacts || []).find((a) => a.id === f.artifactId) : null;
  const cmds = (rep && rep.commands && rep.commands.length ? rep.commands : (art && art.provenance && art.provenance.failure && art.provenance.failure.commands) || []);
  const fence = (lang, t) => `\`\`\`\`${lang}\n${t}\n\`\`\`\``;
  const out = [
    `# Log da falha · ${demandKey} · ${phaseName}`,
    '',
    `- **Quando:** ${when || '—'}`,
    `- **Onde:** ${where}${f.repo ? ` · ${f.repo}` : ''}`,
    `- **Causa:** ${f.cause === 'codigo' ? 'código' : f.cause === 'ambiente' ? 'ambiente' : 'execução'}`,
    f.returnedTo ? `- **Volta:** a demanda voltou para ${f.returnedTo} com este log.` : '',
    inst && inst.resume ? `- **Retomar:** disponível a partir de ${inst.resume.stepName} (passo ${inst.resume.fromStep + 1}); os passos anteriores ficam como estavam.` : '- **Retomar:** não disponível; a próxima execução começa do início.',
    '',
    '## O que falhou',
    '',
    f.reason || '—',
  ];
  if (f.problems && f.problems.length) out.push('', '## Problemas encontrados', '', ...f.problems.map((p) => `- ${p}`));
  if (f.note) out.push('', '## Orientação usada nesta execução', '', fence('text', f.note));
  if (cmds.length) {
    out.push('', '## Comandos');
    for (const c of cmds) out.push('', `\`${c.command}\` → código ${c.code === null || c.code === undefined ? '—' : c.code}`, c.tail ? `\n${fence('text', c.tail)}` : '');
  }
  if (rep && rep.excerpt) out.push('', '## Diagnóstico do passo que falhou', '', fence('markdown', rep.excerpt));
  if (f.log) out.push('', '## Log da execução', '', fence('text', f.log));
  return `${out.filter((l) => l !== null && l !== undefined).join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

module.exports = { signalSpec, takeSignal, stepOutcome, failureReport, reportsForPrompt, signalLabel, failureLogDoc, MAX_RETURNS };
