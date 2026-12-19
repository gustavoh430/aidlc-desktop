'use strict';
/** Nunca deixa um token ou credencial passar para log ou mensagem. */
function redact(text) {
  return String(text == null ? '' : text)
    .replace(/\b(gh[pousr]|github_pat)_[A-Za-z0-9_]+/g, '[token oculto]')
    .replace(/\b(bearer|token|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [oculto]')
    .replace(/\b([A-Za-z_]*(?:token|secret|password|passwd|key)[A-Za-z_]*)\s*[=:]\s*["']?[^\s"']+/gi, '$1=[oculto]');
}
module.exports = { redact };
