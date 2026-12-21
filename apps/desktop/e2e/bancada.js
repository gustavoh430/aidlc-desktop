'use strict';
// Incremento 12: a janela principal é uma página só (workbench.html). Este adaptador devolve, para cada área,
// um objeto com a parte da API de página que os specs usam: locator, getBy*, evaluate, screenshot, keyboard.
// No evaluate, `window.aidlc` passa a ser o canal daquela área ({ pane, msg } para o principal, { pane, data } de volta)
// e `window.UI` a instância da área: o código dos specs continua o mesmo de quando cada área era uma página.
const { expect } = require('@playwright/test');

const AREAS = { sidebar: ['area-sidebar', 'sidebar'], panel: ['area-panel', 'panel'], status: ['area-status', 'status'], chat: ['area-chat', 'conversa'], bottom: ['area-bottom', 'log'] };

function expressao(fn, arg, pane) {
  const src = String(fn).replace(/window\.aidlc\./g, '__aidlc.').replace(/window\.UI\./g, '__ui.');
  return `(() => {
    const P = ${JSON.stringify(pane)};
    const __aidlc = {
      post: (m) => window.aidlc.post({ pane: P, msg: m }),
      onMessage: (cb) => window.aidlc.onMessage((e) => { if (e && e.pane === P) cb(e.data); }),
    };
    const __ui = (window.UI && window.UI[P]) || window.UI;
    return (${src})(${arg === undefined ? '' : JSON.stringify(arg)});
  })()`;
}

function area(page, id, pane) {
  const raiz = page.locator(`#${id}`);
  return {
    page,
    raiz,
    pane,
    locator: (sel, o) => raiz.locator(sel, o),
    getByRole: (...a) => raiz.getByRole(...a),
    getByText: (...a) => raiz.getByText(...a),
    getByLabel: (...a) => raiz.getByLabel(...a),
    evaluate: (fn, arg) => page.evaluate(expressao(fn, arg, pane)),
    screenshot: (o) => page.screenshot(o),
    keyboard: page.keyboard,
    url: () => page.url(),
  };
}

const ehBancada = (p) => p.url().endsWith('/workbench.html');

/** Espera exatamente 1 bancada aberta e devolve a página e as áreas. */
async function abrirBancada(app) {
  await expect.poll(() => app.windows().filter(ehBancada).length, { timeout: 30_000 }).toBe(1);
  const page = app.windows().find(ehBancada);
  await page.locator('#area-panel .wb-root > *').first().waitFor({ timeout: 30_000 });
  const out = { page };
  for (const [nome, [id, pane]] of Object.entries(AREAS)) out[nome] = area(page, id, pane);
  return out;
}

module.exports = { abrirBancada, ehBancada };
