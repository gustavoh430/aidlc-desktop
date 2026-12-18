'use strict';
// Pipeline modular (3.2): o comportamento de cada agente e skill vem do TEXTO dele, não de campos fixos da fase.
// O texto ("Definição") começa com um cabeçalho entre linhas "---" e pode ter uma seção "## Layout do artefato":
//
//   ---
//   consome: historias, solution-design, plano-de-implementacao?
//   produz: pull-request
//   ferramentas: ler-codigo, executar-comando
//   comandos: mvn -q test | ./mvnw -q test
//   compilar: ./mvnw -q -B -DskipTests compile | mvn -q -B -DskipTests compile
//   ao-concluir: aplicar-no-workspace, pausar-para-aprovacao
//   pull-request: ao-aprovar
//   modelo: gpt-4.1
//   sinais: falha, atencao
//   falha-volta-para: implementacao
//   ---
//   (instruções em texto livre)
//   ## Layout do artefato
//   ### Código de produção (obrigatória)
//   Um bloco por arquivo…
//
// Funções puras, sem vscode. Ver docs/GUIA_AGENTES_E_SKILLS.md.

const norm = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9?]+/g, '-').replace(/^-+|-+$/g, '');
const keyOf = (t) => norm(t).replace(/\?/g, '');

/** Ferramentas que um item pode declarar → funções chamadas pelo modelo. */
const TOOLS = {
  'listar-arquivos': { fns: ['listar_arquivos'], label: 'Listar arquivos do repositório da aplicação' },
  'ler-arquivo': { fns: ['ler_arquivo'], label: 'Ler arquivos do repositório da aplicação' },
  'buscar-no-codigo': { fns: ['buscar_no_codigo'], label: 'Buscar no código' },
  'ler-codigo': { fns: ['listar_arquivos', 'ler_arquivo', 'buscar_no_codigo'], label: 'Ler o código (listar, ler e buscar)' },
  'executar-comando': { fns: ['executar_comando'], label: 'Executar comandos permitidos na pasta da aplicação (pede confirmação)' },
};
/** O que acontece quando o passo do item termina. */
const ACTIONS = {
  'aplicar-no-workspace': 'Aplica os arquivos que o passo escreveu no repositório da aplicação aberto no VS Code, numa branch aidlc/…',
  'pausar-para-aprovacao': 'Pausa a pipeline até alguém aprovar (continuar, refazer com nota ou parar)',
};
/** Sinais que um item pode emitir no fim do passo (0.11.0). */
const SIGNALS = {
  falha: 'O passo pode terminar como FALHA: a fase fica "Falhou" e o próximo estágio não é liberado (salvo se o workflow permitir seguir)',
  atencao: 'O passo pode terminar com ATENÇÃO: a fase ganha o ícone ⚠, sem bloquear',
};
const PR_WHEN = {
  'ao-aprovar': 'Abre o pull request com as mudanças aplicadas quando a fase é aprovada',
  'ao-concluir': 'Abre o pull request (rascunho) assim que a fase termina, antes da revisão',
};
/** Chaves aceitas no cabeçalho, com a explicação mostrada no painel. */
const KEYS = {
  consome: 'Artefatos que o item lê, pela chave (vírgulas; "?" no fim = opcional). Ex.: historias, solution-design?',
  produz: 'Artefato que o item cria, pela chave. No agente, é o artefato da fase. Ex.: pull-request',
  ferramentas: `Acessos durante o passo: ${Object.keys(TOOLS).join(', ')}`,
  comandos: 'Comandos que "executar-comando" pode rodar, separados por "|". Só estes, exatamente.',
  compilar: 'Comando de compilação que a PIPELINE roda depois de gravar os arquivos (com ao-concluir: aplicar-no-workspace), separados por "|": vale o primeiro que serve ao projeto (mvnw, pom.xml, gradlew, package.json…). Se falhar, o log volta ao modelo para corrigir, até 3 vezes; se continuar falhando, o passo falha com o log. Ex.: ./mvnw -q -B -DskipTests compile | mvn -q -B -DskipTests compile',
  'ao-concluir': `Ações quando o passo termina: ${Object.keys(ACTIONS).join(', ')}`,
  'pull-request': `Quando abrir o PR no repositório da aplicação: ${Object.keys(PR_WHEN).join(' ou ')}`,
  'por-aplicacao': 'sim: a fase roda uma vez por repositório listado na seção "Aplicações impactadas" de um artefato anterior, em paralelo; cada repositório é clonado se não estiver aberto e recebe a própria branch, build, pausa e PR',
  sinais: `Sinais que o item emite no fim do passo: ${Object.keys(SIGNALS).join(', ')}. Os critérios ficam na seção "## Quando sinalizar" do texto`,
  'falha-volta-para': 'Chave da fase para onde a demanda volta quando o item falha por causa do código (ex.: implementacao). Vazio: fica na própria fase',
  modelo: 'Família de modelo preferida (ex.: gpt-4.1, claude-sonnet-4) ou auto. Vazio ou auto: o modelo escolhido no chat (inclusive o Auto); fora do chat, o melhor disponível.',
};

