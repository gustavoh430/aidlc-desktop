'use strict';
// Abertura do pull request da fase aprovada (RN-108). Roda na máquina de quem aprovou:
//  1. descobre o remoto (GitHub) e a branch base do repositório da aplicação aberto no VS Code;
//  2. cria uma worktree temporária a partir de origin/<base> — a pasta de trabalho do usuário não é tocada;
//  3. aplica exatamente os arquivos do artefato aprovado, faz o commit (identidade Git da máquina) e o push;
//  4. cria o PR pela API do GitHub com a sessão GitHub do VS Code; sem sessão, devolve a página de comparação.
// Dependências injetadas (git, fetch, token, log) para testar sem rede.
const fs = require('fs');
const path = require('path');
const changes = require('./core/changes');
const art = require('./core/artifacts');

/** owner/repo de um remoto do GitHub (https ou ssh). Outros hosts: null. */
function githubSlug(url) {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? { owner: m[1], repo: m[2], slug: `${m[1]}/${m[2]}` } : null;
}

const slugify = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** Título e corpo do PR a partir das seções do artefato. */
function prText(demand, phaseDef, artifact, approvedBy, related) {
  const doc = art.parse(artifact.content);
  const sec = (k) => { const x = doc.sections.find((s) => s.key === k || s.key.startsWith(`${k}-`)); return x ? x.body.trim() : ''; };
  let desc = sec('descricao-do-pr');
  let title = `${demand.key}: ${demand.title}`;
  const m = /^\s*(?:\*\*)?T[íi]tulo(?:\*\*)?\s*:\s*(.+)$/im.exec(desc);
  if (m) { title = `${demand.key}: ${m[1].replace(/\*\*/g, '').trim()}`; desc = desc.replace(m[0], '').trim(); }
  const parts = [
    desc,
    sec('rastreabilidade') ? `## Rastreabilidade\n\n${sec('rastreabilidade')}` : '',
    sec('como-validar') ? `## Como validar\n\n${sec('como-validar')}` : '',
    sec('riscos-e-pontos-de-revisao') ? `## Riscos e pontos de revisão\n\n${sec('riscos-e-pontos-de-revisao')}` : '',
    related && related.length ? `## Outras aplicações desta demanda\n\nEsta mudança faz parte de ${demand.key}, que também altera: ${related.map((r) => `\`${r}\``).join(', ')}. Os PRs de lá aparecem aqui quando forem abertos.` : '',
    `---\nGerado pelo AI-DLC Workbench: demanda ${demand.key}, fase ${phaseDef.name}, artefato ${artifact.fileName} v${artifact.version} aprovado por ${approvedBy || '—'}.`,
  ].filter(Boolean);
  return { title: title.slice(0, 200), body: parts.join('\n\n').slice(0, 60000) };
}

const AUTH_ERR = /authentication|authoriz|could not read Username|permission denied|403|401|terminal prompts disabled|access denied/i;

/**
 * @param {object} o
 * @param {string} o.root            raiz do repositório da aplicação
 * @param {string} o.workDir         pasta para a worktree temporária (fora do repositório)
 * @param {object} o.demand, o.phaseDef, o.artifact, o.approvedBy
 * @param {boolean} [o.draft=true]
 * @param {object} deps { git(cwd, args, opts) → {code, stdout, stderr}, fetch, getToken() → Promise<string|null>, log(line) }
 * @returns {Promise<{url?, number?, draft?, branch, base, repo, files, compareUrl?}>}  lança Error com mensagem legível
 */
async function openPullRequest(o, deps) {
  const log = deps.log || (() => {});
  const g = async (cwd, args, opts) => {
    const r = await deps.git(cwd, args, opts);
    log(`git ${args.filter((a) => !/^http\..*extraheader/i.test(a)).join(' ')} → ${r.code}${r.code ? `: ${(r.stderr || r.stdout).trim().split('\n').pop()}` : ''}`);
    return r;
  };
  const must = async (cwd, args, what, opts) => {
    const r = await g(cwd, args, opts);
    if (r.code) throw new Error(`${what}: ${(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ') || `git saiu com ${r.code}`}`);
    return r.stdout.trim();
  };

  const parsed = changes.parseChanges(o.artifact.content);
  if (parsed.errors.length) throw new Error(`o artefato tem blocos de arquivo inválidos: ${parsed.errors.slice(0, 3).join('; ')}`);
  if (!parsed.files.length) throw new Error('o artefato aprovado não tem nenhum arquivo de código');

  const top = await must(o.root, ['rev-parse', '--show-toplevel'], 'a pasta aberta não é um repositório Git');
  const url = await must(top, ['remote', 'get-url', 'origin'], 'o repositório da aplicação não tem o remoto "origin"');
  const gh = githubSlug(url);
  await must(top, ['fetch', '--quiet', 'origin'], 'não foi possível buscar o remoto (fetch)', { timeout: 120000 });
  let base = (await g(top, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).stdout.trim().replace(/^origin\//, '');
  if (!base) base = (await g(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  if (!base || base === 'HEAD') throw new Error('não foi possível descobrir a branch base (origin/HEAD)');

  // Mudança aplicada nesta máquina (RN-113): o PR sai da branch local. Se a branch não existe aqui (outra máquina
  // aprovou, ou o clone foi refeito), o PR é montado a partir do artefato, numa worktree, como na 0.6.
  if (o.inPlace && o.inPlace.branch) {
    if ((await g(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${o.inPlace.branch}`])).code === 0) return inPlacePr(o, deps, { g, must, top, url, gh, base, parsed });
    log(`a branch ${o.inPlace.branch} não existe nesta máquina; montando o PR a partir do artefato`);
  }

  let branch = `aidlc/${o.demand.key.toLowerCase()}-${slugify(o.demand.title) || 'mudanca'}`;
  const taken = async (b) => (await g(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])).code === 0
    || !!(await g(top, ['ls-remote', '--heads', 'origin', b], { timeout: 60000 })).stdout.trim();
  for (let n = 2; await taken(branch); n++) branch = `${branch.replace(/-v\d+$/, '')}-v${n}`;

  fs.mkdirSync(path.dirname(o.workDir), { recursive: true });
  if (fs.existsSync(o.workDir)) fs.rmSync(o.workDir, { recursive: true, force: true });
  await must(top, ['worktree', 'add', '-b', branch, o.workDir, `origin/${base}`], 'não foi possível criar a worktree da branch', { timeout: 120000 });
  try {
    // Confere de novo contra a base atualizada: criar = não existe; alterar/remover = existe.
    const problems = changes.checkAgainst(parsed, (p) => fs.existsSync(path.join(o.workDir, p)));
    if (problems.length) throw new Error(`a mudança não bate com ${base} atualizada: ${problems.slice(0, 3).join('; ')}`);
    for (const f of parsed.files) {
      const abs = path.join(o.workDir, f.path);
      if (!abs.startsWith(o.workDir + path.sep)) throw new Error(`caminho fora do repositório: ${f.path}`);
      if (f.action === 'remover') { fs.rmSync(abs, { force: true }); continue; }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.content);
    }
    await must(o.workDir, ['add', '-A', '--', ...parsed.files.map((f) => f.path)], 'git add falhou');
    const staged = (await g(o.workDir, ['diff', '--cached', '--name-only'])).stdout.trim();
    if (!staged) throw new Error('os arquivos do artefato são iguais aos da base: não há o que commitar');
    const { title, body } = prText(o.demand, o.phaseDef, o.artifact, o.approvedBy, o.related);
    const msg = `${title}\n\nAI-DLC: ${o.demand.key} · ${o.phaseDef.name} · ${o.artifact.fileName} v${o.artifact.version}\nAprovado por: ${o.approvedBy || '—'}\n`;
    await must(o.workDir, ['commit', '--no-verify', '-q', '-m', msg], 'o commit falhou (confira user.name e user.email do Git nesta máquina)');

    return await pushAndOpen(o, deps, { g, gh, url, base, branch, cwd: o.workDir, files: parsed.files.length, title, body });
  } finally {
    await g(top, ['worktree', 'remove', '--force', o.workDir]);
    await g(top, ['worktree', 'prune']);
  }
}

/** Push da branch e criação do PR pela API do GitHub (ou a página de comparação, sem sessão). */
async function pushAndOpen(o, deps, c) {
  const { g, gh, url, base, branch, cwd, title, body } = c;
  const log = deps.log || (() => {});
  {
    // Push com a credencial da máquina; se recusar e houver sessão GitHub no VS Code, tenta com ela (sem gravar nada).
    let token = null;
    let pushed = await g(cwd, ['push', '-u', 'origin', branch], { timeout: 180000 });
    if (pushed.code && gh && AUTH_ERR.test(pushed.stderr)) {
      token = await deps.getToken();
      if (token) {
        const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
        pushed = await g(cwd, ['push', '-u', `https://github.com/${gh.slug}.git`, branch], { timeout: 180000, env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: header } });
      }
    }
    if (pushed.code) throw new Error(`o push da branch ${branch} falhou: ${pushed.stderr.trim().split('\n').slice(-2).join(' ')}`);

    const result = { branch, base, repo: gh ? gh.slug : url.replace(/\/\/[^@/]+@/, '//'), files: c.files };
    if (!gh) return result; // outro host: branch enviada; o PR é aberto pela interface dele
    const compareUrl = `https://github.com/${gh.slug}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body.slice(0, 5000))}`;
    if (!token) token = await deps.getToken();
    if (!token) return Object.assign(result, { compareUrl });
    const api = (method, p, payload) => deps.fetch(`https://api.github.com/repos/${gh.slug}${p}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'aidlc-workbench', 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const draft = o.draft !== false;
    let res = await api('POST', '/pulls', { title, head: branch, base, body, draft, maintainer_can_modify: true });
    let data = await res.json().catch(() => ({}));
    let isDraft = draft;
    if (res.status === 422 && draft && /draft/i.test(JSON.stringify(data))) { // repositórios sem suporte a PR rascunho
      isDraft = false;
      res = await api('POST', '/pulls', { title, head: branch, base, body, maintainer_can_modify: true });
      data = await res.json().catch(() => ({}));
    }
    if (res.status === 422 && /already exists/i.test(JSON.stringify(data))) {
      const r2 = await api('GET', `/pulls?head=${encodeURIComponent(`${gh.owner}:${branch}`)}&state=open`);
      const list = await r2.json().catch(() => []);
      if (Array.isArray(list) && list[0]) return Object.assign(result, { url: list[0].html_url, number: list[0].number, draft: !!list[0].draft });
    }
    if (res.status >= 300 || !data.html_url) {
      const why = data && data.message ? `${data.message}${data.errors ? ` (${JSON.stringify(data.errors).slice(0, 200)})` : ''}` : `HTTP ${res.status}`;
      log(`API do GitHub: ${why}`);
      return Object.assign(result, { compareUrl, apiError: why });
    }
    return Object.assign(result, { url: data.html_url, number: data.number, draft: isDraft });
  }
}

/**
 * PR das mudanças que a pipeline já gravou no repositório da máquina (RN-113): commita, na branch aidlc/… da
 * pasta aberta, os arquivos da fase como estão no disco (inclusive ajustes que o Dev fez), envia e abre o PR.
 */
async function inPlacePr(o, deps, c) {
  const { g, must, top, url, gh, base, parsed } = c;
  const branch = o.inPlace.branch;
  const cur = (await g(top, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  if (cur !== branch) throw new Error(`o repositório da aplicação está na branch ${cur}; as mudanças da fase estão em ${branch}. Volte para ${branch} (git switch ${branch}) e clique em "Tentar de novo"`);
  const files = [...new Set([...(o.inPlace.files || []), ...parsed.files.map((f) => f.path)])];
  await must(top, ['add', '-A', '--', ...files], 'git add falhou');
  const staged = (await g(top, ['diff', '--cached', '--name-only'])).stdout.trim();
  const { title, body } = prText(o.demand, o.phaseDef, o.artifact, o.approvedBy, o.related);
  if (staged) {
    const msg = `${title}\n\nAI-DLC: ${o.demand.key} · ${o.phaseDef.name} · ${o.artifact.fileName} v${o.artifact.version}\nAprovado por: ${o.approvedBy || '—'}\n`;
    await must(top, ['commit', '--no-verify', '-q', '-m', msg, '--', ...files], 'o commit falhou (confira user.name e user.email do Git nesta máquina)');
  } else {
    const ahead = (await g(top, ['rev-list', '--count', `origin/${base}..HEAD`])).stdout.trim();
    if (ahead === '0') throw new Error('não há mudanças para enviar: os arquivos da fase estão iguais aos da base');
  }
  return pushAndOpen(o, deps, { g, gh, url, base, branch, cwd: top, files: files.length, title, body });
}

/**
 * Depois de abrir os PRs de várias aplicações: acrescenta a cada um os links dos outros (API do GitHub).
 * @param prs [{repo (owner/repo), number, url}]  só os abertos no GitHub
 */
async function linkRelated(prs, deps) {
  const open = prs.filter((p) => p.number && p.url && githubSlug(`https://github.com/${p.repo}.git`));
  if (open.length < 2) return 0;
  const token = await deps.getToken();
  if (!token) return 0;
  let n = 0;
  for (const p of open) {
    const api = (method, payload) => deps.fetch(`https://api.github.com/repos/${p.repo}/pulls/${p.number}`, {
      method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'aidlc-workbench', 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    try {
      const cur = await (await api('GET')).json();
      const body = String((cur && cur.body) || '').replace(/\n*## PRs relacionados[\s\S]*$/, '');
      const links = open.filter((q) => q !== p).map((q) => `- ${q.repo}#${q.number}: ${q.url}`).join('\n');
      const res = await api('PATCH', { body: `${body}\n\n## PRs relacionados\n\n${links}\n` });
      if (res.status < 300) n += 1;
    } catch (e) { if (deps.log) deps.log(`não foi possível ligar o PR ${p.repo}#${p.number}: ${e.message}`); }
  }
  return n;
}

module.exports = { openPullRequest, githubSlug, prText, slugify, linkRelated };
