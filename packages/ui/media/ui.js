/* Utilitários compartilhados pelas webviews. Renderização só com DOM + textContent (sem innerHTML). */
(function () {
  'use strict';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SVG_TAGS = new Set(['svg', 'circle', 'path', 'rect', 'g', 'line', 'polyline']);

  /**
   * Incremento 12: uma tela montável. `root` recebe a tela; `layer`, o toast, o leitor de tela, a faixa de gravação e os
   * diálogos; `api` = { postMessage, getState, setState, onMessage }. Nada aqui usa document.body, #app nem acquireVsCodeApi.
   * `scroller` é quem rola (na página isolada, o documento; na bancada, a área). `idPrefix` separa IDs auxiliares por área.
   */
  function createApp(opts) {
  const { root, api, layer } = opts;
  const pane = opts.pane;
  const vscode = api;
  const scroller = opts.scroller || root;
  const idPrefix = opts.idPrefix || '';
  // Onde procurar o que a tela desenhou (botões, progresso, rolagens): a área inteira, com a camada.
  const scope = layer.contains(root) ? layer : (root.parentElement && root.parentElement.contains(layer) ? root.parentElement : root);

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

  // Ícones de traço do PACO (incremento 11): tabela em media/icons.js (window.AidlcIcons).
  const { ICONS, ALIAS, STROKE } = window.AidlcIcons;
  function icon(name, size) {
    const s = size || 16;
    const d = ICONS[name] || ICONS[ALIAS[name]] || ICONS.circle;
    return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico-svg' },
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
    scope.querySelectorAll('[data-prog]').forEach((el) => {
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
  scope.addEventListener('click', (e) => {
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
    scope.querySelectorAll('button.is-busy').forEach((b) => {
      if (b.dataset.label !== label) return;
      b.classList.remove('is-busy');
      b.removeAttribute('aria-busy');
      b.disabled = b.dataset.wasDisabled === '1';
      const sp = b.querySelector(':scope > .spin');
      if (sp) sp.remove();
    });
  }
  function busyBar() {
    let bar = layer.querySelector(':scope > .busy-bar');
    const global = [...busy.values()].some((l) => !l);
    if (!global) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = h('div', { class: 'busy-bar', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Gravando no repositório…');
      layer.appendChild(bar);
    }
  }
  function markBusy() {
    const labels = new Set([...busy.values()].filter(Boolean));
    if (labels.size) scope.querySelectorAll('button').forEach((b) => { const t = (b.dataset.label || b.textContent || '').trim(); if (labels.has(t)) setBusy(b, t); });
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

  api.onMessage((m) => {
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
    scope.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
    const y = scroller.scrollTop;
    App.render();
    markBusy();
    scope.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll]) el.scrollTop = scrolls[el.dataset.scroll]; });
    scroller.scrollTop = y;
    if (id) {
      const el = document.getElementById(id);
      if (el) { el.focus({ preventScroll: true }); if (sel && el.setSelectionRange) { try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* tipo sem seleção */ } } }
    }
    saveUi();
  }

  // ---------- Toast, leitor de tela e diálogos ----------
  // #toast e #sr: os da página isolada; na bancada, criados na camada da área (o ID só se ainda não existir na página).
  function auxiliar(id, attrs) {
    let el = layer.querySelector(`[data-aux="${id}"]`) || (layer.ownerDocument.body === layer ? layer.ownerDocument.getElementById(id) : null);
    if (!el) {
      el = h('div', Object.assign({ 'data-aux': id }, attrs));
      const livre = !layer.ownerDocument.getElementById(idPrefix + id);
      if (livre) el.id = idPrefix + id;
      layer.appendChild(el);
    }
    return el;
  }
  function toast(text, error) {
    const box = auxiliar('toast', { class: 'toast-box', role: 'status', 'aria-live': 'polite' });
    const t = h('div', { class: `toast${error ? ' error' : ''}` }, icon(error ? 'circle-x' : 'circle-check'), h('span', {}, text));
    box.appendChild(t);
    setTimeout(() => t.remove(), error ? 6000 : 3000);
  }
  function sr(text) { const el = auxiliar('sr', { class: 'sr-only', 'aria-live': 'polite' }); if (el) { el.textContent = ''; setTimeout(() => { el.textContent = text; }, 30); } }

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
      layer.appendChild(dlg);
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
    const id = control.id || `${idPrefix}f${fid++}`;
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
    if (!r.connected) return h('span', { class: 'repo-chip off', title: r.root ? 'Repositório ainda não conectado: crie uma demanda ou conecte em Configurações.' : 'O app ainda não clonou o repositório da squad.' }, icon('git-branch', 10), 'sem repo');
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
    const intro = h('p', { class: 'small' }, 'Demandas, artefatos, conversas e workflows publicados ficam versionados no repositório Git da squad. O app guarda o clone numa pasta própria: a pasta de trabalho pode ser o repositório que você quiser (ex.: o do código).');
    for (let i = 0; i < 5; i++) {
      if (!chk) { try { chk = (await send('repo.check', {})).check; } catch (e) { if (e.extra && e.extra.check) chk = e.extra.check; else { toast(e.message, true); return false; } } }
      if (chk.noFolder) {
        const v = await dialog({
          title: 'Conectar ao repositório da squad',
          body: h('div', { class: 'col' }, intro, checkList(chk),
            h('p', { class: 'small' }, 'Clonar usa o Git e as credenciais desta máquina, ou o login do GitHub em Configurações. O app nunca pede senha ou token. Ao terminar, a conexão continua aqui.')),
          okLabel: chk.expectedRepo ? `Clonar ${chk.expectedRepo}` : 'Clonar repositório',
        });
        if (v) ui('cloneRepo');
        return false;
      }
      if (!chk.ok) {
        const v = await dialog({
          title: 'O clone do app não passou na validação',
          body: (vals) => h('div', { class: 'col' }, checkList(chk),
            h('p', { class: 'small' }, 'O clone é só do app. Clonar de novo baixa o repositório outra vez; edições não publicadas abrem antes numa janela só leitura.'),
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
    return h('div', { class: 'local-banner' }, icon('info', 12), h('span', {}, text || 'Teams simulado · as mensagens aparecem na janela Teams simulado'));
  }

  return {
    pane, root, layer, scope, scroller, api, idPrefix, onMessage: (fn) => api.onMessage(fn), scrollTop: () => { scroller.scrollTop = 0; },
    App, h, icon, ring, progressView, phaseStatus, PHASE_STATUS, warningsOf, signalTip, failureTip, send, act, ui, toast, sr, dialog, confirm, field, input, select,
    rerender, saveUi, init, role, roleKey, agentById, skillById, itemName, workflowById, latest, versionOf, flatten, phaseName,
    me, fmtDate, uuid, ORIGIN, S, hhmm, lockOf, repoBadge, tag, repoFlow, checkList, repoBanner, localBanner, can, gate, turnOf, turnLine,
  };
  }

  window.UI = { createApp };
})();
