'use strict';
// Repositório Git de artefatos: validação, estrutura padrão .aidlc/, leitura/gravação do estado
// compartilhado e operações git (commit, push, pull). Usa o git instalado e as credenciais que o
// usuário já configurou; a extensão nunca pede nem guarda senha ou token.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { flatten } = require('../core/workflow');

const DIR = '.aidlc';
const SAFE_SEG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

// Git em segundo plano nunca pode esperar por senha num prompt invisível: sem terminal (HTTPS) e SSH em modo batch.
// Quem autentica é a credencial já salva na máquina (Keychain, gerenciador de credenciais, agente SSH).
// No Windows, caminhos com mais de 260 caracteres quebram o git sem core.longpaths: liga para todo comando da extensão.
function gitEnv(platform) {
  const env = Object.assign({}, process.env, { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' });
  if (!env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  if ((platform || process.platform) === 'win32') {
    const n = Number(env.GIT_CONFIG_COUNT) || 0;
    env[`GIT_CONFIG_KEY_${n}`] = 'core.longpaths';
    env[`GIT_CONFIG_VALUE_${n}`] = 'true';
    env.GIT_CONFIG_COUNT = String(n + 1);
  }
  return env;
}

/**
 * Pastas onde fica o clone gerenciado, da preferida para a antiga. No Windows, a pasta da extensão
 * (AppData\Roaming\Code\User\globalStorage\aidlc-local.aidlc-workbench-figma\repos\<owner__repo-hash>\<repo>)
 * já passa de 150 caracteres antes dos arquivos do repositório; por isso o clone vai para %LOCALAPPDATA%\aidlc\r\<hash>.
 */
function managedParents(repo, o) {
  const url = cloneUrlOf(repo);
  const hash = require('crypto').createHash('sha1').update(url || String(repo || '')).digest('hex').slice(0, 8);
  const legacy = path.join(o.storageDir, 'repos', cloneKey(repo));
  if ((o.platform || process.platform) !== 'win32') return [legacy];
  const P = path.win32;
  const base = (o.env || process.env).LOCALAPPDATA || P.join(o.homedir || require('os').homedir(), 'AppData', 'Local');
  return [P.join(base, 'aidlc', 'r', hash), legacy];
}

/** Clone de uma aplicação da demanda (0.8.0): %LOCALAPPDATA%\aidlc\a\<hash> no Windows; pasta da extensão nos outros. */
function appCloneParent(repo, o) {
  const url = cloneUrlOf(repo);
  const hash = require('crypto').createHash('sha1').update(url || String(repo || '')).digest('hex').slice(0, 8);
  if ((o.platform || process.platform) !== 'win32') return path.join(o.storageDir, 'apps', hash);
  const P = path.win32;
  return P.join((o.env || process.env).LOCALAPPDATA || P.join(o.homedir || require('os').homedir(), 'AppData', 'Local'), 'aidlc', 'a', hash);
}

/** Pasta das worktrees temporárias do PR: curta no Windows, pelo mesmo motivo. */
function worktreeBase(o) {
  if ((o.platform || process.platform) !== 'win32') return path.join(o.storageDir, 'worktrees');
  const P = path.win32;
  return P.join((o.env || process.env).LOCALAPPDATA || P.join(o.homedir || require('os').homedir(), 'AppData', 'Local'), 'aidlc', 'w');
}

function git(cwd, args, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    execFile('git', args, {
      cwd, timeout: o.timeout || 20000, maxBuffer: 16 * 1024 * 1024,
      env: Object.assign(gitEnv(), o.env || {}),
    }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), timedOut: !!(err && err.killed) });
    });
  });
}

/** owner/repo a partir da URL do remoto (https, ssh ou caminho local). */
function slugOf(url) {
  const m = /([^/:\\]+)[/\\]([^/\\]+?)(?:\.git)?[/\\]?$/.exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : '';
}
function cloneUrlOf(repo) {
  const r = String(repo || '').trim();
  if (!r) return '';
  if (/^(https?:\/\/|git@|ssh:\/\/|file:\/\/|\/|[A-Za-z]:[\\/]|\\\\)/.test(r)) return r;
  return `https://github.com/${r.replace(/\.git$/, '')}.git`;
}

