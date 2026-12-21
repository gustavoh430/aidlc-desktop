/* 0.12.0–0.13.0: tours guiados (RN-125 a RN-132). Faixa de oferta na sidebar, balão com destaque sobre o elemento
   real (também dentro dos diálogos), navegação por teclado e a tela de Ajuda do painel.
   Código nosso, sem biblioteca: estilos só por classe e CSSOM (CSP estrito). */
// Incremento 12: montável. KIND é a área ('sidebar' ou 'panel'); os IDs do balão levam o prefixo da área na bancada.
window.AidlcScreens = window.AidlcScreens || {};
window.AidlcScreens.tour = function mountTour(U, KIND) {
  'use strict';
  const { App, h, icon } = U;
  const TITLE_ID = `${U.idPrefix}tour-title`;
  const BODY_ID = `${U.idPrefix}tour-body`;
  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const send = (op, extra) => U.ui('tour', Object.assign({ op }, extra || {}));
  App.tour = null;

  U.startTour = (tourId, chapterId) => send('start', { tourId, chapterId: chapterId || null });
  U.openHelp = (from) => U.ui('openPanel', { screen: 'help', params: { helpFrom: from || null } });

  // ---------- Faixa de oferta (primeira abertura e depois de "Agora não") ----------
  U.tourOffer = function tourOffer() {
    const t = App.tour;
    if (KIND !== 'sidebar' || !t || !t.offer || t.active) return null;
    const pending = !!App.view.setupRequired;
    return h('section', { class: 'card col gap8 tour-offer', 'aria-label': 'Tours guiados' },
      h('div', { class: 'row gap4' }, icon('play', 14), h('strong', {}, pending ? 'Quer ajuda com o cadastro?' : 'Quer conhecer o PACO?')),
      h('p', { class: 'small' }, pending
        ? 'O tour explica cada campo enquanto você cadastra a squad de verdade. Leva uns 4 minutos.'
        : 'Um tour curto pela tela inicial, com dados fictícios. Nada vai para o repositório da squad nem para o Teams.'),
      h('div', { class: 'row gap4 wrap' },
        h('button', { class: 'btn small', onclick: () => U.startTour(pending ? 'cadastro' : 'inicio') }, pending ? 'Fazer o tour do cadastro' : 'Fazer o tour'),
        h('button', { class: 'btn small ghost', onclick: () => send('later') }, 'Agora não'),
        h('button', { class: 'btn small ghost', onclick: () => send('decline') }, 'Não mostrar de novo')),
      h('p', { class: 'muted small' }, 'Todos os tours ficam na Ajuda (ícone ?).'));
  };

  // ---------- Ajuda (painel) ----------
  const help = { q: '' };
  U.helpView = function helpView(from) {
    const t = App.tour || {};
    const cat = t.catalog || { groups: [], tours: [], soon: [] };
    const q = help.q.trim().toLowerCase();
    const hit = (x) => !q || `${x.title} ${x.question} ${(x.chapters || []).map((c) => c.title).join(' ')}`.toLowerCase().includes(q);
    const running = t.active && t.step ? t.step : null;
    const status = (x) => {
      const p = x.progress;
      if (running && running.tourId === x.id) return h('span', { class: 'badge info' }, 'Aberto agora');
      if (p && p.status === 'done') return h('span', { class: 'badge ok' }, 'Concluído');
      if (p && p.status === 'left') return h('span', { class: 'badge warn' }, 'Parou no meio');
      return h('span', { class: 'badge outline' }, 'Não visto');
    };
    const resumeChapter = (x) => (x.progress && x.progress.status === 'left' ? x.chapters.find((c) => c.id === x.progress.chapter) : null);
    const tourCard = (x) => {
      const resume = resumeChapter(x);
      return h('article', { class: 'card col gap8 help-tour', 'aria-label': x.title },
        h('div', { class: 'row' }, h('strong', { class: 'grow' }, x.title), status(x)),
        h('span', { class: 'small' }, x.question),
        h('span', { class: 'muted small' }, `${x.steps} passos · uns ${x.minutes} min${x.guide ? ' · com a squad pendente, roda nas telas reais' : ' · modo demo, nada é gravado'}`),
        h('div', { class: 'row gap4 wrap' },
          h('button', { class: 'btn small', onclick: () => U.startTour(x.id) }, icon('play', 12), x.progress && x.progress.status === 'done' ? 'Ver de novo' : 'Começar'),
          resume ? h('button', { class: 'btn small secondary', onclick: () => U.startTour(x.id, resume.id) }, `Continuar em "${resume.title}"`) : null),
        x.chapters.length ? h('ol', { class: 'help-chapters' }, x.chapters.map((c, i) => h('li', { class: 'row' },
          h('span', { class: 'muted mono' }, `${i + 1}.`), h('span', { class: 'grow' }, c.title), h('span', { class: 'muted small' }, `${c.steps} passos`),
          h('button', { class: 'btn small ghost', 'aria-label': `Abrir o capítulo ${c.title}`, onclick: () => U.startTour(x.id, c.id) }, 'Abrir')))) : null);
    };
    const forHere = from ? cat.tours.filter((x) => (x.screens || []).includes(from) && hit(x)) : [];
    const groups = cat.groups.map((g) => {
      const list = cat.tours.filter((x) => x.group === g.id && hit(x));
      const soon = g.id === 'config' ? cat.soon.filter(hit) : [];
      if (!list.length && !soon.length) return null;
      return h('section', { class: 'col gap8' }, h('h2', {}, g.title),
        list.map(tourCard),
        soon.length ? h('div', { class: 'col gap4' },
          h('p', { class: 'muted small' }, 'Chegam na versão 0.14.0, cada um do começo ao fim do fluxo no painel:'),
          soon.map((x) => h('div', { class: 'card tight row' }, h('span', { class: 'grow col gap4' }, h('span', {}, x.title), h('span', { class: 'muted small' }, x.question)),
            h('span', { class: 'badge outline' }, 'Em breve')))) : null);
    }).filter(Boolean);
    return [
      h('div', { class: 'page-h' }, h('div', { class: 'col gap4 grow' }, h('h1', {}, 'Ajuda'),
        h('span', { class: 'muted' }, 'Tours guiados por funcionalidade. Os de demanda e configuração usam o modo demo: nada vai para o repositório nem para o Teams.'))),
      h('input', { id: 'help-q', type: 'search', 'data-tour': 'help-search', placeholder: 'Buscar: "pular uma fase", "trava", "membros"…', 'aria-label': 'Buscar nos tours', value: help.q,
        oninput: (e) => { help.q = e.target.value; U.rerender(); } }),
      running ? h('div', { class: 'note row' }, h('span', { class: 'grow' }, `Tour aberto: ${running.tourTitle} · passo ${running.index + 1} de ${running.total}.`),
        h('button', { class: 'btn small ghost', onclick: () => send('exit') }, 'Sair do tour')) : null,
      forHere.length ? h('section', { class: 'col gap8' }, h('h2', {}, 'Para a tela em que você estava'), forHere.map(tourCard)) : null,
      h('div', { class: 'col gap16', 'data-tour': 'help-list' }, groups.length ? groups : h('div', { class: 'empty' }, 'Nenhum tour com esse termo.')),
    ];
  };

  // ---------- Destaque + balão ----------
  const ring = h('div', { class: 'tour-ring', 'aria-hidden': 'true' });
  const pop = h('div', { class: 'tour-pop', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': TITLE_ID, 'aria-describedby': BODY_ID });
  ring.hidden = true;
  pop.hidden = true;
  U.layer.append(ring, pop);

  let shownKey = null;   // passo cujo conteúdo está no balão
  let scrolledKey = null; // passo cujo elemento já foi trazido para a vista
  let raf = 0;

  const current = () => { const t = App.tour; return t && t.active && t.step ? t.step : null; };
  const here = (st) => st && st.view === KIND;
  const openDialog = () => U.layer.querySelector('dialog[open]');

  function fill(st, inDialog) {
    const elsewhere = !here(st);
    const where = st.view === 'panel' ? 'no painel de configuração' : 'na barra lateral do AI-DLC';
    // 0.14.1: na outra tela, só um aviso de onde o tour está, sem repetir os botões do balão
    if (elsewhere) {
      pop.replaceChildren(
        h('div', { class: 'row small muted wrap' },
          h('span', { class: `badge ${st.mode === 'demo' ? 'info' : 'ok'}` }, st.mode === 'demo' ? 'DEMO' : 'GUIA'),
          h('span', { class: 'grow' }, `Tour em andamento ${where}`)),
        h('p', { id: BODY_ID, class: 'small' }, `Passo ${st.index + 1} de ${st.total}: ${st.title}`),
        h('div', { class: 'row gap4 tour-actions' }, h('span', { class: 'spacer' }),
          h('button', { class: 'btn small secondary', onclick: () => send('show') }, st.view === 'panel' ? 'Mostrar o painel' : 'Mostrar a barra lateral')));
      pop.classList.add('compact');
      return;
    }
    const waiting = st.wait && !st.met; // passo que espera uma ação: sem Próximo, nem no lembrete da outra tela
    const next = st.last
      ? h('button', { class: 'btn small', onclick: () => send('finish') }, icon('check', 12), 'Concluir')
      : waiting ? null : h('button', { class: 'btn small', onclick: () => send('next') }, 'Próximo', icon('chevron-right', 12));
    const body = inDialog && st.dialog ? st.dialog.body : elsewhere ? `Este passo está ${where}.` : st.body;
    pop.replaceChildren(...[
      h('div', { class: 'row small muted wrap' },
        h('span', { class: `badge ${st.mode === 'demo' ? 'info' : 'ok'}` }, st.mode === 'demo' ? 'DEMO' : 'GUIA'),
        h('span', { class: 'grow' }, st.chapters > 1 ? `${st.chapterTitle} · ${st.index + 1} de ${st.total}` : `Passo ${st.index + 1} de ${st.total}`)),
      h('h2', { id: TITLE_ID, tabindex: '-1' }, elsewhere ? `${st.title} (${where})` : st.title),
      h('p', { id: BODY_ID, class: 'small' }, body),
      waiting && !inDialog && !elsewhere ? h('div', { class: 'note small tour-wait', role: 'status' }, st.waitText) : null,
      h('div', { class: 'row gap4 tour-actions wrap' },
        h('button', { class: 'btn small ghost', onclick: () => send('exit') }, 'Sair'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small secondary', disabled: st.first, onclick: () => send('back') }, icon('chevron-left', 12), 'Voltar'),
        waiting && st.canAuto && st.mode === 'demo' && !inDialog && !elsewhere ? h('button', { class: 'btn small secondary', title: 'O tour faz esta ação por você', onclick: () => send('doit') }, 'Faça por mim') : null,
        next),
      st.last && st.nextTour ? h('button', { class: 'btn small block', onclick: () => send('nextTour') }, `Próximo tour: ${st.nextTour.title}`, icon('chevron-right', 12)) : null,
    ].filter(Boolean)); // replaceChildren escreveria "null" como texto
    pop.classList.toggle('compact', elsewhere);
  }

  function place() {
    raf = 0;
    const st = current();
    // Passo em outra tela: a sidebar mostra um lembrete pequeno; o painel não mostra nada.
    if (!st || (!here(st) && KIND !== 'sidebar')) { ring.hidden = true; pop.hidden = true; shownKey = null; return; }
    // Diálogo aberto (Devolver, Pular…): o balão vai para dentro dele, que fica por cima de tudo.
    const dlg = here(st) ? openDialog() : null;
    const host = dlg || U.layer;
    if (pop.parentNode !== host) { host.append(ring, pop); shownKey = null; }
    const inDialog = !!(dlg && st.dialog);
    const key = `${st.tourId}|${st.index}|${st.view}|${st.met ? 1 : 0}|${inDialog ? 1 : 0}`;
    if (key !== shownKey) {
      const moved = !shownKey || shownKey.split('|').slice(0, 3).join('|') !== key.split('|').slice(0, 3).join('|');
      fill(st, inDialog); shownKey = key; pop.hidden = false;
      if (moved && !dlg) setTimeout(() => { const t = document.getElementById(TITLE_ID); if (t) t.focus({ preventScroll: true }); }, 0);
    }
    if (dlg && !inDialog) { ring.hidden = true; pop.hidden = true; return; } // diálogo sem passo próprio: sai da frente
    pop.hidden = false;
    const sel = inDialog ? st.dialog.anchor : st.anchor;
    const el = here(st) && sel ? (dlg || U.scope).querySelector(sel) : null;
    if (el && scrolledKey !== key) {
      scrolledKey = key;
      el.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
      [250, 600, 1000].forEach((ms) => setTimeout(schedule, ms)); // a rolagem suave termina depois do primeiro desenho
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = Math.min(320, vw - 16);
    pop.style.width = `${pw}px`;
    const ph = pop.offsetHeight;
    if (!el) {
      ring.hidden = true;
      pop.style.left = `${Math.max(8, (vw - pw) / 2)}px`;
      pop.style.top = `${KIND === 'sidebar' && !here(st) ? vh - ph - 12 : Math.max(8, Math.min(96, vh - ph - 8))}px`;
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 4;
    ring.hidden = false;
    Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    // Dentro de um diálogo, o balão fica fora da caixa dele (acima ou abaixo) para não cobrir os botões.
    const box = inDialog ? dlg.getBoundingClientRect() : r;
    const below = vh - box.bottom - 12 >= ph;
    const above = box.top - 12 >= ph;
    // 0.14.1: sem espaço embaixo, rola a tela para abrir espaço em vez de pular para cima do elemento (o balão
    // cobria a linha nova ao adicionar membro). O passo pode pedir o balão acima (ex.: tabela com botão logo abaixo).
    const wantAbove = st.place === 'above' && above;
    if (!below && !wantAbove && !inDialog) {
      const se = U.scroller;
      const need = Math.ceil(ph + 12 - (vh - box.bottom));
      const room = se.scrollHeight - se.scrollTop - se.clientHeight;
      if (need > 0 && room >= need && box.top - need >= 0) { se.scrollTop += need; schedule(); return; }
    }
    const top = wantAbove ? box.top - ph - 10 : below ? box.bottom + 10 : above ? box.top - ph - 10 : Math.max(8, vh - ph - 8);
    pop.style.top = `${top}px`;
    pop.style.left = `${Math.max(8, Math.min(inDialog ? box.left : r.left, vw - pw - 8))}px`;
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(place); };

  new MutationObserver(schedule).observe(U.scope, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  window.addEventListener('scroll', schedule, { passive: true, capture: true });
  document.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !current() || pop.hidden || openDialog()) return;
    e.preventDefault();
    send('exit');
  });

  U.onMessage((m) => {
    if (!m || m.type !== 'tour') return;
    const before = JSON.stringify(App.tour);
    App.tour = { offer: !!m.offer, active: !!m.active, step: m.step || null, catalog: m.catalog || null };
    if (!App.tour.active) shownKey = null;
    if (before !== JSON.stringify(App.tour)) U.rerender();
    schedule();
  });
};
