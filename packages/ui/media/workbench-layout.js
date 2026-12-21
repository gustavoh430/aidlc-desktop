/* Regras de layout da bancada (incremento 12): funções puras, sem DOM.
   UMD simples: window.WorkbenchLayout no navegador, module.exports no Node (testes e processo principal). */
(function (root) {
  'use strict';
  const DEFAULTS = Object.freeze({ sidebar: 300, chat: 380, bottom: 220, show: Object.freeze({ sidebar: true, chat: true, bottom: false }) });
  const LIMITS = Object.freeze({ sidebar: [220, 0.5], chat: [300, 0.6], bottom: [120, 0.7], center: 360, collapseSlack: 40, narrow: 900, activity: 48, status: 24 });
  const AREAS = ['sidebar', 'chat', 'bottom'];
  const STEP = 16;
  const STEP_BIG = 64;

  function clone(l) {
    const b = l || DEFAULTS;
    return { sidebar: b.sidebar, chat: b.chat, bottom: b.bottom, show: { sidebar: !!b.show.sidebar, chat: !!b.show.chat, bottom: !!b.show.bottom } };
  }
  // Máximo relativo: fração da largura (ou altura, no painel inferior) da janela.
  function maxOf(area, viewport) {
    const [, frac] = LIMITS[area];
    const total = area === 'bottom' ? (viewport && viewport.height) : (viewport && viewport.width);
    return Number.isFinite(total) && total > 0 ? Math.floor(total * frac) : Infinity;
  }
  function clampSize(area, size, viewport) {
    const [min] = LIMITS[area];
    return Math.round(Math.max(min, Math.min(size, Math.max(min, maxOf(area, viewport)))));
  }

  /** Arrasto: abaixo de (mínimo − 40) recolhe; senão o tamanho fica entre o mínimo e o máximo relativo. */
  function drag(layout, area, size, viewport) {
    const l = clone(layout);
    if (!AREAS.includes(area) || !Number.isFinite(size)) return l;
    const [min] = LIMITS[area];
    if (size < min - LIMITS.collapseSlack) { l.show[area] = false; return l; }
    l.show[area] = true;
    l[area] = clampSize(area, size, viewport);
    return l;
  }
  /** Teclado na divisória: ±16 (Shift: ±64), sem recolher. */
  function step(layout, area, delta, viewport) {
    const l = clone(layout);
    if (!AREAS.includes(area) || !Number.isFinite(delta)) return l;
    l.show[area] = true;
    l[area] = clampSize(area, l[area] + delta, viewport);
    return l;
  }
  function toggle(layout, area) {
    const l = clone(layout);
    if (AREAS.includes(area)) l.show[area] = !l.show[area];
    return l;
  }
  /** Duplo clique ou Home: tamanho padrão. */
  function reset(layout, area) {
    const l = clone(layout);
    if (AREAS.includes(area)) { l[area] = DEFAULTS[area]; l.show[area] = true; }
    return l;
  }

  /** Tamanhos efetivos para uma janela: o centro nunca fica abaixo de 360; em menos de 900 de largura, as laterais sobrepõem. */
  function fit(layout, viewport) {
    const l = clone(layout);
    const width = viewport && Number.isFinite(viewport.width) ? viewport.width : 1440;
    const height = viewport && Number.isFinite(viewport.height) ? viewport.height : 900;
    const out = { sidebar: l.sidebar, chat: l.chat, bottom: l.bottom, show: l.show, overlay: { sidebar: false, chat: false } };
    out.bottom = clampSize('bottom', l.bottom, { height });
    const util = width - LIMITS.activity;
    if (width < LIMITS.narrow) {
      const cap = Math.max(LIMITS.sidebar[0], Math.floor(util * 0.9));
      out.sidebar = Math.min(clampSize('sidebar', l.sidebar, { width: Infinity }), cap);
      out.chat = Math.min(clampSize('chat', l.chat, { width: Infinity }), cap);
      out.overlay = { sidebar: true, chat: true };
      return out;
    }
    out.sidebar = clampSize('sidebar', l.sidebar, { width });
    out.chat = clampSize('chat', l.chat, { width });
    const room = util - LIMITS.center;
    const used = () => (out.show.sidebar ? out.sidebar : 0) + (out.show.chat ? out.chat : 0);
    // 1º encolhe o chat até o mínimo, 2º a lateral; se ainda não couber, esconde o chat e depois a lateral.
    if (used() > room && out.show.chat) out.chat = Math.max(LIMITS.chat[0], out.chat - (used() - room));
    if (used() > room && out.show.sidebar) out.sidebar = Math.max(LIMITS.sidebar[0], out.sidebar - (used() - room));
    if (used() > room && out.show.chat) out.show.chat = false;
    if (used() > room && out.show.sidebar) out.show.sidebar = false;
    return out;
  }

  const api = { DEFAULTS, LIMITS, AREAS, STEP, STEP_BIG, fit, drag, step, toggle, reset, clone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkbenchLayout = api;
})(typeof window !== 'undefined' ? window : globalThis);
