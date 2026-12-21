'use strict';
// Leitura do repositório da aplicação pelos agentes (RN-105): três ferramentas somente leitura que o modelo
// chama durante a fase (listar, ler, buscar). Nada é escrito aqui. Sem vscode: só fs/path, para testar com Node.
const fs = require('fs');
const path = require('path');

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'target', 'build', 'dist', 'out', 'bin', 'obj', '.idea', '.vscode',
  '.gradle', '.mvn', '.next', '.nuxt', 'coverage', 'vendor', '__pycache__', '.venv', 'venv', '.terraform', '.aidlc']);
const BINARY_EXT = /\.(png|jpe?g|gif|bmp|ico|webp|svgz|pdf|zip|jar|war|ear|class|gz|tgz|7z|rar|exe|dll|so|dylib|bin|mp[34]|mov|avi|woff2?|ttf|otf|eot|psd|drawio|lock)$/i;
/** Arquivos que podem ter segredos: nunca vão para o modelo. */
const SECRET_FILE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|ed25519|ecdsa)(\.pub)?|credentials(\.json)?|\.npmrc|\.netrc|secrets?\.(ya?ml|json|properties))$/i;

const MAX_LIST = 400;
const MAX_READ = 60 * 1024;
const MAX_FILE = 1024 * 1024;
const MAX_HITS = 60;

class CodebaseError extends Error {}

function rel(root, abs) { return path.relative(root, abs).split(path.sep).join('/'); }

/** Caminho relativo seguro dentro da raiz (sem "..", sem .git, sem arquivos de segredo). */
function resolveInside(root, p) {
  const clean = String(p || '').trim().replace(/^\.?\/+/, '');
  if (!clean) return root;
  if (path.isAbsolute(clean) || clean.split(/[\\/]/).includes('..')) throw new CodebaseError(`caminho fora do repositório: ${p}`);
  const abs = path.resolve(root, clean);
  const r = rel(root, abs);
  if (r.startsWith('..')) throw new CodebaseError(`caminho fora do repositório: ${p}`);
  if (r.split('/').some((seg) => seg === '.git')) throw new CodebaseError('a pasta .git não pode ser lida');
  if (SECRET_FILE.test(r)) throw new CodebaseError(`arquivo protegido (pode conter segredos): ${r}`);
  return abs;
}

function walk(root, start, limit) {
  const out = [];
  let truncated = false;
  const stack = [start];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subdirs = [];
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { if (!IGNORED_DIRS.has(e.name)) subdirs.push(abs); continue; }
      const r = rel(root, abs);
      if (BINARY_EXT.test(e.name) || SECRET_FILE.test(r)) continue;
      if (out.length >= limit) { truncated = true; break; }
      out.push(r);
    }
    if (truncated) break;
    for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i]);
  }
  return { files: out, truncated };
}

/** Lista de arquivos (contexto inicial do prompt). */
function tree(root, limit) {
  const { files, truncated } = walk(root, root, limit || 250);
  return `${files.join('\n')}${truncated ? '\n… (lista cortada; use listar_arquivos com uma pasta)' : ''}`;
}

const globToRe = (g) => new RegExp(`^${String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*')}$`, 'i');

function listFiles(root, input) {
  const dir = resolveInside(root, input && input.pasta);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new CodebaseError(`pasta não encontrada: ${input.pasta}`);
  const pat = input && input.padrao ? globToRe(input.padrao) : null;
  const { files, truncated } = walk(root, dir, pat ? 5000 : MAX_LIST);
  const hit = pat ? files.filter((f) => pat.test(f) || pat.test(f.split('/').pop())).slice(0, MAX_LIST) : files;
  if (!hit.length) return 'Nenhum arquivo encontrado.';
  return `${hit.join('\n')}${truncated || hit.length >= MAX_LIST ? '\n… (lista cortada)' : ''}`;
}