const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

/** Pasta de cada tipo de item no repositório (0.10.0: a definição sai do catalog.json). */
const DEF_DIRS = { agents: 'agentes', skills: 'skills' };
const DEF_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const defText = (t) => String(t || '').replace(/\r\n/g, '\n').replace(/\s+$/, '');

/** catalog.json sem as definições (elas vão para arquivos .md próprios). */
function catalogForRepo(catalog) {
  const c = JSON.parse(JSON.stringify(catalog || {}));
  for (const kind of Object.keys(DEF_DIRS)) for (const it of c[kind] || []) delete it.instructions;
  return c;
}

const README = `# AI-DLC · estrutura do repositório

Gerenciada pela extensão AI-DLC Workbench. Cada alteração vira um commit.

- \`squad.json\`: squad, papéis e membros
- \`catalog.json\`: metadados dos agentes e skills (nome, resumo, versão, tags) e os tipos de artefato
- \`agentes/<chave>.md\` e \`skills/<chave>.md\`: a definição de cada agente e skill (cabeçalho, instruções e layout do artefato). É daqui que a extensão lê o que cada item faz: edite, faça commit e push. Um arquivo novo aqui vira um item do catálogo
- \`workflows/<chave>/v<N>.json\`: versões publicadas (imutáveis)
- \`demands/<ID>/demand.json\`: demanda e versão de workflow fixada
- \`demands/<ID>/phases/<fase>.json\`: estado de cada fase, histórico de artefatos e decisões
- \`demands/<ID>/artefatos/*.md\`: última versão de cada artefato (edite com trava pela extensão ou pelo chat @aidlc)
- \`demands/<ID>/conversas/<fase>.md\`: conversa de discovery com o PO
- \`locks/<ID>/<fase>.json\`: travas de edição (expiram em 2 h)
`;

function squadShared(ws) {
  const { currentMemberId, setupStep, setupCompletedAt, ...shared } = ws; // eslint-disable-line no-unused-vars
  return shared;
}

function instForRepo(inst) {
  const c = JSON.parse(JSON.stringify(inst));
  if (c.status === 'running') { c.status = 'ready'; delete c.run; } // execução em andamento é local
  return c;
}

function transcriptMd(demand, def, conv) {
  const lines = [`# Conversa de ${def.name} · ${demand.key}`, '', `Status: ${conv.status === 'complete' ? 'concluída' : 'em andamento'}`, ''];
  for (const m of conv.messages) lines.push(m.role === 'po' ? `**PO (${m.by}):** ${m.text}` : `**Agente:** ${m.text}`, '');
  return lines.join('\n');
}

/** Estado → arquivos (caminho relativo → conteúdo). */
function serialize(state) {
  const files = new Map();
  const put = (segs, content) => { if (segs.every((x) => SAFE_SEG.test(x))) files.set([DIR, ...segs].join('/'), content); };
  put(['README.md'], README);
  put(['squad.json'], json(squadShared(state.workspace)));
  put(['catalog.json'], json(catalogForRepo(state.catalog)));
  for (const [kind, dir] of Object.entries(DEF_DIRS)) {
    for (const it of state.catalog[kind] || []) {
      const t = defText(it.instructions);
      if (t && DEF_KEY.test(it.key || '')) put([dir, `${it.key}.md`], `${t}\n`);
    }
  }
  for (const wf of state.workflows) {
    if (!wf.versions.length) continue; // workflow nunca publicado é só rascunho local
    put(['workflows', wf.key, 'workflow.json'], json({ id: wf.id, key: wf.key, name: wf.name, description: wf.description, archived: wf.archived }));
    for (const v of wf.versions) put(['workflows', wf.key, `v${v.number}.json`], json(v));
  }
  for (const d of state.demands) {
    const wf = state.workflows.find((w) => w.id === d.workflow.id);
    const v = wf && wf.versions.find((x) => x.number === d.workflow.version);
    if (!v) continue;
    put(['demands', d.key, 'demand.json'], json({ id: d.id, key: d.key, title: d.title, createdAt: d.createdAt, workflow: d.workflow }));
    for (const f of flatten(v.stages)) {
      const inst = d.phases.find((i) => i.phaseId === f.def.id);
      if (!inst) continue;
      put(['demands', d.key, 'phases', `${f.def.key}.json`], json(instForRepo(inst)));
      const last = inst.artifacts[inst.artifacts.length - 1];
      if (last) put(['demands', d.key, 'artefatos', last.fileName], last.content);
      if (inst.conversation && inst.conversation.messages.length) put(['demands', d.key, 'conversas', `${f.def.key}.md`], transcriptMd(d, f.def, inst.conversation));
    }
  }
  for (const l of state.locks || []) put(['locks', l.demandKey, `${l.phaseKey}.json`], json(l));
  return files;
}

