'use strict';
// Acha um executável no PATH sem abrir processo. No Windows, tenta cada extensão do PATHEXT.
const nodeFs = require('node:fs');
const path = require('node:path');

const PATHEXT_PADRAO = '.EXE;.CMD;.BAT;.COM';

/** Lê uma variável do env; no Windows as chaves não diferenciam maiúsculas (PATH, Path, pathext…). */
function envGet(env, key, win) {
  if (!win) return env[key];
  if (env[key] != null) return env[key];
  const k = Object.keys(env).find((x) => x.toUpperCase() === key);
  return k ? env[k] : undefined;
}

/** which(name, { platform, env, fs }) → { path, ext } | null. `ext` é '' fora do Windows. */
function which(name, { platform = process.platform, env = process.env, fs = nodeFs } = {}) {
  if (!name) return null;
  const win = platform === 'win32';
  const sep = win ? ';' : ':';
  const raw = envGet(env, 'PATH', win) || '';
  const p = win ? path.win32 : path.posix;
  const exts = win ? String(envGet(env, 'PATHEXT', win) || PATHEXT_PADRAO).split(';').map((e) => e.trim().toLowerCase()).filter(Boolean) : [''];
  const base = name.toLowerCase();
  const candidatos = win
    ? [...(exts.some((e) => base.endsWith(e)) ? [{ file: name, ext: path.win32.extname(name).toLowerCase() }] : []), ...exts.map((e) => ({ file: name + e, ext: e }))]
    : [{ file: name, ext: '' }];
  for (const entrada of raw.split(sep)) {
    const dir = win ? entrada.trim().replace(/^"(.*)"$/, '$1') : entrada; // no Windows, o PATH pode trazer entradas entre aspas
    if (!dir) continue;
    for (const c of candidatos) {
      const full = p.join(dir, c.file);
      try { fs.accessSync(full, fs.constants.X_OK); return { path: full, ext: c.ext }; } catch (e) { /* próximo */ }
    }
  }
  return null;
}

module.exports = { which, envGet };
