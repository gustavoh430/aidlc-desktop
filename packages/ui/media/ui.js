/* Utilitários compartilhados pelas webviews. Renderização só com DOM + textContent (sem innerHTML). */
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SVG_TAGS = new Set(['svg', 'circle', 'path', 'rect', 'g', 'line', 'polyline']);

  const App = {
    view: null,
    revision: 0,
    ui: Object.assign({}, vscode.getState() || {}),
    render: () => {},
    onNavigate: () => {},
    onState: () => {},
  };

  function saveUi() { vscode.setState(App.ui); }

  // ---------- DOM ----------
  function h(tag, props, ...children) {
    const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
    let value;
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k === 'value') value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'selected') el.selected = !!v;
      else if (k === 'disabled') el.disabled = !!v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    append(el, children);
    if (value !== undefined) el.value = value;
    if (tag === 'span' || tag === 'div' || tag === 'p') decorate(el);
    return el;
  }
  function append(el, children) {
    for (const c of children) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) append(el, c);
      else if (c instanceof Node) el.appendChild(c);
      else el.appendChild(document.createTextNode(String(c)));
    }
  }

  // Ícones Lucide (24px, traço 2), os mesmos da página 00 do Figma. Formas convertidas em path.
  const CIR = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
  const RECT = (x, y, w, hh, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${hh - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(hh - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
  const ICONS = {
    lock: [RECT(3, 11, 18, 11, 2), 'M7 11V7a5 5 0 0 1 10 0v4'],
    'lock-open': [RECT(3, 11, 18, 11, 2), 'M7 11V7a5 5 0 0 1 9.9-1'],
    check: ['M20 6 9 17l-5-5'],
    circle: [CIR(12, 12, 10)],
    'circle-play': [CIR(12, 12, 10), 'M10 8l6 4-6 4z'],
    'circle-check': [CIR(12, 12, 10), 'm9 12 2 2 4-4'],
    'circle-x': [CIR(12, 12, 10), 'm15 9-6 6', 'm9 9 6 6'],
    info: [CIR(12, 12, 10), 'M12 16v-4', 'M12 8h.01'],
    help: [CIR(12, 12, 10), 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01'],
    eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', CIR(12, 12, 3)],
    'skip-forward': ['M5 4l10 8-10 8z', 'M19 5v14'],
    'chevron-right': ['m9 18 6-6-6-6'],
    'chevron-left': ['m15 18-6-6 6-6'],
    'chevron-up': ['m18 15-6-6-6 6'],
    'chevron-down': ['m6 9 6 6 6-6'],
    x: ['M18 6 6 18', 'm6 6 12 12'],
    plus: ['M5 12h14', 'M12 5v14'],
    play: ['M6 3l14 9-14 9z'],
    square: [RECT(3, 3, 18, 18, 2)],
    'triangle-alert': ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
    grip: [CIR(9, 12, 1), CIR(9, 5, 1), CIR(9, 19, 1), CIR(15, 12, 1), CIR(15, 5, 1), CIR(15, 19, 1)],
    'external-link': ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
    store: ['m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7', 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8', 'M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4', 'M2 7h20', 'M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7'],
    settings: ['M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z', CIR(12, 12, 3)],
    workflow: [RECT(3, 3, 8, 8, 2), 'M7 11v4a2 2 0 0 0 2 2h4', RECT(13, 13, 8, 8, 2)],
    package: ['M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z', 'M12 22V12', 'm3.3 7 7.7 4.7a2 2 0 0 0 2 0L20.7 7', 'm7.5 4.27 9 5.15'],
    'message-square': ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
    pencil: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'm15 5 4 4'],
    undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
    refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
    'git-branch': ['M6 3v12', CIR(18, 6, 3), CIR(6, 18, 3), 'M18 9a9 9 0 0 1-9 9'],
    'git-compare': [CIR(18, 18, 3), CIR(6, 6, 3), 'M13 6h3a2 2 0 0 1 2 2v7', 'M11 18H8a2 2 0 0 1-2-2V9'],
    'file-text': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
    sparkles: ['M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z', 'M20 3v4', 'M22 5h-4'],
    bot: ['M12 8V4H8', RECT(4, 8, 16, 12, 2), 'M2 14h2', 'M20 14h2', 'M15 13v2', 'M9 13v2'],
    search: [CIR(11, 11, 8), 'm21 21-4.3-4.3'],
    users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', CIR(9, 7, 4), 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
    'arrow-right': ['M5 12h14', 'm12 5 7 7-7 7'],
    'arrow-left': ['m12 19-7-7 7-7', 'M19 12H5'],
    trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
    copy: [RECT(8, 8, 14, 14, 2), 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
    upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
    activity: ['M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2'],
  };
  // Nomes herdados da v1 → ícone Lucide equivalente
  const ALIAS = { skip: 'skip-forward', chevron: 'chevron-right', up: 'chevron-up', down: 'chevron-down', back: 'chevron-left', stop: 'square', warn: 'triangle-alert', ext: 'external-link', gear: 'settings', flow: 'workflow', box: 'package', chat: 'message-square', edit: 'pencil', sync: 'refresh', git: 'git-branch' };
  function icon(name, size) {
    const s = size || 16;
    const d = ICONS[name] || ICONS[ALIAS[name]] || ICONS.circle;
    return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico-svg' },
      d.map((x) => h('path', { d: x })));
  }

  // Badge (Figma · Badge): ícone 12 + texto 11 Medium; o ícone vem do rótulo conhecido ou da variante.
  const BADGE_ICON = {
    'Bloqueada': 'lock', 'Pronta': 'circle-play', 'Em revisão': 'eye', 'Aprovada': 'circle-check', 'Pulada': 'skip-forward', 'Rascunho': 'file-text',
    'Publicado': 'circle-check', 'Publicada': 'circle-check', 'Simulado': 'info', 'Aviso': 'triangle-alert', 'Erro': 'circle-x', 'Somente leitura': 'lock',
    'Concluída': 'circle-check', 'Travada': 'lock', 'Substituída': 'undo', 'Devolvida': 'undo', 'Executando': 'play', 'Arquivado': 'package', 'Bloqueado': 'lock', 'Falhou': 'circle-x', 'Sua vez': 'circle-play', 'Concluído': 'circle-check', 'Em andamento': 'circle-play', 'Padrão': 'circle-check', 'Local': 'lock',
  };
  const VARIANT_ICON = { ok: 'circle-check', warn: 'triangle-alert', danger: 'circle-x', info: 'info' };
  function decorate(el) {
    const cls = ` ${el.getAttribute('class') || ''} `;
    if (cls.includes(' badge ') && !el.querySelector('svg')) {
      const text = el.textContent.trim();
      const known = Object.keys(BADGE_ICON).find((k) => text === k || text.startsWith(`${k} `) || text.startsWith(`${k} ·`));
      const variant = Object.keys(VARIANT_ICON).find((v) => cls.includes(` ${v} `));
      const ic = known ? BADGE_ICON[known] : variant ? VARIANT_ICON[variant] : null;
      if (ic) el.insertBefore(icon(ic, 12), el.firstChild);
    } else if (cls.includes(' note ')) {
      const variant = cls.includes(' neutral ') ? 'lock' : cls.includes(' warn ') ? 'triangle-alert' : cls.includes(' danger ') ? 'circle-x' : cls.includes(' ok ') ? 'circle-check' : 'info';
      const body = h('div', { class: 'note-body' });
      while (el.firstChild) body.appendChild(el.firstChild);
      el.appendChild(h('span', { class: 'note-ico' }, icon(variant, 14)));
      el.appendChild(body);
    }
  }

  // ---------- Anel de progresso (RN-56) ----------
  const R = 6; const C = 2 * Math.PI * R;
  function ring(progress, done) {
    const p = Math.max(0, Math.min(100, progress || 0));
    return h('svg', { class: `ring${done ? ' done' : ''}`, width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      h('circle', { class: 'track', cx: 8, cy: 8, r: R, fill: 'none', 'stroke-width': 2.5 }),
      h('circle', { class: 'arc', cx: 8, cy: 8, r: R, fill: 'none', 'stroke-width': 2.5, 'stroke-linecap': 'round', transform: 'rotate(-90 8 8)', 'stroke-dasharray': `${(C * p) / 100} ${C}` }));
  }
  function stepLabel(status, progress) {
    if (status === 'done') return 'Concluído 100%';
    if (status === 'failed') return 'Falhou';
    if (status === 'skipped') return 'Não rodou';
    if (status === 'running') return `Executando ${progress}%`;
    return 'Aguardando 0%';
  }
  /** Indicador com anel + texto; `key` permite atualizar no lugar a cada mensagem de progresso. */
  function progressView(status, progress, key) {
    const done = status === 'done';
    return h('span', { class: `status ${done ? 'st-done' : status === 'running' ? 'st-running' : status === 'failed' ? 'st-failed' : 'st-locked'}`, dataset: key ? { prog: key } : undefined },
      ring(done ? 100 : progress, done), h('span', { class: 'lbl' }, stepLabel(status, progress)));
  }
  function updateProgressEl(el, status, progress) {
    const done = status === 'done';
    const arc = el.querySelector('.arc');
    const svg = el.querySelector('.ring');
    if (arc) arc.setAttribute('stroke-dasharray', `${(C * (done ? 100 : progress)) / 100} ${C}`);
    if (svg) svg.setAttribute('class', `ring${done ? ' done' : ''}`);
    el.setAttribute('class', `status ${done ? 'st-done' : status === 'running' ? 'st-running' : status === 'failed' ? 'st-failed' : 'st-locked'}`);
    const lbl = el.querySelector('.lbl');
    if (lbl) lbl.textContent = stepLabel(status, progress);
  }
  const announced = {};
  function applyProgress(msg) {
    // atualiza a cópia local do estado
    const st = App.view && App.view.state;
    const d = st && st.demands.find((x) => x.id === msg.demandId);
    const inst = d && d.phases.find((p) => p.phaseId === msg.phaseId);
    if (inst && inst.status === 'running') inst.run = msg.run;
    const base = `${msg.demandId}|${msg.phaseId}`;
    document.querySelectorAll('[data-prog]').forEach((el) => {
      const k = el.dataset.prog;
      if (k === `${base}|phase`) updateProgressEl(el, msg.run.progress >= 100 ? 'done' : 'running', msg.run.progress);
      else if (k.startsWith(`${base}|`)) {
        const i = parseInt(k.slice(base.length + 1), 10);
        const s = msg.run.steps[i];
        if (s) updateProgressEl(el, s.status, s.progress);
      }
    });
    const q = Math.floor(msg.run.progress / 25);
    if (announced[base] !== q) { // leitores de tela: a cada 25%
      announced[base] = q;
      const name = phaseName(d, msg.phaseId);
      sr(`${name}: ${msg.run.progress >= 100 ? 'concluída' : `executando ${msg.run.progress}%`}`);
    }
  }

  // ---------- Status de fase ----------
  const PHASE_STATUS = {
    locked: { label: 'Bloqueada', icon: 'lock' },
    ready: { label: 'Pronta', icon: 'circle-play' },
    running: { label: 'Executando', icon: 'play' },
    review: { label: 'Em revisão', icon: 'eye' },
    approved: { label: 'Aprovada', icon: 'circle-check' },
    skipped: { label: 'Pulada', icon: 'skip' },
    failed: { label: 'Falhou', icon: 'circle-x' },
  };
  function phaseStatus(status, inst) {
    const s = PHASE_STATUS[status] || PHASE_STATUS.locked;
    const st = h('span', { class: `status st-${status}`, title: status === 'failed' && inst && inst.failure ? failureTip(inst.failure) : null }, h('span', { class: 'ico' }, icon(s.icon, 14)), s.label);
    const w = inst ? warningsOf(inst) : [];
    if (!w.length) return st;
    // 0.11.0: advertência (não bloqueia). O texto ao passar o mouse diz qual agente/skill gerou cada uma.
    const tip = w.map(signalTip).join('\n');
    return h('span', { class: 'row gap4' }, st, h('span', { class: 'warn-sign', role: 'img', tabindex: '0', title: tip, 'aria-label': `Atenção: ${tip}` }, icon('triangle-alert', 14)));
  }
  /** Advertências da fase: as do último artefato que não foi substituído. */
  function warningsOf(inst) {
    const arts = (inst.artifacts || []).filter((a) => a.state !== 'superseded');
    const a = arts[arts.length - 1];
    return a && a.provenance && Array.isArray(a.provenance.signals) ? a.provenance.signals.filter((g) => g.level === 'atencao') : [];
  }
  function signalTip(g) {
    const who = g.kind === 'agent' ? `Agente ${g.step}` : g.kind === 'skill' ? `Skill ${g.step}` : (g.step || 'Execução');
    return `${g.repo ? `${g.repo} · ` : ''}${who}: ${g.reason || 'pede atenção'}`;
  }
  function failureTip(f) {
    return `${signalTip({ kind: f.kind, step: f.step, repo: f.repo, reason: f.reason })}${f.returnedTo ? ` · voltou para ${f.returnedTo}` : f.passed ? ' · o workflow permite seguir' : ' · o próximo estágio não é liberado'}`;
  }

  // ---------- Mensagens com o host ----------
  let seq = 0;
  const pending = new Map();
  function send(action, payload) {
    const requestId = `r${Date.now().toString(36)}${(seq++).toString(36)}`;
    const done = beginBusy(); // RN-119: o botão clicado fica ocupado até a resposta (Git incluído)
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve: (v) => { done(); resolve(v); }, reject: (e) => { done(); reject(e); } });
      vscode.postMessage({ requestId, action, payload: payload || {}, stateRevision: App.revision });
    });
  }
  // ---------- RN-119: carregamento no botão enquanto a ação (e o Git dela) não termina ----------
  // No Windows, commit, push e pull demoram; sem retorno visual o botão parece travado. O botão clicado ganha
  // um indicador e fica desabilitado até a resposta; se a tela for redesenhada no meio, o botão novo com o
  // mesmo texto continua ocupado. Sem botão (ação vinda de uma janela de confirmação), aparece um aviso no topo.
  let lastPress = null;
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (b) lastPress = { el: b, label: (b.dataset.label || b.textContent || '').trim(), at: Date.now() };
  }, true);
  const busy = new Map(); // token -> rótulo do botão ('' = sem botão)
  const BUSY_DELAY = 150; // ações rápidas (sem Git) não piscam
  function setBusy(b, label) {
    if (b.classList.contains('is-busy')) return;
    b.dataset.label = label;
    b.dataset.wasDisabled = b.disabled ? '1' : '';
    b.classList.add('is-busy');
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    b.prepend(h('span', { class: 'spin', 'aria-hidden': 'true' }));
  }
  function clearBusy(label) {
    document.querySelectorAll('button.is-busy').forEach((b) => {
      if (b.dataset.label !== label) return;
      b.classList.remove('is-busy');
      b.removeAttribute('aria-busy');
      b.disabled = b.dataset.wasDisabled === '1';
      const sp = b.querySelector(':scope > .spin');
      if (sp) sp.remove();
    });
  }
  function busyBar() {
    let bar = document.getElementById('busy-bar');
    const global = [...busy.values()].some((l) => !l);
    if (!global) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = h('div', { id: 'busy-bar', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Gravando no repositório…');
      document.body.appendChild(bar);
    }
  }
  function markBusy() {
    const labels = new Set([...busy.values()].filter(Boolean));
    if (labels.size) document.querySelectorAll('button').forEach((b) => { const t = (b.dataset.label || b.textContent || '').trim(); if (labels.has(t)) setBusy(b, t); });
    busyBar();
  }
  function beginBusy() {
    const p = lastPress && Date.now() - lastPress.at < 1500 ? lastPress : null;
    const label = p && p.el.isConnected && p.label ? p.label : '';
    const token = {};
    const timer = setTimeout(() => {
      busy.set(token, label);
      if (label && p.el.isConnected) setBusy(p.el, label);
      markBusy();
    }, BUSY_DELAY);
    return () => {
      clearTimeout(timer);
      if (!busy.has(token)) return;
      busy.delete(token);
      if (label && ![...busy.values()].includes(label)) clearBusy(label);
      busyBar();
    };
  }

  /** Envia e mostra o erro como toast; devolve o resultado ou null. */
  async function act(action, payload, okMsg, retried) {
    try {
      const r = await send(action, payload);
      if (okMsg) toast(okMsg);
      return r || {};
    } catch (e) {
      // RN-81: ação bloqueada até conectar o repositório; conecta e repete a ação uma vez.
      if (e.code === 'REPO_REQUIRED' && !retried && !String(action).startsWith('repo.')) {
        if (await repoFlow(e.extra && e.extra.check)) return act(action, payload, okMsg, true);
        return null;
      }
      toast(e.message || 'Erro.', true);
      return null;
    }
  }
  function ui(command, extra) { vscode.postMessage(Object.assign({ type: 'ui', command }, extra || {})); }

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'state') {
      App.view = m.view;
      App.revision = m.revision;
      App.onState(m);
      rerender();
      const p = m.requestId && pending.get(m.requestId);
      if (p) { pending.delete(m.requestId); p.resolve(m.result || {}); }
    } else if (m.type === 'error') {
      const p = pending.get(m.requestId);
      if (p) { pending.delete(m.requestId); const e = new Error(m.message); Object.assign(e, m); p.reject(e); }
      else if (m.message) toast(m.message, true);
    } else if (m.type === 'progress') {
      applyProgress(m);
    } else if (m.type === 'repoFlow') {
      repoFlow(null);
    } else if (m.type === 'navigate') {
      App.onNavigate(m.screen, m.params);
    } else if (m.type === 'notice') toast(String(m.text || ''), m.level !== 'info');
  });

  // ---------- Render com preservação de foco e rolagem ----------
  function rerender() {
    if (!App.view) return;
    const active = document.activeElement;
    const id = active && active.id;
    let sel = null;
    try { sel = id && active.selectionStart !== undefined ? [active.selectionStart, active.selectionEnd] : null; } catch (e) { sel = null; }
    const scrolls = {};
    document.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
    const y = window.scrollY;
    App.render();
    markBusy();
    document.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll]) el.scrollTop = scrolls[el.dataset.scroll]; });
    window.scrollTo(0, y);
    if (id) {
      const el = document.getElementById(id);
      if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) { try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* tipo sem seleção */ } } }
    }
    saveUi();
  }

  // ---------- Toast, leitor de tela e diálogos ----------
  function toast(text, error) {
    const box = document.getElementById('toast');
    const t = h('div', { class: `toast${error ? ' error' : ''}` }, icon(error ? 'circle-x' : 'circle-check'), h('span', {}, text));
    box.appendChild(t);
    setTimeout(() => t.remove(), error ? 6000 : 3000);
  }
  function sr(text) { const el = document.getElementById('sr'); if (el) { el.textContent = ''; setTimeout(() => { el.textContent = text; }, 30); } }

  /** Diálogo modal (elemento <dialog>, com foco preso). `body` pode ser função que recebe o objeto de valores. */
  function dialog({ title, body, okLabel, okClass, cancelLabel, validate }) {
    return new Promise((resolve) => {
      const values = {};
      const errBox = h('div', { class: 'err danger-text small', role: 'alert' });
      const content = typeof body === 'function' ? body(values) : body;
      const okBtn = h('button', { class: `btn ${okClass || ''}`, type: 'submit' }, okLabel || 'Confirmar');
      const dlg = h('dialog', { 'aria-label': title },
        h('form', { method: 'dialog', class: 'dlg', onsubmit: (e) => {
          e.preventDefault();
          const err = validate ? validate(values) : null;
          if (err) { errBox.textContent = err; return; }
          dlg.close(); dlg.remove(); resolve(values);
        } },
        h('h2', {}, title), content, errBox,
        h('div', { class: 'actions' },
          h('button', { class: 'btn secondary', type: 'button', onclick: () => { dlg.close(); dlg.remove(); resolve(null); } }, cancelLabel || 'Cancelar'),
          okBtn)));
      dlg.addEventListener('cancel', () => { dlg.remove(); resolve(null); });
      document.body.appendChild(dlg);
      dlg.showModal();
    });
  }
  function confirm(title, text, okLabel, danger) {
    return dialog({ title, body: h('p', {}, text), okLabel, okClass: danger ? 'danger' : '' }).then((v) => !!v);
  }

  // ---------- Campos ----------
  let fid = 0;
  function field(label, control, opts) {
    const o = opts || {};
    const id = control.id || `f${fid++}`;
    control.id = id;
    if (o.error) { control.classList.add('invalid'); control.setAttribute('aria-invalid', 'true'); control.setAttribute('aria-describedby', `${id}-err`); }
    return h('div', { class: `field ${o.class || ''}` },
      h('label', { for: id }, label, o.required ? ' *' : ''),
      control,
      o.help ? h('span', { class: 'help' }, o.help) : null,
      o.error ? h('span', { class: 'err', id: `${id}-err` }, o.error) : null);
  }
  function input(id, value, oninput, attrs) {
    return h('input', Object.assign({ id, type: 'text', value: value || '', oninput: (e) => oninput(e.target.value) }, attrs || {}));
  }
  function select(id, value, options, onchange, attrs) {
    return h('select', Object.assign({ id, value: value || '', onchange: (e) => onchange(e.target.value) }, attrs || {}),
      options.map((o) => h('option', { value: o.value, disabled: o.disabled }, o.label)));
  }

  // ---------- Consultas ao estado ----------
  const S = () => App.view.state;
  const role = (id) => S().workspace.roles.find((r) => r.id === id);
  const roleKey = (id) => (role(id) || { key: '—' }).key;
  const agentById = (id) => S().catalog.agents.find((a) => a.id === id);
  const skillById = (id) => S().catalog.skills.find((x) => x.id === id);
  const itemName = (id) => (agentById(id) || skillById(id) || { name: '(removido)' }).name;
  const workflowById = (id) => S().workflows.find((w) => w.id === id);
  const latest = (wf) => (wf && wf.versions.length ? wf.versions[wf.versions.length - 1] : null);
  function versionOf(demand) {
    const wf = workflowById(demand.workflow.id);
    return { wf, version: wf && wf.versions.find((v) => v.number === demand.workflow.version) };
  }
  function flatten(stages) {
    const out = [];
    stages.forEach((stage, stageIndex) => stage.phases.forEach((def) => out.push({ def, stage, stageIndex })));
    return out;
  }
  function phaseName(demand, phaseId) {
    if (!demand) return 'Fase';
    const { version } = versionOf(demand);
    const f = version && flatten(version.stages).find((x) => x.def.id === phaseId);
    return f ? f.def.name : 'Fase';
  }
  const me = () => S().workspace.members.find((m) => m.id === S().workspace.currentMemberId);
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return iso; } };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `id${Date.now()}${Math.random().toString(16).slice(2)}`);
  const ORIGIN = { builtin: 'Builtin', local: 'Local', marketplace: 'Marketplace', harness: 'Harness' };

  function init(render) {
    App.render = render;
    vscode.postMessage({ requestId: 'init', action: 'ready', payload: {}, stateRevision: 0 });
  }

  // ---------- Repositório Git e travas ----------
  const hhmm = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function lockOf(demandId, phaseId) {
    const now = Date.now();
    return (S().locks || []).find((l) => l.demandId === demandId && l.phaseId === phaseId && Date.parse(l.expiresAt) > now) || null;
  }
  /** Chip do repositório (Figma v0.3): pílula mono 10; conectado = accent, senão warning. */
  function repoBadge() { return tag(repoBadgeInner(), 'repo-chip'); }
  /** 0.13.0: marca um elemento para os tours (atributo data-tour). */
  function tag(el, k) { if (el && el.setAttribute) el.setAttribute('data-tour', k); return el; }
  function repoBadgeInner() {
    if (App.view && App.view.demo) return h('span', { class: 'repo-chip demo', title: 'Modo demo do tour: tudo fica só na memória e é descartado ao sair.' }, icon('play', 10), 'DEMO');
    const r = (App.view && App.view.repo) || {};
    if (!r.connected) return h('span', { class: 'repo-chip off', title: r.root ? 'Repositório ainda não conectado: crie uma demanda ou conecte em Configurações.' : 'A extensão ainda não clonou o repositório da squad.' }, icon('git-branch', 10), 'sem repo');
    const sync = h('button', { class: 'icon-btn', title: 'Sincronizar agora', 'aria-label': 'Sincronizar com o repositório agora', onclick: () => act('repo.sync', {}) }, icon('refresh', 16));
    const slug = (r.remoteUrl || '').replace(/\.git$/, '').split(/[/:]/).filter(Boolean).slice(-1)[0] || 'repo';
    if (r.lastError) return h('span', { class: 'row gap4' }, h('span', { class: 'repo-chip off', title: r.lastError }, icon('triangle-alert', 10), 'erro no Git'), sync);
    if (r.pendingPush) return h('span', { class: 'row gap4' }, h('span', { class: 'repo-chip off', title: 'Commit local feito; o envio ao remoto será tentado de novo.' }, icon('upload', 10), 'push pendente'), sync);
    return h('span', { class: 'row gap4' }, h('span', { class: 'repo-chip', title: `${r.hasRemote ? r.remoteUrl : 'Sem remoto (só local)'} · ${r.branch || ''}. Atualiza a cada ${r.syncSeconds || 60}s.${r.lastSync ? ` Última sincronização ${hhmm(r.lastSync)}.` : ''}` },
      icon('git-branch', 10), r.hasRemote ? slug : (r.branch || 'local')), sync);
  }
  function checkList(check) {
    const ico = { ok: 'circle-check', warn: 'info', error: 'circle-x' };
    return h('ul', { class: 'checks' }, (check.checks || []).map((c) => h('li', { class: `chk ${c.status}` },
      h('span', { class: 'ico' }, icon(ico[c.status] || 'circle', 14)),
      h('span', { class: 'col' }, h('span', {}, c.label), c.detail ? h('span', { class: 'muted small' }, c.detail) : null))));
  }
  /** RN-81: mostra a validação do repositório e conduz até conectar. Devolve true se conectou. */
  let flowOpen = false;
  async function repoFlow(check) {
    if (flowOpen) return false;
    flowOpen = true;
    try { return await repoFlowInner(check); } finally { flowOpen = false; }
  }
  async function repoFlowInner(check) {
    let chk = check;
    const intro = h('p', { class: 'small' }, 'Demandas, artefatos, conversas e workflows publicados ficam versionados no repositório Git da squad. A extensão guarda o clone numa pasta própria: no VS Code você abre o repositório que quiser (ex.: o do código).');
    for (let i = 0; i < 5; i++) {
      if (!chk) { try { chk = (await send('repo.check', {})).check; } catch (e) { if (e.extra && e.extra.check) chk = e.extra.check; else { toast(e.message, true); return false; } } }
      if (chk.noFolder) {
        const v = await dialog({
          title: 'Conectar ao repositório da squad',
          body: h('div', { class: 'col' }, intro, checkList(chk),
            h('p', { class: 'small' }, 'Clonar usa o Git do VS Code e as credenciais desta máquina (ex.: login do GitHub). A extensão nunca pede senha ou token. Ao terminar, a conexão continua aqui.')),
          okLabel: chk.expectedRepo ? `Clonar ${chk.expectedRepo}` : 'Clonar repositório',
        });
        if (v) ui('cloneRepo');
        return false;
      }
      if (!chk.ok) {
        const v = await dialog({
          title: 'O clone da extensão não passou na validação',
          body: (vals) => h('div', { class: 'col' }, checkList(chk),
            h('p', { class: 'small' }, 'O clone é só da extensão. Clonar de novo baixa o repositório outra vez; edições não publicadas abrem antes como documentos não salvos.'),
            h('div', { class: 'row gap4' }, h('button', { class: 'btn ghost', type: 'submit', onclick: () => { vals.reclone = true; } }, 'Clonar de novo'))),
          okLabel: 'Validar de novo',
        });
        if (!v) return false;
        if (v.reclone) { ui('recloneRepo'); return false; }
        chk = null;
        continue;
      }
      const local = chk.localDemands || [];
      const v = await dialog({
        title: chk.hasStructure ? 'Estrutura encontrada' : 'Criar estrutura padrão',
        body: (vals) => {
          vals.includeLocal = true;
          return h('div', { class: 'col' }, checkList(chk),
            h('p', { class: 'small' }, chk.hasStructure
              ? `A pasta .aidlc/ já existe: squad, workflows e demandas do repositório serão reutilizados.${local.length ? ` As demandas só desta máquina (${local.join(', ')}) são substituídas pelas do repositório.` : ''}`
              : 'Será criada a pasta .aidlc/ (squad, catálogo, workflows publicados, demandas, artefatos, conversas e travas) com um commit e push.'),
            !chk.hasStructure && local.length ? h('label', { class: 'row gap4 small' },
              h('input', { type: 'checkbox', id: 'repo-local', checked: true, onchange: (e) => { vals.includeLocal = e.target.checked; } }),
              `Levar as demandas desta máquina, com artefatos e histórico (${local.join(', ')})`) : null);
        },
        okLabel: chk.hasStructure ? 'Reutilizar e conectar' : 'Criar estrutura e conectar',
      });
      if (!v) return false;
      try {
        const r = await send('repo.connect', { includeLocal: v.includeLocal !== false });
        toast(r.created ? 'Estrutura criada e enviada ao repositório.' : 'Repositório conectado; estrutura reutilizada.');
        return true;
      } catch (e) {
        if (e.code === 'REPO_REQUIRED' && e.extra) { chk = e.extra.check; continue; }
        toast(e.message, true); return false;
      }
    }
    return false;
  }

  /** Aviso fixo enquanto o repositório não está conectado. */
  function repoBanner() {
    if (App.view && App.view.demo) {
      return h('div', { class: 'note demo-banner' },
        h('span', {}, h('strong', {}, 'Modo demo. '), 'Demanda e squad fictícias, só na memória: nada vai para o repositório, o chat ou o Teams.'),
        h('button', { class: 'btn small secondary', onclick: () => ui('tour', { op: 'exit' }) }, 'Sair do tour'));
    }
    const r = (App.view && App.view.repo) || {};
    if (r.connected || (App.view && App.view.setupRequired)) return null;
    return h('div', { class: 'note warn' },
      h('span', {}, 'Repositório Git não conectado: demandas e artefatos ainda não estão sendo versionados.'),
      h('button', { class: 'btn small secondary', onclick: () => repoFlow(null) }, icon('git-branch', 14), 'Conectar ao repositório'));
  }

  // ---------- Permissão por papel (RN-86..88) ----------
  /** O que o membro atual pode fazer na fase: kind = execute | approve | skip. */
  function can(demandId, phaseId, kind) {
    const all = (App.view && App.view.permissions) || {};
    const x = all[demandId] && all[demandId][phaseId];
    return (x && x[kind]) || { ok: true, reason: '', roles: [] };
  }
  /** Desabilita o controle e explica o motivo quando o papel não permite. */
  function gate(el, c) {
    if (c && !c.ok) { el.disabled = true; el.title = c.reason; el.setAttribute('aria-description', c.reason); }
    return el;
  }
  const namesOf = (roleIds) => S().workspace.members.filter((m) => roleIds.includes(m.roleId)).map((m) => m.name.split(' ')[0]);
  /** De quem é a vez na fase (pronta/executando → executor; em revisão → aprovador). */
  function turnOf(demandId, def, inst) {
    const kind = ['ready', 'running'].includes(inst.status) ? 'execute' : inst.status === 'review' ? 'approve' : null;
    if (!kind) return null;
    const c = can(demandId, def.id, kind);
    const roleId = kind === 'execute' ? def.executorRoleId : def.approverRoleId;
    const people = namesOf([roleId]);
    return { kind, mine: c.ok && !c.unstaffed, open: !!c.unstaffed, role: roleKey(roleId), people, verb: kind === 'execute' ? 'executar' : 'revisar' };
  }
  function turnLine(demandId, def, inst) {
    const t = turnOf(demandId, def, inst);
    if (!t) return null;
    if (t.mine) return h('div', { class: 'turn mine' }, icon('circle-play', 12), `Sua vez: ${t.verb} (${t.role})`);
    if (t.open) return h('div', { class: 'turn' }, icon('users', 12), `Ninguém com o papel ${t.role} na squad: qualquer membro pode ${t.verb}.`);
    return h('div', { class: 'turn' }, icon('lock', 12), `Vez do ${t.role}${t.people.length ? ` · ${t.people.join(', ')}` : ''}`);
  }

  /** LocalBanner (Figma): faixa info-soft com ícone 12 e texto 11. */
  function localBanner(text) {
    return h('div', { class: 'local-banner' }, icon('info', 12), h('span', {}, text || 'Teams simulado · avisos aparecem no canal de saída do VS Code'));
  }

  window.UI = {
    App, h, icon, ring, progressView, phaseStatus, PHASE_STATUS, warningsOf, signalTip, failureTip, send, act, ui, toast, sr, dialog, confirm, field, input, select,
    rerender, saveUi, init, role, roleKey, agentById, skillById, itemName, workflowById, latest, versionOf, flatten, phaseName,
    me, fmtDate, uuid, ORIGIN, S, hhmm, lockOf, repoBadge, tag, repoFlow, checkList, repoBanner, localBanner, can, gate, turnOf, turnLine,
  };
})();
