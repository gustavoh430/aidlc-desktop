'use strict';
// "ao-concluir: aplicar-no-workspace" (RN-113): grava os arquivos que o passo escreveu no repositório da aplicação
// aberto no VS Code, numa branch aidlc/<demanda>-<título> criada a partir da branch atual. Nada é commitado aqui:
// o Dev vê as mudanças no editor (e pode ajustá-las); o commit, o push e o PR acontecem quando a fase abre o PR.
// Sem vscode: git injetado, para testar com um repositório local.
const fs = require('fs');
const path = require('path');
const { resolveInside } = require('./codebase');
const { slugify } = require('./delivery');

/**
 * @param {object} o { root, demand, files:[{path, action, content}], previous:{branch, base}|null }
 * @param {object} deps { git(cwd, args, opts) → {code, stdout, stderr}, log(line) }
 * @returns {Promise<{branch, base, files:string[], created:boolean}>}  lança Error com mensagem legível
 */
async function applyToWorkspace(o, deps) {
  const log = deps.log || (() => {});
  const g = async (args) => {
    const r = await deps.git(o.root, args, { timeout: 60000 });
    log(`git ${args.join(' ')} → ${r.code}${r.code ? `: ${(r.stderr || r.stdout).trim().split('\n').pop()}` : ''}`);
    return r;
  };
  const top = (await g(['rev-parse', '--show-toplevel'])).stdout.trim();
  if (!top) throw new Error('a pasta aberta não é um repositório Git');
  const cur = (await g(['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  const paths = o.files.map((f) => f.path);
  let branch = null;
  let base = cur;
  let created = false;
  const prev = o.previous && o.previous.branch ? o.previous : null;
  if (prev) { // execução anterior desta fase já gravou numa branch: continua nela
    if (cur === prev.branch) branch = cur;
    else if ((await g(['rev-parse', '--verify', '--quiet', `refs/heads/${prev.branch}`])).code === 0) {
      const sw = await g(['switch', prev.branch]);
      if (sw.code) throw new Error(`não foi possível voltar para a branch ${prev.branch} (${(sw.stderr || '').trim().split('\n').pop()}). Faça commit ou stash e rode de novo`);
      branch = prev.branch;
    }
    if (branch) base = prev.base || cur;
  }
  if (!branch) {
    const dirty = (await g(['status', '--porcelain', '--', ...paths])).stdout.split('\n').filter((l) => l.trim());
    if (dirty.length) throw new Error(`há mudanças não commitadas em arquivos que a fase vai gravar (${dirty.slice(0, 3).map((l) => l.slice(3)).join(', ')}). Faça commit ou stash e rode de novo`);
    branch = `aidlc/${o.demand.key.toLowerCase()}-${slugify(o.demand.title) || 'mudanca'}`;
    for (let n = 2; (await g(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0; n++) branch = `${branch.replace(/-v\d+$/, '')}-v${n}`;
    const sw = await g(['switch', '-c', branch]);
    if (sw.code) throw new Error(`não foi possível criar a branch ${branch}: ${(sw.stderr || '').trim().split('\n').pop()}`);
    created = true;
  }
  for (const f of o.files) {
    const abs = resolveInside(top, f.path);
    if (f.action === 'remover') { fs.rmSync(abs, { force: true }); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content);
  }
  log(`${o.files.length} arquivo(s) gravado(s) em ${top} na branch ${branch}`);
  return { branch, base, files: paths, created };
}

module.exports = { applyToWorkspace };
