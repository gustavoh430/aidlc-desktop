'use strict';
const appsMod = require('./core/apps');
const modelName = (m) => (!m ? 'copilot' : /^(copilot\/)?auto$/i.test(m.id || '') || /^auto$/i.test(m.family || '') ? 'Auto (Copilot)' : (m.name || m.family || m.id || 'copilot'));
// Pipeline real de uma fase: o agente escreve o rascunho e cada skill, na ordem do workflow, trabalha sobre ele.
// Tudo roda no modelo de linguagem da máquina (GitHub Copilot via vscode.lm). Nada é simulado aqui.
//
// Pipeline modular (3.2): o que cada passo pode fazer vem da definição do agente ou da skill (core/manifest.js):
//   consome → artefatos de entrada · produz/layout → seções do artefato · ferramentas/comandos → acessos do passo
//   ao-concluir: aplicar-no-workspace → grava os arquivos no repositório da aplicação (branch aidlc/…)
//   ao-concluir: pausar-para-aprovacao → espera alguém aprovar (continuar, refazer com nota, parar)
//   pull-request → a fase abre o PR (ao aprovar ou ao concluir)
const lc = require('./core/lifecycle');
const { instructionsOf } = require('./core/instructions');
const { promptBody, TOOLS } = require('./core/manifest');
const capsMod = require('./core/capabilities');
const art = require('./core/artifacts');
const changes = require('./core/changes');
const buildMod = require('./core/build');
const codebaseMod = require('./codebase');
const sig = require('./core/signals');
const { EDIT_FNS } = require('./edits');
const { FREE_COMMAND } = codebaseMod;
const AGENT_FNS = [...EDIT_FNS, FREE_COMMAND];

const STEP_TIMEOUT_MS = 3 * 60 * 1000;
const TOOL_STEP_TIMEOUT_MS = 10 * 60 * 1000; // passos que leem o código fazem várias idas e voltas ao modelo
const COMMAND_STEP_TIMEOUT_MS = 30 * 60 * 1000; // build e testes podem demorar
const MAX_BUILD_FIXES = 3; // 0.14.4: rodadas de correção depois de uma compilação que falhou
const INPUT_MAX = 20000;   // caracteres por artefato de entrada
const CONV_MAX = 30000;

/** Mensagens de entrada da fase: demanda, orientação, conversa com o PO e artefatos consumidos (aprovados). */
function phaseContext(x, state) {
  const parts = [
    `## Demanda\n${x.demand.key} · ${x.demand.title}`,
    `## Fase\n${x.def.name} (workflow ${x.wf.name} v${x.version.number})`,
    x.def.guidance ? `## Orientação da fase\n${x.def.guidance}` : '',
  ];
  if (x.def.conversation && x.def.conversation.enabled) parts.push(`## Conversa com o PO (fonte principal)\n${lc.transcript(x.inst.conversation).slice(0, CONV_MAX)}`);
  const st = state || { catalog: {} };
  let cons;
  try { cons = capsMod.consumedArtifacts(st, x); } catch (e) { cons = { found: [], missing: [], unavailable: [] }; }
  const inputs = cons.found.map((f) => {
    const prApps = f.inst.pr && f.inst.pr.apps ? Object.entries(f.inst.pr.apps).filter(([, p]) => p && (p.url || p.branch)) : [];
    const pr = prApps.length
      ? `\n\n> Pull requests desta fase:\n${prApps.map(([repo, p]) => `> - \`${repo}\`: ${p.url || `branch \`${p.branch}\``}${p.status === 'open' ? '' : ` (${p.status})`}`).join('\n')}`
      : f.inst.pr && f.inst.pr.url ? `\n\n> Pull request desta fase: ${f.inst.pr.url} (branch \`${f.inst.pr.branch}\` → \`${f.inst.pr.base}\`, ${f.inst.pr.status === 'open' ? 'aberto' : f.inst.pr.status}).` : '';
    return `### ${f.key ? `\`${f.key}\` · ` : ''}${f.def.name} · ${f.artifact.fileName} v${f.artifact.version} (aprovado)${pr}\n\n${f.artifact.content.slice(0, INPUT_MAX)}`;
  });
  const gaps = [...(cons.missing || []), ...(cons.unavailable || [])].map((m) => `- \`${m.key}\`${m.optional ? ' (opcional)' : ''}: não há artefato aprovado com essa chave nesta demanda.`);
  parts.push(`## Artefatos de entrada\n${inputs.join('\n\n') || '_Sem entradas aprovadas._'}${gaps.length ? `\n\nNão disponíveis:\n${gaps.join('\n')}` : ''}`);
  // 0.11.0: relatórios de falha que trouxeram a demanda de volta para esta fase (ou da execução anterior dela).
  const toFix = sig.reportsForPrompt(x.inst.toFix);
  if (toFix) parts.push(toFix);
  // 0.14.3: orientação escrita por quem executou de novo; vai inteira, como um pedido direto.
  const note = x.inst.run && typeof x.inst.run.note === 'string' ? x.inst.run.note.trim() : '';
  if (note) parts.push(`## Orientação de quem executou de novo (prioridade)\n${note}`);
  return parts.filter(Boolean).join('\n\n');
}

