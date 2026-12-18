'use strict';
// PATH do shell de login no macOS (apps abertos pelo Finder herdam um PATH mínimo), Ruling Q9.
const os = require('node:os');

const MARK = '__AIDLC__';

async function loginShellPath({ platform = process.platform, env = process.env, shell, exec } = {}) {
  if (platform !== 'darwin' || typeof exec !== 'function') return null;
  let sh = shell || env.SHELL;
  if (!sh) { try { sh = os.userInfo().shell; } catch (e) { sh = null; } }
  if (!sh) return null;
  const fish = /(^|\/)fish$/.test(sh);
  const cmd = fish ? `printf "${MARK}%s${MARK}" (string join : $PATH)` : `printf "${MARK}%s${MARK}" "$PATH"`;
  try {
    const out = await exec(sh, ['-ilc', cmd], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
    const text = String(out && typeof out === 'object' && 'stdout' in out ? out.stdout : out);
    const a = text.indexOf(MARK);
    if (a < 0) return null;
    const b = text.indexOf(MARK, a + MARK.length);
    if (b < 0) return null;
    return text.slice(a + MARK.length, b) || null;
  } catch (e) {
    return null;
  }
}

/** As entradas do shell de login primeiro; depois as do PATH atual que faltarem. */
function mergePath(loginPath, current, sep = ':') {
  const seen = new Set();
  const out = [];
  for (const p of [...String(loginPath || '').split(sep), ...String(current || '').split(sep)]) {
    if (p && !seen.has(p)) { seen.add(p); out.push(p); }
  }
  return out.join(sep);
}

module.exports = { loginShellPath, mergePath };