function readFile(root, input) {
  const abs = resolveInside(root, input && input.caminho);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new CodebaseError(`arquivo não encontrado: ${input && input.caminho}`);
  if (BINARY_EXT.test(abs)) throw new CodebaseError('arquivo binário');
  const size = fs.statSync(abs).size;
  if (size > MAX_FILE) throw new CodebaseError(`arquivo grande demais (${Math.round(size / 1024)} KB)`);
  const lines = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const a = Math.max(1, Number(input.linha_inicial) || 1);
  const b = Math.min(lines.length, Number(input.linha_final) || lines.length);
  let body = lines.slice(a - 1, b).join('\n');
  let cut = '';
  if (body.length > MAX_READ) { body = body.slice(0, MAX_READ); cut = `\n… (cortado em ${MAX_READ / 1024} KB; leia por intervalo de linhas)`; }
  return `Arquivo ${rel(root, abs)} (linhas ${a}-${b} de ${lines.length}):\n${body}${cut}`;
}

function search(root, input) {
  const q = String((input && input.texto) || '');
  if (q.length < 2) throw new CodebaseError('informe ao menos 2 caracteres para buscar');
  let re;
  try { re = input.regex ? new RegExp(q, 'i') : new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); } catch (e) { throw new CodebaseError(`expressão inválida: ${e.message}`); }
  const dir = resolveInside(root, input && input.pasta);
  const { files } = walk(root, dir, 5000);
  const hits = [];
  for (const f of files) {
    let text;
    try { const abs = path.join(root, f); if (fs.statSync(abs).size > MAX_FILE) continue; text = fs.readFileSync(abs, 'utf8'); } catch (e) { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) { hits.push(`${f}:${i + 1}: ${lines[i].trim().slice(0, 200)}`); if (hits.length >= MAX_HITS) break; }
    }
    if (hits.length >= MAX_HITS) break;
  }
  return hits.length ? `${hits.join('\n')}${hits.length >= MAX_HITS ? '\n… (mais resultados; refine a busca)' : ''}` : 'Nenhuma ocorrência.';
}

/** Definições das ferramentas, no formato de vscode.lm (LanguageModelChatTool). */
const TOOL_DEFS = [
  { name: 'listar_arquivos', description: 'Lista os arquivos do repositório da aplicação (caminhos relativos). Ignora .git, dependências, saídas de build e arquivos de segredo.',
    inputSchema: { type: 'object', properties: {
      pasta: { type: 'string', description: 'Pasta relativa à raiz (opcional; padrão: raiz).' },
      padrao: { type: 'string', description: 'Filtro glob opcional, ex.: "**/*Controller.java" ou "*.yml".' } } } },
  { name: 'ler_arquivo', description: 'Lê um arquivo de texto do repositório da aplicação. Para arquivos longos, leia por intervalo de linhas.',
    inputSchema: { type: 'object', required: ['caminho'], properties: {
      caminho: { type: 'string', description: 'Caminho relativo à raiz, ex.: src/main/java/App.java' },
      linha_inicial: { type: 'number' }, linha_final: { type: 'number' } } } },
  { name: 'buscar_no_codigo', description: 'Busca um texto (ou expressão regular) nos arquivos do repositório. Devolve "arquivo:linha: trecho".',
    inputSchema: { type: 'object', required: ['texto'], properties: {
      texto: { type: 'string' }, regex: { type: 'boolean', description: 'true para tratar o texto como expressão regular.' },
      pasta: { type: 'string', description: 'Limita a busca a uma pasta (opcional).' } } } },
];

const COMMAND_OUT_MAX = 20000;

/**
 * Ferramentas ligadas a uma raiz: { defs, invoke(name, input) → string | Promise<string>, calls, commands }.
 * opts.fns limita às funções que o agente/skill declarou; opts.commands + opts.runCommand(cmd) habilitam
 * executar_comando (só os comandos da lista, exatamente). Erros viram texto para o modelo.
 */
