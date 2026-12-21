/* Sidebar (360px): trabalho do dia a dia — demandas, lifecycle, artefatos, agente da fase, migração. */
// Incremento 12: tela montável. Na página isolada o boot.js chama esta função; na bancada, o workbench.js.
window.AidlcScreens = window.AidlcScreens || {};
window.AidlcScreens.sidebar = function mount(U) {
  'use strict';
  const { App, h, icon, act, S } = U;
  const ui = App.ui;
  ui.screen = ui.screen || 'demands';
  ui.expanded = ui.expanded || {};
  ui.filters = ui.filters || { q: '', wf: '', status: 'active' };
  ui.forms = ui.forms || {};

  function go(screen, params) {
    const focus = params?.demandId || ui.demandId || null;
    U.ui('focusDemand', { demandId: screen === 'demands' ? null : focus, phaseId: params?.phaseId || null });
    const p = Object.assign({}, params || {});
    // 0.13.0: parâmetros de chegada dos tours (abrir o detalhamento da fase, formulário de demanda preenchido)
    if (p.expandKey) { ui.expanded[p.expandKey] = true; delete p.expandKey; }
    if (p.newDemand) { ui.forms.newDemand = Object.assign({ errors: {} }, p.newDemand); delete p.newDemand; }
    Object.assign(ui, { screen }, p);
    U.rerender();
    U.scrollTop();
  }
  App.onNavigate = (screen, params) => go(screen, params);

  const demand = () => S().demands.find((d) => d.id === ui.demandId);
  const DONE = (s) => s === 'approved' || s === 'skipped';
  // 0.11.0: fase que falhou num workflow que permite seguir não segura o estágio
  const SETTLED = (inst, p) => DONE(inst.status) || (inst.status === 'failed' && p && p.onFail === 'seguir');

  function render() {
    const root = U.root;
    const v = App.view;
    if (v.setupRequired) { root.replaceChildren(welcome()); return; }
    if (['lifecycle', 'artifact', 'agent', 'migrate', 'discovery'].includes(ui.screen) && !demand()) ui.screen = 'demands';
    const screens = { demands, new: newDemand, lifecycle, artifact, agent, migrate, discovery };
    // 0.14.1: as faixas (Teams simulado, repositório do GitHub, modo demo) ficam juntas, para o tour destacar todas
    root.replaceChildren(top(), h('div', { class: 'sb-body' }, U.tourOffer ? U.tourOffer() : null,
      h('div', { class: 'sb-banners col gap8', 'data-tour': 'sb-banner' }, U.localBanner(), U.repoBanner()), (screens[ui.screen] || demands)()));
  }

  // Cabeçalho + abas conforme o Figma (tela 07): título, chip do repositório, 2 IconButtons e as abas
  // Demandas · Lifecycle · Artefatos · Agente. Workflows, Catálogo e Configurações ficam no painel.
  function currentPhaseId(d) {
    const open = d.phases.find((p) => ['running', 'review', 'ready'].includes(p.status));
    return (open || d.phases[d.phases.length - 1] || {}).phaseId;
  }
  function headerRow() {
    const iconBtn = (ic, label, screen) => h('button', { class: 'icon-btn', title: label, 'aria-label': label, onclick: () => U.ui('openPanel', { screen }) }, icon(ic, 16));
    return h('div', { class: 'sb-head', 'data-tour': 'sb-head' },
      h('span', { class: 'brand-title grow ellipsis', title: S().workspace.name || '' }, 'PACO'),
      U.repoBadge(),
      h('span', { class: 'row gap4', 'data-tour': 'sb-shortcuts' },
        iconBtn('workflow', 'Abrir configuração no painel', 'workflows'),
        iconBtn('settings', 'Configurações da squad', 'settings'),
        helpBtn()));
  }
  /** 0.13.0: Ajuda (tours por funcionalidade), filtrada pela tela atual. */
  function helpBtn() {
    return h('button', { class: 'icon-btn', title: 'Ajuda: tours guiados', 'aria-label': 'Ajuda: tours guiados', onclick: () => U.openHelp(App.view.setupRequired ? 'welcome' : ui.screen) }, icon('help', 16));
  }
  function top() {
    const d = demand();
    const withArts = d ? d.phases.filter((p) => p.artifacts && p.artifacts.length) : [];
    const groups = { demands: ['demands', 'new'], lifecycle: ['lifecycle', 'migrate', 'discovery'], artifact: ['artifact'], agent: ['agent'] };
    const tab = (key, label, enabled, onclick, why) => {
      const active = groups[key].includes(ui.screen);
      return h('button', { class: `tab${active ? ' active' : ''}`, role: 'tab', 'aria-selected': active ? 'true' : 'false', disabled: !enabled, title: enabled ? null : why, onclick }, label);
    };
    const artPhase = () => {
      const pick = withArts.find((p) => p.phaseId === ui.phaseId) || withArts[withArts.length - 1];
      go('artifact', { phaseId: pick.phaseId, artifactId: pick.artifacts[pick.artifacts.length - 1].id });
    };
    return h('div', { class: 'sb-top' },
      headerRow(),
      h('div', { class: 'tabs', role: 'tablist', 'data-tour': 'sb-tabs' },
        tab('demands', 'Demandas', true, () => go('demands')),
        tab('lifecycle', 'Lifecycle', !!d, () => go('lifecycle'), 'Abra uma demanda'),
        tab('artifact', 'Artefatos', withArts.length > 0, artPhase, d ? 'Nenhum artefato gerado ainda' : 'Abra uma demanda'),
        tab('agent', 'Agente', !!d, () => go('agent', { phaseId: ui.screen === 'agent' && ui.phaseId ? ui.phaseId : currentPhaseId(d) }), 'Abra uma demanda')));
  }

  // ---------- 00 Boas-vindas (squad pendente, RN-65) ----------
  function welcome() {
    const locked = (label) => h('button', { class: 'tab', disabled: true, title: 'Bloqueado até cadastrar a squad' }, icon('lock', 12), label);
    return h('div', {},
      h('div', { class: 'sb-top' },
        h('div', { class: 'sb-head' }, h('span', { class: 'brand-title grow' }, 'PACO'), helpBtn()),
        h('div', { class: 'tabs', 'data-tour': 'locked-tabs' }, locked('Demandas'), locked('Lifecycle'), locked('Artefatos'), locked('Agente'))),
      h('div', { class: 'sb-body' },
        U.tourOffer ? U.tourOffer() : null,
        h('div', { class: 'welcome' },
          h('h1', {}, 'Boas-vindas'),
          h('p', {}, 'Antes de usar a extensão, cadastre a sua squad. Sem isso nenhuma outra funcionalidade é liberada.'),
          h('ol', { class: 'steps' },
            [['1', 'Squad: nome, repositórios, canal e workflow padrão'], ['2', 'Equipe e papéis: membros, ao menos um TL e quem é você'], ['3', 'Revisar e concluir']]
              .map(([n, t]) => h('li', {}, h('span', { class: 'num' }, n), h('span', {}, t)))),
          h('button', { class: 'btn cta', 'data-tour': 'cadastrar', onclick: () => U.ui('openPanel', { screen: 'onboarding' }) }, 'Cadastrar squad'),
          h('p', { class: 'muted small center' }, 'O cadastro abre no painel ao lado. Tudo fica salvo localmente.'))));
  }

  // ---------- 01 Demandas ----------
  function stageInfo(d) {
    const { version } = U.versionOf(d);
    if (!version) return { idx: 0, total: 0, stage: null };
    const idx = version.stages.findIndex((s) => s.id === d.currentStageId);
    return { idx, total: version.stages.length, stage: version.stages[idx] || null, version };
  }
  function progressOf(d) {
    const done = d.phases.filter((p) => DONE(p.status)).length;
    return { done, total: d.phases.length, pct: d.phases.length ? Math.round((done / d.phases.length) * 100) : 0 };
  }

  function demands() {
    const f = ui.filters;
    const list = S().demands.filter((d) => {
      if (f.status !== 'all' && d.status !== f.status) return false;
      if (f.wf && d.workflow.id !== f.wf) return false;
      if (f.q && !`${d.key} ${d.title}`.toLowerCase().includes(f.q.toLowerCase())) return false;
      return true;
    });
    return [
      h('div', { class: 'row' }, h('h1', { class: 'grow' }, 'Demandas'),
        h('button', { class: 'btn', 'data-tour': 'new-demand', onclick: () => go('new') }, icon('plus', 12), 'Nova demanda')),
      h('div', { class: 'col', 'data-tour': 'demand-filters' },
      h('input', { id: 'dq', type: 'search', placeholder: 'Buscar por ID ou título', 'aria-label': 'Buscar demandas', value: f.q, oninput: (e) => { f.q = e.target.value; U.rerender(); } }),
      h('div', { class: 'row' },
        U.select('dwf', f.wf, [{ value: '', label: 'Todos os workflows' }].concat(S().workflows.map((w) => ({ value: w.id, label: w.name }))), (v) => { f.wf = v; U.rerender(); }, { 'aria-label': 'Filtrar por workflow' }),
        U.select('dst', f.status, [{ value: 'active', label: 'Em andamento' }, { value: 'done', label: 'Concluídas' }, { value: 'all', label: 'Todas' }], (v) => { f.status = v; U.rerender(); }, { 'aria-label': 'Filtrar por status' }))),
      list.length ? list.map(demandCard) : h('div', { class: 'empty' }, h('span', {}, 'Nenhuma demanda com estes filtros.'), h('button', { class: 'btn secondary', onclick: () => go('new') }, 'Criar demanda')),
    ];
  }

  function demandCard(d) {
    const { wf } = U.versionOf(d);
    const si = stageInfo(d);
    const pr = progressOf(d);
    const phases = si.stage ? si.stage.phases : [];
    const roles = [...new Set(phases.map((p) => U.roleKey(p.executorRoleId)))];
    const mig = App.view.migrations[d.id];
    return h('button', { class: 'card clickable demand-card', 'data-tour': `demand-${d.key}`, onclick: () => go('lifecycle', { demandId: d.id }) },
      h('div', { class: 'row' }, h('span', { class: 'mono demand-key' }, d.key), h('span', { class: 'muted small' }, `${wf ? wf.name : '?'} v${d.workflow.version}`),
        h('span', { class: 'spacer' }), d.status === 'done' ? h('span', { class: 'badge ok' }, 'Concluída') : mig ? h('span', { class: 'badge info' }, `v${mig.toVersion} disponível`) : null),
      h('strong', {}, d.title),
      si.stage ? h('span', { class: 'muted small' }, `Estágio ${si.idx + 1} de ${si.total} · ${si.stage.name}${phases.length > 1 ? ' (paralelo)' : ''}`) : null,
      phases.length ? h('div', { class: 'chips' }, phases.map((p) => {
        const inst = d.phases.find((i) => i.phaseId === p.id);
        if (inst.status === 'running' && inst.run) return h('span', { class: 'row gap4 small' }, h('span', {}, p.name), U.progressView('running', inst.run.progress, `${d.id}|${p.id}|phase`));
        return h('span', { class: 'row gap4 small' }, h('span', {}, p.name), U.phaseStatus(inst.status, inst));
      })) : null,
      h('div', { class: 'row small' }, h('progress', { max: 100, value: pr.pct, 'aria-label': `Progresso ${pr.pct}%` }), h('span', { class: 'muted' }, `${pr.pct}%`)),
      h('div', { class: 'row' },
        roles.length ? h('span', { class: 'muted small grow' }, `Com: ${roles.join(', ')}`) : h('span', { class: 'grow' }),
        phases.some((p) => { const t = U.turnOf(d.id, p, d.phases.find((i) => i.phaseId === p.id)); return t && t.mine; }) ? h('span', { class: 'badge ok' }, 'Sua vez') : null));
  }

  // ---------- 02 Nova demanda ----------
  function newDemand() {
    const f = ui.forms.newDemand || (ui.forms.newDemand = { title: '', workflowId: S().workspace.defaultWorkflowId, errors: {} });
    const options = S().workflows.filter((w) => !w.archived && U.latest(w)).map((w) => {
      const v = U.latest(w);
      return { value: w.id, label: `${w.name} · v${v.number} · ${v.stages.length} estágios · ${U.flatten(v.stages).length} fases` };
    });
    const wf = U.workflowById(f.workflowId);
    const v = U.latest(wf);
    const submit = async () => {
      try {
        const r = await U.send('demand.create', { title: f.title, workflowId: f.workflowId });
        ui.forms.newDemand = null; U.toast('Demanda criada e registrada no repositório.'); go('lifecycle', { demandId: r.demandId });
      } catch (e) {
        if (e.code === 'REPO_REQUIRED') { if (await U.repoFlow(e.extra && e.extra.check)) submit(); return; }
        U.toast(e.message || 'Erro.', true);
      }
    };
    return [
      h('button', { class: 'link back', onclick: () => go('demands') }, icon('back', 12), 'Demandas'),
      h('h1', {}, 'Nova demanda'),
      U.tag(U.field('Título', U.input('nd-title', f.title, (x) => { f.title = x; }, { maxlength: 120, placeholder: 'Ex.: Pix agendado recorrente' }), { required: true, help: '3 a 120 caracteres.' }), 'nd-title'),
      h('div', { class: 'col', 'data-tour': 'nd-wf' },
      U.field('Workflow', U.select('nd-wf', f.workflowId, options, (x) => { f.workflowId = x; U.rerender(); }), { required: true, help: 'A demanda fica fixada na última versão publicada.' }),
      v ? h('div', { class: 'card col gap4' },
        h('span', { class: 'label' }, `Prévia · ${wf.name} v${v.number}`),
        v.stages.map((st, i) => h('div', { class: 'row small top' },
          h('span', { class: 'muted mono' }, String(i + 1).padStart(2, '0')),
          h('span', { class: 'grow' }, st.phases.map((p) => p.name + (p.optional ? ' (opcional)' : '')).join(' · ')),
          st.phases.length > 1 ? h('span', { class: 'badge info' }, 'PARALELO') : null))) : null),
      h('button', { class: 'btn block', 'data-tour': 'nd-create', onclick: submit }, 'Criar demanda'),
    ];
  }

  // ---------- 03 Lifecycle ----------
  function lifecycle() {
    const d = demand();
    const { wf, version } = U.versionOf(d);
    const si = stageInfo(d);
    const pr = progressOf(d);
    const mig = App.view.migrations[d.id];
    const events = S().events.filter((e) => e.demandId === d.id).slice(0, 6);
    return [
      h('button', { class: 'link back', onclick: () => go('demands') }, icon('back', 12), 'Demandas'),
      h('div', { class: 'col gap4' },
        h('div', { class: 'row' }, h('span', { class: 'mono demand-key' }, d.key), h('span', { class: 'muted small' }, `${wf.name} v${version.number}`),
          d.status === 'done' ? h('span', { class: 'badge ok' }, 'Concluída') : null),
        h('h1', {}, d.title),
        h('div', { class: 'row small' },
          h('span', { class: 'muted' }, d.status === 'done' ? 'Todos os estágios concluídos' : `Estágio ${si.idx + 1} de ${si.total}`),
          h('span', { class: 'spacer' }), h('span', {}, `${pr.done}/${pr.total} fases · ${pr.pct}%`)),
        h('progress', { max: 100, value: pr.pct, 'aria-label': `Progresso ${pr.pct}%` })),
      mig ? h('div', { class: 'note row', 'data-tour': 'migrate-note' },
        h('span', { class: 'grow' }, `${wf.name} v${mig.toVersion} está disponível. A demanda continua na v${version.number} até você decidir.`),
        h('button', { class: 'btn small secondary', onclick: () => go('migrate') }, 'Ver o que muda')) : null,
      version.stages.map((st, i) => stageView(d, st, i, si.idx)),
      events.length ? h('div', { class: 'col gap4', 'data-tour': 'events' }, h('h3', {}, 'Últimos eventos'),
        events.map((e) => h('div', { class: 'ev' }, h('span', { class: 'muted' }, U.fmtDate(e.at) + (e.simulatedTeams && !App.view.demo ? ' · enviado ao Teams (simulado)' : '')), h('span', {}, e.text))),
        h('button', { class: 'link small', onclick: () => U.ui('showTeamsLog') }, 'Abrir canal de saída "AI-DLC · Teams (simulado)"')) : null,
      cancelZone(d),
    ];
  }

  /** RN-118: cancelar a demanda apaga tudo dela do repositório da squad; pede a chave digitada. */
  function cancelZone(d) {
    const perm = (App.view.cancel || {});
    const running = d.phases.some((x) => x.status === 'running');
    const why = !perm.ok ? perm.reason : running ? 'Cancele a execução em andamento antes de cancelar a demanda.' : '';
    return h('div', { class: 'col gap4 cancel-zone', 'data-tour': 'cancel-zone' },
      h('h3', {}, 'Cancelar demanda'),
      h('p', { class: 'muted small' }, 'Apaga a demanda do repositório da squad: fases, artefatos, conversas e travas. Branches e PRs nas aplicações continuam onde estão.'),
      h('button', { class: 'btn small danger', disabled: !!why, title: why || null, onclick: () => cancelDemand(d) }, icon('x', 12), 'Cancelar demanda…'),
      why ? h('p', { class: 'muted small' }, why) : null);
  }

  async function cancelDemand(d) {
    const v = await U.dialog({
      title: `Cancelar ${d.key}?`,
      body: (vals) => {
        const ok = (t) => String(t || '').trim().toUpperCase() === d.key;
        setTimeout(() => { const b = U.layer.querySelector('dialog .dlg button[type=submit]'); if (b) b.disabled = true; }, 0);
        return h('div', { class: 'col' },
          h('div', { class: 'note danger' }, `"${d.title}" sai do repositório da squad com todas as fases, artefatos e conversas. Pela extensão não dá para desfazer; o histórico do Git guarda o que foi apagado.`),
          h('p', { class: 'small' }, `A chave ${d.key} não será usada de novo. Branches aidlc/… e PRs já abertos nas aplicações não são apagados.`),
          U.field('Motivo (opcional)', h('textarea', { id: 'cancel-reason', maxlength: 300, oninput: (e) => { vals.reason = e.target.value; } }), { help: 'Vai para o histórico e para o Teams.' }),
          U.field(`Digite ${d.key} para confirmar`, h('input', { id: 'cancel-key', autocomplete: 'off', spellcheck: 'false', class: 'mono',
            oninput: (e) => { vals.confirmKey = e.target.value; const b = e.target.form && e.target.form.querySelector('button[type=submit]'); if (b) b.disabled = !ok(e.target.value); } }), { required: true }));
      },
      okLabel: 'Cancelar demanda definitivamente', okClass: 'danger', cancelLabel: 'Voltar',
      validate: (vals) => (String(vals.confirmKey || '').trim().toUpperCase() !== d.key ? `Digite ${d.key} para confirmar.` : null),
    });
    if (!v) return;
    const r = await act('demand.cancel', { demandId: d.id, confirmKey: v.confirmKey, reason: v.reason || '' }, `${d.key} cancelada e removida do repositório.`);
    if (r) go('demands');
  }

  function stageView(d, st, i, currentIdx) {
    const insts = st.phases.map((p) => d.phases.find((x) => x.phaseId === p.id));
    const done = insts.every((x, k) => SETTLED(x, st.phases[k]));
    const isCurrent = i === currentIdx && d.status !== 'done';
    const label = done ? h('span', { class: 'badge ok' }, 'Concluído') : isCurrent ? h('span', { class: 'badge info' }, 'Atual') : h('span', { class: 'badge outline' }, 'Bloqueado');
    let footer = null;
    if (isCurrent && st.phases.length > 1) {
      const waiting = st.phases.filter((p, k) => !SETTLED(insts[k], p)).map((p) => p.name);
      footer = h('div', { class: 'phase muted small' }, `O estágio fecha quando todas as fases forem aprovadas ou puladas. Aguardando: ${waiting.join(', ')}.`);
    }
    return h('section', { class: `stage${isCurrent ? ' current' : ''}`, 'data-tour': `stage-${i + 1}`, 'aria-label': `Estágio ${i + 1}: ${st.name}` },
      h('div', { class: 'stage-h' }, h('span', { class: 'muted mono' }, `Estágio ${i + 1}`), h('strong', {}, st.name),
        st.phases.length > 1 ? h('span', { class: 'badge info' }, 'PARALELO') : null, h('span', { class: 'spacer' }), label),
      st.phases.map((p) => phaseView(d, p)), footer);
  }

  function phaseView(d, p) {
    const inst = d.phases.find((x) => x.phaseId === p.id);
    const key = `${d.id}|${p.id}`;
    const open = !!ui.expanded[key];
    const drillId = `drill-${p.id}`;
    const run = inst.run;
    const status = inst.status === 'running' && run
      ? U.progressView('running', run.progress, `${key}|phase`)
      : U.phaseStatus(inst.status, inst);
    const { version } = U.versionOf(d);
    const missing = (p.inputs || []).filter((x) => x.required).filter((x) => {
      const ii = d.phases.find((y) => y.phaseId === x.phaseId);
      return !ii || ii.status !== 'approved';
    }).map((x) => U.phaseName(d, x.phaseId));
    const last = inst.artifacts[inst.artifacts.length - 1];
    const actions = [];
    const active = d.status !== 'done';
    const isConv = !!(p.conversation && p.conversation.enabled);
    const conv = inst.conversation || { status: 'open', messages: [] };
    const convPending = isConv && conv.status !== 'complete';
    const lock = U.lockOf(d.id, p.id);
    const mine = lock && lock.memberId === (U.me() || {}).id;
    const connected = App.view.repo && App.view.repo.connected;
    const canEdit = connected || !(App.view.repo && App.view.repo.root); // Ruling P15: sem clone nenhum, edita com trava no estado
    const pe = U.can(d.id, p.id, 'execute'); // RN-86: executar, editar, conversar
    const pa = U.can(d.id, p.id, 'approve'); // RN-87: aprovar, rejeitar, devolver
    const ps = U.can(d.id, p.id, 'skip'); // RN-88: pular (executor ou aprovador)
    const stageIdx = version.stages.findIndex((st) => st.phases.some((x) => x.id === p.id));
    const curIdx = d.status === 'done' ? Infinity : version.stages.findIndex((st) => st.id === d.currentStageId);
    if (active && inst.status === 'ready') {
      const why = missing.length ? `Aguardando: ${missing.join(', ')}` : convPending ? 'Conclua a conversa com o PO antes de gerar' : null;
      if (isConv && convPending) {
        actions.push(U.gate(h('button', { class: 'btn small', 'data-tour': `chat-${p.key}`, onclick: () => U.ui('openChat', { query: `@aidlc /discovery ${d.key} ` }) }, icon('chat', 12), 'Conversar com o agente'), pe));
        actions.push(h('button', { class: 'btn small secondary', onclick: () => go('discovery', { phaseId: p.id }) }, pe.ok ? 'Questionário' : 'Ver conversa'));
      }
      actions.push(h('button', { class: `btn small${isConv && convPending ? ' ghost' : ' cta'}`, 'data-tour': `run-${p.key}`, disabled: !!why || !pe.ok, title: why || (pe.ok ? null : pe.reason), onclick: () => runPhase(d, p) }, icon('play', 12), isConv ? 'Gerar história' : 'Executar'));
      if (p.optional) actions.push(U.gate(h('button', { class: 'btn small ghost', 'data-tour': `skip-${p.key}`, onclick: () => skipPhase(d, p) }, 'Pular'), ps));
    }
    if (active && inst.status === 'failed') { // 0.11.0: corrigir e executar de novo (o log da falha vai para o agente)
      // 0.14.3: retomar do passo que falhou, começar do início ou mandar uma orientação junto
      const rs = inst.resume;
      const tip = pe.ok ? 'O log da falha vai junto para o agente' : pe.reason;
      actions.push(h('button', { class: 'btn small', 'data-tour': `rerun-${p.key}`, disabled: !pe.ok, title: rs ? `${tip}. Os passos antes de ${rs.stepName} ficam como estavam.` : tip, onclick: () => runPhase(d, p, { resume: !!rs }) },
        icon('play', 12), rs ? `Retomar de ${rs.stepName}` : 'Executar de novo'));
      if (rs) actions.push(U.gate(h('button', { class: 'btn small secondary', onclick: () => runPhase(d, p, { resume: false }) }, 'Executar do início'), pe));
      actions.push(U.gate(h('button', { class: 'btn small ghost', 'data-tour': `rerun-note-${p.key}`, onclick: () => runWithNote(d, p, inst) }, icon('chat', 12), 'Com orientação…'), pe));
      if (inst.failure) actions.push(h('button', { class: 'btn small ghost', onclick: () => U.ui('openFailureLog', { demandId: d.id, phaseId: p.id }) }, 'Ver o log completo'));
      if (last && last.state === 'failed') actions.push(h('button', { class: 'btn small ghost', onclick: () => go('artifact', { phaseId: p.id, artifactId: last.id }) }, 'Ver o resultado'));
    }
    if (active && inst.status === 'running') actions.push(U.gate(h('button', { class: 'btn small danger', onclick: () => act('phase.cancel', { demandId: d.id, phaseId: p.id }, 'Execução cancelada.') }, icon('stop', 12), 'Cancelar execução'), pe));
    if (inst.status === 'review') actions.push(h('button', { class: `btn small${pa.ok ? ' cta' : ' secondary'}`, onclick: () => go('artifact', { phaseId: p.id, artifactId: last.id }) }, pa.ok ? 'Revisar artefato' : 'Ver artefato'));
    if (canEdit && last && (inst.status === 'review' || (inst.status === 'ready' && last)) && active && !lock) actions.push(U.gate(h('button', { class: 'btn small ghost', onclick: () => U.ui('editArtifact', { demandId: d.id, phaseId: p.id }) }, icon('edit', 12), 'Editar'), pe));
    if (DONE(inst.status) && stageIdx <= curIdx) actions.push(U.gate(h('button', { class: 'btn small ghost', 'data-tour': `reopen-${p.key}`, onclick: () => reopenPhase(d, p, stageIdx) }, icon('undo', 12), 'Devolver'), pa));
    if ((inst.status === 'approved' || inst.status === 'ready') && last) actions.push(h('button', { class: 'btn small ghost', onclick: () => go('artifact', { phaseId: p.id, artifactId: last.id }) }, inst.status === 'approved' ? 'Ver artefato' : 'Histórico'));
    if (inst.status !== 'locked') actions.push(h('button', { class: 'btn small ghost', onclick: () => go('agent', { phaseId: p.id }) }, 'Agente da fase'));
    return h('div', { class: 'phase', 'data-tour': `phase-${p.key}` },
      h('div', { class: 'phase-main' },
        h('button', { class: 'icon-btn', 'aria-expanded': String(open), 'aria-controls': drillId, 'aria-label': `${open ? 'Recolher' : 'Expandir'} agente e skills de ${p.name}`, onclick: () => { ui.expanded[key] = !open; U.rerender(); } },
          h('span', { class: `chev${open ? ' open' : ''}` }, icon('chevron', 12))),
        h('div', { class: 'grow col gap4' },
          h('div', { class: 'row' }, h('strong', {}, p.name), p.optional ? h('span', { class: 'badge outline' }, 'opcional') : null),
          h('span', { class: 'muted small' }, `${U.roleKey(p.executorRoleId)} executa · ${U.roleKey(p.approverRoleId)} aprova`)),
        status),
      active ? U.turnLine(d.id, p, inst) : null,
      inst.status === 'ready' && missing.length ? h('div', { class: 'muted small phase-actions' }, `Aguardando entrada obrigatória: ${missing.join(', ')}`) : null,
      inst.status === 'skipped' ? h('div', { class: 'muted small phase-actions' }, `Pulada: ${inst.skippedReason || ''}`) : null,
      inst.failure && (inst.status === 'failed' || inst.failure.returnedTo) ? failureLine(d, inst) : null,
      inst.toFix && inst.toFix.length && inst.status !== 'failed' ? h('div', { class: 'note warn small phase-actions' },
        `Voltou por falha: ${inst.toFix.map((r) => `${r.phaseName} · ${r.step || 'execução'}: ${r.reason}`).join('; ')}. A próxima execução recebe o log e deve corrigir.`) : null,
      inst.pr ? prLine(d, p, inst, pa) : null,
      isConv && inst.status === 'ready' ? h('div', { class: 'muted small phase-actions' }, conv.status === 'complete'
        ? `Conversa com o PO concluída (${conv.messages.filter((m) => m.role === 'po').length} respostas).`
        : `Conversa com o PO: ${conv.messages.filter((m) => m.role === 'po').length} resposta(s). Responda por "Conversar com o agente" ou pelo questionário.`) : null,
      lock ? h('div', { class: `note small${mine ? '' : ' warn'} lockline`, 'data-tour': `lock-${p.key}` },
        h('span', { class: 'grow' }, icon('edit', 12), mine ? ` Você está editando ${last ? last.fileName : ''} até ${U.hhmm(lock.expiresAt)}.` : ` ${lock.memberName} está editando até ${U.hhmm(lock.expiresAt)}. Aprovar e rejeitar ficam bloqueados.`),
        mine ? h('span', { class: 'row gap4' },
          h('button', { class: 'btn small', onclick: () => U.ui('publishArtifact', { demandId: d.id, phaseId: p.id }) }, 'Publicar edição'),
          h('button', { class: 'btn small ghost', onclick: () => U.ui('openArtifactFile', { demandId: d.id, phaseId: p.id }) }, 'Abrir'),
          h('button', { class: 'btn small ghost', onclick: () => act('artifact.unlock', { demandId: d.id, phaseId: p.id }, 'Trava liberada.') }, 'Liberar')) : null) : null,
      actions.length ? h('div', { class: 'phase-actions', 'data-tour': `actions-${p.key}` }, actions) : null,
      open ? drill(d, p, inst, drillId, version) : null);
  }

  /** 0.11.0: o que falhou e o que acontece agora. */
  function failureLine(d, inst) {
    const f = inst.failure;
    const where = f.step ? `${f.kind === 'agent' ? 'agente' : 'skill'} ${f.step}` : 'execução';
    const back = f.returnedTo ? U.versionOf(d).version.stages.flatMap((st) => st.phases).find((x) => x.key === f.returnedTo) : null;
    const next = f.returnedTo ? `A demanda voltou para ${back ? back.name : f.returnedTo} com o log.`
      : f.passed ? 'O workflow permite seguir: o estágio não ficou preso por ela.'
        : 'O próximo estágio só é liberado depois que ela passar.';
    const reason = f.reason && f.reason.length > 360 ? `${f.reason.slice(0, 360)}… (veja o log completo)` : f.reason;
    const rs = inst.status === 'failed' && inst.resume ? ` Dá para retomar de ${inst.resume.stepName}: os passos anteriores ficam como estavam.` : '';
    return h('div', { class: `note ${f.passed ? 'warn' : 'danger'} small phase-actions`, role: 'status' },
      `Falhou (${where}${f.repo ? ` · ${f.repo}` : ''}): ${reason}. ${next}${rs}`);
  }

  /** RN-55: drill-down com agente e skills, cada um com anel e %. */
  function drill(d, p, inst, id) {
    const key = `${d.id}|${p.id}`;
    let steps;
    if (inst.run) steps = inst.run.steps;
    else {
      steps = [{ kind: 'agent', refId: p.agent.id, name: U.itemName(p.agent.id), version: p.agent.version, status: 'queued', progress: 0 }]
        .concat(p.skills.map((x) => ({ kind: 'skill', refId: x.id, name: U.itemName(x.id), version: x.version, status: 'queued', progress: 0 })));
    }
    const done = inst.run && inst.run.finishedAt;
    const dur = done ? Math.max(1, Math.round((new Date(inst.run.finishedAt) - new Date(inst.run.startedAt)) / 1000)) : null;
    return h('div', { class: 'drill', id, role: 'group', 'data-tour': `drill-${p.key}`, 'aria-label': `Agente e skills de ${p.name}` },
      steps.map((s, i) => h('div', { class: `step ${s.kind}` },
        icon(s.kind === 'agent' ? 'bot' : 'sparkles', s.kind === 'agent' ? 14 : 12),
        h('div', { class: 'grow col', style: null },
          h('span', { class: 'ellipsis' }, s.kind === 'agent' ? h('strong', {}, s.name) : s.name),
          h('span', { class: 'muted small mono' }, `${s.kind === 'agent' ? 'agente' : `skill ${i}`} · v${s.version}`)),
        U.progressView(s.status, s.progress, `${key}|${i}`))),
      steps.length === 1 ? h('span', { class: 'muted small' }, 'Esta fase não usa skills.') : null,
      !inst.run ? h('span', { class: 'muted small' }, inst.status === 'locked' ? 'Libera quando o estágio anterior for concluído.' : 'Ainda não executado nesta versão.') : null,
      dur && inst.status === 'failed' ? h('span', { class: 'muted small' }, `Parou em ${dur}s: o passo marcado "Falhou" é onde a execução parou; os seguintes não rodaram.`) : null,
      dur && inst.status !== 'failed' ? h('span', { class: 'muted small' }, `Concluído em ${dur}s (simulado). Ordem das skills = prioridade sugerida.`) : null);
  }

  async function runPhase(d, p, opts) {
    ui.expanded[`${d.id}|${p.id}`] = true; // abre o drill-down para acompanhar
    await act('phase.run', Object.assign({ demandId: d.id, phaseId: p.id }, opts || {}));
  }

  /** 0.14.3: executar de novo com uma orientação (sem limite de tamanho: vai inteira para o modelo). */
  async function runWithNote(d, p, inst) {
    const rs = inst.resume;
    const v = await U.dialog({
      title: `Executar ${p.name} de novo`,
      body: (vals) => {
        vals.mode = rs ? 'resume' : 'start';
        return h('div', { class: 'col gap8' },
          U.field('Orientação para o agente', h('textarea', { id: 'rerun-note', rows: 8, oninput: (e) => { vals.note = e.target.value; } }),
            { help: 'Escreva como num pedido ao agente: o que corrigir, o que evitar, qual comando usar. O texto vai inteiro, junto com o log da falha.' }),
          rs ? U.field('Por onde começar', U.select('rerun-mode', 'resume', [{ value: 'resume', label: `Retomar de ${rs.stepName}` }, { value: 'start', label: 'Do início (agente e todas as skills)' }], (val) => { vals.mode = val; })) : null);
      },
      okLabel: 'Executar',
      validate: (vals) => (!(vals.note || '').trim() ? 'Escreva a orientação (ou use Retomar / Executar de novo).' : null),
    });
    if (v) await runPhase(d, p, { resume: v.mode === 'resume', note: v.note });
  }

  async function skipPhase(d, p) {
    const v = await U.dialog({
      title: `Pular ${p.name}`,
      body: (vals) => U.field('Justificativa', h('textarea', { id: 'skip-reason', maxlength: 500, oninput: (e) => { vals.reason = e.target.value; } }), { required: true, help: 'Fica registrada no histórico (3 a 500 caracteres).' }),
      okLabel: 'Pular fase',
      validate: (vals) => ((vals.reason || '').trim().length < 3 ? 'Escreva uma justificativa com ao menos 3 caracteres.' : null),
    });
    if (v) await act('phase.skip', { demandId: d.id, phaseId: p.id, reason: v.reason }, 'Fase pulada.');
  }

  /** RN-70: devolver a fase; o estágio dela volta a ser o atual e os posteriores voltam a bloqueados. */
  async function reopenPhase(d, p, stageIdx) {
    const { version } = U.versionOf(d);
    const later = version.stages.slice(stageIdx + 1).flatMap((st) => st.phases)
      .filter((x) => { const i = d.phases.find((y) => y.phaseId === x.id); return i && i.status !== 'locked'; });
    const v = await U.dialog({
      title: `Devolver ${p.name}`,
      body: (vals) => h('div', { class: 'col' },
        h('p', {}, `${d.key} volta ao estágio "${version.stages[stageIdx].name}". ${p.name} fica pronta para refazer${p.conversation && p.conversation.enabled ? ' e a conversa com o PO é reaberta para complemento' : ''}.`),
        later.length ? h('div', { class: 'note warn' }, `Voltam a bloqueadas (artefatos ficam no histórico como substituídos): ${later.map((x) => x.name).join(', ')}.`) : null,
        U.field('Motivo da devolução', h('textarea', { id: 'reopen-reason', maxlength: 500, oninput: (e) => { vals.reason = e.target.value; } }), { required: true, help: 'Ex.: "PO pediu para incluir limite por horário". Vai para o histórico e para o Teams.' })),
      okLabel: 'Devolver fase', okClass: 'danger',
      validate: (vals) => ((vals.reason || '').trim().length < 3 ? 'Escreva o motivo com ao menos 3 caracteres.' : null),
    });
    if (v) await act('phase.reopen', { demandId: d.id, phaseId: p.id, reason: v.reason }, 'Fase devolvida. Colaboradores avisados.');
  }

  // ---------- 03c Questionário de discovery (alternativa ao chat) ----------
  function discovery() {
    const d = demand();
    const p = U.flatten(U.versionOf(d).version.stages).find((f) => f.def.id === ui.phaseId);
    const inst = p && d.phases.find((x) => x.phaseId === p.def.id);
    const back = h('button', { class: 'link back', onclick: () => go('lifecycle') }, icon('back', 12), d.key);
    if (!p || !p.def.conversation || !p.def.conversation.enabled) return [back, h('div', { class: 'empty' }, 'Esta fase não é conversacional.')];
    const conv = inst.conversation || { status: 'open', messages: [] };
    const fk = `disc-${d.id}-${p.def.id}`;
    const f = ui.forms[fk] || (ui.forms[fk] = { answers: {} });
    const answeredQs = new Set(conv.messages.filter((m) => m.role === 'agent').map((m) => m.text));
    const qs = p.def.conversation.questions.filter((q) => !answeredQs.has(q));
    const nPo = conv.messages.filter((m) => m.role === 'po').length;
    const pe = U.can(d.id, p.def.id, 'execute');
    const open = inst.status === 'ready' && conv.status !== 'complete' && pe.ok;
    const save = async () => {
      const answers = qs.map((q) => ({ question: q, answer: f.answers[q] || '' })).filter((a) => a.answer.trim());
      if (!answers.length) { U.toast('Responda ao menos uma pergunta.', true); return; }
      const r = await act('discovery.answers', { demandId: d.id, phaseId: p.def.id, answers }, 'Respostas registradas no repositório.');
      if (r) { ui.forms[fk] = { answers: {} }; U.rerender(); }
    };
    return [
      back,
      h('h1', {}, `Conversa com o PO · ${p.def.name}`),
      h('p', { class: 'muted small' }, 'O agente usa estas respostas para escrever a história. Prefere conversar? "Conversar com o agente" faz as perguntas uma a uma e aprofunda as respostas vagas.'),
      pe.ok ? null : h('div', { class: 'note neutral small' }, `${pe.reason} Você pode acompanhar a conversa, mas não responder.`),
      U.gate(h('button', { class: 'btn secondary', onclick: () => U.ui('openChat', { query: `@aidlc /discovery ${d.key} ` }) }, icon('chat', 12), 'Conversar com o agente'), pe),
      conv.messages.length ? h('div', { class: 'col gap4' }, h('h3', {}, `Conversa até agora · ${nPo} resposta(s)`),
        h('div', { class: 'convo', 'data-scroll': 'convo' }, conv.messages.map((m) => h('div', { class: `msg ${m.role}` },
          h('span', { class: 'muted small' }, `${m.role === 'po' ? m.by : 'Agente'} · ${U.fmtDate(m.at)}`), h('span', {}, m.text))))) : null,
      open && qs.length ? h('div', { class: 'col', 'data-tour': 'disc-questions' }, h('h3', {}, 'Perguntas do roteiro'),
        qs.map((q) => U.field(q, h('textarea', { id: `${fk}-q${p.def.conversation.questions.indexOf(q)}`, maxlength: 4000, rows: 3, value: f.answers[q] || '', oninput: (e) => { f.answers[q] = e.target.value; } }))),
        h('button', { class: 'btn', onclick: save }, 'Salvar respostas')) : null,
      open ? h('div', { class: 'card col gap4' },
        h('span', { class: 'small' }, `Para concluir são necessárias ao menos ${Math.min(3, p.def.conversation.questions.length)} respostas do PO.`),
        h('button', { class: 'btn secondary', 'data-tour': 'disc-complete', disabled: nPo < Math.min(3, p.def.conversation.questions.length), onclick: async () => {
          const r = await act('discovery.complete', { demandId: d.id, phaseId: p.def.id }, 'Conversa concluída. Já é possível gerar a história.');
          if (r) go('lifecycle');
        } }, icon('check', 12), 'Concluir conversa')) : null,
      conv.status === 'complete' && inst.status === 'ready' ? h('div', { class: 'note ok col gap4' }, 'Conversa concluída.',
        h('div', { class: 'row gap4' },
          U.gate(h('button', { class: 'btn small', onclick: async () => { await runPhase(d, p.def); go('lifecycle'); } }, icon('play', 12), 'Gerar história'), pe),
          U.gate(h('button', { class: 'btn small ghost', onclick: () => act('discovery.reopen', { demandId: d.id, phaseId: p.def.id }, 'Conversa reaberta.') }, 'Reabrir para complementar'), pe))) : null,
    ];
  }

  // ---------- PR da fase (RN-106..108) ----------
  function prLine(d, def, inst, pa) {
    const pr = inst.pr;
    if (pr.expected) return prLines(d, def, inst, pa);
    const label = { pending: 'Abrindo o PR…', open: `PR #${pr.number}${pr.draft ? ' (rascunho)' : ''}`, pushed: 'Branch enviada', failed: 'PR não aberto' }[pr.status] || pr.status;
    const cls = { pending: 'info', open: 'ok', pushed: 'warn', failed: 'danger' }[pr.status] || 'outline';
    return h('div', { class: 'card tight col gap4 pr-line' },
      h('div', { class: 'row small' }, icon('ext', 12), h('span', { class: `badge ${cls}` }, label),
        pr.branch ? h('span', { class: 'mono muted' }, `${pr.branch}${pr.base ? ` → ${pr.base}` : ''}`) : null),
      pr.status === 'failed' ? h('span', { class: 'small' }, pr.error || '') : null,
      pr.status === 'pushed' ? h('span', { class: 'small muted' }, 'A branch está no remoto; crie o PR pela página de comparação.') : null,
      h('div', { class: 'row gap4' },
        pr.url || pr.compareUrl ? h('button', { class: 'btn small ghost', onclick: () => U.ui('openPr', { demandId: d.id, phaseId: def.id }) }, icon('ext', 12), pr.url ? 'Abrir PR' : 'Abrir página do PR') : null,
        pr.status === 'failed' || pr.status === 'pending' ? U.gate(h('button', { class: 'btn small secondary', onclick: () => act('pr.retry', { demandId: d.id, phaseId: def.id }, 'Abrindo o PR de novo…') }, 'Tentar de novo'), pa) : null));
  }

  /** 0.8.0: um PR por aplicação. */
  function prLines(d, def, inst, pa) {
    const pr = inst.pr;
    const slug = (r) => String(r).replace(/\.git$/, '').replace(/^.*[/:]([^/:]+\/[^/:]+)$/, '$1');
    const LABEL = (p) => (!p ? 'Abrindo…' : { open: `PR #${p.number}${p.draft ? ' (rascunho)' : ''}`, pushed: 'Branch enviada', failed: 'PR não aberto' }[p.status] || p.status);
    const CLS = (p) => (!p ? 'info' : { open: 'ok', pushed: 'warn', failed: 'danger' }[p.status] || 'outline');
    const ok = pr.expected.filter((r) => pr.apps && pr.apps[r] && pr.apps[r].status === 'open').length;
    return h('div', { class: 'card tight col gap4 pr-line' },
      h('div', { class: 'row small' }, icon('ext', 12), h('strong', { class: 'grow' }, `Pull requests · ${ok} de ${pr.expected.length} abertos`)),
      pr.expected.map((r) => {
        const p = pr.apps && pr.apps[r];
        return h('div', { class: 'col gap4' },
          h('div', { class: 'row small' }, h('span', { class: 'mono grow', title: r }, slug(r)), h('span', { class: `badge ${CLS(p)}` }, LABEL(p)),
            p && (p.url || p.compareUrl) ? h('button', { class: 'btn small ghost', 'aria-label': `Abrir o PR de ${slug(r)}`, onclick: () => U.ui('openPr', { demandId: d.id, phaseId: def.id, repo: r }) }, icon('ext', 12), p.url ? 'Abrir' : 'Página') : null),
          p && p.status === 'failed' ? h('span', { class: 'small' }, p.error || '') : null);
      }),
      pr.status === 'failed' || pr.status === 'pending' ? h('div', { class: 'row gap4' }, U.gate(h('button', { class: 'btn small secondary', onclick: () => act('pr.retry', { demandId: d.id, phaseId: def.id }, 'Abrindo de novo os PRs que faltam…') }, 'Tentar de novo os que faltam'), pa)) : null);
  }

  function codeCard(d, def, inst, art, isLatest) {
    const cc = isLatest && App.view.codeChanges && App.view.codeChanges[d.id] && App.view.codeChanges[d.id][def.id];
    if (!cc) return null;
    const ACT = { criar: 'novo', alterar: 'alterado', remover: 'removido' };
    return h('div', { class: 'card col gap4' },
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Mudança de código'), h('span', { class: 'muted small' }, cc.summary)),
      cc.files.length ? h('ul', { class: 'files' }, cc.files.slice(0, 40).map((f) => h('li', { class: 'row small' },
        h('span', { class: `badge ${f.action === 'remover' ? 'danger' : f.action === 'criar' ? 'ok' : 'info'}` }, ACT[f.action]),
        h('span', { class: 'mono grow', title: f.app ? `${f.app}: ${f.path}` : f.path }, f.app ? `${f.app} · ${f.path}` : f.path), f.lines ? h('span', { class: 'muted' }, `${f.lines} linhas`) : null))) : h('p', { class: 'muted small' }, 'Nenhum bloco de arquivo encontrado no artefato.'),
      cc.errors.length ? h('div', { class: 'note warn small' }, cc.errors.join(' · ')) : null,
      cc.files.length ? h('button', { class: 'btn ghost', onclick: () => U.ui('codeDiff', { demandId: d.id, phaseId: def.id }) }, icon('ext', 12), 'Ver mudanças') : null);
  }

  // ---------- 04 Revisão do artefato ----------
  function artifact() {
    const d = demand();
    const inst = d.phases.find((x) => x.phaseId === ui.phaseId);
    const p = U.flatten(U.versionOf(d).version.stages).find((f) => f.def.id === ui.phaseId);
    if (!inst || !p) { ui.screen = 'lifecycle'; return lifecycle(); }
    const art = inst.artifacts.find((a) => a.id === ui.artifactId) || inst.artifacts[inst.artifacts.length - 1];
    const back = h('button', { class: 'link back', onclick: () => go('lifecycle') }, icon('back', 12), d.key);
    if (!art) return [back, h('div', { class: 'empty' }, 'Esta fase ainda não tem artefato.')];
    const canDecide = inst.status === 'review' && art.state === 'draft' && d.status !== 'done';
    const pa = U.can(d.id, p.def.id, 'approve');
    const pe = U.can(d.id, p.def.id, 'execute');
    const lock = U.lockOf(d.id, p.def.id);
    const lockedByOther = lock && lock.memberId !== (U.me() || {}).id;
    const connected = App.view.repo && App.view.repo.connected;
    const canEdit = connected || !(App.view.repo && App.view.repo.root); // Ruling P15
    const isLatest = inst.artifacts[inst.artifacts.length - 1].id === art.id;
    const origin = art.provenance.edited ? `Editado por ${art.provenance.editedBy}${art.provenance.via === 'copilot' ? ' com o Copilot' : ' no editor'}`
      : art.provenance.model === 'copilot' ? `Gerado pelo Copilot${art.provenance.modelName ? ` (${art.provenance.modelName})` : ''}${art.provenance.pipeline ? ` · ${art.provenance.pipeline.length} passo(s): ${art.provenance.pipeline.map((p) => p.name).join(' → ')}` : ''}` : 'Simulado (template, sem modelo)';
    const f = ui.forms.reject || (ui.forms.reject = { note: '' });
    // 3.2: o que a fase faz vem das definições do agente e das skills (view.phaseCaps)
    const pcv = ((App.view.phaseCaps || {})[d.workflow.id] || {})[d.workflow.version];
    const pc = (pcv && pcv[p.def.id]) || {};
    const opensPr = pc.pr === 'ao-aprovar' || (!pc.pr && !!(p.def.pullRequest && p.def.pullRequest.enabled));
    const writesCode = !!pc.writesCode || opensPr;
    const ws = art.provenance.workspace;
    const code = art.provenance.validation && art.provenance.validation.code;
    const stateBadge = { draft: h('span', { class: 'badge warn' }, 'Rascunho'), approved: h('span', { class: 'badge ok' }, 'Aprovado'), rejected: h('span', { class: 'badge danger' }, 'Rejeitado'),
      superseded: h('span', { class: 'badge outline' }, 'Substituído'), returned: h('span', { class: 'badge warn' }, 'Devolvido'),
      failed: h('span', { class: 'badge danger' }, 'Falhou') };
    const warns = (art.provenance.signals || []).filter((g) => g.level === 'atencao');
    const fail = art.provenance.failure;
    return [
      back,
      h('div', { class: 'row' }, h('h1', { class: 'grow' }, p.def.name), stateBadge[art.state]),
      h('div', { class: 'row small' }, h('span', { class: 'mono' }, art.fileName), h('span', { class: 'muted' }, `v${art.version} · ${U.fmtDate(art.createdAt)}`)),
      h('div', { class: 'card prov', 'data-tour': 'art-prov' },
        h('span', { class: 'muted' }, 'Agente'), h('span', {}, art.provenance.agent),
        h('span', { class: 'muted' }, 'Skills'), h('span', {}, art.provenance.skills.join(' → ') || '—'),
        h('span', { class: 'muted' }, 'Workflow'), h('span', {}, `v${art.provenance.workflowVersion} · ${art.provenance.phaseKey}`),
        h('span', { class: 'muted' }, 'Origem'), h('span', {}, origin),
        art.provenance.validation ? h('span', { class: 'muted' }, 'Tipo') : null,
        art.provenance.validation ? h('span', {}, `${art.provenance.validation.typeName} · `, art.provenance.validation.ok
          ? h('span', { class: 'badge ok' }, `${art.provenance.validation.checked} seções obrigatórias ok`)
          : art.provenance.validation.missing.length ? h('span', { class: 'badge warn', title: 'O pipeline tentou corrigir uma vez. Revise antes de aprovar.' }, `Faltam: ${art.provenance.validation.missing.join(', ')}`) : h('span', { class: 'badge ok' }, 'seções ok')) : null,
        code ? h('span', { class: 'muted' }, 'Código') : null,
        code ? h('span', {}, code.summary, ' ', code.problems.length ? h('span', { class: 'badge warn', title: code.problems.join('\n') }, `${code.problems.length} problema(s)`) : h('span', { class: 'badge ok' }, 'bate com o repositório')) : null,
        art.provenance.codeReads ? h('span', { class: 'muted' }, 'Leituras') : null,
        art.provenance.codeReads ? h('span', {}, `${art.provenance.codeReads} leitura(s) do código da aplicação`) : null,
        (art.provenance.apps || []).length ? h('span', { class: 'muted' }, 'Aplicações') : null,
        (art.provenance.apps || []).length ? h('div', { class: 'col gap4' }, art.provenance.apps.map((a) => h('span', { class: 'small' },
          h('span', { class: 'mono' }, String(a.repo).replace(/^.*[/:]([^/:]+\/[^/:]+)$/, '$1')), ' · ',
          a.failed ? h('span', { class: 'badge danger', title: a.failed }, 'falhou') : a.workspace ? `aplicado em ${a.workspace.branch} (${a.workspace.files.length} arquivo(s), ${a.source === 'clone' ? 'clone do app' : 'pasta de trabalho'})` : 'sem mudanças aplicadas'))) : null,
        ws ? h('span', { class: 'muted' }, 'Na máquina') : null,
        ws ? h('span', {}, 'Aplicado em ', h('span', { class: 'mono' }, ws.branch), ` (a partir de ${ws.base}), sem commit · ${ws.files.length} arquivo(s)`) : null,
        (art.provenance.commands || []).length ? h('span', { class: 'muted' }, 'Comandos') : null,
        (art.provenance.commands || []).length ? h('span', {}, art.provenance.commands.map((c) => `${c.command} → ${c.code === null || Number.isNaN(c.code) ? 'não autorizado' : `código ${c.code}`}`).join(' · ')) : null,
        (art.provenance.pauses || []).length ? h('span', { class: 'muted' }, 'Pausas') : null,
        (art.provenance.pauses || []).length ? h('span', {}, art.provenance.pauses.map((x) => `${x.step}: ${x.action === 'continue' ? 'aprovada' : x.action === 'redo' ? 'refeita' : x.action}${x.by ? ` por ${x.by}` : ''}`).join(' · ')) : null),
      fail ? h('div', { class: 'note danger small', role: 'status', 'data-tour': 'art-fail' }, `Falhou · ${U.signalTip(fail)}${fail.cause ? ` (causa: ${fail.cause === 'codigo' ? 'código' : fail.cause})` : ''}. O texto abaixo traz o que o passo escreveu até falhar.`) : null,
      fail && (fail.commands || []).length ? h('div', { class: 'col gap4' }, fail.commands.map((c) => [
        h('span', { class: 'small' }, h('span', { class: 'mono' }, c.command), ` → ${c.code === null ? 'não rodou' : `código ${c.code}`}`),
        c.tail ? h('pre', { class: 'artifact', tabindex: '0', 'aria-label': `Fim do log de ${c.command}` }, c.tail) : null])) : null,
      warns.length ? h('div', { class: 'note warn small', role: 'status' }, h('span', {}, h('strong', {}, `Atenção (${warns.length})`), h('ul', { class: 'tight' }, warns.map((g) => h('li', {}, U.signalTip(g)))))) : null,
      (art.provenance.fixes || []).length ? h('div', { class: 'note ok small' }, `Corrige a falha de ${art.provenance.fixes.map((x) => `${x.phaseName} · ${x.step || 'execução'}`).join(', ')}.`) : null,
      writesCode ? codeCard(d, p.def, inst, art, isLatest) : null,
      inst.pr && (art.state === 'approved' || pc.pr === 'ao-concluir') ? prLine(d, p.def, inst, pa) : null,
      h('pre', { class: 'artifact', tabindex: '0', 'data-tour': 'art-content', 'aria-label': 'Conteúdo do artefato' }, art.content),
      h('div', { class: 'row gap4' },
        h('button', { class: 'btn ghost', onclick: () => act('artifact.open', { demandId: d.id, artifactId: art.id }) }, icon('ext', 12), connected && isLatest ? 'Abrir arquivo' : 'Abrir no editor (não salvo)'),
        canEdit && isLatest && !lock && d.status !== 'done' && ['review', 'ready'].includes(inst.status) ? U.gate(h('button', { class: 'btn ghost', onclick: () => U.ui('editArtifact', { demandId: d.id, phaseId: p.def.id }) }, icon('edit', 12), 'Editar com trava'), pe) : null),
      lock ? h('div', { class: `note small${lockedByOther ? ' warn' : ''}`, 'data-tour': 'art-lock' }, lockedByOther ? `${lock.memberName} está editando até ${U.hhmm(lock.expiresAt)}. Aprovar e rejeitar ficam bloqueados até a nova versão ser publicada ou a trava expirar.` : `Você está editando até ${U.hhmm(lock.expiresAt)}. Salve o arquivo (Ctrl+S) para publicar a nova versão.`) : null,
      canDecide && !pa.ok ? h('div', { class: 'note neutral small' }, `${pa.reason} A decisão fica com ${U.turnOf(d.id, p.def, inst).people.join(', ') || 'o aprovador'}.`) : null,
      canDecide && !lockedByOther && pa.ok ? h('div', { class: 'card col', 'data-tour': 'art-decision' },
        h('h3', {}, `Decisão · aprovador ${U.roleKey(p.def.approverRoleId)}`),
        h('button', { class: 'btn', 'data-tour': 'approve', onclick: async () => { const r = await act('phase.approve', { demandId: d.id, phaseId: p.def.id }, opensPr ? 'Fase aprovada. Abrindo o pull request no repositório da aplicação…' : 'Fase aprovada. Colaboradores avisados pelo Teams (simulado).'); if (r) go('lifecycle'); } }, icon('check', 12), opensPr ? 'Aprovar e abrir PR' : 'Aprovar'),
        opensPr ? h('p', { class: 'muted small' }, (art.provenance.apps || []).length > 1
          ? `Definido na skill/agente: ao aprovar, o app abre um PR em cada repositório (${art.provenance.apps.length}), em paralelo: commit dos arquivos de cada aplicação na branch aidlc/… dela, push com a sua credencial Git e PR como rascunho; depois, cada PR recebe os links dos outros.`
          : ws
          ? `Definido na skill/agente: ao aprovar, o app faz o commit dos arquivos da fase na branch ${ws.branch} do repositório da pasta de trabalho (como estão no disco, com os seus ajustes), faz o push com a sua credencial Git e abre o PR como rascunho (usa o login do GitHub em Configurações).`
          : 'Definido na skill/agente: ao aprovar, o app cria uma branch a partir da base do repositório da pasta de trabalho, aplica os arquivos deste artefato, faz o commit e o push com a sua credencial Git e abre o PR como rascunho (usa o login do GitHub em Configurações). A sua pasta de trabalho não é alterada.') : null,
        U.field('Nota da rejeição', h('textarea', { id: 'rej-note', maxlength: 500, value: f.note, oninput: (e) => { f.note = e.target.value; } }), { help: 'Obrigatória para rejeitar. Só esta fase volta a pronta.' }),
        h('button', { class: 'btn danger', onclick: async () => {
          if (f.note.trim().length < 3) { U.toast('Escreva uma nota com ao menos 3 caracteres.', true); return; }
          const r = await act('phase.reject', { demandId: d.id, phaseId: p.def.id, note: f.note }, 'Fase rejeitada.');
          if (r) { ui.forms.reject = null; go('lifecycle'); }
        } }, 'Rejeitar com nota'),
        h('p', { class: 'muted small' }, 'Aprovações e rejeições avisam os colaboradores pelo Teams, em segundo plano.')) : null,
      inst.artifacts.length > 1 || art.decision ? h('div', { class: 'col gap4', 'data-tour': 'art-history' }, h('h3', {}, 'Histórico de versões'),
        inst.artifacts.slice().reverse().map((a) => h('button', { class: `card tight clickable${a.id === art.id ? ' selected' : ''}`, onclick: () => go('artifact', { artifactId: a.id }) },
          h('div', { class: 'row small' }, h('span', { class: 'mono' }, `v${a.version}`), stateBadge[a.state], h('span', { class: 'spacer' }), h('span', { class: 'muted' }, U.fmtDate(a.createdAt))),
          a.decision ? h('span', { class: 'muted small' }, `${a.decision.by}${a.decision.note ? `: "${a.decision.note}"` : ''}`) : null))) : null,
    ];
  }

  // ---------- 05 Agente da fase ----------
  function agent() {
    const d = demand();
    const { version } = U.versionOf(d);
    const f = U.flatten(version.stages).find((x) => x.def.id === ui.phaseId);
    if (!f) { ui.screen = 'lifecycle'; return lifecycle(); }
    const p = f.def;
    const inst = d.phases.find((x) => x.phaseId === p.id);
    const ag = U.agentById(p.agent.id);
    return [
      h('button', { class: 'link back', onclick: () => go('lifecycle') }, icon('back', 12), d.key),
      h('h1', {}, `Agente · ${p.name}`),
      h('div', { class: 'note warn' }, 'Simulação: na PoC nenhum prompt é executado. "Gerar artefato" cria um documento de exemplo a partir do template da fase.'),
      h('div', { class: 'card col gap4', 'data-tour': 'agent-card' },
        h('div', { class: 'row' }, h('strong', { class: 'grow' }, ag ? ag.name : '(removido do catálogo)'), h('span', { class: 'badge outline mono' }, `v${p.agent.version}`), ag ? h('span', { class: 'badge' }, U.ORIGIN[ag.origin]) : null),
        ag ? h('span', { class: 'muted small' }, ag.description) : null,
        h('span', { class: 'muted small' }, `Versão travada na v${version.number} do workflow (RN-50).`)),
      h('div', { class: 'col gap4', 'data-tour': 'agent-skills' }, h('h3', {}, 'Skills (ordem = prioridade sugerida)'),
        p.skills.length ? p.skills.map((x, i) => h('div', { class: 'row small' }, h('span', { class: 'muted mono' }, `${i + 1}.`), h('span', { class: 'grow' }, U.itemName(x.id)), h('span', { class: 'mono muted' }, `v${x.version}`))) : h('span', { class: 'muted small' }, 'Nenhuma skill.')),
      h('div', { class: 'col gap4', 'data-tour': 'agent-inputs' }, h('h3', {}, 'Entradas'),
        p.inputs.length ? p.inputs.map((x) => {
          const ii = d.phases.find((y) => y.phaseId === x.phaseId);
          return h('div', { class: 'row small' }, h('span', { class: 'grow' }, U.phaseName(d, x.phaseId)), h('span', { class: 'muted' }, x.required ? 'obrigatória' : 'opcional'), U.phaseStatus(ii ? ii.status : 'locked', ii));
        }) : h('span', { class: 'muted small' }, 'Nenhuma entrada.')),
      p.guidance ? h('div', { class: 'col gap4' }, h('h3', {}, 'Orientação'), h('p', { class: 'small' }, p.guidance)) : null,
      inst.status === 'ready' && d.status !== 'done' ? U.gate(h('button', { class: 'btn block', onclick: async () => { await runPhase(d, p); go('lifecycle'); } }, icon('play', 12), 'Gerar artefato de teste'), U.can(d.id, p.id, 'execute')) : null,
    ];
  }

  // ---------- 13 Migrar demanda ----------
  function migrate() {
    const d = demand();
    const mig = App.view.migrations[d.id];
    const { wf } = U.versionOf(d);
    const back = h('button', { class: 'link back', onclick: () => go('lifecycle') }, icon('back', 12), d.key);
    if (!mig) return [back, h('div', { class: 'empty' }, 'Não há versão mais nova para esta demanda.')];
    const phaseChanges = mig.changes.filter((c) => c.kind === 'phase');
    const kindLabel = { added: ['Nova', 'ok'], changed: ['Alterada', 'warn'], moved: ['Movida', 'info'], removed: ['Removida', 'danger'] };
    const statusLabel = { approved: 'aprovada', skipped: 'pulada', review: 'em revisão', ready: 'pronta', locked: 'futura', failed: 'falhou' };
    return [
      back,
      h('h1', {}, `Migrar para v${mig.toVersion}?`),
      h('p', { class: 'small' }, `${d.key} está em ${wf.name} v${mig.fromVersion}. Migrar é opcional: você pode continuar na v${mig.fromVersion} até o fim.`),
      h('div', { class: 'col gap4', 'data-tour': 'migrate-changes' }, h('h3', {}, 'O que muda para esta demanda'),
        phaseChanges.length ? phaseChanges.map((c) => h('div', { class: 'row top small' }, h('span', { class: `badge ${kindLabel[c.change][1]}` }, kindLabel[c.change][0]),
          h('span', { class: 'grow' }, h('strong', {}, c.name), c.details.length ? ` · ${c.details.join('; ')}` : ''))) : h('span', { class: 'muted small' }, 'Só mudanças de estrutura.')),
      h('div', { class: 'note ok' }, 'Nada que você já fez se perde: fases aprovadas, puladas ou em revisão mantêm status e artefatos.'),
      h('div', { class: 'col gap4' }, h('h3', {}, `Como fica (v${mig.toVersion})`),
        mig.stages.map((st, i) => h('div', { class: 'card tight col gap4' },
          h('span', { class: 'small' }, h('span', { class: 'muted mono' }, `${i + 1} `), h('strong', {}, st.name), mig.currentStageName === st.name ? h('span', { class: 'badge info' }, ' atual') : null),
          mig.result.filter((r) => r.stageId === st.id).map((r) => h('div', { class: 'row small' }, h('span', { class: 'grow' }, r.name), r.isNew ? h('span', { class: 'badge ok' }, 'nova') : null, h('span', { class: 'muted' }, statusLabel[r.status] || r.status)))))),
      mig.blocked.length
        ? h('div', { class: 'note danger col gap4' }, h('strong', {}, 'Migração bloqueada (RN-52)'), mig.blocked.map((b) => h('span', {}, b)))
        : h('p', { class: 'muted small' }, 'Bloqueia se uma fase já feita não existir na nova versão ou ficar à frente de fases não feitas.'),
      h('div', { class: 'row', 'data-tour': 'migrate-actions' },
        h('button', { class: 'btn ghost grow', onclick: () => go('lifecycle') }, `Manter na v${mig.fromVersion}`),
        h('button', { class: 'btn grow', disabled: mig.blocked.length > 0, onclick: async () => {
          if (!(await U.confirm(`Migrar ${d.key}`, `A demanda passa a seguir a v${mig.toVersion}. Esta ação não pode ser desfeita.`, 'Migrar'))) return;
          const r = await act('demand.migrate', { demandId: d.id, toVersion: mig.toVersion }, `Demanda migrada para v${mig.toVersion}.`);
          if (r) go('lifecycle');
        } }, `Migrar para v${mig.toVersion}`)),
    ];
  }

  U.init(render);
};
