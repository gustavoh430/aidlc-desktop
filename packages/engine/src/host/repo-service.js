'use strict';
// Clone gerenciado do repositório da squad: clonar, religar, clonar de novo e sincronizar.
// Puro: recebe engine, act, ui, log, getToken e git por injeção. O token só vive no ambiente de um git de rede.
const fs = require('fs');
const path = require('path');
const repoMod = require('../git/repo');
const { checkPorts } = require('./ports');

const { Repo, cloneUrlOf, managedParents, gitEnv, checkoutBranch } = repoMod;
const AUTH_RE = /authentication|could not read username|terminal prompts disabled|permission denied|403|401|repository not found/i;
const NET = new Set(['fetch', 'pull', 'push', 'ls-remote']);
const isGithubHttps = (url) => /^https:\/\/github\.com\//i.test(String(url || '').trim());
const lastLine = (s) => String(s || '').trim().split('\n').filter(Boolean).pop() || '';

/** Ambiente do git de rede com o token no cabeçalho (Ruling R8): nunca vai para argv nem para o clone. */
function tokenEnv(token, platform) {
  const base = gitEnv(platform);
  const n = Number(base.GIT_CONFIG_COUNT) || 0;
  const env = {};
  for (const k of Object.keys(base)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) env[k] = base[k];
  env[`GIT_CONFIG_KEY_${n}`] = 'http.https://github.com/.extraheader';
  env[`GIT_CONFIG_VALUE_${n}`] = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  env.GIT_CONFIG_COUNT = String(n + 1);
  return env;
}

/** Repo cujo git de rede tenta de novo com o token quando a credencial da máquina é recusada (Ruling R1). */
class TokenRepo extends Repo {
  constructor(root, o) {
    super(root, o);
    this._git = (o && o.git) || repoMod.git;
    this._getToken = o && o.getToken;
    this._platform = o && o.platform;
  }

  async run(args, opts) {
    const first = await this._git(this.root, args, opts);
    if (first.code === 0 || !this._getToken || !NET.has(args[0]) || !AUTH_RE.test(first.stderr)) return first;
    const url = await this._git(this.root, ['remote', 'get-url', 'origin'], { timeout: 5000 });
    if (url.code !== 0 || !isGithubHttps(url.stdout)) return first;
    const token = await this._getToken();
    if (!token) return first;
    return this._git(this.root, args, Object.assign({}, opts, { env: Object.assign({}, opts && opts.env, tokenEnv(token, this._platform)) }));
  }
}