function toolsFor(root, opts) {
  const o = opts || {};
  const impl = { listar_arquivos: listFiles, ler_arquivo: readFile, buscar_no_codigo: search };
  const allowed = new Set(Array.isArray(o.fns) ? o.fns : ['listar_arquivos', 'ler_arquivo', 'buscar_no_codigo']);
  const cmds = Array.isArray(o.commands) ? o.commands : [];
  const defs = TOOL_DEFS.filter((d) => allowed.has(d.name));
  if (allowed.has('executar_comando') && cmds.length && o.runCommand) {
    defs.push({ name: 'executar_comando', description: `Executa um comando na raiz do repositório da aplicação e devolve a saída (código de saída e o final do log). Só são aceitos, exatamente: ${cmds.join(' | ')}. A pessoa confirma antes de rodar.`,
      inputSchema: { type: 'object', required: ['comando'], properties: { comando: { type: 'string', enum: cmds, description: 'Um dos comandos permitidos, exatamente.' } } } });
  }
  // Modo agente (incremento 7): com opts.edits = { exists, confirm }, as ferramentas de edição entram e as
  // mudanças ficam pendentes (ver edits.js); ler_arquivo passa a ver o que o agente já escreveu no passo.
  const editMod = o.edits ? require('./edits') : null;
  const edits = editMod && editMod.EDIT_FNS.some((n) => allowed.has(n))
    ? editMod.createEditStage({ root, exists: o.edits.exists, confirm: o.edits.confirm }) : null;
  if (edits) for (const d of edits.defs) if (allowed.has(d.name)) defs.push(d);
  // Modo agente (incremento 8): comando livre, digitado pelo modelo. A pessoa autoriza cada comando diferente.
  // Antes de rodar, o.beforeFreeCommand() grava as mudanças pendentes (o comando vê o código atual).
  const free = allowed.has(FREE_COMMAND) && typeof o.runFreeCommand === 'function';
  if (free) defs.push(FREE_COMMAND_DEF);
  const calls = [];
  const commands = [];
  const freeCommands = []; // não decidem a falha do passo: o agente pode rodar testes que falham enquanto corrige
  async function runFree(input) {
    const cmd = String((input && input.comando) || '').trim();
    const bad = badFreeCommand(cmd);
    if (bad) return `Erro: ${bad}.`;
    const t0 = Date.now();
    try {
      if (o.beforeFreeCommand) await o.beforeFreeCommand();
      const res = (await o.runFreeCommand(cmd)) || {};
      freeCommands.push({ command: cmd, code: res.code === undefined ? null : res.code, ms: Date.now() - t0, refused: !!res.refused, timedOut: !!res.timedOut, free: true, tail: String(res.output || '').slice(-3000) });
      if (res.refused) return `A pessoa não autorizou rodar "${cmd}". Continue sem o resultado e registre isso.`;
      const out = String(res.output || '');
      return `$ ${cmd}\ncódigo de saída: ${res.code}${res.timedOut ? ' (tempo esgotado)' : ''}\n${out.length > COMMAND_OUT_MAX ? `… (início omitido)\n${out.slice(-COMMAND_OUT_MAX)}` : out}`;
    } catch (e) {
      if (e && e.message === 'cancelada') throw e;
      freeCommands.push({ command: cmd, code: 1, ms: Date.now() - t0, free: true, tail: String((e && e.message) || '').slice(0, 3000) });
      return `Erro ao executar "${cmd}": ${e && e.message}`;
    }
  }
  return {
    root, defs, calls, commands, freeCommands, edits,
    invoke(name, input) {
      calls.push({ name, input: JSON.stringify(input || {}).slice(0, 200) });
      if (!defs.some((d) => d.name === name)) return `Ferramenta não disponível neste passo: ${name}.`;
      if (edits && edits.has(name)) return edits.invoke(name, input);
      if (name === FREE_COMMAND) return runFree(input);
      if (edits && name === 'ler_arquivo') {
        const staged = edits.read(input && input.caminho);
        const shown = String((input && input.caminho) || '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
        if (staged === null) return `Arquivo ${shown} foi removido neste passo (mudança pendente).`;
        if (typeof staged === 'string') return `Arquivo ${shown} (versão pendente deste passo, ainda não gravada):\n${staged.length > MAX_READ ? `${staged.slice(0, MAX_READ)}\n… (cortado)` : staged}`;
      }
      if (name === 'executar_comando') {
        const cmd = String((input && input.comando) || '').trim();
        if (!cmds.includes(cmd)) return `Comando não permitido: "${cmd}". Permitidos: ${cmds.join(' | ')}.`;
        const t0 = Date.now();
        return Promise.resolve(o.runCommand(cmd)).then((r) => {
          const res = r || {};
          const tail = String(res.output || '').slice(-3000);
          commands.push({ command: cmd, code: res.code === undefined ? null : res.code, ms: Date.now() - t0, refused: !!res.refused, timedOut: !!res.timedOut, tail });
          if (res.refused) return `A pessoa não autorizou rodar "${cmd}". Continue sem o resultado e registre isso.`;
          const out = String(res.output || '');
          return `$ ${cmd}\ncódigo de saída: ${res.code}${res.timedOut ? ' (tempo esgotado)' : ''}\n${out.length > COMMAND_OUT_MAX ? `… (início omitido)\n${out.slice(-COMMAND_OUT_MAX)}` : out}`;
        }, (e) => { commands.push({ command: cmd, code: 1, ms: Date.now() - t0, tail: String(e.message || '').slice(0, 3000) }); return `Erro ao executar "${cmd}": ${e.message}`; });
      }
      const fn = impl[name];
      if (!fn) return `Ferramenta desconhecida: ${name}.`;
      try { return fn(root, input || {}); } catch (e) { return `Erro: ${e.message}`; }
    },
  };
}

const FREE_COMMAND = 'executar_comando_livre';
const FREE_COMMAND_MAX = 2000;
const FREE_COMMAND_DEF = { name: FREE_COMMAND, description: 'Modo agente: executa um comando de shell na raiz do repositório da aplicação (ex.: rodar os testes, um linter, git status) e devolve o código de saída e o final da saída. A pessoa autoriza cada comando diferente. Antes de rodar, as mudanças pendentes do passo são gravadas na branch aidlc/…, para o comando ver o código atual. Não use para editar arquivos (use as ferramentas de edição) nem para rede, push ou instalação de pacotes.',
  inputSchema: { type: 'object', required: ['comando'], properties: { comando: { type: 'string', description: `Comando de shell, uma linha, até ${FREE_COMMAND_MAX} caracteres.` } } } };

/** Comando livre aceitável: uma linha, sem caractere de controle, tamanho limitado. Devolve o motivo ou ''. */
function badFreeCommand(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim()) return 'informe o comando';
  if (cmd.length > FREE_COMMAND_MAX) return `comando longo demais (máximo ${FREE_COMMAND_MAX} caracteres)`;
  if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(cmd)) return 'o comando precisa ser uma linha só, sem caracteres de controle';
  return '';
}

