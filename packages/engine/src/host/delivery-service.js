'use strict';
// Entrega depois da aprovação: PR no repositório da aplicação (um ou vários), link do PR e dados do diff de código.
// Puro: recebe engine, ui, log, getToken, fetch, git e cloneWithFallback por injeção. O token só vive no
// cabeçalho Authorization de uma requisição à API ou no ambiente de um git de rede (nunca em argv, estado ou log).
const fs = require('fs');
const path = require('path');
const repoMod = require('../git/repo');
const delivery = require('../delivery');
const multiapp = require('../multiapp');
const appsMod = require('../core/apps');
const lc = require('../core/lifecycle');
const codebase = require('../codebase');
const { checkPorts } = require('./ports');
const { tokenEnv, AUTH_RE } = require('./repo-service');

const { cloneUrlOf, sameRepo, appCloneParent, worktreeBase, gitEnv } = repoMod;
const NET = new Set(['fetch', 'pull', 'push', 'ls-remote']);
const API = 'https://api.github.com/';
const isGithubHttps = (url) => /^https:\/\/github\.com\//i.test(String(url || '').trim());
const lastLine = (s) => String(s || '').trim().split('\n').filter(Boolean).pop() || '';
const NO_REPO = 'a pasta de trabalho não é um repositório Git da aplicação; escolha a pasta em Configurações e clique em "Tentar de novo"';

/** Só https://github.com/…: a única URL que o app abre fora dele. */
function safeGithubUrl(u) {
  try { const x = new URL(String(u)); return x.protocol === 'https:' && x.hostname === 'github.com' ? x.href : null; } catch (e) { return null; }
}