/** Regras do formato das mudanças de código (fases que aplicam código ou abrem PR). */
const CODE_FORMAT = [
  '## Formato obrigatório das mudanças de código',
  'Cada arquivo criado, alterado ou removido vira um bloco, dentro das seções de código e de testes:',
  '',
  '### `caminho/relativo/do/Arquivo.ext` (alterar)',
  '```linguagem',
  '…conteúdo COMPLETO do arquivo depois da mudança (nunca um trecho, nunca "…resto igual")…',
  '```',
  '',
  '- Ações: (criar) para arquivo novo, (alterar) para arquivo existente, (remover) sem bloco de código.',
  '- Cada arquivo aparece uma vez só no rascunho: para mudar um arquivo que já está nele, atualize o bloco que já existe.',
  '- Caminhos relativos à raiz do repositório da aplicação, exatamente como aparecem em listar_arquivos.',
  '- Antes de alterar um arquivo, leia-o com ler_arquivo e preserve tudo o que não faz parte da mudança.',
  '- Se o arquivo tiver ``` no conteúdo (ex.: Markdown), abra e feche o bloco com ```` (4 crases).',
  '- Faça a menor mudança que atende às tarefas; siga o estilo, os pacotes e as bibliotecas que o projeto já usa.',
].join('\n');

const sectionList = (secs) => secs.map((t) => `- "## ${t.title}"${t.required ? ' (obrigatória)' : ' (opcional)'}${t.guidance ? `: ${t.guidance.replace(/\s*\n\s*/g, ' ')}` : ''}`).join('\n');
const sameSec = (a, b) => a.key === b.key || a.key.startsWith(`${b.key}-`) || b.key.startsWith(`${a.key}-`);