const LAYOUT_H = /^##(?!#)\s+layout\b.*$/i;
const H2 = /^##(?!#)\s+/;
const H3 = /^###(?!#)\s+(.+?)\s*$/;
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);

/** Separa o cabeçalho do resto do texto. */
function splitHeader(text) {
  const t = String(text || '').replace(/\r\n/g, '\n');
  const m = /^\s*---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(t);
  return m ? { header: m[1], body: t.slice(m[0].length) } : { header: '', body: t };
}

/** Lê "## Layout do artefato": cada "### Título (obrigatória|opcional)" vira uma seção, com o texto abaixo como orientação. */
function parseLayout(body) {
  const lines = String(body || '').split('\n');
  const start = lines.findIndex((l) => LAYOUT_H.test(l));
  if (start < 0) return { sections: [], title: '' };
  const title = lines[start].replace(/^##\s+/, '').trim();
  const sections = [];
  let cur = null;
  let fence = null;
  for (const line of lines.slice(start + 1)) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null; }
    if (!fence && H2.test(line)) break;
    const h = !fence && H3.exec(line);
    if (h) {
      let t = h[1].replace(/`/g, '').trim();
      let required = true;
      const opt = /\s*\((obrigat[óo]ria|opcional)\)\s*$/i.exec(t);
      if (opt) { required = /obrig/i.test(opt[1]); t = t.slice(0, opt.index).trim(); }
      cur = { key: keyOf(t), title: t, required, guidance: [] };
      sections.push(cur);
      continue;
    }
    if (cur) cur.guidance.push(line);
  }
  return { title, sections: sections.map((s) => ({ ...s, guidance: s.guidance.join('\n').trim() })) };
}

/**
 * Lê a definição de um agente ou skill.
 * @returns {{consumes:{key,optional}[], produces:string|null, tools:string[], fns:string[], commands:string[],
 *            actions:string[], pr:string|null, model:string|null, layout:object[], body:string, warnings:string[], declared:boolean}}
 */
function parseManifest(text) {
  const { header, body } = splitHeader(text);
  const m = { consumes: [], produces: null, tools: [], fns: [], commands: [], compile: [], actions: [], pr: null, model: null, perApp: false, signals: [], failBack: null, layout: [], body: body.trim(), warnings: [], declared: !!header };
  for (const raw of header.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 0) { m.warnings.push(`Linha sem "chave: valor" no cabeçalho: "${line.slice(0, 60)}".`); continue; }
    const k = keyOf(line.slice(0, i));
    const v = line.slice(i + 1).trim();
    if (k === 'consome') m.consumes = list(v).map((x) => ({ key: keyOf(x), optional: /\?\s*$/.test(x) })).filter((x) => x.key);
    else if (k === 'produz') m.produces = keyOf(v) || null;
    else if (k === 'ferramentas') {
      for (const t of list(v).map(keyOf)) {
        if (!TOOLS[t]) { m.warnings.push(`Ferramenta desconhecida: "${t}". Use: ${Object.keys(TOOLS).join(', ')}.`); continue; }
        if (!m.tools.includes(t)) m.tools.push(t);
      }
    } else if (k === 'comandos') m.commands = v.split('|').map((x) => x.trim()).filter(Boolean).slice(0, 20);
    else if (k === 'compilar') m.compile = v.split('|').map((x) => x.trim()).filter(Boolean).slice(0, 10);
    else if (k === 'ao-concluir') {
      for (const a of list(v).map(keyOf)) {
        if (!ACTIONS[a]) { m.warnings.push(`Ação desconhecida em ao-concluir: "${a}". Use: ${Object.keys(ACTIONS).join(', ')}.`); continue; }
        if (!m.actions.includes(a)) m.actions.push(a);
      }
    } else if (k === 'pull-request') {
      const w = keyOf(v);
      if (PR_WHEN[w]) m.pr = w; else if (w && !/^(nao|nenhum|-)$/.test(w)) m.warnings.push(`pull-request: use ${Object.keys(PR_WHEN).join(' ou ')}.`);
    } else if (k === 'modelo') m.model = v || null;
    else if (k === 'sinais') {
      for (const a of list(v).map(keyOf)) {
        if (!SIGNALS[a]) { m.warnings.push(`Sinal desconhecido: "${a}". Use: ${Object.keys(SIGNALS).join(', ')}.`); continue; }
        if (!m.signals.includes(a)) m.signals.push(a);
      }
    } else if (k === 'falha-volta-para') m.failBack = keyOf(v) || null;
    else if (k === 'por-aplicacao') {
      if (/^(sim|s|true|yes)$/i.test(v)) m.perApp = true;
      else if (!/^(nao|não|n|false|no)$/i.test(v)) m.warnings.push('por-aplicacao: use sim ou não.');
    }
    else m.warnings.push(`Chave desconhecida no cabeçalho: "${k}". Chaves aceitas: ${Object.keys(KEYS).join(', ')}.`);
  }
  m.fns = [...new Set(m.tools.flatMap((t) => TOOLS[t].fns))];
  if (m.failBack && !m.signals.includes('falha')) m.warnings.push('"falha-volta-para" sem o sinal falha em "sinais:".');
  if (m.tools.includes('executar-comando') && !m.commands.length) m.warnings.push('executar-comando sem "comandos:": nenhum comando poderá rodar.');
  if (m.commands.length && !m.tools.includes('executar-comando')) m.warnings.push('"comandos:" sem a ferramenta executar-comando.');
  if (m.compile.length && !m.actions.includes('aplicar-no-workspace')) m.warnings.push('"compilar:" só roda depois de gravar os arquivos: inclua "ao-concluir: aplicar-no-workspace".');
  m.layout = parseLayout(body).sections;
  return m;
}

/** Texto enviado ao modelo: sem o cabeçalho (vira uma frase sobre os acessos). */
function promptBody(text) { return splitHeader(text).body.trim(); }

/** Cabeçalho a partir de uma estrutura (para gerar as definições de exemplo). */
function renderHeader(h) {
  const lines = [];
  if (h.consome && h.consome.length) lines.push(`consome: ${h.consome.join(', ')}`);
  if (h.produz) lines.push(`produz: ${h.produz}`);
  if (h.ferramentas && h.ferramentas.length) lines.push(`ferramentas: ${h.ferramentas.join(', ')}`);
  if (h.comandos && h.comandos.length) lines.push(`comandos: ${h.comandos.join(' | ')}`);
  if (h.compilar && h.compilar.length) lines.push(`compilar: ${h.compilar.join(' | ')}`);
  if (h['ao-concluir'] && h['ao-concluir'].length) lines.push(`ao-concluir: ${h['ao-concluir'].join(', ')}`);
  if (h['pull-request']) lines.push(`pull-request: ${h['pull-request']}`);
  if (h['por-aplicacao']) lines.push('por-aplicacao: sim');
  if (h.modelo) lines.push(`modelo: ${h.modelo}`);
  if (h.sinais && h.sinais.length) lines.push(`sinais: ${h.sinais.join(', ')}`);
  if (h['falha-volta-para']) lines.push(`falha-volta-para: ${h['falha-volta-para']}`);
  return lines.length ? `---\n${lines.join('\n')}\n---\n` : '';
}

function renderLayout(sections, title) {
  if (!sections || !sections.length) return '';
  return `## ${title || 'Layout do artefato'}\n\n${sections.map((s) => `### ${s.title} (${s.required ? 'obrigatória' : 'opcional'})\n${s.guidance || ''}`.trim()).join('\n\n')}`;
}

module.exports = { parseManifest, parseLayout, splitHeader, promptBody, renderHeader, renderLayout, TOOLS, ACTIONS, PR_WHEN, SIGNALS, KEYS, keyOf };
