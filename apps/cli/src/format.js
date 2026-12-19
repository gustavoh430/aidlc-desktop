'use strict';
// Saída humana do comando: reaproveita o texto do @aidlc/mcp. Sem cores
// quando stdout não é TTY; no TTY, só destaca "Sua vez" em negrito.
const { formatResult } = require('@aidlc/mcp/src/format');

function formatForCli(method, result, { tty = false } = {}) {
  const text = formatResult(method, result);
  return tty ? text.split('Sua vez').join('\x1b[1mSua vez\x1b[22m') : text;
}

module.exports = { formatForCli };