function createDeliveryService({ engine, act, ui, log, storageDir, platform, getToken, onUnauthorized, workFolder, fetch, git = repoMod.git, cloneWithFallback }) {
  checkPorts({ engine, ui, log }, ['engine.internal', 'ui.notify', 'ui.status', 'ui.openExternal', 'ui.showChanges', 'log']);
  const plat = platform || process.platform;
  const token = async () => (getToken ? getToken() : null);

  const say = (text) => log(String(text).replace(/basic [A-Za-z0-9+/=]{8,}/gi, 'basic ***').replace(/gh[a-z]_[A-Za-z0-9]{6,}/g, '***'));

  /** git com log sem segredo; em comando de rede recusado por credencial, tenta de novo com o login (R1/R8). */
  async function authGit(cwd, args, opts) {
    const o = opts || {};
    let env = o.env;
    // o delivery.js monta o cabeçalho em GIT_CONFIG_*_0; aqui ele passa para o próximo índice (Ruling R8)
    if (env && /extraheader/i.test(String(env.GIT_CONFIG_KEY_0 || ''))) {
      const n = Number(gitEnv(plat).GIT_CONFIG_COUNT) || 0;
      env = { [`GIT_CONFIG_KEY_${n}`]: env.GIT_CONFIG_KEY_0, [`GIT_CONFIG_VALUE_${n}`]: env.GIT_CONFIG_VALUE_0, GIT_CONFIG_COUNT: String(n + 1) };
    }
    let r = await git(cwd, args, Object.assign({}, o, env ? { env } : {}));
    say(`git ${args.filter((a) => !/extraheader/i.test(a)).join(' ')} → ${r.code}${r.code ? `: ${lastLine(r.stderr || r.stdout)}` : ''}`);
    if (!o.signal?.aborted && r.code !== 0 && !o.env && NET.has(args[0]) && AUTH_RE.test(r.stderr)) {
      const url = await git(cwd, ['remote', 'get-url', 'origin'], { timeout: 5000, signal: o.signal });
      const t = url.code === 0 && isGithubHttps(url.stdout) ? await token() : null;
      if (t && !o.signal?.aborted) {
        r = await git(cwd, args, Object.assign({}, o, { env: tokenEnv(t, plat) }));
        say(`git ${args.join(' ')} (com o login do GitHub) → ${r.code}${r.code ? `: ${lastLine(r.stderr || r.stdout)}` : ''}`);
      }
    }
    return r;
  }

  /** fetch da API: 401 limpa a sessão uma vez por operação (R6). */
  const apiFetchFor = () => {
    let called = false;
    return async (url, o) => {
      const r = await fetch(url, o);
      if (r && r.status === 401 && String(url).startsWith(API) && !called) {
        called = true;
        if (onUnauthorized) await onUnauthorized();
      }
      return r;
    };
  };

  const isGitDir = (p) => !!p && fs.existsSync(path.join(p, '.git'));
  const isSquadClone = (p) => !!(engine.repo && engine.repo.root && path.resolve(p) === path.resolve(engine.repo.root));
  const folder = () => (typeof workFolder === 'function' ? workFolder() : workFolder) || null;

  /** Fase de uma aplicação: a pasta de trabalho, se for repositório Git e não o clone da squad (Q7). */
  function codeRoot() {
    const p = folder();
    return p && isGitDir(p) && !isSquadClone(p) ? p : null;
  }

  /** Pasta de trabalho cujo origin é o repositório da aplicação. */
  async function openFolderOf(repo, signal) {
    const p = codeRoot();
    if (!p) return null;
    const r = await git(p, ['remote', 'get-url', 'origin'], { timeout: 5000, signal });
    return r.code === 0 && sameRepo(r.stdout.trim(), cloneUrlOf(repo)) ? p : null;
  }

  /** Clone gerenciado de uma aplicação, se já existir. */
  function appCloneOf(repo) {
    const parent = appCloneParent(repo, { storageDir, platform: plat });
    try {
      for (const e of fs.readdirSync(parent, { withFileTypes: true })) if (e.isDirectory() && isGitDir(path.join(parent, e.name))) return path.join(parent, e.name);
    } catch (e) { /* ainda não clonado */ }
    return null;
  }

  /** Onde trabalhar numa aplicação: a pasta de trabalho com o mesmo origin; senão o clone gerenciado (clona se faltar). */
  const appLocks = new Map();
  async function resolveApp(repo, inst, signal) {
    const check = () => { if (signal?.aborted) throw new Error('cancelada'); };
    check();
    const tag = appsMod.slugOfRepo(repo) || repo;
    const open = await openFolderOf(repo, signal);
    check();
    if (open) return { root: open, source: 'aberta' };
    const key = cloneUrlOf(repo);
    while (appLocks.has(key)) await appLocks.get(key);
    check();
    let release;
    appLocks.set(key, new Promise((r) => { release = r; }));
    try {
      let dir = appCloneOf(repo); // cloneWithFallback apaga a pasta em falha: nunca chamar sobre um clone existente
      if (!dir) {
        say(`[${tag}] clonando ${key}…`);
        const r = await cloneWithFallback(key, appCloneParent(repo, { storageDir, platform: plat }), undefined, signal);
        check();
        if (!r.ok) throw new Error(`não foi possível clonar ${repo}: ${r.error}`);
        dir = r.dir;
      }
      const prev = ((inst && inst.artifacts) || []).map((a) => a.provenance && a.provenance.apps && a.provenance.apps.find((p) => p.repo === repo)).filter((p) => p && p.workspace).pop();
      if (!prev) {
        await authGit(dir, ['fetch', '--quiet', 'origin'], { signal, timeout: 120000 });
        check();
        const head = (await git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { signal, timeout: 5000 })).stdout.trim(); // origin/main
        const clean = !(await git(dir, ['status', '--porcelain'], { signal, timeout: 10000 })).stdout.trim();
        check();
        if (head && clean) {
          const base = head.replace(/^origin\//, '');
          const sw = await git(dir, ['checkout', '-q', '-B', base, head], { signal, timeout: 30000 });
          say(`[${tag}] clone na ${base} atualizada (${sw.code ? 'falhou ao atualizar; segue na branch atual' : 'ok'})`);
        } else if (!clean) say(`[${tag}] o clone tem mudanças não commitadas; segue na branch atual`);
      }
      return { root: dir, source: 'clone' };
    } finally { appLocks.delete(key); release(); }
  }

  const time = () => new Date().toLocaleTimeString('pt-BR');
  const sendAction = (level, text, label, url) => {
    const safe = safeGithubUrl(url);
    if (safe) ui.notify(level, text, { label, url: safe }); else ui.notify(level, text);
  };

  /** Abre o link do PR (ou a página de comparação) guardado na fase. Só URL https do github.com vinda do estado. */
  function openPr(demandId, phaseId, repo) {
    try {
      const x = lc.phaseOf(engine.state, demandId, phaseId);
      const pr = repo && x.inst.pr && x.inst.pr.apps ? x.inst.pr.apps[repo] : x.inst.pr;
      const u = safeGithubUrl(pr && (pr.url || pr.compareUrl));
      if (u) ui.openExternal(u);
    } catch (e) { /* fase inexistente */ }
  }

  /** RN-108: depois da aprovação, branch, commit, push e PR no repositório da aplicação. */
  async function deliver(demandId, phaseId) {
    const state = JSON.parse(JSON.stringify(engine.state));
    let x;
    try { x = lc.phaseOf(state, demandId, phaseId); } catch (e) { return; }
    const label = `${x.demand.key} · ${x.def.name}`;
    const artifact = (x.inst.pr && x.inst.pr.artifactId && x.inst.artifacts.find((a) => a.id === x.inst.pr.artifactId)) || x.inst.artifacts.filter((a) => a.state === 'approved').pop();
    const done = (r) => engine.internal((s, ctx) => lc.setPullRequest(s, demandId, phaseId, ctx, r), 'phase.pr');
    const fail = async (msg) => {
      say(`[${time()}] ${label}: PR não aberto: ${msg}`);
      await done({ error: msg });
      ui.notify('warn', `AI-DLC: não foi possível abrir o PR de ${label}: ${msg}. Use "Tentar de novo" na fase ou veja o log Git.`);
    };
    if (artifact && artifact.provenance && artifact.provenance.apps && x.inst.pr && x.inst.pr.expected) return deliverPerApp(x, artifact, label);
    const root = codeRoot();
    if (!artifact) return fail('não há artefato aprovado');
    if (!root) return fail(NO_REPO);
    say(`[${time()}] ${label}: abrindo PR a partir de ${artifact.fileName} v${artifact.version} em ${root}`);
    ui.status(`AI-DLC: abrindo o pull request de ${label}…`, 5000);
    try {
      const r = await delivery.openPullRequest({
        root, workDir: path.join(worktreeBase({ storageDir, platform: plat }), `${x.demand.key}-${Date.now().toString(36)}`),
        demand: x.demand, phaseDef: x.def, artifact, approvedBy: artifact.decision && artifact.decision.by, draft: true,
        // no desktop o PR sempre sai do artefato, numa worktree temporária: a pasta da pessoa nunca é tocada (Q7)
        inPlace: null,
      }, { git: authGit, fetch: apiFetchFor(), log: (l) => say(`  ${l}`), getToken: token });
      await done(r);
      if (r.url) {
        say(`  PR aberto: ${r.url}`);
        sendAction('info', `AI-DLC: PR #${r.number} aberto${r.draft ? ' como rascunho' : ''} em ${r.repo} (${r.branch} → ${r.base}).`, 'Abrir PR', r.url);
      } else if (r.compareUrl) {
        sendAction('info', `AI-DLC: branch ${r.branch} enviada para ${r.repo}. ${r.apiError ? `A API do GitHub recusou o PR (${r.apiError}). ` : 'Sem login do GitHub. '}Abra a página para criar o PR.`, 'Abrir página do PR', r.compareUrl);
      } else {
        ui.notify('info', `AI-DLC: branch ${r.branch} enviada para ${r.repo}. Abra o PR pela interface do seu Git.`);
      }
    } catch (e) { await fail(e.message); }
  }

  /** Um PR por aplicação, em paralelo; depois, cada PR ganha os links dos outros. */
  async function deliverPerApp(x, artifact, label) {
    const demandId = x.demand.id;
    const phaseId = x.def.id;
    const slug = (r) => appsMod.slugOfRepo(r) || r;
    const parts = appsMod.splitParts(artifact.content) || [];
    const expected = x.inst.pr.expected;
    const already = x.inst.pr.apps || {};
    const todo = expected.filter((r) => !(already[r] && (already[r].status === 'open' || already[r].status === 'pushed')));
    if (!todo.length) return;
    const lg = (l) => say(`[${time()}] ${label} · ${l}`);
    const apiFetch = apiFetchFor();
    const deps = { git: authGit, fetch: apiFetch, getToken: token, log: (l) => say(`  ${l}`) };
    lg(`abrindo ${todo.length} PR(s): ${todo.map(slug).join(', ')}`);
    ui.status(`AI-DLC: abrindo ${todo.length} pull request(s) de ${label}…`, 5000);
    const out = [];
    await multiapp.pool(todo, 3, async (repo) => {
      const done = (r) => engine.internal((s, ctx) => lc.setPullRequest(s, demandId, phaseId, ctx, Object.assign({ app: repo }, r)), 'phase.pr');
      try {
        const part = parts.find((p) => p.repo === repo);
        const meta = artifact.provenance.apps.find((a) => a.repo === repo) || {};
        if (!part) throw new Error('o artefato não tem a parte desta aplicação');
        const where = await resolveApp(repo, { artifacts: [artifact] });
        const r = await delivery.openPullRequest({
          root: where.root, workDir: path.join(worktreeBase({ storageDir, platform: plat }), `${x.demand.key}-${Date.now().toString(36)}-${slug(repo).replace(/[^\w.-]+/g, '-')}`),
          demand: x.demand, phaseDef: x.def, artifact: Object.assign({}, artifact, { content: part.content }), approvedBy: artifact.decision && artifact.decision.by, draft: true,
          inPlace: null, related: expected.filter((o) => o !== repo).map(slug),
        }, Object.assign({}, deps, { log: (l) => say(`  [${slug(repo)}] ${l}`) }));
        await done(r);
        out.push({ repo: slug(repo), key: repo, ok: true, r });
        lg(`[${slug(repo)}] ${r.url ? `PR aberto: ${r.url}` : `branch ${r.branch} enviada`}`);
      } catch (e) {
        await done({ error: e.message });
        out.push({ repo: slug(repo), key: repo, ok: false, error: e.message });
        lg(`[${slug(repo)}] PR não aberto: ${e.message}`);
      }
    });
    out.sort((a, b) => todo.indexOf(a.key) - todo.indexOf(b.key)); // resumo na ordem do artefato, não da conclusão
    // links cruzados: os abertos agora e os de tentativas anteriores
    const prsNow = Object.entries(Object.assign({}, already, Object.fromEntries(out.filter((o) => o.ok).map((o) => [o.key, { url: o.r.url, number: o.r.number, repo: o.r.repo }]))))
      .map(([, p]) => p).filter((p) => p && p.url && p.number && p.repo);
    if (prsNow.length > 1) { const n = await delivery.linkRelated(prsNow, deps); if (n) lg(`${n} PR(s) ligados entre si`); }
    const bad = out.filter((o) => !o.ok);
    if (bad.length) ui.notify('warn', `AI-DLC: ${label}: ${bad.length} de ${todo.length} PR(s) não abriram (${bad.map((b) => `${b.repo}: ${b.error}`).join(' · ').slice(0, 300)}).`);
    else ui.notify('info', `AI-DLC: ${label}: ${out.length} PR(s) abertos (${out.map((o) => o.repo).join(', ')}).`);
  }

  /** Dados do diff da mudança proposta no artefato, contra a pasta da aplicação (antes de aprovar). */
  async function changesOf(demandId, phaseId) {
    let x;
    try { x = lc.phaseOf(engine.state, demandId, phaseId); } catch (e) { return null; }
    const art = x.inst.artifacts[x.inst.artifacts.length - 1];
    const groups = art ? appsMod.filesByApp(art.content).filter((g) => g.files.length) : [];
    if (!groups.length) { ui.notify('info', 'AI-DLC: o artefato desta fase ainda não tem arquivos de código.'); return null; }
    const files = [];
    let noRoot = false;
    for (const g of groups) {
      const meta = g.repo ? ((art.provenance && art.provenance.apps) || []).find((a) => a.repo === g.repo) || {} : { workspace: art.provenance && art.provenance.workspace };
      const root = g.repo ? (await openFolderOf(g.repo)) || appCloneOf(g.repo) : codeRoot();
      if (!root) noRoot = true;
      const tag = g.repo ? `${appsMod.slugOfRepo(g.repo) || g.repo}/` : '';
      for (const f of g.files) {
        let before = '';
        if (root && meta.workspace && meta.workspace.base) { // já aplicado no disco: o "antes" é a base da branch aidlc/…
          const r = await git(root, ['show', `${meta.workspace.base}:${f.path}`], { timeout: 10000 });
          before = r.code === 0 ? r.stdout : '';
        } else if (root) {
          const cur = codebase.currentOf(root, f.path);
          before = cur.exists ? cur.content : '';
        }
        files.push({ path: f.path, label: `${tag}${f.path}`, before, after: f.action === 'remover' ? '' : f.content, action: f.action });
      }
    }
    const title = `${x.demand.key} · ${x.def.name} v${art.version}: ${appsMod.summaryAll(groups)}${noRoot ? ' (sem a pasta de alguma aplicação: comparado com vazio)' : ''}`;
    return { title, files };
  }

  async function showChanges(demandId, phaseId) {
    const c = await changesOf(demandId, phaseId);
    if (c) ui.showChanges(Object.assign({ demandId, phaseId }, c)); // a janela é uma por demanda e fase
    return c;
  }

  /** Efeito do motor: aprovar a fase que abre PR dispara a entrega nesta máquina. */
  function onEffect(ef) {
    if (!ef || ef.type !== 'pr.open') return undefined;
    return deliver(ef.demandId, ef.phaseId).catch((e) => say(`erro na entrega: ${e && e.message}`));
  }

  return { onEffect, deliver, openPr, changesOf, showChanges, codeRoot, resolveApp };
}

module.exports = { createDeliveryService, safeGithubUrl };