function outputSpec(x, skills, type) {
  const outs = [...new Set(skills.flatMap((s) => s.outputs || []))];
  return [
    `## Artefato de saída\n- Título: ${x.def.artifact.title}\n- Arquivo: ${x.def.artifact.fileName}\n- Formato: Markdown, em português do Brasil.`,
    type ? `- Artefato: ${type.name}${type.key ? ` (\`${type.key}\`)` : ''}. Use exatamente estas seções de nível 2, nesta ordem:\n${sectionList(type.sections)}` : '',
    !type && outs.length ? `- O artefato deve cobrir: ${outs.join(', ')}.` : '',
    `- Comece com "# ${x.def.artifact.title} · ${x.demand.key}".`,
    '- Não invente fatos ausentes das entradas: marque suposições como "(suposição)" e registre perguntas em aberto.',
    '- Responda somente com o Markdown do artefato, sem comentários antes ou depois.',
  ].filter(Boolean).join('\n');
}

/** Frase sobre os acessos do passo (o cabeçalho não vai para o modelo; isto vai). */
function accessNote(sc, hasRepo) {
  const fns = sc.fns;
  if (!fns.length) return '## Seus acessos neste passo\nNenhuma ferramenta: trabalhe só com as entradas.';
  if (!hasRepo) return '## Seus acessos neste passo\nNenhum repositório da aplicação está aberto no VS Code nesta execução: trabalhe sem ler o código e marque como "(suposição)" tudo o que dependeria dele.';
  const lines = ['## Seus acessos neste passo'];
  if (fns.includes('listar_arquivos')) lines.push('- listar_arquivos: lista os arquivos do repositório da aplicação.');
  if (fns.includes('ler_arquivo')) lines.push('- ler_arquivo: lê um arquivo (por intervalo de linhas). Não cite classes, métodos ou arquivos sem confirmar lendo.');
  if (fns.includes('buscar_no_codigo')) lines.push('- buscar_no_codigo: busca um texto ou expressão no código.');
  if (fns.includes('escrever_arquivo')) lines.push('- escrever_arquivo, editar_arquivo e remover_arquivo (modo agente): mudam o código do repositório. A pessoa autoriza cada arquivo; o que ela recusar não muda. As mudanças ficam pendentes e, no fim do passo, a pipeline as põe no artefato no formato de mudança de código e as grava. NÃO repita no artefato os arquivos que você mudou por ferramenta; antes de mudar um arquivo, leia-o.');
  if (fns.includes(FREE_COMMAND)) lines.push('- executar_comando_livre (modo agente): roda um comando de shell na raiz do repositório (testes, linter, git status…). A pessoa autoriza cada comando diferente. Antes de rodar, as suas mudanças pendentes são gravadas na branch aidlc/…, então o comando vê o código atual. Um comando livre que falha não marca o passo como falha: use o resultado para corrigir. Não use para rede, push ou instalar pacotes.');
  if (fns.includes('executar_comando')) lines.push(`- executar_comando: roda, na raiz do repositório, SOMENTE um destes comandos (exatamente): ${sc.commands.map((c) => `\`${c}\``).join(', ') || '(nenhum permitido)'}. A pessoa confirma antes.`);
  if (sc.actions.includes('aplicar-no-workspace')) lines.push('- Ao terminar, os arquivos que você escrever no formato de mudança de código serão GRAVADOS no repositório da máquina (branch aidlc/…).');
  if (sc.actions.includes('aplicar-no-workspace') && sc.compile && sc.compile.length) lines.push(`- Depois de gravar, a pipeline COMPILA o projeto (${sc.compile.map((c) => `\`${c}\``).join(' ou ')}). Se não compilar, você recebe o log e corrige; se continuar sem compilar depois de ${MAX_BUILD_FIXES} correções, o passo falha. Entregue código que compila de primeira.`);
  if (sc.actions.includes('pausar-para-aprovacao')) lines.push('- Ao terminar, a pipeline pausa até alguém aprovar o seu resultado.');
  if (fns.includes('executar_comando')) lines.push('- Se um comando terminar com código diferente de 0, não ser autorizado ou estourar o tempo, a pipeline marca este passo como FALHA, mesmo que você diga o contrário.');
  return lines.join('\n');
}

/**
 * Monta a lista de passos com os prompts (exportado para testes).
 * `env.code` = { label, tree } quando há repositório da aplicação aberto.
 */
function buildSteps(state, x, env) {
  const caps = capsMod.phaseCaps(state, x.def);
  const agent = caps.agent || { key: '', name: x.def.agent.id };
  const skills = caps.skills;
  const type = caps.type;
  const code = env && env.code;
  const persona = `# Você é o agente "${agent.name}" do ciclo AI-DLC\n\n${promptBody(instructionsOf('agent', caps.agent))}`;
  const repoCtx = caps.readsCode && code ? `## Repositório da aplicação\n${code.label}\n\nArquivos:\n\`\`\`\n${code.tree}\n\`\`\`` : '';
  // O architecture.md é lido ANTES de mapear a aplicação: se existe, é o contexto e ninguém varre o repositório.
  const arch = caps.readsCode && code ? (code.architecture !== undefined ? code.architecture : codebaseMod.architectureDoc(code.root)) : null;
  const archCtx = !(caps.readsCode && code) ? '' : arch
    ? `## Contexto da aplicação: \`${arch.path}\`\nEste arquivo descreve a aplicação (camadas, módulos, padrões, integrações). Use-o como o mapa dela: NÃO mapeie o repositório (não liste nem varra pastas para entender a estrutura). Leia com ler_arquivo só os arquivos que você vai citar ou alterar. Se o código contradisser o arquivo, vale o código: registre a divergência.\n\n\`\`\`\`markdown\n${arch.content}${arch.truncated ? '\n… (cortado)' : ''}\n\`\`\`\``
    : '## Contexto da aplicação\nNão há architecture.md neste repositório. Mapeie a aplicação lendo só o necessário (arquivo de build, pacotes principais, os pontos que a demanda toca).';
  const app = env && env.app;
  const appCtx = app ? [
    `## Aplicação desta execução\nVocê trabalha SOMENTE no repositório \`${app.repo}\`${app.note ? ` (segundo o desenho: ${app.note})` : ''}.`,
    app.others && app.others.length ? `As outras aplicações desta demanda (${app.others.map((o) => `\`${o}\``).join(', ')}) têm execuções próprias, em paralelo: não escreva arquivos delas; respeite os contratos entre as aplicações descritos no Solution Design.` : '',
    'Implemente só as tarefas deste repositório. Se nenhuma tarefa for dele, diga isso no artefato e não invente mudanças.',
  ].filter(Boolean).join('\n') : '';
  const context = [phaseContext(x, state), appCtx, archCtx, repoCtx].filter(Boolean).join('\n\n');
  const fmt = caps.writesCode ? CODE_FORMAT : '';
  const spec = [outputSpec(x, skills, type), fmt].filter(Boolean).join('\n\n');
  // Modo agente (incremento 7): os passos que aplicam código ganham as ferramentas de edição.
  const toolsOfStep = (sc) => (!code ? [] : code.agent && sc.actions.includes('aplicar-no-workspace') ? [...new Set([...sc.fns, ...AGENT_FNS])] : sc.fns);
  const noteOf = (sc) => accessNote(code ? Object.assign({}, sc, { fns: toolsOfStep(sc) }) : sc, !!code);
  const sigOf = (sc) => { const t = sig.signalSpec(sc.signals); return t ? `\n\n${t}` : ''; };
  const sc0 = capsMod.stepCaps(caps, 0);
  const steps = [{
    kind: 'agent', key: agent.key || '', name: agent.name, model: caps.agentCaps.model || agent.model || null,
    fns: toolsOfStep(sc0), commands: sc0.commands, compile: sc0.compile, actions: sc0.actions, tools: toolsOfStep(sc0).length > 0,
    signals: sc0.signals, failBack: sc0.failBack,
    messages: (draft, note) => [persona, `${context}\n\n${noteOf(sc0)}\n\n${spec}${sigOf(sc0)}\n\nEscreva o artefato completo.${note ? `\n\n# Ajuste pedido na aprovação\n${note}` : ''}`],
  }];
  skills.forEach((sk, k) => {
    const sc = capsMod.stepCaps(caps, k + 1);
    const body = promptBody(instructionsOf('skill', sk));
    const io = [sk.inputs && sk.inputs.length ? `Entradas esperadas: ${sk.inputs.join(', ')}.` : '', sk.outputs && sk.outputs.length ? `Saídas esperadas: ${sk.outputs.join(', ')}.` : ''].filter(Boolean).join(' ');
    // Seções da skill: as do layout dela que existem no artefato; sem artefato definido, todas as dela.
    const own = type ? type.sections.filter((t) => sc.layout.some((l) => sameSec(l, t))) : sc.layout;
    const base = {
      kind: 'skill', key: sk.key || '', name: sk.name, model: caps.agentCaps.model || agent.model || null,
      fns: toolsOfStep(sc), commands: sc.commands, compile: sc.compile, actions: sc.actions, tools: toolsOfStep(sc).length > 0,
      signals: sc.signals, failBack: sc.failBack,
    };
    const head = (draft) => `${context}\n\n${noteOf(sc)}\n\n# Skill a aplicar agora: ${sk.name}\n\n${body}${io ? `\n\n${io}` : ''}\n\n# Rascunho atual do artefato\n\n${draft}`;
    if (own.length) { // skill dona de seções: reescreve só elas; o resto do artefato não muda
      steps.push(Object.assign(base, {
        sections: own,
        messages: (draft, note) => [persona, `${head(draft)}\n\n# O que devolver\nEsta skill é responsável somente por estas seções${type ? ` do artefato ${type.name}` : ''}:\n${sectionList(own)}\n\n${fmt ? `${fmt}\n\n` : ''}Escreva ou reescreva apenas essas seções, cada uma começando pelo título de nível 2 exatamente como acima, em português do Brasil. Use o restante do rascunho como contexto, sem repeti-lo. Não invente fatos: marque suposições como "(suposição)". Responda somente com o Markdown dessas seções.${sigOf(sc)}${note ? `\n\n# Ajuste pedido na aprovação\n${note}` : ''}`],
      }));
      return;
    }
    steps.push(Object.assign(base, {
      messages: (draft, note) => [persona, `${head(draft)}\n\n${spec}\n- Aplique a skill ao rascunho e devolva o artefato COMPLETO revisado (não só as mudanças). Mantenha o que já estava correto.${sigOf(sc)}${note ? `\n\n# Ajuste pedido na aprovação\n${note}` : ''}`],
    }));
  });
  const typeName = type ? type.name : x.def.name;
  const repair = (draft, missing) => [persona, `${context}\n\n# Rascunho atual do artefato\n\n${draft}\n\n# Correção\nO artefato ${typeName} está sem conteúdo nestas seções obrigatórias:\n${sectionList(missing)}\n\nEscreva apenas essas seções, cada uma começando pelo título de nível 2 exatamente como acima. Se a informação não existir nas entradas, escreva o que se sabe, marque suposições e liste a pergunta em aberto. Responda somente com o Markdown dessas seções.`];
  const repairCode = (draft, problems, secs) => [persona, `${context}\n\n# Rascunho atual do artefato\n\n${draft}\n\n${CODE_FORMAT}\n\n# Correção das mudanças de código\nAo conferir o rascunho com o repositório, apareceram estes problemas:\n${problems.map((p) => `- ${p}`).join('\n')}\n\nReescreva, completas, as seções ${secs.map((t) => `"## ${t}"`).join(' e ')}, corrigindo os problemas (leia os arquivos de novo se precisar). Responda somente com o Markdown dessas seções.`];
  // 0.14.4: o projeto não compilou depois de gravar os arquivos: o modelo recebe o log e devolve só os arquivos corrigidos.
  const repairBuild = (draft, cmd, errors, logTail, round, cited) => [persona, `${context}\n\n# Rascunho atual do artefato\n\n${draft}\n\n${CODE_FORMAT}\n\n# Correção da compilação (rodada ${round} de ${MAX_BUILD_FIXES})\nOs arquivos do rascunho já estão gravados no repositório. A pipeline compilou com \`${cmd}\` e falhou.\n\nErros:\n${errors.length ? errors.map((e) => `- ${e}`).join('\n') : '- (nenhuma linha de erro reconhecida; veja o fim do log)'}\n\nFim do log:\n\`\`\`\`text\n${logTail}\n\`\`\`\`\n\nComo corrigir:\n- Leia com ler_arquivo cada arquivo citado nos erros${cited.length ? ` (${cited.map((f) => `\`${f}\``).join(', ')})` : ''} e também os tipos de que ele depende: superclasses, interfaces implementadas, classes usadas nas assinaturas. Erros como "cannot override", "incompatible types", "does not override" e "is not abstract" vêm de assinatura diferente da classe-mãe ou da interface: ajuste o tipo de retorno, os parâmetros e os genéricos para baterem com ela.\n- Corrija a causa, não o sintoma: não apague código da mudança nem comente o que não compila, e não mude arquivos que não têm relação com os erros.\n- Se a correção mexer num tipo usado em outros arquivos, inclua também esses arquivos.\n\nResponda SOMENTE com os blocos dos arquivos corrigidos, cada um com o conteúdo COMPLETO, no formato obrigatório acima. Não repita os arquivos que não mudam.`];
  return { agent, skills, steps, type, repair, repairCode, repairBuild, tools: caps.readsCode, opensPr: caps.writesCode, caps };
}

