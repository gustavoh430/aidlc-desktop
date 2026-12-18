'use strict';
// Git instalado na máquina (Ruling Q9): acha o executável varrendo o PATH, sem abrir processo.
const nodeFs = require('node:fs');
const path = require('node:path');

function resolveGit({ platform = process.platform, env = process.env, fs = nodeFs } = {}) {
  const win = platform === 'win32';
  const sep = win ? ';' : ':';
  const name = win ? 'git.exe' : 'git';
  const raw = (win ? env.Path || env.PATH : env.PATH) || '';
  for (const entrada of raw.split(sep)) {
    const dir = win ? entrada.trim().replace(/^"(.*)"$/, '$1') : entrada; // no Windows, o PATH pode trazer entradas entre aspas
    if (!dir) continue;
    const p = (win ? path.win32 : path.posix).join(dir, name);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch (e) { /* próximo */ }
  }
  return null;
}

const MSG = {
  xcode: 'Instale as ferramentas de linha de comando da Apple: abra o Terminal e rode xcode-select --install.',
  win32: 'Instale o Git for Windows (git-scm.com) e abra o app de novo.',
  outros: 'Instale o Git e abra o app de novo.',
};

/** exec(file, args, opts) → Promise<{ stdout }|string>; rejeita em falha. */
async function checkGit({ platform = process.platform, env = process.env, exec, fs = nodeFs, gitBin } = {}) {
  const bin = gitBin || resolveGit({ platform, env, fs });
  const faltando = () => ({ ok: false, message: platform === 'win32' ? MSG.win32 : platform === 'darwin' ? MSG.xcode : MSG.outros });
  if (!bin) return { ok: false, message: platform === 'win32' ? MSG.win32 : MSG.outros };
  if (platform === 'darwin' && bin === '/usr/bin/git') {
    // O atalho do sistema abre o instalador das ferramentas se elas não existirem: não chamar.
    try { await exec('xcode-select', ['-p'], { timeout: 5000 }); } catch (e) { return faltando(); }
  }
  try {
    const out = await exec(bin, ['--version'], { timeout: 5000 });
    const text = String(out && typeof out === 'object' && 'stdout' in out ? out.stdout : out).trim();
    return { ok: true, version: text.replace(/^git version\s+/i, '') };
  } catch (e) {
    return platform === 'darwin' ? faltando() : { ok: false, message: platform === 'win32' ? MSG.win32 : MSG.outros };
  }
}

module.exports = { resolveGit, checkGit };
