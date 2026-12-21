'use strict';
// Bancada única (incremento 12): monta as telas nas áreas, roteia as mensagens por área e cuida das divisórias,
// dos atalhos, da barra de atividades e do layout (guardado em layout.json pelo processo principal).
(function () {
  var aidlc = window.aidlc;
  var L = window.WorkbenchLayout;
  var telas = window.AidlcScreens;
  var doc = document;
  var bancada = doc.getElementById('bancada');
  var areas = {
    sidebar: doc.getElementById('area-sidebar'),
    panel: doc.getElementById('area-panel'),
    bottom: doc.getElementById('area-bottom'),
    chat: doc.getElementById('area-chat'),
    status: doc.getElementById('area-status'),
  };
  var sashes = {};
  Array.prototype.forEach.call(doc.querySelectorAll('.sash'), function (s) { sashes[s.dataset.area] = s; });
  var MAC = /Mac/i.test(navigator.platform || navigator.userAgent || '');

  // ---------- Barramento: { pane, msg } para o principal; { pane, data } de volta ----------
  var apis = {};
  function paneApi(pane) {
    var ouvintes = [];
    var chave = 'aidlc-' + pane;
    var api = {
      postMessage: function (m) { aidlc.post({ pane: pane, msg: m }); },
      getState: function () {
        try { var b = sessionStorage.getItem(chave); return b == null ? undefined : JSON.parse(b); } catch (e) { return undefined; }
      },
      setState: function (s) { try { sessionStorage.setItem(chave, JSON.stringify(s)); } catch (e) { /* cota cheia */ } return s; },
      onMessage: function (fn) { if (typeof fn === 'function') ouvintes.push(fn); },
      entregar: function (data) { ouvintes.slice().forEach(function (fn) { fn(data); }); },
    };
    apis[pane] = api;
    return api;
  }
  aidlc.onMessage(function (env) {
    if (!env || typeof env !== 'object' || typeof env.pane !== 'string') return;
    var a = Object.prototype.hasOwnProperty.call(apis, env.pane) ? apis[env.pane] : null;
    if (a) a.entregar(env.data);
  });

  // ---------- Telas nas áreas ----------
  function raiz(area) {
    var r = doc.createElement('div');
    r.className = 'wb-root';
    area.appendChild(r);
    return r;
  }
  var bancadaApi = paneApi('workbench');
  var U = {};
  ['sidebar', 'panel'].forEach(function (pane) {
    var area = areas[pane];
    U[pane] = window.UI.createApp({ root: raiz(area), pane: pane, api: paneApi(pane), layer: area, scroller: area, idPrefix: pane === 'panel' ? '' : pane + '-' });
  });
  // O tour e as telas estendem a instância: monta os dois tours antes das telas (a lateral usa U.tourOffer).
  telas.tour(U.sidebar, 'sidebar');
  telas.tour(U.panel, 'panel');
  window.UI.sidebar = U.sidebar;
  window.UI.panel = U.panel;
  telas.sidebar(U.sidebar);
  telas.panel(U.panel);
  telas.status({ root: areas.status, api: paneApi('status'), layer: areas.status });
  telas.log({ root: areas.bottom, api: paneApi('log'), layer: areas.bottom });
  paneApi('conversa');
  (function chatVazio() {
    var h = U.panel.h;
    areas.chat.appendChild(h('div', { class: 'empty' }, U.panel.icon('message-square', 20), h('strong', {}, 'Chat'), h('span', {}, 'O chat chega no próximo incremento.')));
  })();

  // ---------- Layout ----------
  var layout = L.clone(L.DEFAULTS);
  var fechadasNoEstreito = { sidebar: true, chat: true }; // na janela estreita, as laterais começam fechadas
  var estreitoAntes = false;
  function viewport() { return { width: window.innerWidth, height: window.innerHeight }; }
  function estreito() { return window.innerWidth < L.LIMITS.narrow; }

  function visivel(area, f) {
    if (area === 'bottom') return !!f.show.bottom;
    if (f.overlay[area]) return !!layout.show[area] && !fechadasNoEstreito[area];
    return !!f.show[area];
  }

  function aplicar() {
    var vp = viewport();
    var narrow = estreito();
    if (narrow && !estreitoAntes) fechadasNoEstreito = { sidebar: true, chat: true };
    estreitoAntes = narrow;
    var f = L.fit(layout, vp);
    ['sidebar', 'chat', 'bottom'].forEach(function (a) {
      var ver = visivel(a, f);
      areas[a].hidden = !ver;
      var sobre = a !== 'bottom' && f.overlay[a];
      areas[a].classList.toggle('is-overlay', !!(sobre && ver));
      sashes[a].hidden = !ver || !!sobre;
      bancada.style.setProperty('--wb-' + a, f[a] + 'px');
      areas[a].style.setProperty('--wb-' + a, f[a] + 'px');
      var s = sashes[a];
      s.setAttribute('aria-valuenow', String(f[a]));
      s.setAttribute('aria-valuemin', String(L.LIMITS[a][0]));
      var max = Math.floor((a === 'bottom' ? vp.height : vp.width) * L.LIMITS[a][1]);
      s.setAttribute('aria-valuemax', String(Math.max(L.LIMITS[a][0], max)));
    });
    marcarAtividades();
  }

  var timerSalvar = 0;
  function salvar() {
    clearTimeout(timerSalvar);
    timerSalvar = setTimeout(function () { bancadaApi.postMessage({ type: 'host', command: 'layoutSave', layout: layout }); }, 300);
  }
  function mudar(novo) { layout = novo; aplicar(); salvar(); }

  function alternar(area) {
    var f = L.fit(layout, viewport());
    if (area !== 'bottom' && f.overlay[area]) {
      var aberta = visivel(area, f);
      if (!layout.show[area]) layout = L.toggle(layout, area); // mostrar na estreita sem mudar o tamanho
      fechadasNoEstreito[area] = aberta;
      aplicar();
      if (!aberta) focar(area);
      return;
    }
    mudar(L.toggle(layout, area));
  }
  function mostrar(area) {
    var f = L.fit(layout, viewport());
    if (!visivel(area, f)) alternar(area);
    focar(area);
  }
  function focar(area) {
    var el = areas[area];
    if (!el || el.hidden) return;
    var alvo = el.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    (alvo || el).focus({ preventScroll: true });
  }

  // ---------- Divisórias: arrasto, teclado, duplo clique ----------
  function tamanhoNoPonto(area, e) {
    if (area === 'sidebar') return e.clientX - areas.sidebar.getBoundingClientRect().left;
    if (area === 'chat') return areas.chat.getBoundingClientRect().right - e.clientX;
    return areas.bottom.getBoundingClientRect().bottom - e.clientY;
  }
  Object.keys(sashes).forEach(function (area) {
    var s = sashes[area];
    var col = s.getAttribute('aria-orientation') === 'vertical';
    s.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      s.setPointerCapture(e.pointerId);
      s.classList.add('is-dragging');
      doc.body.classList.add(col ? 'is-resizing-col' : 'is-resizing-row');
      function mover(ev) { layout = L.drag(layout, area, tamanhoNoPonto(area, ev), viewport()); aplicar(); }
      function soltar() {
        s.classList.remove('is-dragging');
        doc.body.classList.remove('is-resizing-col', 'is-resizing-row');
        s.removeEventListener('pointermove', mover);
        s.removeEventListener('pointerup', soltar);
        s.removeEventListener('pointercancel', soltar);
        salvar();
        if (!layout.show[area]) focar('panel'); // recolheu: o foco não fica numa divisória escondida
      }
      s.addEventListener('pointermove', mover);
      s.addEventListener('pointerup', soltar);
      s.addEventListener('pointercancel', soltar);
    });
    s.addEventListener('dblclick', function () { mudar(L.reset(layout, area)); });
    s.addEventListener('keydown', function (e) {
      var passo = e.shiftKey ? L.STEP_BIG : L.STEP;
      var mais = area === 'sidebar' ? 'ArrowRight' : area === 'chat' ? 'ArrowLeft' : 'ArrowUp';
      var menos = area === 'sidebar' ? 'ArrowLeft' : area === 'chat' ? 'ArrowRight' : 'ArrowDown';
      if (e.key === mais) { e.preventDefault(); mudar(L.step(layout, area, passo, viewport())); }
      else if (e.key === menos) { e.preventDefault(); mudar(L.step(layout, area, -passo, viewport())); }
      else if (e.key === 'Home') { e.preventDefault(); mudar(L.reset(layout, area)); }
    });
  });

  // ---------- Barra de atividades ----------
  var nav = doc.getElementById('atividades');
  var ATIVIDADES = [
    ['demandas', 'pipeline', 'Demandas (' + (MAC ? '⌘B' : 'Ctrl+B') + ')'],
    ['workflows', 'workflow', 'Workflows'],
    ['chat', 'message-square', 'Chat (' + (MAC ? '⌥⌘B' : 'Ctrl+Alt+B') + ')'],
    ['log', 'terminal', 'Log (' + (MAC ? '⌘J' : 'Ctrl+J') + ')'],
    ['config', 'settings', 'Configurações e equipe'],
  ];
  var botoes = {};
  ATIVIDADES.forEach(function (a, i) {
    var b = U.panel.h('button', { type: 'button', class: 'wb-atividade' + (a[0] === 'config' ? ' fim' : ''), 'data-atividade': a[0], title: a[2], 'aria-label': a[2] }, U.panel.icon(a[1], 20));
    b.addEventListener('click', function () { atividade(a[0]); });
    botoes[a[0]] = b;
    nav.appendChild(b);
  });
  var telaPainel = null; // 'workflows' | 'settings': a última pedida pela barra
  function atividade(qual) {
    if (qual === 'demandas') {
      var f = L.fit(layout, viewport());
      if (visivel('sidebar', f) && doc.activeElement && areas.sidebar.contains(doc.activeElement)) alternar('sidebar');
      else mostrar('sidebar');
    } else if (qual === 'chat') alternar('chat');
    else if (qual === 'log') alternar('bottom');
    else if (qual === 'workflows' || qual === 'config') {
      telaPainel = qual === 'workflows' ? 'workflows' : 'settings';
      U.panel.App.onNavigate(telaPainel, {});
      focar('panel');
    }
    marcarAtividades();
  }
  function marcarAtividades() {
    if (!botoes.demandas) return;
    var f = L.fit(layout, viewport());
    var tela = U.panel.App.ui && U.panel.App.ui.screen;
    var marcas = { demandas: visivel('sidebar', f), chat: visivel('chat', f), log: visivel('bottom', f), workflows: tela === 'workflows' || tela === 'editor', config: tela === 'settings' };
    Object.keys(botoes).forEach(function (k) {
      botoes[k].classList.toggle('is-active', !!marcas[k]);
      if (k === 'demandas' || k === 'chat' || k === 'log') botoes[k].setAttribute('aria-pressed', marcas[k] ? 'true' : 'false');
    });
  }
  new MutationObserver(function () { marcarAtividades(); }).observe(areas.panel, { childList: true });

  // ---------- Atalhos: Cmd (macOS) ou Ctrl ----------
  doc.addEventListener('keydown', function (e) {
    var mod = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (e.key === 'Escape') {
      var f = L.fit(layout, viewport());
      var fechou = false;
      ['sidebar', 'chat'].forEach(function (a) {
        if (f.overlay[a] && visivel(a, f) && !(doc.querySelector('dialog[open]'))) { fechadasNoEstreito[a] = true; fechou = true; }
      });
      if (fechou) { aplicar(); focar('panel'); }
      return;
    }
    if (!mod) return;
    var code = e.code;
    if (code === 'KeyB' && !e.altKey && !e.shiftKey) { e.preventDefault(); alternar('sidebar'); }
    else if ((code === 'KeyB' || code === 'KeyI') && e.altKey && !e.shiftKey) { e.preventDefault(); alternar('chat'); }
    else if (code === 'KeyJ' && !e.altKey && !e.shiftKey) { e.preventDefault(); alternar('bottom'); }
    else if (code === 'KeyE' && e.shiftKey && !e.altKey) { e.preventDefault(); mostrar('sidebar'); }
  }, true);
  // Na janela estreita, clicar fora de uma área sobreposta a fecha.
  doc.addEventListener('pointerdown', function (e) {
    var f = L.fit(layout, viewport());
    var mudou = false;
    ['sidebar', 'chat'].forEach(function (a) {
      if (!f.overlay[a] || !visivel(a, f)) return;
      if (areas[a].contains(e.target) || nav.contains(e.target) || (e.target.closest && e.target.closest('dialog'))) return;
      fechadasNoEstreito[a] = true;
      mudou = true;
    });
    if (mudou) aplicar();
  });

  window.addEventListener('resize', aplicar);
  bancadaApi.onMessage(function (m) {
    if (m && m.type === 'layout' && m.layout) { layout = L.clone(m.layout); aplicar(); }
  });
  aplicar();
  bancadaApi.postMessage({ type: 'host', command: 'layoutReady' });
})();