const stripFence = (t) => String(t || '').trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/, '$1').trim();

// Mesma origem da retomada no principal e na pipeline, por demanda e aplicação.
function workspaceContext(x, repo, steps) {
  // 0.14.3: retomar do passo que falhou (só numa aplicação): os passos anteriores valem como estavam.
  const cp = !repo && x.inst.run && x.inst.run.resume && x.inst.resume ? x.inst.resume : null;
  const start = cp && cp.fromStep > 0 && cp.fromStep < steps.length && steps[cp.fromStep].name === cp.stepName ? cp.fromStep : 0;
  // Mudanças aplicadas no repositório da máquina nesta execução (ou numa execução anterior da mesma fase).
  // Com várias aplicações (repo), vale a parte do repositório desta execução.
  const appOf = (a) => (repo && a.provenance && a.provenance.apps ? a.provenance.apps.find((p) => p.repo === repo) : null);
  const wsOf = (a) => (repo ? (appOf(a) || {}).workspace : a.provenance && a.provenance.workspace) || null;
  const prevArt = x.inst.artifacts.filter((a) => wsOf(a)).pop() || null;
  // Fase que roda depois da Implementação e também grava código (testes automatizados, Tech Docs): continua na
  // branch que a demanda já usa nesta aplicação, para o commit entrar no mesmo PR em vez de abrir outra branch.
  const earlierWs = () => {
    for (const inst of [...x.demand.phases].reverse()) { // a fase mais recente primeiro
      if (inst.phaseId === x.inst.phaseId) continue;
      const a = inst.artifacts.filter((z) => z.state === 'approved' && wsOf(z)).pop();
      if (a) return wsOf(a);
    }
    return null;
  };
  const prevWs = prevArt ? wsOf(prevArt) : earlierWs();
  const local = { branch: prevWs ? prevWs.branch : null, base: prevWs ? prevWs.base : null, applied: {} };
  if (start && cp.local) {
    local.branch = cp.local.branch || local.branch;
    local.base = cp.local.base || local.base;
  }
  return { cp, start, prevArt, prevWs, local };
}