/**
 * Definições dos agentes e skills a partir de .aidlc/agentes|skills/*.md (a fonte, 0.10.0). Item do catálogo sem
 * arquivo fica sem definição; arquivo sem item vira um item local. Repositórios anteriores (sem o formato no
 * catálogo) mantêm o que estava no catalog.json até a migração única gravar os arquivos.
 */
function readDefinitions(base, catalog) {
  const migrated = catalog.definitions === 'arquivos-v1';
  for (const [kind, dir] of Object.entries(DEF_DIRS)) {
    if (!Array.isArray(catalog[kind])) catalog[kind] = [];
    const files = new Map();
    for (const f of listFiles(path.join(base, dir), '.md')) {
      const key = f.slice(0, -3);
      if (!DEF_KEY.test(key)) continue;
      try { files.set(key, defText(fs.readFileSync(path.join(base, dir, f), 'utf8'))); } catch (e) { /* ilegível */ }
    }
    for (const it of catalog[kind]) {
      if (files.has(it.key)) it.instructions = files.get(it.key);
      else if (migrated) it.instructions = '';
    }
    for (const [key, text] of files) {
      if (catalog[kind].some((it) => it.key === key)) continue;
      const name = key.split('-').map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
      const base0 = { id: `${kind === 'agents' ? 'ag' : 'sk'}-${key}`, key, name, description: '', version: '0.1.0', origin: 'local', status: 'active', instructions: text };
      catalog[kind].push(kind === 'agents'
        ? Object.assign(base0, { suggestedRoleKeys: [], compatibleSkillTags: [] })
        : Object.assign(base0, { tags: [], inputs: [], outputs: [] }));
    }
  }
  return catalog;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}
function listDirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch (e) { return []; }
}
function listFiles(dir, ext) {
  try { return fs.readdirSync(dir).filter((f) => f.endsWith(ext)); } catch (e) { return []; }
}

/** Nome de pasta estável para o clone gerenciado de um repositório (slug + hash curto da URL). */
function cloneKey(repo) {
  const url = cloneUrlOf(repo);
  const slug = (slugOf(url) || 'repo').replace(/[^A-Za-z0-9._-]+/g, '__').slice(0, 60);
  return `${slug}-${require('crypto').createHash('sha1').update(url).digest('hex').slice(0, 8)}`;
}

/** Clona url em dir (não interativo). Em falha, remove o que sobrou. */
async function cloneInto(url, dir, branch) {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const long = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];
  const keep = process.platform === 'win32' ? ['--config', 'core.longpaths=true'] : [];
  const r = await git(path.dirname(dir), [...long, 'clone', '--quiet', ...keep, url, dir], { timeout: 180000 });
  if (r.code !== 0) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ok */ }
    const last = r.stderr.trim().split('\n').filter(Boolean).pop() || 'falha ao clonar';
    return { ok: false, error: r.timedOut ? 'Tempo esgotado ao clonar.' : last };
  }
  await checkoutBranch(dir, branch);
  return { ok: true, dir };
}

