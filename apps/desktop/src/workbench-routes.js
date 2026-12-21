'use strict';
// Incremento 12: a bancada é uma página só (workbench.html) com várias áreas. Toda mensagem dela vem como
// { pane, msg }; aqui só se confere a forma. A validação de cada área continua a mesma de quando eram páginas separadas.
const PANES = Object.freeze(['sidebar', 'panel', 'status', 'log', 'conversa']);
const ACEITAS = new Set([...PANES, 'workbench']); // 'workbench': a própria bancada (layoutReady, layoutSave)
const COMANDOS_WORKBENCH = new Set(['layoutReady', 'layoutSave']);
const MAX_BYTES = 1024 * 1024;

const objeto = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

function routeWorkbench(post) {
  if (!objeto(post) || typeof post.pane !== 'string' || !ACEITAS.has(post.pane)) return null;
  const msg = post.msg;
  if (!objeto(msg)) return null;
  let tamanho;
  try { tamanho = Buffer.byteLength(JSON.stringify(msg), 'utf8'); } catch { return null; }
  if (tamanho > MAX_BYTES) return null;
  return { pane: post.pane, msg };
}

module.exports = { PANES, routeWorkbench, COMANDOS_WORKBENCH };