/**
 * Executa a fase. `llm` = { pickModel(family), stream(model, messages, onChars, isCanceled, timeoutMs, tools) }.
 * hooks: onStep, isCanceled, code { root, label, tree, exists(p), toolsFor(root, opts), runCommand(cmd) },
 *        applyLocal({ files, previous }) → { branch, base, files }, pause({ index, name, draft }) → { action, note, by }
 * Lança Error com mensagem legível quando não há modelo, a permissão foi negada, o tempo esgotou ou foi cancelada.
 */
async function runPhase(llm, state, demandId, phaseId, hooks) {
  const x = lc.phaseOf(state, demandId, phaseId);
  const code = hooks.code || null;
  const { steps, type, repair, repairCode, repairBuild, caps } = buildSteps(state, x, { code, app: hooks.app || null });
  if (caps.writesCode && !code) throw new Error(`a fase ${x.def.name} aplica código ou abre um pull request no repositório da aplicação (definido em ${[...caps.applies, caps.pr ? 'pull-request' : ''].filter(Boolean).join(', ')}), mas nenhuma pasta com repositório Git está aberta nesta janela do VS Code. Abra a pasta do repositório da aplicação e rode a fase de novo`);
  const { cp, start, prevArt, prevWs, local } = workspaceContext(x, hooks.app?.repo, steps);
  steps.forEach((st, i) => hooks.onStep(i, i < start ? 'done' : i === start ? 'running' : 'queued', i < start ? 100 : 0));
  const model = await llm.pickModel(steps[0].model);
  if (!model) throw new Error('nenhum modelo do Copilot disponível nesta máquina. Entre no GitHub Copilot no VS Code ou desligue "aidlcFig.copilotGeneration" para usar o template simulado');

  if (prevArt) { // arquivos já gravados por uma execução anterior: valem as ações originais (criar continua sendo criar)
    const part = hooks.app ? (appsMod.splitParts(prevArt.content) || []).find((p) => p.repo === hooks.app.repo) : null;
    for (const f of changes.parseChanges(part ? part.content : prevArt.content).files) if (prevWs.files.includes(f.path)) local.applied[f.path] = f.action;
  }
  const exists = (p) => (local.applied[p] === 'criar' ? false : local.applied[p] === 'remover' ? true : (code ? code.exists(p) : false));
  const toolsets = [];
  const toolsetFor = (st) => {
    if (!st.tools || !code) return null;
    const edits = st.fns.includes('escrever_arquivo') && code.confirmEdit ? { exists, confirm: code.confirmEdit } : null;
    const free = st.fns.includes(FREE_COMMAND) && code.runFreeCommand && hooks.applyLocal;
    let ts = null;
    // Incremento 8: antes de um comando livre, as mudanças pendentes vão para o rascunho e para a branch aidlc/…
    const beforeFreeCommand = async () => {
      const staged = absorb(ts, st);
      if (!staged.length) return;
      const r = await hooks.applyLocal({ files: staged, previous: local.branch ? { branch: local.branch, base: local.base } : null, demand: x.demand });
      local.branch = r.branch;
      local.base = local.base || r.base;
      for (const f of staged) if (!local.applied[f.path]) local.applied[f.path] = f.action;
      if (hooks.onApplied) hooks.onApplied(st, r);
    };
    ts = code.toolsFor(code.root, { fns: st.fns, commands: st.commands, runCommand: code.runCommand, edits,
      runFreeCommand: free ? code.runFreeCommand : undefined, beforeFreeCommand: free ? beforeFreeCommand : undefined });
    toolsets.push(ts);
    return ts;
  };
  const codeSections = (draft) => {
    const secs = art.parse(draft).sections.filter((sc) => /^###\s+`?[^`\s]+`?\s*\((criar|alterar|remover)\)/im.test(sc.body)).map((sc) => sc.title);
    return secs.length ? secs : (type ? type.sections.filter((t) => /codigo|testes/.test(t.key)).map((t) => t.title) : []);
  };
  // Modo agente: as mudanças pendentes do passo viram blocos no rascunho, na seção de código do passo.
  const agentFiles = new Map(); // tudo o que o agente mudou por ferramenta nesta fase (o rascunho precisa continuar mostrando)
  const codeSectionOf = (st) => {
    const own = (st && st.sections ? st.sections.map((t) => t.title) : []).find((t) => /c[óo]digo|testes/i.test(t));
    return own || (type ? (type.sections.find((t) => /c[óo]digo/i.test(t.title)) || {}).title : '') || '';
  };
  const absorb = (toolset, st) => {
    const staged = toolset && toolset.edits ? toolset.edits.drain() : [];
    if (staged.length) {
      for (const f of staged) agentFiles.set(f.path, f);
      draft = changes.upsertBlocks(draft, staged, { section: codeSectionOf(st) });
      if (hooks.onNote) hooks.onNote(`${st ? st.name : 'Correção'}: ${staged.length} arquivo(s) mudado(s) por ferramenta: ${staged.map((f) => `${f.path} (${f.action})`).join(', ')}.`);
    }
    return staged;
  };
  // Um passo seguinte que reescreve a seção de código não apaga do artefato o que o agente já mudou.
  const keepAgentBlocks = (st) => {
    if (!agentFiles.size) return;
    const have = new Set(changes.parseChanges(draft).files.map((f) => f.path));
    const missing = [...agentFiles.values()].filter((f) => !have.has(f.path));
    if (missing.length) draft = changes.upsertBlocks(draft, missing, { section: codeSectionOf(st) });
  };
  const trace = [];
  const pauses = [];
  const signals = []; // 0.11.0: sinais de atenção e a falha, se houver
  let failure = null;
  let draft = '';
  let failSnap = null;
  const snapshot = (i) => ({ fromStep: i, stepName: steps[i].name, draft, local: { branch: local.branch, base: local.base, applied: Object.assign({}, local.applied) },
    signals: signals.map((g) => Object.assign({}, g)), pauses: pauses.slice(), trace: trace.slice() });
  if (start) {
    draft = String(cp.draft || '');
    if (cp.local) Object.assign(local.applied, cp.local.applied || {});
    for (const g of cp.signals || []) signals.push(g);
    for (const z of cp.pauses || []) pauses.push(z);
    for (const t of cp.trace || []) trace.push(t);
    if (hooks.onNote) hooks.onNote(`retomando do passo ${start + 1} (${steps[start].name}); os ${start} passo(s) anteriores ficam como estavam.`);
  }

  // Confere os blocos de arquivo contra o repositório; uma rodada de correção se houver problema.
  const checkCode = async (toolset) => {
    const check = () => { const parsed = changes.parseChanges(draft); return { parsed, problems: changes.checkAgainst(parsed, exists).concat(parsed.errors || []) }; };
    let c = check();
    if (c.problems.length && !hooks.isCanceled()) {
      const t0 = Date.now();
      if (hooks.onStepStart) hooks.onStepStart(-1, { kind: 'repair', name: 'Correção do código' }, model);
      const text = stripFence(await llm.stream(model, repairCode(draft, c.problems, codeSections(draft)), (n, chunk) => { if (hooks.onText && chunk) hooks.onText(-1, chunk); }, hooks.isCanceled, toolset ? TOOL_STEP_TIMEOUT_MS : STEP_TIMEOUT_MS, toolset));
      if (text) draft = art.mergeSections(draft, text, type);
      absorb(toolset, null);
      keepAgentBlocks(null);
      trace.push({ name: 'Correção do código', chars: text.length, ms: Date.now() - t0 });
      c = check();
    }
    return c;
  };

  // 0.14.4: compilar depois de gravar; se falhar, o modelo corrige com o log (até MAX_BUILD_FIXES vezes).
  const compileAndFix = async (st, i, toolset) => {
    const cmd = buildMod.pickBuild(st.compile, (p) => (code ? code.exists(p) : false));
    if (!cmd) { if (hooks.onNote) hooks.onNote(`${st.name}: nenhum comando de "compilar" serve para este projeto (${st.compile.join(' | ')}); a compilação foi pulada.`); return null; }
    for (let round = 0; ; round++) {
      if (hooks.isCanceled()) throw new Error('cancelada');
      hooks.onStep(i, 'running', 99);
      if (hooks.onNote) hooks.onNote(round ? `${st.name}: compilando de novo depois da correção ${round}…` : `${st.name}: compilando as mudanças com \`${cmd}\`…`);
      const r = (await code.runCommand(cmd)) || {};
      const out = String(r.output || '');
      const run = { command: cmd, code: r.code === undefined ? null : r.code, refused: !!r.refused, timedOut: !!r.timedOut, tail: buildMod.tail(out, 3000), build: true };
      builds.push(run);
      const fail = (cause, reason) => ({ level: 'falha', cause, reason, step: st.name, kind: st.kind, itemKey: st.key || '', failBack: st.failBack || null, forced: true, commands: [run], excerpt: buildMod.tail(out, 3000) });
      if (r.refused) return fail('ambiente', `a pessoa não autorizou compilar com \`${cmd}\``);
      if (r.timedOut) return fail('ambiente', `tempo esgotado ao compilar com \`${cmd}\``);
      if (Number(r.code) === 0) { if (hooks.onNote) hooks.onNote(`${st.name}: compilou${round ? ` depois de ${round} correção(ões)` : ' de primeira'}.`); return null; }
      const errors = buildMod.buildErrors(out, 60);
      if (buildMod.looksEnvironment(out)) return fail('ambiente', `\`${cmd}\` não rodou por causa do ambiente: ${(errors[0] || out.trim().split('\n').pop() || '').slice(0, 300)}`);
      if (round >= MAX_BUILD_FIXES) return fail('codigo', `o código continua sem compilar depois de ${MAX_BUILD_FIXES} correções (\`${cmd}\` terminou com código ${r.code}): ${errors.slice(0, 5).join('; ') || 'veja o log'}`);
      const cited = buildMod.citedFiles(errors, code.root);
      const t0 = Date.now();
      const name = `Correção da compilação ${round + 1}`;
      if (hooks.onStepStart) hooks.onStepStart(-1, { kind: 'repair', name }, model);
      const text = stripFence(await llm.stream(model, repairBuild(draft, cmd, errors, buildMod.tail(out, 6000), round + 1, cited), (n, chunk) => { if (hooks.onText && chunk) hooks.onText(-1, chunk); }, hooks.isCanceled, toolset ? TOOL_STEP_TIMEOUT_MS : STEP_TIMEOUT_MS, toolset));
      const parsed = changes.parseChanges(text);
      trace.push({ name, chars: text.length, ms: Date.now() - t0 });
      const viaTools = toolset && toolset.edits ? toolset.edits.drain() : [];
      for (const f of viaTools) agentFiles.set(f.path, f);
      const byTool = new Set(viaTools.map((f) => f.path));
      const files = parsed.files.filter((f) => !byTool.has(f.path)).concat(viaTools).filter((f) => f.action !== 'remover' || exists(f.path));
      changes.checkAgainst({ files, errors: [] }, exists);
      if (!files.length) return fail('codigo', `o código não compila (\`${cmd}\` terminou com código ${r.code}) e a correção ${round + 1} não trouxe nenhum arquivo: ${errors.slice(0, 5).join('; ') || 'veja o log'}`);
      draft = changes.upsertBlocks(draft, files);
      const ap = await hooks.applyLocal({ files, previous: local.branch ? { branch: local.branch, base: local.base } : null, demand: x.demand });
      local.branch = ap.branch;
      local.base = local.base || ap.base;
      for (const f of files) if (!local.applied[f.path]) local.applied[f.path] = f.action;
      if (hooks.onApplied) hooks.onApplied(st, ap);
      if (hooks.onNote) hooks.onNote(`${st.name}: correção ${round + 1} gravou ${files.length} arquivo(s): ${files.map((f) => f.path).join(', ')}.`);
    }
  };
  const builds = [];

  for (let i = start; i < steps.length; i++) {
    const st = steps[i];
    let note = '';
    const snap = snapshot(i);
    try {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (hooks.isCanceled()) throw new Error('cancelada');
      hooks.onStep(i, 'running', 1);
      const expected = Math.max(3000, draft.length || 4000);
      const t0 = Date.now();
      if (hooks.onStepStart) hooks.onStepStart(i, st, model);
      const toolset = toolsetFor(st);
      const timeout = st.fns.includes('executar_comando') ? COMMAND_STEP_TIMEOUT_MS : st.tools ? TOOL_STEP_TIMEOUT_MS : STEP_TIMEOUT_MS;
      const cmd0 = toolset && toolset.commands ? toolset.commands.length : 0;
      const raw = stripFence(await llm.stream(model, st.messages(draft, note), (chars, chunk) => { hooks.onStep(i, 'running', Math.min(95, 1 + (chars / expected) * 94)); if (hooks.onText && chunk) hooks.onText(i, chunk); }, hooks.isCanceled, timeout, toolset));
      if (!raw) throw new Error(`o modelo devolveu uma resposta vazia no passo "${st.name}"`);
      // 0.11.0: a linha "SINAL:" sai do artefato; os comandos do passo decidem a falha mesmo sem ela.
      const taken = sig.takeSignal(raw);
      const text = taken.text.trim() ? taken.text : raw;
      const stepCmds = toolset && toolset.commands ? toolset.commands.slice(cmd0) : [];
      const outcome = sig.stepOutcome(taken.signal, stepCmds);
      draft = st.sections ? art.mergeSections(draft, text, type) : text;
      absorb(toolset, st);
      keepAgentBlocks(st);
      trace.push({ name: attempt ? `${st.name} (refeito)` : st.name, chars: text.length, ms: Date.now() - t0 });
      if (hooks.onStepDone) hooks.onStepDone(i, st, trace[trace.length - 1]);
      if (outcome) {
        const one = { level: outcome.level, cause: outcome.cause || null, reason: outcome.reason || '', step: st.name, kind: st.kind, itemKey: st.key || '', failBack: st.failBack || null, forced: !!outcome.forced };
        if (outcome.level === 'falha') {
          failure = Object.assign(one, { commands: stepCmds.filter((c) => c.refused || c.timedOut || Number(c.code) !== 0), excerpt: text.slice(-3000) });
          failSnap = snap;
          if (hooks.onNote) hooks.onNote(`${st.name}: FALHA (${one.cause}): ${one.reason}`);
          break;
        }
        for (let k = signals.length - 1; k >= 0; k--) if (signals[k].step === st.name) signals.splice(k, 1); // refeito: vale o último
        signals.push(one);
        if (hooks.onNote) hooks.onNote(`${st.name}: atenção: ${one.reason}`);
      }

      // ao-concluir: aplicar-no-workspace → grava os arquivos no repositório da máquina
      if (st.actions.includes('aplicar-no-workspace')) {
        const c = await checkCode(toolset);
        if (c.problems.length) {
          const err = new Error(`"${st.name}" não pôde aplicar as mudanças no repositório: ${c.problems.join('; ')}`);
          err.problems = c.problems.slice();
          err.excerpt = draft.slice(-6000);
          throw err;
        }
        if (!c.parsed.files.length) {
          if (hooks.onNote) hooks.onNote(`${st.name}: nenhum arquivo no formato de mudança de código; nada foi aplicado.`);
        } else {
          if (!hooks.applyLocal) throw new Error(`"${st.name}" pede para aplicar as mudanças no repositório, mas esta execução não tem acesso a ele`);
          const r = await hooks.applyLocal({ files: c.parsed.files, previous: local.branch ? { branch: local.branch, base: local.base } : null, demand: x.demand });
          local.branch = r.branch;
          local.base = local.base || r.base;
          for (const f of c.parsed.files) if (!local.applied[f.path]) local.applied[f.path] = f.action; // ação em relação ao repositório original
          if (hooks.onApplied) hooks.onApplied(st, r);
          if (st.compile && st.compile.length && code && code.runCommand) {
            const bf = await compileAndFix(st, i, toolset);
            if (bf) {
              failure = bf;
              failSnap = snap;
              if (hooks.onNote) hooks.onNote(`${st.name}: FALHA (${bf.cause}): ${bf.reason}`);
              break;
            }
          }
        }
      }
      // ao-concluir: pausar-para-aprovacao → espera a decisão de alguém
      if (st.actions.includes('pausar-para-aprovacao') && hooks.pause) {
        hooks.onStep(i, 'running', 99);
        const d = (await hooks.pause({ index: i, name: st.name, draft, applied: Object.keys(local.applied) })) || { action: 'continue' };
        pauses.push({ step: st.name, by: d.by || '', at: new Date().toISOString(), action: d.action, note: d.note || '' });
        if (d.action === 'stop') throw new Error(`parada na pausa de "${st.name}"${d.by ? ` por ${d.by}` : ''}${d.note ? `: ${d.note}` : ''}`);
        if (d.action === 'redo') { note = d.note || 'Refaça este passo.'; continue; }
      }
      break;
    }
    } catch (e) {
      if (e && e.message === 'cancelada') throw e;
      // 0.14.3: o erro diz qual passo falhou e leva o ponto de retomada (o rascunho de antes do passo)
      const err = e instanceof Error ? e : new Error(String(e));
      Object.assign(err, { step: st.name, kind: st.kind, itemKey: st.key || '', stepIndex: i, checkpoint: hooks.app ? null : snap });
      throw err;
    }
    if (failure) { hooks.onStep(i, 'done', 100); break; } // os passos seguintes não rodam
    if (i < steps.length - 1) hooks.onStep(i, 'done', 100);
  }

  // Validação do layout: seções obrigatórias presentes e preenchidas; uma rodada de correção se faltar.
  let validation = art.validate(draft, type);
  if (!validation.ok && !failure && !hooks.isCanceled()) {
    hooks.onStep(steps.length - 1, 'running', 97);
    const missing = type.sections.filter((t) => validation.missing.includes(t.title));
    const t0 = Date.now();
    if (hooks.onStepStart) hooks.onStepStart(-1, { kind: 'repair', name: 'Correção de seções' }, model);
    const text = stripFence(await llm.stream(model, repair(draft, missing), (c, chunk) => { if (hooks.onText && chunk) hooks.onText(-1, chunk); }, hooks.isCanceled, STEP_TIMEOUT_MS));
    if (text) draft = art.mergeSections(draft, text, type);
    trace.push({ name: 'Correção de seções', chars: text.length, ms: Date.now() - t0 });
    validation = art.validate(draft, type);
  }
  // Fase que escreve código: os blocos precisam bater com o repositório (criar = novo; alterar/remover = existe).
  let codeCheck = null;
  if (caps.writesCode && !failure && !hooks.isCanceled()) {
    hooks.onStep(steps.length - 1, 'running', 98);
    const anyTools = toolsets[toolsets.length - 1] || null;
    const c = Object.keys(local.applied).length ? (() => { const parsed = changes.parseChanges(draft); return { parsed, problems: changes.checkAgainst(parsed, exists) }; })() : await checkCode(anyTools);
    codeCheck = { files: c.parsed.files.length, summary: changes.summary(c.parsed.files), problems: c.problems.slice(0, 20) };
  }
  hooks.onStep(steps.length - 1, 'done', 100);
  const calls = toolsets.flatMap((t) => t.calls);
  const commands = toolsets.flatMap((t) => (t.commands || []).concat(t.freeCommands || [])).concat(builds); // 0.14.4: inclui as compilações da pipeline
  return {
    content: draft, model: modelName(model), steps: trace,
    reads: calls.filter((c) => c.name !== 'executar_comando' && !AGENT_FNS.includes(c.name)).length,
    commands,
    pauses,
    workspace: local.branch ? { branch: local.branch, base: local.base, files: Object.keys(local.applied) } : null,
    produces: caps.produces,
    signals,
    failure,
    checkpoint: failure && failSnap && !hooks.app ? failSnap : null,
    validation: type || codeCheck ? Object.assign(
      type ? { typeKey: type.key, typeName: type.name, missing: validation.missing, checked: validation.checked } : { missing: [], checked: 0 },
      { ok: validation.ok && !(codeCheck && codeCheck.problems.length) },
      codeCheck ? { code: codeCheck } : {}) : null,
  };
}

module.exports = { workspaceContext, runPhase, buildSteps, phaseContext, stripFence, CODE_FORMAT, TOOLS };