/** Usa a branch da squad no clone (rastreando a do remoto quando existe). */
async function checkoutBranch(dir, branch, g = git) {
  if (!branch) return;
  const cur = await g(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 5000 });
  if (cur.code === 0 && cur.stdout.trim() === branch) return;
  const remote = await g(dir, ['rev-parse', '--verify', '--quiet', `origin/${branch}`], { timeout: 5000 });
  if (remote.code === 0) await g(dir, ['checkout', '-q', '-B', branch, '--track', `origin/${branch}`]);
  else await g(dir, ['checkout', '-q', '-B', branch]);
}

class Repo {
  /** @param {string} root  @param {{managed?: boolean}} [o]  managed = clone que só a extensão usa */
  constructor(root, o) {
    this.root = root;
    this.managed = !!(o && o.managed);
    this.hasRemote = false;
    this.branch = null;
  }

  abs(rel) { return path.join(this.root, ...rel.split('/')); }
  hasStructure() { return fs.existsSync(this.abs(`${DIR}/squad.json`)); }
  run(args, opts) { return git(this.root, args, opts); }

  /** RN-81: valida pasta, git, remoto, branch e estrutura. */
  async check(expectedRepo, expectedBranch) {
    const checks = [];
    const add = (key, label, status, detail) => checks.push({ key, label, status, detail: detail || '' });
    const res = { checks, hasStructure: false, isRepo: false, hasRemote: false, remoteUrl: '', branch: '' };
    if (!this.root || !fs.existsSync(this.root)) {
      add('folder', this.managed ? 'Clone do repositório da squad' : 'Pasta do repositório aberta no VS Code', 'error',
        this.managed ? 'A extensão ainda não clonou o repositório da squad.' : 'Abra a pasta do clone do repositório da squad (Arquivo → Abrir Pasta).');
      res.ok = false; return res;
    }
    add('folder', this.managed ? 'Clone da extensão (independe da pasta aberta)' : 'Pasta aberta no VS Code', 'ok', this.managed ? this.root : path.basename(this.root));
    const ver = await git(this.root, ['--version'], { timeout: 5000 });
    if (ver.code !== 0) { add('git', 'Git instalado', 'error', 'Instale o Git e reabra o VS Code.'); res.ok = false; return res; }
    const inside = await this.run(['rev-parse', '--show-toplevel'], { timeout: 5000 });
    if (inside.code !== 0) {
      add('repo', 'A pasta é um repositório Git', 'error', this.managed ? 'O clone da extensão está danificado. Use "Clonar de novo".' : 'Clone o repositório da squad nesta pasta ou use "Inicializar Git aqui" para testar localmente.');
      res.ok = false; return res;
    }
    res.isRepo = true;
    const top = path.resolve(inside.stdout.trim());
    if (top !== path.resolve(fs.realpathSync(this.root)) && top !== path.resolve(this.root)) add('repo', 'Repositório Git', 'warn', `A pasta está dentro de outro repositório (${top}). A estrutura será criada em ${this.root}.`);
    else add('repo', 'A pasta é um repositório Git', 'ok');
    const email = await this.run(['config', 'user.email'], { timeout: 5000 });
    if (!email.stdout.trim()) add('identity', 'Identidade do Git (user.name / user.email)', 'error', 'Configure com git config user.name e user.email para poder fazer commits.');
    else add('identity', 'Identidade do Git', 'ok', email.stdout.trim());
    const br = await this.run(['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 5000 });
    res.branch = br.code === 0 ? br.stdout.trim() : (await this.run(['symbolic-ref', '--short', 'HEAD'])).stdout.trim();
    this.branch = res.branch;
    if (expectedBranch && res.branch && res.branch !== expectedBranch) add('branch', 'Branch configurada na squad', 'warn', `A branch atual é ${res.branch}; a squad usa ${expectedBranch}. A extensão usa a branch atual.`);
    const remote = await this.run(['remote', 'get-url', 'origin'], { timeout: 5000 });
    if (remote.code !== 0) {
      add('remote', 'Remoto origin', 'warn', 'Sem remoto: tudo fica só nesta máquina e não há sincronização com a equipe.');
    } else {
      res.remoteUrl = remote.stdout.trim();
      res.remoteSlug = slugOf(res.remoteUrl);
      const where = this.managed ? 'O clone da extensão' : 'Pasta aberta';
      if (expectedRepo && !sameRepo(res.remoteUrl, expectedRepo)) {
        res.mismatch = true;
        add('match', `${where} é o repositório da squad (${expectedRepo})`, 'error', this.managed
          ? `O clone aponta para ${res.remoteUrl}. Use "Clonar de novo".`
          : `A pasta aberta aponta para ${res.remoteUrl}. Clone ${expectedRepo} ou use a pasta aberta e atualize o cadastro da squad.`);
      } else if (expectedRepo) add('match', `${where} é o repositório da squad (${expectedRepo})`, 'ok');
      const ls = await this.run(['ls-remote', '--heads', 'origin'], { timeout: 20000 });
      if (ls.code !== 0) {
        add('remote', 'Repositório remoto existe e está acessível', 'error', ls.timedOut ? 'Tempo esgotado ao acessar o remoto.' : (ls.stderr.trim().split('\n').pop() || 'Falha ao acessar o remoto (verifique acesso e credenciais do Git).'));
      } else {
        res.hasRemote = true;
        add('remote', 'Repositório remoto existe e está acessível', 'ok', res.remoteUrl);
        if (res.branch && !ls.stdout.includes(`refs/heads/${res.branch}`)) add('remoteBranch', `Branch ${res.branch} no remoto`, 'warn', 'Ainda não existe no remoto; será criada no primeiro push.');
      }
    }
    this.hasRemote = res.hasRemote;
    if (res.hasRemote) await this.run(['fetch', '--quiet', 'origin'], { timeout: 20000 });
    res.hasStructure = this.hasStructure() || await this.remoteHasStructure(res.branch);
    add('structure', 'Estrutura padrão .aidlc/', res.hasStructure ? 'ok' : 'warn', res.hasStructure ? 'Encontrada: será reutilizada.' : 'Não existe: será criada (commit + push).');
    res.ok = !checks.some((c) => c.status === 'error');
    return res;
  }

  async remoteHasStructure(branch) {
    if (!this.hasRemote || !branch) return false;
    const r = await this.run(['cat-file', '-e', `origin/${branch}:${DIR}/squad.json`], { timeout: 5000 });
    return r.code === 0;
  }

  async init() {
    const r = await this.run(['init', '-b', 'main']);
    if (r.code !== 0) await this.run(['init']);
    return true;
  }

  /** Arquivos → estado compartilhado (squad, catálogo, workflows publicados, demandas, travas). */
  read() {
    const base = this.abs(DIR);
    const squad = readJson(path.join(base, 'squad.json'));
    if (!squad) return null;
    const catalog = readJson(path.join(base, 'catalog.json')) || { agents: [], skills: [] };
    readDefinitions(base, catalog);
    const workflows = [];
    for (const key of listDirs(path.join(base, 'workflows'))) {
      const meta = readJson(path.join(base, 'workflows', key, 'workflow.json'));
      if (!meta) continue;
      const versions = listFiles(path.join(base, 'workflows', key), '.json').filter((f) => /^v\d+\.json$/.test(f))
        .map((f) => readJson(path.join(base, 'workflows', key, f))).filter(Boolean).sort((a, b) => a.number - b.number);
      workflows.push(Object.assign({}, meta, { versions, draft: null, archived: !!meta.archived }));
    }
    const demands = [];
    for (const key of listDirs(path.join(base, 'demands'))) {
      const d = readJson(path.join(base, 'demands', key, 'demand.json'));
      if (!d) continue;
      const wf = workflows.find((w) => w.id === d.workflow.id);
      const v = wf && wf.versions.find((x) => x.number === d.workflow.version);
      if (!v) continue;
      const byId = new Map(listFiles(path.join(base, 'demands', key, 'phases'), '.json')
        .map((f) => readJson(path.join(base, 'demands', key, 'phases', f))).filter(Boolean).map((p) => [p.phaseId, p]));
      d.phases = flatten(v.stages).map((f) => byId.get(f.def.id) || { phaseId: f.def.id, status: 'locked', artifacts: [] });
      d.currentStageId = null;
      d.status = 'active';
      demands.push(d);
    }
    demands.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const locks = [];
    for (const key of listDirs(path.join(base, 'locks'))) {
      for (const f of listFiles(path.join(base, 'locks', key), '.json')) { const l = readJson(path.join(base, 'locks', key, f)); if (l) locks.push(l); }
    }
    return { squad, catalog, workflows, demands, locks };
  }

  /** Grava só o que mudou entre dois retratos do estado; remove arquivos que deixaram de existir. */
  write(prevFiles, nextFiles) {
    const changed = [];
    for (const [rel, content] of nextFiles) {
      if (prevFiles && prevFiles.get(rel) === content && fs.existsSync(this.abs(rel))) continue;
      fs.mkdirSync(path.dirname(this.abs(rel)), { recursive: true });
      fs.writeFileSync(this.abs(rel), content, 'utf8');
      changed.push(rel);
    }
    if (prevFiles) {
      for (const rel of prevFiles.keys()) {
        if (nextFiles.has(rel)) continue;
        try { fs.unlinkSync(this.abs(rel)); changed.push(rel); } catch (e) { /* já removido */ }
      }
    }
    return changed;
  }

  /** Commit atual do clone (para notar gravações de outra janela do VS Code no mesmo clone). */
  async head() {
    const r = await this.run(['rev-parse', '--verify', '--quiet', 'HEAD'], { timeout: 5000 });
    return r.code === 0 ? r.stdout.trim() : null;
  }

  async commit(message) {
    await this.run(['add', '-A', '--', DIR]);
    const diff = await this.run(['diff', '--cached', '--quiet', '--', DIR]);
    if (diff.code === 0) return false;
    const r = await this.run(['commit', '-q', '-m', message.slice(0, 200), '--', DIR]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || 'Falha no commit.');
    return true;
  }

  async push() {
    if (!this.hasRemote) return { ok: true, skipped: true };
    const r = await this.run(['push', '-q', '-u', 'origin', 'HEAD'], { timeout: 30000 });
    return { ok: r.code === 0, rejected: /rejected|non-fast-forward|fetch first/i.test(r.stderr), error: r.stderr.trim() };
  }

  async aheadBehind() {
    const r = await this.run(['rev-list', '--left-right', '--count', 'HEAD...@{u}'], { timeout: 5000 });
    if (r.code !== 0) return { ahead: 0, behind: 0, noUpstream: true };
    const [ahead, behind] = r.stdout.trim().split(/\s+/).map((n) => parseInt(n, 10) || 0);
    return { ahead, behind };
  }

  async fetch() {
    if (!this.hasRemote) return { ok: true };
    const r = await this.run(['fetch', '--quiet', 'origin'], { timeout: 20000 });
    return { ok: r.code === 0, error: r.stderr.trim() };
  }

  /** Traz o remoto para a branch local. Em conflito, desfaz o rebase e devolve conflict=true. */
  async pull() {
    if (!this.hasRemote) return { ok: true };
    const branch = this.branch || (await this.run(['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
    const exists = await this.run(['rev-parse', '--verify', '--quiet', `origin/${branch}`]);
    if (exists.code !== 0) return { ok: true, empty: true };
    const r = await this.run(['pull', '-q', '--rebase', '--autostash', 'origin', branch], { timeout: 30000 });
    if (r.code === 0) {
      await this.run(['branch', '--set-upstream-to', `origin/${branch}`], { timeout: 5000 });
      return { ok: true };
    }
    await this.run(['rebase', '--abort']);
    return { ok: false, conflict: true, error: r.stderr.trim() };
  }

  /** Desfaz o último commit da extensão e descarta as mudanças de estado (conflito de escrita). */
  async discardLastCommit(paths) {
    await this.run(['reset', '-q', '--soft', 'HEAD~1']);
    if (paths && paths.length) {
      await this.run(['reset', '-q', '--', ...paths]);
      for (const p of paths) {
        const inHead = await this.run(['cat-file', '-e', `HEAD:${p}`]);
        if (inHead.code === 0) await this.run(['checkout', '-q', 'HEAD', '--', p]);
        else { try { fs.unlinkSync(this.abs(p)); } catch (e) { /* ok */ } }
      }
    }
  }

  /** Clone em estado que a extensão não sabe continuar (rebase/merge pela metade, .git ausente). */
  async health() {
    const g = await this.run(['rev-parse', '--git-dir'], { timeout: 5000 });
    if (g.code !== 0) return { ok: false, reason: 'o clone não é mais um repositório Git' };
    const gd = path.resolve(this.root, g.stdout.trim());
    for (const [f, why] of [['rebase-merge', 'rebase interrompido'], ['rebase-apply', 'rebase interrompido'], ['MERGE_HEAD', 'merge interrompido']]) {
      if (fs.existsSync(path.join(gd, f))) return { ok: false, reason: why };
    }
    return { ok: true };
  }

  /**
   * Clone gerenciado: guarda o que ainda não foi publicado (arquivos alterados em .aidlc/ e commits locais
   * que não chegaram ao remoto) e volta o clone ao estado do remoto. Devolve o que foi guardado.
   */
  async salvageAndReset() {
    const salvage = [];
    const st = await this.run(['status', '--porcelain', '--untracked-files=all', '--', DIR]);
    for (const line of st.stdout.split('\n').filter(Boolean)) {
      const rel = line.slice(3).replace(/^"|"$/g, '').split(' -> ').pop();
      if (!/\.(md|txt)$/.test(rel)) continue;
      try { salvage.push({ name: rel, content: fs.readFileSync(this.abs(rel), 'utf8'), language: 'markdown' }); } catch (e) { /* removido */ }
    }
    await this.run(['rebase', '--abort']);
    await this.run(['rebase', '--quit']); // limpa um rebase que nem o --abort consegue desfazer
    await this.run(['merge', '--abort']);
    const up = await this.run(['rev-parse', '--verify', '--quiet', '@{u}']);
    const target = up.code === 0 ? '@{u}' : (this.branch && (await this.run(['rev-parse', '--verify', '--quiet', `origin/${this.branch}`])).code === 0 ? `origin/${this.branch}` : null);
    if (target) {
      const diff = await this.run(['diff', target, 'HEAD', '--', DIR]);
      if (diff.stdout.trim()) salvage.push({ name: 'commits-locais-nao-enviados.diff', content: diff.stdout, language: 'diff' });
    }
    await this.run(['reset', '-q', '--hard', target || 'HEAD']);
    await this.run(['clean', '-fdq', '--', DIR]);
    return salvage;
  }

  async headContent(rel) {
    const r = await this.run(['show', `HEAD:${rel}`], { timeout: 5000 });
    return r.code === 0 ? r.stdout : null;
  }

  artifactPath(demandKey, fileName) { return `${DIR}/demands/${demandKey}/artefatos/${fileName}`; }
}

/** Mesmo repositório? Compara owner/repo das duas formas (URL de clone, caminho ou owner/repo). */
function sameRepo(a, b) {
  const norm = (x) => String(x || '').trim().toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '');
  if (norm(a) === norm(b)) return true;
  const sa = slugOf(a).toLowerCase(); const sb = slugOf(b).toLowerCase();
  return !!sa && sa === sb;
}

module.exports = { Repo, serialize, readDefinitions, catalogForRepo, DEF_DIRS, git, DIR, slugOf, cloneUrlOf, cloneKey, cloneInto, checkoutBranch, sameRepo, gitEnv, managedParents, worktreeBase, appCloneParent };