/** Estado atual dos arquivos citados por uma mudança proposta: existe? conteúdo? (para validar e para o diff). */
function currentOf(root, relPath) {
  try {
    const abs = resolveInside(root, relPath);
    if (!fs.existsSync(abs)) return { exists: false, content: '' };
    if (!fs.statSync(abs).isFile()) return { exists: true, dir: true, content: '' };
    return { exists: true, content: fs.statSync(abs).size > MAX_FILE ? '' : fs.readFileSync(abs, 'utf8') };
  } catch (e) { return { exists: false, content: '', error: e.message }; }
}

/**
 * architecture.md da aplicação (raiz ou docs/), lido ANTES de a pipe mapear o código: quando existe, vira o
 * contexto da aplicação e os agentes não varrem o repositório. Devolve { path, content, truncated } ou null.
 */
const ARCH_CANDIDATES = ['architecture.md', 'ARCHITECTURE.md', 'Architecture.md', 'docs/architecture.md', 'docs/ARCHITECTURE.md'];
const ARCH_MAX = 60000;
function architectureDoc(root) {
  if (!root) return null;
  for (const p of ARCH_CANDIDATES) {
    try {
      const abs = resolveInside(root, p);
      const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      const text = fs.readFileSync(abs, 'utf8');
      if (!text.trim()) continue;
      return { path: p, content: text.slice(0, ARCH_MAX), truncated: text.length > ARCH_MAX };
    } catch (e) { /* não existe */ }
  }
  return null;
}

module.exports = { FREE_COMMAND, FREE_COMMAND_MAX, badFreeCommand, architectureDoc, ARCH_CANDIDATES, toolsFor, tree, listFiles, readFile, search, resolveInside, currentOf, TOOL_DEFS, SECRET_FILE, CodebaseError };