function createRepoService({ engine, act, ui, log, storageDir, platform, getToken, git = repoMod.git }) {
  checkPorts({ engine, act, ui, log }, ['engine.setRepo', 'engine.autoConnect', 'engine.exclusive', 'act', 'ui.notify', 'ui.confirm', 'ui.status', 'ui.openSalvaged', 'ui.showRepoFlow', 'log']);
  const plat = platform || process.platform;
  let boundRepo = null;
  let cloning = false;

  const say = (text) => log(String(text).replace(/basic [A-Za-z0-9+/=]{8,}/gi, 'basic ***').replace(/gh[a-z]_[A-Za-z0-9]{6,}/g, '***'));
  const logged = async (cwd, args, opts) => {
    const r = await git(cwd, args, opts);
    say(`git ${args.filter((a) => !/extraheader/i.test(a)).join(' ')} → ${r.code}${r.code ? `: ${lastLine(r.stderr || r.stdout)}` : ''}`);
    return r;
  };
  const newRepo = (dir) => new TokenRepo(dir, { managed: true, getToken, git: logged, platform: plat });
  const workspace = () => (engine.state && engine.state.workspace) || {};

  function managedRoot(repo) {
    if (!repo || !storageDir) return null;
    for (const parent of managedParents(repo, { storageDir, platform: plat })) {
      try {
        for (const e of fs.readdirSync(parent, { withFileTypes: true })) {
          if (e.isDirectory() && fs.existsSync(path.join(parent, e.name, '.git'))) return path.join(parent, e.name);
        }
      } catch (e) { /* ainda não clonado aqui */ }
    }
    return null;
  }
  const cloneRoot = () => managedRoot(workspace().repo);

  /** Clona url em parent/<nome do repo>; recusado por credencial, tenta uma vez com o token (só GitHub https). */
  async function cloneWithFallback(url, parent, branch, signal) {
    const name = (String(url).replace(/[\\/]+$/, '').split(/[\\/:]/).pop() || 'repo').replace(/\.git$/, '') || 'repo';
    // O nome vem da URL (e, nos clones de app, de dado compartilhado): nunca pode sair de `parent` nem ser o próprio `parent`.
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) return { ok: false, error: 'Endereço do repositório inválido.' };
    const dir = path.join(parent, name);
    if (path.dirname(path.resolve(dir)) !== path.resolve(parent)) return { ok: false, error: 'Endereço do repositório inválido.' };
    const win = plat === 'win32';
    const attempt = async (env) => {
      if (signal?.aborted) throw new Error('cancelada');
      fs.mkdirSync(parent, { recursive: true });
      const args = [...(win ? ['-c', 'core.longpaths=true'] : []), 'clone', '--quiet', ...(win ? ['--config', 'core.longpaths=true'] : []), '--', url, dir];
      const r = await logged(parent, args, { timeout: 180000, signal, ...(env ? { env } : {}) });
      if (r.code === 0) return { ok: true, dir };
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ok */ }
      return { ok: false, error: r.timedOut ? 'Tempo esgotado ao clonar.' : (lastLine(r.stderr) || 'falha ao clonar') };
    };
    say(`clonando ${url} em ${dir}`);
    let r = await attempt();
    if (signal?.aborted) throw new Error('cancelada');
    if (!r.ok && AUTH_RE.test(r.error) && isGithubHttps(url) && getToken) {
      const token = await getToken();
      if (token) { say('  recusado pela credencial da máquina; tentando com o login do GitHub'); r = await attempt(tokenEnv(token, plat)); }
    }
    if (r.ok && branch) await checkoutBranch(dir, branch, git);
    return r;
  }

  /** Demandas do estado que o repositório clonado não tem (conectar as substituiria). */
  function localOnlyKeys() {
    if (!engine.state || !engine.repo) return [];
    let shared = null;
    try { shared = engine.repo.read(); } catch (e) { shared = null; }
    const have = new Set(shared ? shared.demands.map((d) => d.key) : []);
    return (engine.state.demands || []).map((d) => d.key).filter((k) => k && !have.has(k));
  }
  /** 'ask' quando conectar sozinho perderia algo (Q2 a) ou o repositório ainda não tem estrutura (R2). */
  function connectPolicy() {
    if (!engine.repo || !engine.repo.hasStructure()) return 'ask';
    return localOnlyKeys().length ? 'ask' : 'auto';
  }

  function bind(root) {
    engine.setRepo(root ? newRepo(root) : null);
    engine.o.requireRepo = !!root;
  }
  function bindFromState() {
    boundRepo = workspace().repo || null;
    bind(managedRoot(boundRepo));
  }

  async function connectOrAsk() {
    if (connectPolicy() === 'ask') { ui.showRepoFlow(); return false; }
    await engine.autoConnect();
    if (!engine.connected) { ui.showRepoFlow(); return false; }
    return true;
  }

  async function rebind() {
    const repo = workspace().repo || null;
    if (repo === boundRepo) return;
    boundRepo = repo;
    const root = managedRoot(repo);
    bind(root);
    if (root) await connectOrAsk();
  }

  async function clone() {
    const ws = workspace();
    const url = cloneUrlOf(ws.repo);
    if (!url) {
      ui.notify('warn', 'Cadastre o repositório de artefatos da squad em Configurações e equipe.');
      return { ok: false, error: 'Repositório não cadastrado.' };
    }
    if (cloning) return { ok: false, error: 'Já existe um clone em andamento.' };
    cloning = true;
    try {
      const existing = managedRoot(ws.repo);
      const r = existing ? { ok: true, dir: existing } : await cloneWithFallback(url, managedParents(ws.repo, { storageDir, platform: plat })[0], ws.branch);
      if (!r.ok) {
        let text = `Não foi possível clonar ${ws.repo}: ${r.error}. O app usa as credenciais Git desta máquina ou o login do GitHub; ele nunca pede senha.`;
        if (AUTH_RE.test(r.error) && !(getToken && await getToken())) text += ' Entre no GitHub em Configurações → Conta do GitHub.';
        ui.notify('error', text);
        return { ok: false, error: r.error };
      }
      boundRepo = ws.repo;
      bind(r.dir);
      if (await connectOrAsk()) ui.status(`AI-DLC: ${ws.repo} clonado e conectado.`, 6000);
      return { ok: true };
    } finally { cloning = false; }
  }

  function onSalvage(items, reason) {
    if (!items || !items.length) {
      ui.notify('info', `AI-DLC: o clone do app foi restaurado a partir do remoto (${reason}). Não havia edição pendente.`);
      return;
    }
    ui.notify('warn', `AI-DLC: o clone do app foi restaurado a partir do remoto (${reason}). Abri ${items.length} item(ns) não publicado(s) para você copiar o que quiser.`);
    ui.openSalvaged(items, reason);
  }

  async function reclone() {
    const ws = workspace();
    const root = managedRoot(ws.repo);
    if (!root) return (await clone()).ok;
    const yes = await ui.confirm('Clonar de novo apaga o clone do app e baixa o repositório outra vez. Edições não publicadas abrem antes numa janela. Continuar?', 'Clonar de novo');
    if (!yes) return false;
    await engine.exclusive(async () => {
      try { onSalvage(await newRepo(root).salvageAndReset(), 'clone refeito a pedido'); } catch (e) { /* clone ilegível: nada a guardar */ }
      engine.setRepo(null);
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    });
    boundRepo = null;
    engine.o.requireRepo = false;
    return (await clone()).ok;
  }

  async function syncNow() {
    if (!engine.repo) return { ok: (await clone()).ok };
    if (!engine.connected) { ui.showRepoFlow(); return { ok: false }; }
    engine.info.checking = true;
    let r;
    try { r = await act('repo.sync'); } finally { engine.info.checking = false; }
    if (r.ok) ui.status('AI-DLC: sincronizado.', 4000);
    else ui.notify('warn', (r.error && r.error.message) || 'Não foi possível sincronizar.');
    return { ok: !!r.ok };
  }

  return { managedRoot, cloneRoot, cloneWithFallback, bindFromState, rebind, clone, reclone, autoConnect: connectOrAsk, syncNow, onSalvage, connectPolicy, localOnlyKeys };
}

module.exports = { createRepoService, TokenRepo, tokenEnv, AUTH_RE };
