/* Painel amplo: onboarding, workflows (editor, seletor, publicação), catálogo, marketplace, configurações. */
(function () {
  'use strict';
  const U = window.UI;
  const { App, h, icon, act, S } = U;
  const ui = App.ui;
  ui.screen = ui.screen || 'workflows';
  ui.cat = ui.cat || { tab: 'agent', q: '', selId: null };
  ui.mk = ui.mk || { q: '', kind: 'all', tag: '', verified: false, selId: null };
  ui.ob = ui.ob || { step: null, s1: null, s2: null, errors: {} };
  ui.set = ui.set || { form: null, errors: {}, member: null, role: null };
  let ed = null; // rascunho local do editor (não persistido na webview)
  let syncTimer = null;
  let syncSeq = 0;

  function go(screen, params) {
    const p = Object.assign({}, params || {});
    if (p.obStep) { ui.ob.step = p.obStep; ui.ob.errors = {}; delete p.obStep; } // 0.13.0: tour do cadastro abre o passo certo
    Object.assign(ui, { screen }, p);
    U.rerender();
    window.scrollTo(0, 0);
  }
  App.onNavigate = (screen, params) => go(screen, params);
  App.onState = () => {
    if (!App.view.setupRequired && ui.screen === 'onboarding') ui.screen = 'workflows';
  };

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const tlMembers = () => {
    const tl = S().workspace.roles.find((r) => r.key === 'TL');
    return S().workspace.members.filter((m) => tl && m.roleId === tl.id);
  };
  const roleOptions = (empty) => (empty ? [{ value: '', label: 'Escolha…' }] : []).concat(S().workspace.roles.map((r) => ({ value: r.id, label: `${r.key} · ${r.name}` })));
  const errFor = (errors, k) => (errors && errors[k]) || null;

  function render() {
    const root = document.getElementById('app');
    const pending = App.view.setupRequired;
    if (pending && ui.screen !== 'help') ui.screen = 'onboarding'; // a Ajuda fica aberta mesmo com a squad pendente
    const screens = { onboarding, workflows, editor, catalog, marketplace, createItem, settings, help: () => U.helpView(ui.helpFrom) };
    root.replaceChildren(nav(pending), h('main', { class: 'main' }, (screens[ui.screen] || workflows)()));
  }

  function nav(pending) {
    const item = (screen, label, ic, match, always) => h('button', {
      class: `nav-item${(match || [screen]).includes(ui.screen) ? ' active' : ''}`, disabled: pending && !always,
      title: pending && !always ? 'Bloqueado até concluir o cadastro da squad' : null, onclick: () => go(screen, screen === 'help' ? { helpFrom: null } : null),
    }, icon(pending && !always ? 'lock' : ic), label);
    return h('nav', { class: 'nav', 'aria-label': 'Navegação do painel', 'data-tour': 'panel-nav' },
      h('div', { class: 'brand' }, h('strong', {}, 'AI-DLC Workbench'), h('span', { class: 'muted small' }, pending ? 'Cadastro da squad' : 'Configuração'), h('span', { class: 'muted nav-ws ellipsis' }, pending ? '' : S().workspace.name), h('span', { class: 'nav-repo' }, U.repoBadge())),
      pending ? h('button', { class: `nav-item${ui.screen === 'onboarding' ? ' active' : ''}`, onclick: () => go('onboarding') }, icon('gear'), 'Cadastro da squad') : null,
      item('workflows', 'Workflows', 'workflow', ['workflows', 'editor']),
      item('catalog', 'Catálogo', 'package', ['catalog', 'createItem']),
      item('marketplace', 'Marketplace', 'store'),
      item('settings', 'Configurações e equipe', 'users'),
      item('help', 'Ajuda', 'help', null, true),
      h('span', { class: 'spacer' }),
      h('div', { class: 'nav-foot' },
        h('span', { class: 'badge info' }, 'Simulado · Teams'),
        h('button', { class: 'link small', onclick: () => U.ui('showTeamsLog') }, 'Ver canal Teams (saída do VS Code)')));
  }

  // =====================================================================
  // 00a–00c Onboarding (RN-65..67)
  // =====================================================================
  function obInit() {
    const ws = S().workspace;
    if (!ui.ob.step) ui.ob.step = Math.min(ws.setupStep || 1, 3);
    if (!ui.ob.s1) ui.ob.s1 = { name: ws.name, repo: ws.repo, harness: ws.harness, okf: ws.okf, branch: ws.branch || 'main', channel: ws.channel, teamsSimulation: ws.teamsSimulation, defaultWorkflowId: ws.defaultWorkflowId || '' };
    if (!ui.ob.s2) ui.ob.s2 = { members: clone(ws.members), currentMemberId: ws.currentMemberId };
  }

  function onboarding() {
    obInit();
    const step = ui.ob.step;
    const st = (n, label) => h('div', { class: `s${step === n ? ' active' : step > n ? ' done' : ''}` }, h('span', { class: 'dot' }, step > n ? '✓' : String(n)), label);
    return [
      h('div', { class: 'page-h' },
        h('div', { class: 'col gap4 grow' }, h('h1', {}, 'Cadastro da squad'), h('span', { class: 'muted' }, 'Primeiro passo obrigatório: nenhuma outra funcionalidade é liberada até concluir.')),
        h('button', { class: 'btn secondary', 'data-tour': 'ob-fill', onclick: async () => {
          const r = await act('setup.fillExample', {}, 'Squad de exemplo carregada. Revise e conclua.');
          if (r) { ui.ob = { step: 3, s1: null, s2: null, errors: {} }; U.rerender(); }
        } }, 'Preencher com squad de exemplo')),
      h('div', { class: 'stepper', role: 'list', 'aria-label': 'Passos do cadastro', 'data-tour': 'ob-stepper' }, st(1, 'Squad'), h('span', { class: 'line' }), st(2, 'Equipe e papéis'), h('span', { class: 'line' }), st(3, 'Revisar e concluir')),
      step === 1 ? obStep1() : step === 2 ? obStep2() : obStep3(),
    ];
  }

  function squadFields(f, errors, prefix) {
    const wfOpts = [{ value: '', label: 'Escolha um workflow publicado…' }].concat(S().workflows.filter((w) => !w.archived && U.latest(w)).map((w) => ({ value: w.id, label: `${w.name} · v${U.latest(w).number}` })));
    const p = prefix || 'sq';
    return h('div', { class: 'col gap12' },
      h('div', { class: 'grid2', 'data-tour': 'ob-name' },
        U.field('Nome da squad', U.input(`${p}-name`, f.name, (v) => { f.name = v; }, { maxlength: 60, placeholder: 'Ex.: Squad Pix' }), { required: true, error: errFor(errors, 'name') }),
        U.field('Workflow padrão', U.select(`${p}-wf`, f.defaultWorkflowId, wfOpts, (v) => { f.defaultWorkflowId = v; }), { required: true, error: errFor(errors, 'defaultWorkflowId'), help: 'Usado por padrão nas novas demandas.' })),
      h('div', { class: 'grid3', 'data-tour': 'ob-repos' },
        U.field('Repositório de artefatos', U.input(`${p}-repo`, f.repo, (v) => { f.repo = v; }, { placeholder: 'owner/repo ou URL de clone' }), { required: true, error: errFor(errors, 'repo'), help: 'A extensão clona este repositório numa pasta dela; você abre no VS Code o repositório que quiser (ex.: o do código).' }),
        U.field('Harness (catálogo)', U.input(`${p}-harness`, f.harness, (v) => { f.harness = v; }, { placeholder: 'owner/repo' }), { error: errFor(errors, 'harness') }),
        U.field('OKF', U.input(`${p}-okf`, f.okf, (v) => { f.okf = v; }, { placeholder: 'owner/repo' }), { error: errFor(errors, 'okf') })),
      h('div', { class: 'grid3', 'data-tour': 'ob-teams' },
        U.field('Branch', U.input(`${p}-branch`, f.branch, (v) => { f.branch = v; }), { error: errFor(errors, 'branch') }),
        U.field('Canal Teams', U.input(`${p}-channel`, f.channel, (v) => { f.channel = v; }, { placeholder: 'Ex.: Squad Pix · Entregas' }), { error: errFor(errors, 'channel') }),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Notificações'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', class: 'toggle', role: 'switch', id: `${p}-teams`, checked: f.teamsSimulation !== false, onchange: (e) => { f.teamsSimulation = e.target.checked; } }),
            'Avisar os colaboradores pelo Teams, em segundo plano (simulado na PoC)'))));
  }

  function obStep1() {
    const f = ui.ob.s1;
    return h('div', { class: 'card col gap16' },
      h('h2', {}, '1 · Squad'),
      squadFields(f, ui.ob.errors, 'ob'),
      h('div', { class: 'row' }, h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: async () => {
          try { await U.send('setup.save', { step: 1, data: f }); ui.ob.errors = {}; ui.ob.step = 2; U.rerender(); } catch (e) { ui.ob.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
        }, 'data-tour': 'ob-save1' }, 'Salvar e continuar')));
  }

  function obStep2() {
    const f = ui.ob.s2;
    const errors = ui.ob.errors;
    const tl = S().workspace.roles.find((r) => r.key === 'TL');
    const checks = [
      { ok: f.members.length > 0, label: 'Ao menos um membro' },
      { ok: f.members.some((m) => m.roleId === tl.id), label: 'Ao menos um TL' },
      { ok: f.members.some((m) => m.id === f.currentMemberId), label: 'Quem é você indicado' },
    ];
    return h('div', { class: 'card col gap16' },
      h('h2', {}, '2 · Equipe e papéis'),
      h('div', { class: 'note warn' }, 'Use apenas dados fictícios: nada é enviado, mas evite nomes e e-mails reais.'),
      h('table', { class: 'tbl', 'data-tour': 'ob-members' },
        h('thead', {}, h('tr', {}, ['Você', 'Nome', 'Papel', 'GitHub', 'E-mail', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, f.members.map((m, i) => h('tr', {},
          h('td', {}, h('input', { type: 'radio', name: 'you', 'aria-label': `${m.name || 'Membro'} sou eu`, checked: f.currentMemberId === m.id, onchange: () => { f.currentMemberId = m.id; U.rerender(); } })),
          h('td', {}, cellInput(`m${i}-name`, m.name, (v) => { m.name = v; }, errFor(errors, `m${i}.name`), 'Nome')),
          h('td', {}, U.select(`m${i}-role`, m.roleId, roleOptions(true), (v) => { m.roleId = v; U.rerender(); }, { 'aria-label': 'Papel', class: errFor(errors, `m${i}.roleId`) ? 'invalid' : null })),
          h('td', {}, cellInput(`m${i}-git`, m.git, (v) => { m.git = v; }, errFor(errors, `m${i}.git`), 'GitHub')),
          h('td', {}, cellInput(`m${i}-email`, m.email, (v) => { m.email = v; }, errFor(errors, `m${i}.email`), 'E-mail')),
          h('td', {}, h('button', { class: 'icon-btn', 'aria-label': `Remover ${m.name || 'membro'}`, onclick: () => { f.members.splice(i, 1); U.rerender(); } }, icon('x'))))))),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost', 'data-tour': 'ob-add-member', onclick: () => { f.members.push({ id: U.uuid(), name: '', roleId: '', git: '', email: '' }); U.rerender(); } }, icon('plus', 12), 'Adicionar membro')),
      errors.members || errors.tl || errors.you ? h('div', { class: 'note danger' }, [errors.members, errors.tl, errors.you].filter(Boolean).join(' ')) : null,
      h('div', { class: 'col gap4', 'data-tour': 'ob-you' }, h('span', { class: 'label' }, 'Checklist'), checks.map((c) => h('span', { class: c.ok ? 'ok-text small' : 'muted small' }, `${c.ok ? '✓' : '○'} ${c.label}`))),
      h('p', { class: 'muted small', 'data-tour': 'ob-roles' }, `Papéis disponíveis: ${S().workspace.roles.map((r) => r.key).join(', ')}. Papéis locais podem ser criados em Configurações depois do cadastro.`),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost', onclick: () => { ui.ob.step = 1; ui.ob.errors = {}; U.rerender(); } }, 'Voltar'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: async () => {
          try { await U.send('setup.save', { step: 2, data: f }); ui.ob.errors = {}; ui.ob.step = 3; U.rerender(); } catch (e) { ui.ob.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
        }, 'data-tour': 'ob-save2' }, 'Salvar e continuar')));
  }

  function cellInput(id, value, oninput, error, label) {
    return h('div', { class: 'col gap4' }, U.input(id, value, oninput, { 'aria-label': label, class: error ? 'invalid' : null }), error ? h('span', { class: 'danger-text small' }, error) : null);
  }

  function obStep3() {
    const ws = S().workspace;
    const wf = U.workflowById(ws.defaultWorkflowId);
    const checklist = App.view.checklist;
    const allOk = checklist.every((c) => c.ok);
    const edit = (n) => h('button', { class: 'link small', onclick: () => { ui.ob.step = n; ui.ob.s1 = null; ui.ob.s2 = null; U.rerender(); } }, 'Editar');
    return h('div', { class: 'split' },
      h('div', { class: 'card col gap16', 'data-tour': 'ob-review' },
        h('h2', {}, '3 · Revisar e concluir'),
        h('div', { class: 'col gap4' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Squad'), edit(1)),
          h('div', { class: 'kv' },
            h('span', { class: 'muted' }, 'Nome'), h('span', {}, ws.name || '—'),
            h('span', { class: 'muted' }, 'Repositório'), h('span', { class: 'mono' }, ws.repo || '—'),
            h('span', { class: 'muted' }, 'Harness / OKF'), h('span', { class: 'mono' }, `${ws.harness || '—'} / ${ws.okf || '—'}`),
            h('span', { class: 'muted' }, 'Branch'), h('span', { class: 'mono' }, ws.branch),
            h('span', { class: 'muted' }, 'Canal Teams'), h('span', {}, `${ws.channel || '—'}${ws.teamsSimulation ? ' (simulado)' : ' (desligado)'}`),
            h('span', { class: 'muted' }, 'Workflow padrão'), h('span', {}, wf ? `${wf.name} v${U.latest(wf).number}` : '—'))),
        h('div', { class: 'divider' }),
        h('div', { class: 'col gap4' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, `Equipe (${ws.members.length})`), edit(2)),
          ws.members.map((m) => h('div', { class: 'row small' }, h('span', { class: 'grow' }, m.name, m.id === ws.currentMemberId ? h('span', { class: 'badge info' }, ' você') : null), h('span', { class: 'badge outline' }, U.roleKey(m.roleId)), h('span', { class: 'muted mono' }, m.git)))),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost', 'data-tour': 'ob-back', onclick: () => { ui.ob.step = 2; ui.ob.s2 = null; ui.ob.errors = {}; U.rerender(); } }, 'Voltar'))),
      h('div', { class: 'card col gap12' },
        h('h3', {}, 'Requisitos (RN-66)'),
        checklist.map((c) => h('div', { class: 'row small' }, h('span', { class: c.ok ? 'ok-text' : 'danger-text' }, c.ok ? '✓' : '✗'), h('span', {}, c.label))),
        h('button', { class: 'btn block', 'data-tour': 'ob-complete', disabled: !allOk, onclick: async () => {
          const r = await act('setup.complete', {}, 'Squad cadastrada. Funcionalidades liberadas.');
          if (r) { ui.ob = { step: null, s1: null, s2: null, errors: {} }; go('workflows'); U.ui('openSidebar', { screen: 'demands' }); if (!App.view.demo && !(App.view.repo && App.view.repo.connected)) U.repoFlow(null); }
        } }, 'Concluir cadastro'),
        !allOk ? h('span', { class: 'muted small' }, 'Concluir só habilita com todos os requisitos atendidos.') : null));
  }

  // =====================================================================
  // 07 Workflows
  // =====================================================================
  function workflows() {
    const list = S().workflows;
    const def = S().workspace.defaultWorkflowId;
    return [
      h('div', { class: 'page-h' }, h('div', { class: 'col gap4 grow' }, h('h1', {}, 'Workflows'), h('span', { class: 'muted' }, 'Versões publicadas são imutáveis. Toda edição acontece num rascunho.')),
        h('button', { class: 'btn', 'data-tour': 'wf-create', onclick: createWorkflowDialog }, icon('plus', 12), 'Criar workflow')),
      list.length ? h('table', { class: 'tbl', 'data-tour': 'wf-list' },
        h('thead', {}, h('tr', {}, ['Nome', 'Publicada', 'Rascunho', 'Estágios / fases', 'Demandas ativas', 'Padrão', 'Ações'].map((t) => h('th', {}, t)))),
        h('tbody', {}, list.map((w) => {
          const v = U.latest(w);
          const active = S().demands.filter((d) => d.workflow.id === w.id && d.status === 'active').length;
          const val = App.view.validations[w.id];
          return h('tr', {},
            h('td', {}, h('div', { class: 'col gap4' }, h('strong', {}, w.name), h('span', { class: 'muted small' }, w.description || ''), w.archived ? h('span', { class: 'badge outline' }, 'Arquivado') : null)),
            h('td', {}, v ? h('span', { class: 'mono' }, `v${v.number}`) : h('span', { class: 'muted' }, 'nunca publicado')),
            h('td', {}, w.draft ? h('span', { class: `badge ${val && val.errors.length ? 'danger' : 'warn'}` }, val && val.errors.length ? `${val.errors.length} erro(s)` : 'Em edição') : h('span', { class: 'muted' }, '—')),
            h('td', {}, v ? `${v.stages.length} / ${U.flatten(v.stages).length}` : '—'),
            h('td', {}, String(active)),
            h('td', {}, w.id === def ? h('span', { class: 'badge info' }, 'Padrão') : ''),
            h('td', {}, h('div', { class: 'row' },
              h('button', { class: 'btn small secondary', onclick: () => openEditor(w.id) }, w.draft ? 'Continuar edição' : 'Editar'),
              v ? h('button', { class: 'btn small ghost', title: 'Workflow derivado para casos especiais (RN-24)', onclick: () => duplicateDialog(w) }, 'Duplicar') : null,
              v ? h('button', { class: 'btn small ghost', onclick: () => archiveDialog(w) }, w.archived ? 'Desarquivar' : 'Arquivar') : null)));
        }))) : h('div', { class: 'empty', 'data-tour': 'wf-list' }, 'Nenhum workflow.', h('button', { class: 'btn', onclick: createWorkflowDialog }, 'Criar a partir do AI-DLC Padrão')),
      list.filter((w) => (App.view.exampleDraft || {})[w.id]).map((w) => h('div', { class: 'card col gap8 example-banner' },
        h('div', { class: 'row' }, icon('play', 14), h('strong', { class: 'grow' }, `Pipeline de exemplo até o pull request · ${w.name}`)),
        h('p', { class: 'small' }, 'Agentes e skills que leem o código da aplicação: Plano de implementação com os arquivos reais, Implementação que escreve o código e os testes e abre o PR quando o TL aprova, e Quality e Security revisando o código do PR.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => {
          try { await U.send('draft.example', { workflowId: w.id }); U.toast('Rascunho criado com o pipeline até o PR. Revise e publique.'); openEditor(w.id); } catch (e) { U.toast(e.message, true); }
        } }, 'Criar rascunho com este pipeline'), h('span', { class: 'muted small' }, 'Fica salvo só nesta máquina até você publicar (TL).')))),
      h('p', { class: 'muted small' }, 'Não existe ajuste de agente ou skills por demanda: para um caso especial, duplique o workflow, ajuste e publique (RN-24).'),
    ];
  }

  async function openEditor(wfId) {
    const w = U.workflowById(wfId);
    if (!w.draft) { const r = await act('draft.open', { workflowId: wfId }); if (!r) return; }
    ed = null;
    go('editor', { wfId, sel: null, picker: null });
  }

  async function createWorkflowDialog() {
    const bases = [{ value: '', label: 'Em branco' }].concat(S().workflows.filter((w) => U.latest(w)).map((w) => ({ value: w.id, label: `A partir de ${w.name} v${U.latest(w).number}` })));
    const v = await U.dialog({
      title: 'Criar workflow',
      body: (vals) => { vals.base = ''; return h('div', { class: 'col gap12' },
        U.field('Nome', h('input', { type: 'text', id: 'cw-name', maxlength: 60, oninput: (e) => { vals.name = e.target.value; } }), { required: true }),
        U.field('Descrição', h('input', { type: 'text', id: 'cw-desc', maxlength: 200, oninput: (e) => { vals.description = e.target.value; } })),
        U.field('Começar de', U.select('cw-base', '', bases, (x) => { vals.base = x; }))); },
      okLabel: 'Criar e abrir rascunho',
      validate: (vals) => ((vals.name || '').trim().length < 2 ? 'Informe um nome com ao menos 2 caracteres.' : null),
    });
    if (!v) return;
    const r = await act('workflow.create', { name: v.name, description: v.description, templateWorkflowId: v.base || null }, 'Workflow criado. Publique para usar em demandas.');
    if (r) { ed = null; go('editor', { wfId: r.workflowId, sel: null, picker: null }); }
  }

  async function duplicateDialog(w) {
    const v = await U.dialog({
      title: `Duplicar ${w.name}`,
      body: (vals) => { vals.name = `${w.name} (derivado)`; return h('div', { class: 'col gap12' },
        h('p', { class: 'small' }, 'Cria um workflow derivado com a estrutura da última versão. Ajuste o rascunho e publique.'),
        U.field('Nome do novo workflow', h('input', { type: 'text', id: 'dw-name', value: vals.name, maxlength: 60, oninput: (e) => { vals.name = e.target.value; } }), { required: true })); },
      okLabel: 'Duplicar',
      validate: (vals) => ((vals.name || '').trim().length < 2 ? 'Informe um nome.' : null),
    });
    if (!v) return;
    const r = await act('workflow.duplicate', { workflowId: w.id, name: v.name }, 'Workflow derivado criado.');
    if (r) { ed = null; go('editor', { wfId: r.workflowId, sel: null, picker: null }); }
  }

  function tlSelect(vals, id) {
    const tls = tlMembers();
    vals.publisherId = tls[0] ? tls[0].id : '';
    return U.field('TL responsável', U.select(id, vals.publisherId, tls.map((m) => ({ value: m.id, label: m.name })), (x) => { vals.publisherId = x; }), { required: true, help: 'Na PoC é demonstrativo; no produto final vira PR com aprovação de TL (RN-35).' });
  }

  async function archiveDialog(w) {
    const v = await U.dialog({
      title: `${w.archived ? 'Desarquivar' : 'Arquivar'} ${w.name}`,
      body: (vals) => h('div', { class: 'col gap12' },
        h('p', { class: 'small' }, w.archived ? 'O workflow volta a aceitar novas demandas.' : 'Novas demandas não poderão usar este workflow; as em andamento continuam.'),
        tlSelect(vals, 'arch-tl')),
      okLabel: w.archived ? 'Desarquivar' : 'Arquivar',
    });
    if (v) await act('workflow.archive', { workflowId: w.id, publisherId: v.publisherId }, w.archived ? 'Workflow desarquivado.' : 'Workflow arquivado.');
  }

  // =====================================================================
  // 08 Editor de workflow (+ 09 Seletor e 10 Publicar)
  // =====================================================================
  function editor() {
    const w = U.workflowById(ui.wfId);
    if (!w) return workflows();
    if (!w.draft) {
      return [h('button', { class: 'link back', onclick: () => go('workflows') }, icon('back', 12), 'Workflows'),
        h('div', { class: 'empty' }, 'Este workflow não tem rascunho aberto.', h('button', { class: 'btn', onclick: () => openEditor(w.id) }, 'Abrir rascunho'))];
    }
    if (!ed || ed.wfId !== w.id || (!ed.dirty && JSON.stringify(ed.stages) !== JSON.stringify(w.draft.stages))) {
      ed = { wfId: w.id, stages: clone(w.draft.stages), dirty: false };
    }
    const stages = ed.stages;
    const flat = U.flatten(stages);
    if (!ui.sel || !(flat.some((f) => f.def.id === ui.sel.phaseId) || stages.some((s) => s.id === ui.sel.stageId && !ui.sel.phaseId))) {
      ui.sel = flat[0] ? { stageId: flat[0].stage.id, phaseId: flat[0].def.id } : (stages[0] ? { stageId: stages[0].id } : null);
    }
    const val = App.view.validations[w.id] || { errors: [], warnings: [] };
    const last = U.latest(w);
    return [
      h('div', { class: 'page-h', 'data-tour': 'ed-head' },
        h('button', { class: 'link back', onclick: () => go('workflows') }, icon('back', 12), 'Workflows'),
        h('h1', {}, w.name),
        h('span', { class: 'badge warn' }, `Rascunho${w.draft.basedOn ? ` a partir da v${w.draft.basedOn}` : ''}`),
        h('span', { class: 'muted small' }, ed.dirty ? 'Salvando…' : 'Salvo localmente'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn danger', onclick: discardDraft }, 'Descartar rascunho'),
        h('button', { class: 'btn', 'data-tour': 'ed-publish', onclick: publishDialog }, `Validar e publicar v${last ? last.number + 1 : 1}`)),
      h('div', { class: 'editor' },
        h('div', { class: 'col', 'data-scroll': 'stages', 'data-tour': 'ed-stages' }, stagesColumn(stages, val),
          h('button', { class: 'btn ghost', 'data-tour': 'ed-add-stage', disabled: stages.length >= 10, onclick: () => mutate((st) => { const n = st.length + 1; const s = { id: U.uuid(), name: `Estágio ${n}`, phases: [] }; st.push(s); ui.sel = { stageId: s.id }; }) }, icon('plus', 12), 'Adicionar estágio')),
        h('div', { class: 'col gap12', 'data-tour': 'ed-props' }, ui.picker ? picker(flat) : properties(stages, flat, val)),
        validationColumn(val, flat)),
    ];
  }

  function mutate(fn) {
    fn(ed.stages);
    ed.dirty = true;
    U.rerender();
    scheduleSync();
  }
  function scheduleSync(delay) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(flushSync, delay === undefined ? 400 : delay);
  }
  async function flushSync() {
    clearTimeout(syncTimer);
    if (!ed || !ed.dirty) return true;
    const mySeq = ++syncSeq;
    try {
      await U.send('draft.update', { workflowId: ed.wfId, stages: ed.stages });
      if (mySeq === syncSeq) { ed.dirty = false; U.rerender(); }
      return true;
    } catch (e) {
      U.toast(e.message, true);
      if (e.code === 'STALE_STATE') scheduleSync(100);
      return false;
    }
  }
  /** Edição de texto: altera sem re-render imediato (o foco fica no campo) e sincroniza depois. */
  function textEdit(fn) {
    return (v) => { fn(v); ed.dirty = true; scheduleSync(); };
  }

  function stagesColumn(stages, val) {
    const errPhases = new Set(val.errors.filter((e) => e.phaseId).map((e) => e.phaseId));
    return stages.map((st, si) => h('section', {
      class: 'ed-stage', 'aria-label': `Estágio ${si + 1}: ${st.name}`,
      ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('drop'); },
      ondragleave: (e) => e.currentTarget.classList.remove('drop'),
      ondrop: (e) => { e.preventDefault(); const pid = e.dataTransfer.getData('text/plain'); movePhaseToStage(pid, st.id); },
    },
      h('div', { class: `ed-stage-h${ui.sel && ui.sel.stageId === st.id && !ui.sel.phaseId ? ' sel' : ''}` },
        h('button', { class: 'link grow', style: null, onclick: () => { ui.sel = { stageId: st.id }; ui.picker = null; U.rerender(); } },
          h('span', { class: 'muted mono small' }, `${si + 1} `), h('strong', {}, st.name || '(sem nome)')),
        st.phases.length > 1 ? h('span', { class: 'badge info' }, 'PARALELO') : null,
        h('button', { class: 'icon-btn', 'aria-label': `Mover estágio ${st.name} para cima`, disabled: si === 0, onclick: () => mutate((s) => { [s[si - 1], s[si]] = [s[si], s[si - 1]]; }) }, icon('up', 12)),
        h('button', { class: 'icon-btn', 'aria-label': `Mover estágio ${st.name} para baixo`, disabled: si === stages.length - 1, onclick: () => mutate((s) => { [s[si + 1], s[si]] = [s[si], s[si + 1]]; }) }, icon('down', 12))),
      h('div', {}, st.phases.map((p) => h('div', {
        class: `ed-phase${ui.sel && ui.sel.phaseId === p.id ? ' sel' : ''}${errPhases.has(p.id) ? ' has-err' : ''}`,
        draggable: 'true', tabindex: '0', role: 'button', 'aria-label': `Fase ${p.name}`,
        ondragstart: (e) => { e.dataTransfer.setData('text/plain', p.id); },
        onclick: () => { ui.sel = { stageId: st.id, phaseId: p.id }; ui.picker = null; U.rerender(); },
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui.sel = { stageId: st.id, phaseId: p.id }; ui.picker = null; U.rerender(); } },
      },
        h('span', { class: 'grip', 'aria-hidden': 'true' }, icon('grip', 12)),
        h('span', { class: 'name grow ellipsis' }, p.name || p.key || 'Fase'),
        p.optional ? h('span', { class: 'badge outline' }, 'opc.') : null,
        p.onFail === 'seguir' ? h('span', { class: 'badge outline', title: 'Pode seguir mesmo se falhar' }, 'segue se falhar') : null,
        h('span', { class: 'muted small' }, U.roleKey(p.executorRoleId))))),
      h('div', { class: 'ed-phase' }, h('button', { class: 'link small', 'data-tour': `ed-add-phase-${si + 1}`, disabled: st.phases.length >= 4, onclick: () => addPhase(st.id) }, st.phases.length >= 4 ? 'Máximo de 4 fases em paralelo' : '+ Adicionar fase ao estágio'))));
  }

  function nextPhaseNumber() { return U.flatten(ed.stages).length + 1; }
  function addPhase(stageId) {
    mutate((stages) => {
      const n = nextPhaseNumber();
      let key = `fase-${n}`;
      const keys = new Set(U.flatten(stages).map((f) => f.def.key));
      for (let k = n; keys.has(key); k++) key = `fase-${k + 1}`;
      const p = { id: U.uuid(), key, name: `Fase ${n}`, executorRoleId: '', approverRoleId: '', agent: { id: '', version: '' }, skills: [], inputs: [],
        artifact: { fileName: `${key}.md`, title: `Fase ${n}`, template: '' }, approval: { required: true, minApprovals: 1 }, optional: false, guidance: '', conversation: { enabled: false, questions: [] } };
      stages.find((s) => s.id === stageId).phases.push(p);
      ui.sel = { stageId, phaseId: p.id };
    });
  }
  function movePhaseToStage(phaseId, stageId) {
    const from = ed.stages.find((s) => s.phases.some((p) => p.id === phaseId));
    if (!from || from.id === stageId) return;
    const to = ed.stages.find((s) => s.id === stageId);
    if (to.phases.length >= 4) { U.toast('O estágio já tem 4 fases.', true); return; }
    mutate(() => {
      const p = from.phases.splice(from.phases.findIndex((x) => x.id === phaseId), 1)[0];
      to.phases.push(p);
      ui.sel = { stageId, phaseId };
    });
    U.sr(`Fase movida para ${to.name}.`);
  }

  function fieldErr(val, phaseId, field) {
    const e = val.errors.find((x) => x.phaseId === phaseId && x.field === field);
    return e ? e.message : null;
  }

  /** 3.2: o que a fase faz, composto ao vivo a partir das definições do agente e das skills (App.view.itemCaps). */
  function phaseCapsLive(p) {
    const ic = App.view.itemCaps || {};
    const a = ic[p.agent.id] || null;
    const ks = p.skills.map((r) => ({ sk: U.skillById(r.id), c: ic[r.id] })).filter((x) => x.sk && x.c);
    const all = [a, ...ks.map((x) => x.c)].filter(Boolean);
    const consumes = [];
    for (const m of all) for (const c of m.consumes) { const ex = consumes.find((y) => y.key === c.key); if (ex) ex.optional = ex.optional && c.optional; else consumes.push(Object.assign({}, c)); }
    const produces = (a && a.produces) || (ks.find((x) => x.c.produces) || { c: {} }).c.produces || null;
    const layout = a && a.layout.length ? a.layout : ks.flatMap((x) => x.c.layout);
    const pr = (a && a.pr) || (ks.find((x) => x.c.pr) || { c: {} }).c.pr || (p.pullRequest && p.pullRequest.enabled ? 'ao-aprovar' : null);
    const tools = [...new Set(all.flatMap((m) => m.tools))];
    const applies = ks.filter((x) => x.c.actions.includes('aplicar-no-workspace')).map((x) => x.sk.name);
    const pauses = ks.filter((x) => x.c.actions.includes('pausar-para-aprovacao')).map((x) => x.sk.name);
    if (a && a.actions.includes('pausar-para-aprovacao')) pauses.unshift((U.agentById(p.agent.id) || {}).name || 'agente');
    const commands = [...new Set(all.flatMap((m) => m.commands))];
    const warnings = all.flatMap((m) => m.warnings);
    // 0.11.0: quem sinaliza falha/atenção e para onde a demanda volta
    const named = [a ? { n: (U.agentById(p.agent.id) || {}).name || 'agente', c: a } : null, ...ks.map((x) => ({ n: x.sk.name, c: x.c }))].filter(Boolean);
    const signals = named.filter((x) => (x.c.signals || []).length).map((x) => `${x.n}: ${x.c.signals.map((g) => (g === 'atencao' ? 'atenção' : g)).join(', ')}${x.c.failBack ? ` (volta para ${x.c.failBack})` : ''}`);
    return { signals, consumes, produces, layout, agentLayout: !!(a && a.layout.length), pr, tools, applies, pauses, commands, warnings, legacyPr: !!(p.pullRequest && p.pullRequest.enabled) };
  }

  function capsBox(c, title) {
    const tl = App.view.manifestTools || {};
    const row = (k, v) => [h('span', { class: 'muted' }, k), h('span', {}, v)];
    return h('div', { class: 'card tight col gap4' },
      h('span', { class: 'label' }, title),
      h('div', { class: 'kv small' },
        row('Consome', c.consumes.length ? h('span', { class: 'chips' }, c.consumes.map((x) => h('span', { class: `tag${x.optional ? ' muted' : ''}` }, `${x.key}${x.optional ? ' (opcional)' : ''}`))) : h('span', { class: 'muted' }, 'nada declarado (valem as entradas da fase)')),
        row('Produz', c.produces ? h('span', { class: 'mono' }, c.produces) : h('span', { class: 'muted' }, '—')),
        row('Acessos', c.tools.length ? c.tools.map((t) => tl[t] || t).join(' · ') : h('span', { class: 'muted' }, 'nenhum: só as entradas')),
        c.commands.length ? row('Comandos', h('span', { class: 'mono' }, c.commands.join(' | '))) : null,
        c.applies && c.applies.length ? row('Aplica no repositório', c.applies.join(', ')) : null,
        c.pauses && c.pauses.length ? row('Pausa para aprovação', c.pauses.join(', ')) : null,
        c.signals && c.signals.length ? row('Sinais', c.signals.join(' · ')) : null,
        row('Pull request', c.pr === 'ao-aprovar' ? 'abre quando a fase é aprovada' : c.pr === 'ao-concluir' ? 'abre (rascunho) ao concluir a fase' : h('span', { class: 'muted' }, 'não abre'))),
      c.warnings && c.warnings.length ? h('div', { class: 'note warn small' }, c.warnings.join(' ')) : null);
  }

  function properties(stages, flat, val) {
    if (!ui.sel) return h('div', { class: 'empty' }, 'Adicione um estágio para começar.');
    const st = stages.find((s) => s.id === ui.sel.stageId);
    if (!st) return h('div', {});
    if (!ui.sel.phaseId) return stageProps(st, stages, val);
    const f = flat.find((x) => x.def.id === ui.sel.phaseId);
    if (!f) return h('div', {});
    const p = f.def;
    const si = f.stageIndex;
    const idx = st.phases.indexOf(p);
    const agent = U.agentById(p.agent.id);
    const earlier = flat.filter((x) => x.stageIndex < si);
    const curInputs = new Map(p.inputs.map((i) => [i.phaseId, i]));
    const roles = roleOptions(true);
    return h('div', { class: 'card col gap12' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, p.name || 'Fase'), h('span', { class: 'muted small' }, `Estágio ${si + 1} · ${st.name}`)),
      h('div', { class: 'grid2' },
        U.field('Nome', U.input('ph-name', p.name, textEdit((v) => { p.name = v; }), { maxlength: 60 }), { required: true, error: fieldErr(val, p.id, 'name') }),
        U.field('Chave', U.input('ph-key', p.key, textEdit((v) => { p.key = v; }), { maxlength: 48, class: 'mono' }), { required: true, error: fieldErr(val, p.id, 'key'), help: 'kebab-case, única no workflow.' })),
      h('div', { class: 'grid2', 'data-tour': 'ph-roles' },
        U.field('Papel executor', U.select('ph-exec', p.executorRoleId, roles, (v) => mutate(() => { p.executorRoleId = v; })), { required: true, error: fieldErr(val, p.id, 'executorRoleId') }),
        U.field('Papel aprovador', U.select('ph-appr', p.approverRoleId, roles, (v) => mutate(() => { p.approverRoleId = v; })), { required: true, error: fieldErr(val, p.id, 'approverRoleId') })),
      h('div', { class: 'col gap4', 'data-tour': 'ph-agent' },
        h('span', { class: 'label' }, 'Agente e skills'),
        h('div', { class: `card tight row${fieldErr(val, p.id, 'agent') ? ' invalid' : ''}` },
          h('div', { class: 'grow col gap4' },
            agent ? h('strong', {}, agent.name) : h('span', { class: 'muted' }, 'Nenhum agente escolhido'),
            agent ? h('span', { class: 'muted small' }, `${U.ORIGIN[agent.origin]} · v${agent.version}${agent.status === 'deprecated' ? ' · deprecated' : ''}`) : null),
          h('button', { class: 'btn small', onclick: () => { ui.picker = { phaseId: p.id, agentId: p.agent.id, skillIds: p.skills.map((x) => x.id), q: '', origin: '' }; U.rerender(); } }, agent ? 'Trocar agente e skills' : 'Escolher agente')),
        fieldErr(val, p.id, 'agent') ? h('span', { class: 'danger-text small' }, fieldErr(val, p.id, 'agent')) : null,
        p.skills.length ? h('div', { class: 'col gap4' }, p.skills.map((ref, i) => {
          const sk = U.skillById(ref.id);
          const bad = !sk || (agent && !sk.tags.some((t) => agent.compatibleSkillTags.includes(t)));
          return h('div', { class: 'row small' },
            h('span', { class: 'muted mono' }, `${i + 1}.`),
            h('span', { class: `grow ${bad ? 'danger-text' : ''}` }, sk ? sk.name : '(removida)', bad ? ' · incompatível' : ''),
            h('span', { class: 'muted mono' }, sk ? `v${sk.version}` : ''),
            h('button', { class: 'icon-btn', 'aria-label': `Subir prioridade de ${sk ? sk.name : 'skill'}`, disabled: i === 0, onclick: () => mutate(() => { [p.skills[i - 1], p.skills[i]] = [p.skills[i], p.skills[i - 1]]; }) }, icon('up', 12)),
            h('button', { class: 'icon-btn', 'aria-label': `Descer prioridade de ${sk ? sk.name : 'skill'}`, disabled: i === p.skills.length - 1, onclick: () => mutate(() => { [p.skills[i + 1], p.skills[i]] = [p.skills[i], p.skills[i + 1]]; }) }, icon('down', 12)),
            h('button', { class: 'icon-btn', 'aria-label': `Remover ${sk ? sk.name : 'skill'}`, onclick: () => mutate(() => { p.skills.splice(i, 1); }) }, icon('x', 12)));
        })) : h('span', { class: 'muted small' }, 'Nenhuma skill. Ordem = prioridade sugerida (não é pipeline).'),
        fieldErr(val, p.id, 'skills') ? h('span', { class: 'danger-text small' }, fieldErr(val, p.id, 'skills')) : null),
      U.tag(capsBox(phaseCapsLive(p), 'O que esta fase faz (definido no agente e nas skills)'), 'ph-caps'),
      (() => { const ws = (val.warnings || []).filter((x) => x.phaseId === p.id && (x.field === 'consumes' || x.field === 'definition')); return ws.length ? h('div', { class: 'note warn small' }, ws.map((w) => w.message).join(' ')) : null; })(),
      h('div', { class: 'col gap4', 'data-tour': 'ph-inputs' },
        h('span', { class: 'label' }, 'Entradas extras da fase (opcional; o que o agente consome já entra sozinho)'),
        earlier.length ? earlier.map((x) => {
          const cur = curInputs.get(x.def.id);
          return h('div', { class: 'row small' },
            h('label', { class: 'check grow' }, h('input', { type: 'checkbox', checked: !!cur, onchange: (e) => mutate(() => {
              if (e.target.checked) p.inputs.push({ phaseId: x.def.id, required: !x.def.optional });
              else p.inputs = p.inputs.filter((i) => i.phaseId !== x.def.id);
            }) }), `${x.def.name} `, h('span', { class: 'muted' }, `(estágio ${x.stageIndex + 1})`)),
            cur ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cur.required, onchange: (e) => mutate(() => { cur.required = e.target.checked; }) }), 'obrigatória') : null);
        }) : h('span', { class: 'muted small' }, 'Fases do primeiro estágio não têm entradas.'),
        fieldErr(val, p.id, 'inputs') ? h('span', { class: 'danger-text small' }, fieldErr(val, p.id, 'inputs')) : null),
      h('div', { class: 'grid2', 'data-tour': 'ph-file' },
        U.field('Arquivo do artefato', U.input('ph-file', p.artifact.fileName, textEdit((v) => { p.artifact.fileName = v; }), { class: 'mono' }), { required: true, error: fieldErr(val, p.id, 'fileName') }),
        U.field('Título do artefato', U.input('ph-title', p.artifact.title, textEdit((v) => { p.artifact.title = v; })), { required: true, error: fieldErr(val, p.id, 'artifactTitle') })),
      (() => {
        const lc = phaseCapsLive(p);
        if (lc.layout.length) {
          return h('div', { class: 'col gap4', 'data-tour': 'ph-type' }, h('span', { class: 'label' }, `Layout do artefato (definido ${lc.agentLayout ? 'no agente' : 'nas skills'})`),
            h('div', { class: 'chips' }, lc.layout.map((t) => h('span', { class: `tag${t.required ? '' : ' muted'}` }, `${t.title}${t.required ? ' *' : ''}`))),
            h('span', { class: 'muted small' }, 'Para mudar, edite a seção "## Layout do artefato" da definição do agente ou da skill no catálogo.'));
        }
        const types = (S().catalog.artifactTypes || []).filter((t) => t.status !== 'deprecated' || t.key === p.artifact.typeKey);
        const auto = (App.view.autoTypes || {})[p.key];
        const autoName = auto ? ((types.find((t) => t.key === auto) || {}).name || auto) : null;
        const opts = [{ value: '', label: autoName ? `Automático (${autoName}, pela chave da fase)` : 'Automático (nenhum tipo para esta chave)' }, { value: '-', label: 'Livre (sem tipo e sem validação)' }]
          .concat(types.map((t) => ({ value: t.key, label: `${t.name} · ${t.sections.length} seções` })));
        const eff = p.artifact.typeKey === '-' ? null : types.find((t) => t.key === (p.artifact.typeKey || auto));
        return h('div', { class: 'col gap4', 'data-tour': 'ph-type' },
          U.field('Tipo do artefato', U.select('ph-type', p.artifact.typeKey || '', opts, (v) => mutate(() => { p.artifact.typeKey = v; })), { error: fieldErr(val, p.id, 'artifactType'), help: 'Define as seções que o artefato precisa ter. As skills da fase escrevem as seções delas, e as obrigatórias são conferidas no fim.' }),
          eff ? h('div', { class: 'chips' }, eff.sections.map((t) => {
            const owners = p.skills.map((r) => S().catalog.skills.find((k) => k.id === r.id)).filter(Boolean)
              .filter((k) => ((App.view.skillSections || {})[k.id] || []).includes(`${eff.key}/${t.key}`)).map((k) => k.name);
            return h('span', { class: `tag${t.required ? '' : ' muted'}`, title: owners.length ? `Escrita por: ${owners.join(', ')}` : 'Escrita pelo agente' }, `${t.title}${t.required ? ' *' : ''}${owners.length ? ` · ${owners.join(', ')}` : ''}`);
          })) : null);
      })(),
      h('div', { class: 'col gap8', 'data-tour': 'ph-options' }, h('label', { class: 'check' }, h('input', { type: 'checkbox', class: 'toggle', role: 'switch', checked: p.optional, onchange: (e) => mutate(() => { p.optional = e.target.checked; }) }), 'Fase opcional (pode ser pulada com justificativa)'),
      h('label', { class: 'check', 'data-tour': 'onfail' }, h('input', { type: 'checkbox', class: 'toggle', role: 'switch', checked: p.onFail === 'seguir', onchange: (e) => mutate(() => { if (e.target.checked) p.onFail = 'seguir'; else delete p.onFail; }) }), 'Pode seguir mesmo se falhar (a falha fica marcada, mas não segura o estágio)')),
      p.pullRequest && p.pullRequest.enabled ? h('div', { class: 'note small row' }, h('span', { class: 'grow' }, 'Esta fase usa o "abrir PR" fixo da versão 3.0. Na pipeline modular, o PR é declarado na skill ou no agente ("pull-request: ao-aprovar").'),
        h('button', { class: 'btn small ghost', onclick: () => mutate(() => { delete p.pullRequest; }) }, 'Remover campo fixo')) : null,
      fieldErr(val, p.id, 'optional') ? h('span', { class: 'danger-text small' }, fieldErr(val, p.id, 'optional')) : null,
      U.tag(U.field('Orientação ao executor', h('textarea', { id: 'ph-guid', maxlength: 1000, value: p.guidance, oninput: (e) => textEdit((v) => { p.guidance = v; })(e.target.value) })), 'ph-guid'),
      h('label', { class: 'check', 'data-tour': 'ph-conv' }, h('input', { type: 'checkbox', class: 'toggle', role: 'switch', checked: !!(p.conversation && p.conversation.enabled), onchange: (e) => mutate(() => {
        p.conversation = p.conversation || { enabled: false, questions: [] };
        p.conversation.enabled = e.target.checked;
        if (e.target.checked && !p.conversation.questions.length) p.conversation.questions = ['Qual problema queremos resolver e para quem?', 'Como isso acontece hoje?', 'Como saberemos que deu certo?'];
      }) }), 'Conversa com o PO antes de gerar (chat @aidlc ou questionário)'),
      p.conversation && p.conversation.enabled ? U.field('Roteiro de perguntas (uma por linha)', h('textarea', { id: 'ph-conv', rows: 6, maxlength: 4000,
        value: p.conversation.questions.join('\n'),
        oninput: (e) => textEdit((v) => { p.conversation.questions = v.split('\n').map((x) => x.trim()).filter(Boolean); })(e.target.value) }),
      { help: 'O agente cobre estas perguntas e aprofunda respostas vagas. São necessárias ao menos 3 respostas para concluir (1 a 15 perguntas).', error: fieldErr(val, p.id, 'conversation') }) : null,
      h('div', { class: 'divider' }),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small ghost', disabled: idx === 0, onclick: () => mutate(() => { [st.phases[idx - 1], st.phases[idx]] = [st.phases[idx], st.phases[idx - 1]]; }) }, icon('up', 12), 'Mover para cima'),
        h('button', { class: 'btn small ghost', disabled: idx === st.phases.length - 1, onclick: () => mutate(() => { [st.phases[idx + 1], st.phases[idx]] = [st.phases[idx], st.phases[idx + 1]]; }) }, icon('down', 12), 'Mover para baixo'),
        U.select('ph-move', '', [{ value: '', label: 'Mover para estágio…' }].concat(stages.filter((s) => s.id !== st.id).map((s) => ({ value: s.id, label: s.name, disabled: s.phases.length >= 4 }))), (v) => { if (v) movePhaseToStage(p.id, v); }, { 'aria-label': 'Mover fase para outro estágio', class: 'grow' }),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (!(await U.confirm('Remover fase', `Remover ${p.name} do rascunho? Entradas que apontam para ela ficam marcadas como erro.`, 'Remover', true))) return;
          mutate(() => { st.phases.splice(st.phases.indexOf(p), 1); ui.sel = { stageId: st.id }; });
        } }, 'Remover fase')));
  }

  function stageProps(st, stages, val) {
    const si = stages.indexOf(st);
    const e = val.errors.find((x) => x.stageId === st.id && x.field === 'stageName');
    return h('div', { class: 'card col gap12' },
      h('h2', {}, `Estágio ${si + 1}`),
      U.field('Nome do estágio', U.input('st-name', st.name, textEdit((v) => { st.name = v; }), { maxlength: 40 }), { required: true, error: e ? e.message : null, help: 'As fases do mesmo estágio rodam em paralelo (1 a 4).' }),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small', disabled: st.phases.length >= 4, onclick: () => addPhase(st.id) }, icon('plus', 12), 'Adicionar fase'),
        h('button', { class: 'btn small ghost', disabled: si === 0, onclick: () => mutate((s) => { [s[si - 1], s[si]] = [s[si], s[si - 1]]; }) }, 'Mover para cima'),
        h('button', { class: 'btn small ghost', disabled: si === stages.length - 1, onclick: () => mutate((s) => { [s[si + 1], s[si]] = [s[si], s[si + 1]]; }) }, 'Mover para baixo'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (st.phases.length && !(await U.confirm('Remover estágio', `Remover ${st.name} e suas ${st.phases.length} fase(s)?`, 'Remover', true))) return;
          mutate((s) => { s.splice(si, 1); ui.sel = null; });
        } }, 'Remover estágio')),
      h('p', { class: 'muted small' }, 'Reordenar estágios pode invalidar entradas; o editor marca o erro, não corrige sozinho (RN-17).'));
  }

  function picker(flat) {
    const pk = ui.picker;
    const f = flat.find((x) => x.def.id === pk.phaseId);
    if (!f) { ui.picker = null; return h('div', {}); }
    const agents = S().catalog.agents.filter((a) => (a.status === 'active' || a.id === pk.agentId)
      && (!pk.origin || a.origin === pk.origin)
      && (!pk.q || `${a.name} ${a.key} ${a.compatibleSkillTags.join(' ')}`.toLowerCase().includes(pk.q.toLowerCase())));
    const agent = U.agentById(pk.agentId);
    const compatible = agent ? S().catalog.skills.filter((sk) => sk.status === 'active' && sk.tags.some((t) => agent.compatibleSkillTags.includes(t))) : [];
    const chosen = pk.skillIds;
    const toggle = (id) => { const i = chosen.indexOf(id); if (i >= 0) chosen.splice(i, 1); else if (chosen.length < 8) chosen.push(id); else U.toast('No máximo 8 skills por fase.', true); U.rerender(); };
    return h('div', { class: 'drawer', role: 'region', 'aria-label': 'Seletor de agente e skills' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, `Agente e skills · ${f.def.name}`),
        h('button', { class: 'btn small ghost', onclick: () => go('marketplace') }, icon('store', 12), 'Buscar no marketplace'),
        h('button', { class: 'icon-btn', 'aria-label': 'Fechar seletor', onclick: () => { ui.picker = null; U.rerender(); } }, icon('x'))),
      h('div', { class: 'row' },
        h('input', { id: 'pk-q', type: 'search', placeholder: 'Buscar agente', value: pk.q, 'aria-label': 'Buscar agente', oninput: (e) => { pk.q = e.target.value; U.rerender(); } }),
        U.select('pk-origin', pk.origin, [{ value: '', label: 'Todas as origens' }, { value: 'builtin', label: 'Builtin' }, { value: 'local', label: 'Local' }, { value: 'marketplace', label: 'Marketplace' }], (v) => { pk.origin = v; U.rerender(); }, { 'aria-label': 'Filtrar por origem' })),
      h('div', { class: 'opt-list', role: 'radiogroup', 'aria-label': 'Agentes', 'data-scroll': 'pk-agents', 'data-tour': 'pk-agents' }, agents.length ? agents.map((a) => h('label', { class: `opt${a.id === pk.agentId ? ' sel' : ''}` },
        h('input', { type: 'radio', name: 'pk-agent', checked: a.id === pk.agentId, onchange: () => { pk.agentId = a.id; U.rerender(); } }),
        h('div', { class: 'grow col gap4' }, h('div', { class: 'row' }, h('strong', {}, a.name), h('span', { class: 'badge outline' }, U.ORIGIN[a.origin]), h('span', { class: 'muted mono small' }, `v${a.version}`), a.status === 'deprecated' ? h('span', { class: 'badge warn' }, 'deprecated') : null),
          h('span', { class: 'muted small' }, `${a.description} · tags: ${a.compatibleSkillTags.join(', ')}`)))) : h('span', { class: 'muted small' }, 'Nenhum agente com estes filtros.')),
      agent ? h('div', { class: 'col gap4' },
        h('span', { class: 'label' }, `Skills compatíveis com ${agent.name} (${chosen.length}/8 escolhidas, ordem = prioridade)`),
        h('div', { class: 'opt-list', 'data-scroll': 'pk-skills', 'data-tour': 'pk-skills' }, compatible.length ? compatible.map((sk) => {
          const pos = chosen.indexOf(sk.id);
          return h('label', { class: `opt${pos >= 0 ? ' sel' : ''}` },
            h('input', { type: 'checkbox', checked: pos >= 0, onchange: () => toggle(sk.id) }),
            h('span', { class: 'grow' }, sk.name, ' ', h('span', { class: 'muted small mono' }, sk.key)),
            h('span', { class: 'badge outline' }, U.ORIGIN[sk.origin]),
            pos >= 0 ? h('span', { class: 'badge info' }, `#${pos + 1}`) : null);
        }) : h('span', { class: 'muted small' }, 'Nenhuma skill ativa compatível.')),
        chosen.filter((id) => !compatible.some((sk) => sk.id === id)).map((id) => h('div', { class: 'row small danger-text' },
          h('span', { class: 'grow' }, `${U.itemName(id)} não é compatível com ${agent.name} (RN-15)`),
          h('button', { class: 'btn small danger', onclick: () => { chosen.splice(chosen.indexOf(id), 1); U.rerender(); } }, 'Remover')))) : null,
      h('div', { class: 'row' }, h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost', onclick: () => { ui.picker = null; U.rerender(); } }, 'Cancelar'),
        h('button', { class: 'btn', 'data-tour': 'pk-apply', disabled: !agent, onclick: () => {
          const p = f.def;
          mutate(() => {
            p.agent = { id: agent.id, version: agent.version };
            p.skills = chosen.map((id) => { const sk = U.skillById(id); return { id, version: sk ? sk.version : '' }; });
            ui.picker = null;
          });
        } }, 'Aplicar à fase')));
  }

  function validationColumn(val, flat) {
    const goTo = (iss) => {
      if (iss.phaseId) { const f = flat.find((x) => x.def.id === iss.phaseId); if (f) ui.sel = { stageId: f.stage.id, phaseId: f.def.id }; }
      else if (iss.stageId) ui.sel = { stageId: iss.stageId };
      ui.picker = null; U.rerender();
    };
    const item = (iss, kind) => h('div', { class: 'issue' },
      h('span', { class: kind === 'e' ? 'danger-text' : 'warn-text' }, icon(kind === 'e' ? 'x' : 'warn', 12)),
      h('button', { class: 'link grow', onclick: () => goTo(iss) }, iss.message), h('span', { class: 'rule' }, iss.rule));
    return h('aside', { class: 'card col gap12', 'aria-label': 'Validação ao vivo', 'data-scroll': 'val', 'data-tour': 'ed-validation' },
      h('h3', {}, 'Validação'),
      ed && ed.dirty ? h('span', { class: 'muted small' }, 'Validando…') : null,
      val.errors.length === 0 && val.warnings.length === 0 ? h('div', { class: 'note ok' }, 'Sem erros nem avisos.') : null,
      val.errors.length ? h('div', { class: 'col gap4' }, h('span', { class: 'label danger-text' }, `${val.errors.length} erro(s) bloqueiam a publicação`), val.errors.map((x) => item(x, 'e'))) : null,
      val.warnings.length ? h('div', { class: 'col gap4' }, h('span', { class: 'label warn-text' }, `${val.warnings.length} aviso(s)`), val.warnings.map((x) => item(x, 'w'))) : null,
      h('p', { class: 'muted small' }, `${ed ? ed.stages.length : 0} estágios · ${flat.length} fases (máx. 10 / 15)`));
  }

  async function discardDraft() {
    const w = U.workflowById(ui.wfId);
    const never = !w.versions.length;
    if (!(await U.confirm('Descartar rascunho', never ? 'Este workflow nunca foi publicado: descartar o rascunho remove o workflow.' : 'As alterações do rascunho serão perdidas. Versões publicadas não mudam.', 'Descartar', true))) return;
    clearTimeout(syncTimer);
    ed = null;
    const r = await act('draft.discard', { workflowId: w.id }, 'Rascunho descartado.');
    if (r) go('workflows');
  }

  async function publishDialog() {
    if (!(await flushSync())) return;
    const w = U.workflowById(ui.wfId);
    const val = App.view.validations[w.id] || { errors: [], warnings: [] };
    const diff = App.view.diffs[w.id] || [];
    const last = U.latest(w);
    const next = last ? last.number + 1 : 1;
    const label = { added: ['Adicionado', 'ok'], removed: ['Removido', 'danger'], moved: ['Movido', 'info'], changed: ['Alterado', 'warn'] };
    if (val.errors.length) {
      await U.dialog({
        title: 'Corrija os erros antes de publicar',
        body: h('div', { class: 'col gap4' }, val.errors.map((e) => h('div', { class: 'issue' }, h('span', { class: 'danger-text' }, icon('x', 12)), h('span', { class: 'grow' }, e.message), h('span', { class: 'rule' }, e.rule)))),
        okLabel: 'Voltar ao editor', cancelLabel: 'Fechar',
      });
      return;
    }
    const v = await U.dialog({
      title: `Publicar ${w.name} v${next}`,
      body: (vals) => h('div', { class: 'col gap12' },
        h('div', { class: 'col gap4' }, h('span', { class: 'label' }, last ? `O que muda em relação à v${last.number}` : 'Primeira versão'),
          diff.length ? diff.map((c) => h('div', { class: 'diff-item' }, h('span', { class: `badge ${label[c.change][1]}` }, `${label[c.change][0]} · ${c.kind === 'stage' ? 'estágio' : 'fase'}`),
            h('span', { class: 'grow' }, h('strong', {}, c.name), c.details.length ? ` · ${c.details.join('; ')}` : ''))) : h('span', { class: 'muted small' }, 'Nenhuma diferença estrutural.')),
        val.warnings.length ? h('div', { class: 'note warn col gap4' }, h('strong', {}, `${val.warnings.length} aviso(s)`), val.warnings.map((x) => h('span', { class: 'small' }, `${x.message} (${x.rule})`)),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'pub-ack', onchange: (e) => { vals.ack = e.target.checked; } }), 'Li os avisos e quero publicar mesmo assim')) : null,
        U.field('Changelog', h('textarea', { id: 'pub-log', maxlength: 500, oninput: (e) => { vals.changelog = e.target.value; } }), { required: true, help: '3 a 500 caracteres.' }),
        tlSelect(vals, 'pub-tl'),
        h('p', { class: 'muted small' }, 'Publicar trava as versões atuais de agente e skills e não altera demandas existentes (RN-31, RN-33).')),
      okLabel: `Publicar v${next}`,
      validate: (vals) => {
        if (val.warnings.length && !vals.ack) return 'Reconheça os avisos para publicar.';
        if ((vals.changelog || '').trim().length < 3) return 'Escreva um changelog com ao menos 3 caracteres.';
        if (!vals.publisherId) return 'A squad precisa de um TL para publicar.';
        return null;
      },
    });
    if (!v) return;
    const r = await act('draft.publish', { workflowId: w.id, changelog: v.changelog, publisherId: v.publisherId, acknowledgeWarnings: !!v.ack }, `${w.name} v${next} publicado. Novas demandas usam esta versão.`);
    if (r) { ed = null; go('workflows'); }
  }

  // =====================================================================
  // 11 Catálogo
  // =====================================================================
  function catalog() {
    const c = ui.cat;
    const kind = c.tab;
    const listFor = (k) => (k === 'agent' ? S().catalog.agents : k === 'skill' ? S().catalog.skills : (S().catalog.artifactTypes || []));
    const list = listFor(kind)
      .filter((x) => !c.q || `${x.name} ${x.key} ${(x.tags || x.compatibleSkillTags || (x.sections || []).map((t) => t.title)).join(' ')}`.toLowerCase().includes(c.q.toLowerCase()));
    const sel = list.find((x) => x.id === c.selId) || null;
    return [
      h('div', { class: 'page-h' },
        h('div', { class: 'col gap4 grow' }, h('h1', {}, 'Catálogo'), h('span', { class: 'muted' }, 'Agentes, skills e tipos de artefato da squad, disponíveis para os workflows.')),
        h('button', { class: 'btn secondary', onclick: () => go('marketplace') }, icon('store', 12), 'Buscar no marketplace'),
        h('button', { class: 'btn', 'data-tour': 'cat-create', onclick: () => go('createItem', { itemForm: kind === 'artifactType' ? { kind, sections: [{ title: '', required: true, guidance: '' }] } : { kind } }) },
          icon('plus', 12), kind === 'agent' ? 'Criar agente' : kind === 'skill' ? 'Criar skill' : 'Criar tipo de artefato')),
      h('div', { class: 'row' },
        h('div', { class: 'tabs', role: 'tablist', 'data-tour': 'cat-tabs' },
          ['agent', 'skill', 'artifactType'].map((k) => h('button', { class: `tab${kind === k ? ' active' : ''}`, role: 'tab', 'aria-selected': String(kind === k), onclick: () => { c.tab = k; c.selId = null; U.rerender(); } },
            `${k === 'agent' ? 'Agentes' : k === 'skill' ? 'Skills' : 'Tipos de artefato'} (${listFor(k).length})`))),
        h('span', { class: 'spacer' }),
        h('input', { id: 'cat-q', type: 'search', placeholder: 'Buscar por nome, chave ou tag', value: c.q, 'aria-label': 'Buscar no catálogo', oninput: (e) => { c.q = e.target.value; U.rerender(); } })),
      h('div', { class: 'split' },
        h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, ['Nome', 'Origem', 'Versão', 'Uso', 'Status'].map((t) => h('th', {}, t)))),
          h('tbody', {}, list.map((x) => {
            const upd = App.view.updates[x.id];
            const use = (App.view.usage[x.id] || []).length;
            return h('tr', { class: `clickable${sel && sel.id === x.id ? ' sel' : ''}`, tabindex: '0', onclick: () => { c.selId = x.id; U.rerender(); }, onkeydown: (e) => { if (e.key === 'Enter') { c.selId = x.id; U.rerender(); } } },
              h('td', {}, h('div', { class: 'col gap4' }, h('strong', {}, x.name), h('span', { class: 'mono muted small' }, x.key))),
              h('td', {}, h('span', { class: 'badge outline' }, U.ORIGIN[x.origin])),
              h('td', {}, h('span', { class: 'mono' }, x.version), upd ? h('span', { class: 'badge info' }, ` ${upd.version} disponível`) : null),
              h('td', {}, use ? `${use} uso(s)` : h('span', { class: 'muted' }, 'sem uso')),
              h('td', {}, x.status === 'deprecated' ? h('span', { class: 'badge warn' }, 'Deprecated') : h('span', { class: 'badge ok' }, 'Ativo')));
          }))),
        sel ? itemDetail(kind, sel) : h('div', { class: 'card muted small' }, 'Selecione um item para ver detalhes e ações.')),
    ];
  }

  function itemDetail(kind, x) {
    if (kind === 'artifactType') return typeDetail(x);
    const refs = App.view.usage[x.id] || [];
    const upd = App.view.updates[x.id];
    const compatibleSkills = kind === 'agent' ? S().catalog.skills.filter((sk) => sk.tags.some((t) => x.compatibleSkillTags.includes(t))) : [];
    const readOnly = x.origin !== 'local' && x.origin !== 'builtin'; // 0.10.0: exemplos moram no repositório e são editáveis
    const defPath = `.aidlc/${kind === 'agent' ? 'agentes' : 'skills'}/${x.key}.md`;
    return h('div', { class: 'card col gap12', 'data-tour': 'catalog-detail' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, x.name), h('span', { class: 'badge outline' }, U.ORIGIN[x.origin])),
      h('p', { class: 'small' }, x.description || h('span', { class: 'muted' }, 'Sem descrição.')),
      (() => { const c = (App.view.itemCaps || {})[x.id]; return c ? capsBox(Object.assign({}, c, { applies: c.actions.includes('aplicar-no-workspace') ? ['ao concluir este passo'] : [], pauses: c.actions.includes('pausar-para-aprovacao') ? ['ao concluir este passo'] : [] }), `Capacidades lidas da definição${c.declared ? '' : ' (sem cabeçalho: comportamento padrão)'}`) : null; })(),
      (() => { const c = (App.view.itemCaps || {})[x.id]; return c && c.layout.length ? h('div', { class: 'col gap4' }, h('span', { class: 'label' }, kind === 'agent' ? 'Layout do artefato que produz' : 'Seções que escreve'),
        h('div', { class: 'chips' }, c.layout.map((t) => h('span', { class: `tag${t.required ? '' : ' muted'}` }, `${t.title}${t.required ? ' *' : ''}`)))) : null; })(),
      h('details', { class: 'instr', 'data-tour': 'cat-def' }, h('summary', { class: 'label' }, x.instructions ? `Definição · ${defPath} no repositório da squad` : `Sem definição: crie ${defPath} no repositório da squad`),
        h('pre', { class: 'mono small' }, (App.view.instructions && App.view.instructions[x.id]) || x.instructions || x.description || '—')),
      h('div', { class: 'kv' },
        kind === 'agent' && x.model ? h('span', { class: 'muted' }, 'Modelo preferido') : null, kind === 'agent' && x.model ? h('span', { class: 'mono' }, x.model) : null,
        h('span', { class: 'muted' }, 'Chave'), h('span', { class: 'mono' }, x.key),
        h('span', { class: 'muted' }, 'Versão'), h('span', { class: 'mono' }, x.version),
        x.source ? h('span', { class: 'muted' }, 'Publicador') : null, x.source ? h('span', {}, `${x.source.publisher} (simulado)`) : null,
        h('span', { class: 'muted' }, kind === 'agent' ? 'Tags de skills' : 'Tags'), h('span', { class: 'chips' }, (kind === 'agent' ? x.compatibleSkillTags : x.tags).map((t) => h('span', { class: 'tag' }, t))),
        kind === 'agent' ? h('span', { class: 'muted' }, 'Papéis sugeridos') : null, kind === 'agent' ? h('span', {}, x.suggestedRoleKeys.join(', ') || '—') : null),
      kind === 'agent' ? h('div', { class: 'col gap4' }, h('span', { class: 'label' }, `Skills compatíveis no catálogo (${compatibleSkills.length})`),
        h('span', { class: 'small' }, compatibleSkills.map((sk) => sk.name).join(', ') || '—')) : null,
      h('div', { class: 'col gap4' }, h('span', { class: 'label' }, 'Em uso por'), h('span', { class: 'small' }, refs.join(', ') || 'Nenhum workflow.')),
      upd ? h('div', { class: 'note col gap4' }, h('strong', {}, `Atualização disponível: ${upd.version}`), h('span', { class: 'small' }, upd.changelog),
        h('span', { class: 'small muted' }, 'Versões publicadas continuam travadas; rascunhos que usam o item mostram aviso.'),
        h('button', { class: 'btn small', onclick: () => act('marketplace.update', { kind, id: x.id }, `${x.name} atualizado.`) }, `Atualizar para ${upd.version}`)) : null,
      readOnly ? h('p', { class: 'muted small' }, 'Somente leitura. Duplique como local para adaptar (RN-03).') : null,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small ghost', onclick: async () => { const r = await act('item.duplicateAsLocal', { kind, id: x.id }, 'Duplicado como local.'); if (r) { ui.cat.selId = r.itemId; U.rerender(); } } }, 'Duplicar como local'),
        !readOnly ? h('button', { class: 'btn small ghost', onclick: () => go('createItem', { itemForm: Object.assign({ kind }, clone(x), kind === 'agent' ? { tools: ((App.view.agentTools || {})[x.id] || []).slice() } : {}) }) }, 'Editar') : null,
        h('button', { class: 'btn small ghost', onclick: () => act('item.deprecate', { kind, id: x.id }, x.status === 'deprecated' ? 'Item reativado.' : 'Item marcado como deprecated.') }, x.status === 'deprecated' ? 'Reativar' : 'Marcar deprecated'),
        h('button', { class: 'btn small danger', disabled: refs.length > 0, title: refs.length ? `Em uso: ${refs.join(', ')}` : null, onclick: async () => {
          if (!(await U.confirm(x.origin === 'marketplace' ? 'Desinstalar' : 'Remover', `${x.origin === 'marketplace' ? 'Desinstalar' : 'Remover'} ${x.name} do catálogo?`, x.origin === 'marketplace' ? 'Desinstalar' : 'Remover', true))) return;
          const r = await act('item.remove', { kind, id: x.id }, 'Item removido.'); if (r) { ui.cat.selId = null; U.rerender(); }
        } }, x.origin === 'marketplace' ? 'Desinstalar' : 'Remover')),
      refs.length ? h('span', { class: 'muted small' }, 'Não pode ser removido enquanto estiver em uso (RN-04).') : null);
  }

  // =====================================================================
  // 11b Marketplace (simulado)
  // =====================================================================
  function marketplace() {
    const m = ui.mk;
    const L = App.view.marketplace;
    const tags = [...new Set(L.flatMap((l) => (l.tags || []).concat(l.compatibleSkillTags || [])))].sort();
    const q = m.q.toLowerCase();
    const results = L.filter((l) => (m.kind === 'all' || l.kind === m.kind) && (!m.tag || (l.tags || []).concat(l.compatibleSkillTags || []).includes(m.tag)) && (!m.verified || l.publisher.verified)
      && (!q || [l.name, l.key, l.description, l.publisher.name].concat(l.tags || []).join(' ').toLowerCase().includes(q)));
    const installed = (l) => (l.kind === 'agent' ? S().catalog.agents : S().catalog.skills).find((x) => x.key === l.key);
    const sel = L.find((l) => l.id === m.selId);
    return [
      h('div', { class: 'page-h' },
        h('button', { class: 'link back', onclick: () => go('catalog') }, icon('back', 12), 'Catálogo'),
        h('h1', {}, 'Marketplace'), h('span', { class: 'badge warn' }, 'SIMULADO'),
        h('span', { class: 'muted small grow' }, 'Lista local e fictícia empacotada com a extensão. Buscar e instalar não acessam a rede.')),
      h('div', { class: 'row wrap' },
        h('input', { id: 'mk-q', type: 'search', placeholder: 'Buscar agentes e skills', value: m.q, 'aria-label': 'Buscar no marketplace', class: 'grow', oninput: (e) => { m.q = e.target.value; U.rerender(); } }),
        U.select('mk-kind', m.kind, [{ value: 'all', label: 'Agentes e skills' }, { value: 'agent', label: 'Agentes' }, { value: 'skill', label: 'Skills' }], (v) => { m.kind = v; U.rerender(); }, { 'aria-label': 'Tipo' }),
        U.select('mk-tag', m.tag, [{ value: '', label: 'Todas as tags' }].concat(tags.map((t) => ({ value: t, label: t }))), (v) => { m.tag = v; U.rerender(); }, { 'aria-label': 'Tag' }),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: m.verified, onchange: (e) => { m.verified = e.target.checked; U.rerender(); } }), 'Só verificados')),
      h('div', { class: 'split' },
        h('div', { class: 'mk-grid', 'data-tour': 'mk-grid' }, results.length ? results.map((l) => h('button', { class: `card clickable col gap4${sel && sel.id === l.id ? ' selected' : ''}`, onclick: () => { m.selId = l.id; m.rec = null; U.rerender(); } },
          h('div', { class: 'row' }, h('strong', { class: 'grow' }, l.name), h('span', { class: 'badge outline' }, l.kind === 'agent' ? 'Agente' : 'Skill')),
          h('span', { class: 'muted small' }, l.description),
          h('div', { class: 'row small' }, h('span', {}, l.publisher.name), l.publisher.verified ? h('span', { class: 'badge ok' }, '✓ verificado') : null, h('span', { class: 'spacer' }), h('span', { class: 'mono muted' }, `v${l.version}`)),
          installed(l) ? h('span', { class: 'badge info' }, `Instalado (${installed(l).version})`) : null)) : h('div', { class: 'empty' }, 'Nada encontrado com estes filtros.')),
        sel ? listingDetail(sel, installed(sel)) : h('div', { class: 'card muted small' }, 'Selecione um item para ver o detalhe e instalar.')),
    ];
  }

  function listingDetail(l, inst) {
    const m = ui.mk;
    const recs = (l.recommendedSkillKeys || []).map((k) => App.view.marketplace.find((x) => x.kind === 'skill' && x.key === k)).filter(Boolean);
    if (!m.rec || m.rec.listing !== l.id) m.rec = { listing: l.id, ids: recs.filter((r) => !S().catalog.skills.some((x) => x.key === r.key)).map((r) => r.id) };
    const install = async () => {
      const names = [l.name].concat(m.rec.ids.map((id) => App.view.marketplace.find((x) => x.id === id).name));
      if (!(await U.confirm('Instalar do marketplace (simulado)', `Será adicionado ao catálogo: ${names.join(', ')}. Nenhum conteúdo executável é instalado na PoC.`, 'Instalar'))) return;
      try {
        await U.send('marketplace.install', { listingId: l.id, recommendedSkillIds: m.rec.ids });
        U.toast(`Instalado: ${names.join(', ')}.`);
      } catch (e) {
        if (e.code === 'CONFLICT') {
          const go2 = await U.confirm('Conflito de chave', `${e.message} Ver o item existente?`, 'Ver item existente');
          if (go2) { ui.cat = { tab: e.extra.kind, q: '', selId: e.extra.existingId }; go('catalog'); }
        } else U.toast(e.message, true);
      }
    };
    return h('div', { class: 'card col gap12' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, l.name), h('span', { class: 'badge warn' }, 'SIMULADO')),
      h('p', { class: 'small' }, l.description),
      h('div', { class: 'kv' },
        h('span', { class: 'muted' }, 'Chave'), h('span', { class: 'mono' }, l.key),
        h('span', { class: 'muted' }, 'Publicador'), h('span', {}, l.publisher.name, l.publisher.verified ? ' ✓' : ' (não verificado)'),
        h('span', { class: 'muted' }, 'Versão'), h('span', { class: 'mono' }, l.version),
        h('span', { class: 'muted' }, 'Tags'), h('span', { class: 'chips' }, (l.tags || []).concat(l.compatibleSkillTags || []).map((t) => h('span', { class: 'tag' }, t))),
        l.suggestedRoleKeys ? h('span', { class: 'muted' }, 'Papéis sugeridos') : null, l.suggestedRoleKeys ? h('span', {}, l.suggestedRoleKeys.join(', ')) : null),
      h('div', { class: 'col gap4' }, h('span', { class: 'label' }, 'Changelog'), h('span', { class: 'small' }, l.changelog)),
      recs.length ? h('div', { class: 'col gap4' }, h('span', { class: 'label' }, 'Skills recomendadas para instalar junto'),
        recs.map((r) => {
          const already = S().catalog.skills.some((x) => x.key === r.key);
          return h('label', { class: 'check small' }, h('input', { type: 'checkbox', disabled: already || !!inst, checked: already || m.rec.ids.includes(r.id), onchange: (e) => {
            if (e.target.checked) m.rec.ids.push(r.id); else m.rec.ids = m.rec.ids.filter((x) => x !== r.id);
          } }), `${r.name} (${r.key})${already ? ' · já instalada' : ''}`);
        })) : null,
      inst ? h('div', { class: 'note' }, `Já instalado no catálogo (versão ${inst.version}, origem ${U.ORIGIN[inst.origin]}).`) : null,
      h('button', { class: 'btn', onclick: install }, inst ? 'Tentar instalar (vai acusar conflito)' : 'Instalar'));
  }

  function typeDetail(x) {
    const refs = App.view.usage[x.id] || [];
    const readOnly = x.origin !== 'local';
    const owners = (t) => S().catalog.skills.filter((k) => ((App.view.skillSections || {})[k.id] || []).includes(`${x.key}/${t.key}`)).map((k) => k.name);
    return h('div', { class: 'card col gap12', 'data-tour': 'type-detail' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, x.name), h('span', { class: 'badge outline' }, U.ORIGIN[x.origin])),
      h('p', { class: 'small' }, x.description || h('span', { class: 'muted' }, 'Sem descrição.')),
      h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Chave'), h('span', { class: 'mono' }, x.key), h('span', { class: 'muted' }, 'Versão'), h('span', { class: 'mono' }, x.version), h('span', { class: 'muted' }, 'Formato'), h('span', {}, 'Markdown')),
      h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Seção', 'Obrigatória', 'Escrita por'].map((t) => h('th', {}, t)))),
        h('tbody', {}, x.sections.map((t) => h('tr', {},
          h('td', {}, h('div', { class: 'col gap4' }, h('strong', {}, t.title), t.guidance ? h('span', { class: 'muted small' }, t.guidance) : null)),
          h('td', {}, t.required ? h('span', { class: 'badge ok' }, 'Sim') : h('span', { class: 'muted small' }, 'Não')),
          h('td', { class: 'small' }, owners(t).join(', ') || h('span', { class: 'muted' }, 'agente')))))),
      h('div', { class: 'col gap4' }, h('span', { class: 'label' }, 'Em uso por'), h('span', { class: 'small' }, refs.join(', ') || 'Nenhum workflow.')),
      readOnly ? h('p', { class: 'muted small' }, 'Tipo de exemplo, somente leitura. Duplique como local para adaptar.') : null,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small ghost', onclick: async () => { const r = await act('item.duplicateAsLocal', { kind: 'artifactType', id: x.id }, 'Duplicado como local.'); if (r) { ui.cat.selId = r.itemId; U.rerender(); } } }, 'Duplicar como local'),
        !readOnly ? h('button', { class: 'btn small ghost', onclick: () => go('createItem', { itemForm: Object.assign({ kind: 'artifactType' }, clone(x)) }) }, 'Editar') : null,
        h('button', { class: 'btn small ghost', onclick: () => act('item.deprecate', { kind: 'artifactType', id: x.id }, x.status === 'deprecated' ? 'Tipo reativado.' : 'Tipo marcado como deprecated.') }, x.status === 'deprecated' ? 'Reativar' : 'Marcar deprecated'),
        !readOnly ? h('button', { class: 'btn small danger', disabled: refs.length > 0, title: refs.length ? `Em uso: ${refs.join(', ')}` : null, onclick: async () => {
          if (!(await U.confirm('Remover', `Remover o tipo ${x.name} do catálogo?`, 'Remover', true))) return;
          const r = await act('item.remove', { kind: 'artifactType', id: x.id }, 'Tipo removido.'); if (r) { ui.cat.selId = null; U.rerender(); }
        } }, 'Remover') : null));
  }

  function typeForm(f) {
    const errors = f.errors || {};
    f.sections = f.sections || [];
    const move = (i, d) => { const j = i + d; if (j < 0 || j >= f.sections.length) return; const t = f.sections[i]; f.sections[i] = f.sections[j]; f.sections[j] = t; U.rerender(); };
    const save = async () => {
      try {
        const r = await U.send('artifactType.save', { id: f.id, key: f.key, name: f.name, description: f.description, sections: f.sections });
        U.toast('Tipo de artefato salvo no catálogo.');
        ui.itemForm = null; ui.cat = { tab: 'artifactType', q: '', selId: r.itemId }; go('catalog');
      } catch (e) { f.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
    };
    return [
      h('div', { class: 'page-h' }, h('button', { class: 'link back', onclick: () => { ui.itemForm = null; go('catalog'); } }, icon('back', 12), 'Catálogo'),
        h('h1', {}, `${f.id ? 'Editar' : 'Criar'} tipo de artefato local`)),
      h('div', { class: 'note' }, 'O tipo é o contrato do artefato: as seções, na ordem, que a fase precisa produzir. As skills declaram quais seções escrevem; no fim da execução, as obrigatórias são conferidas.'),
      h('div', { class: 'card col gap12' },
        h('div', { class: 'grid2' },
          U.field('Chave', U.input('at-key', f.key, (v) => { f.key = v; }, { class: 'mono', maxlength: 48, placeholder: 'contrato-de-api' }), { required: true, error: errors.key, help: 'kebab-case, única no catálogo.' }),
          U.field('Nome', U.input('at-name', f.name, (v) => { f.name = v; }, { maxlength: 60, placeholder: 'Contrato de API' }), { required: true, error: errors.name })),
        U.field('Descrição', h('textarea', { id: 'at-desc', maxlength: 2000, rows: 2, value: f.description || '', oninput: (e) => { f.description = e.target.value; } }), { error: errors.description }),
        h('div', { class: 'col gap8', 'data-tour': 'at-sections' },
          h('span', { class: 'label' }, `Seções (${f.sections.length})`),
          errors.sections ? h('span', { class: 'danger-text small' }, errors.sections) : null,
          f.sections.map((t, i) => h('div', { class: 'card col gap8' },
            h('div', { class: 'row' },
              h('span', { class: 'mono muted small' }, `${i + 1}.`),
              U.input(`at-s${i}-title`, t.title, (v) => { t.title = v; }, { class: 'grow', maxlength: 80, placeholder: 'Título da seção (vira "## Título")', 'aria-label': `Título da seção ${i + 1}` }),
              h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!t.required, onchange: (e) => { t.required = e.target.checked; } }), 'obrigatória'),
              h('button', { class: 'btn small ghost', 'aria-label': `Subir seção ${i + 1}`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
              h('button', { class: 'btn small ghost', 'aria-label': `Descer seção ${i + 1}`, disabled: i === f.sections.length - 1, onclick: () => move(i, 1) }, '↓'),
              h('button', { class: 'btn small ghost', 'aria-label': `Remover seção ${i + 1}`, onclick: () => { f.sections.splice(i, 1); U.rerender(); } }, 'Remover')),
            h('textarea', { id: `at-s${i}-guid`, rows: 2, maxlength: 2000, value: t.guidance || '', placeholder: 'O que esta seção deve conter (vai para o prompt).', 'aria-label': `Orientação da seção ${i + 1}`, oninput: (e) => { t.guidance = e.target.value; } }))),
          h('button', { class: 'btn small secondary', onclick: () => { f.sections.push({ title: '', required: false, guidance: '' }); U.rerender(); } }, icon('plus', 12), 'Adicionar seção')),
        h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn ghost', onclick: () => { ui.itemForm = null; go('catalog'); } }, 'Cancelar'), h('button', { class: 'btn', 'data-tour': 'at-save', onclick: save }, 'Salvar no catálogo'))),
    ];
  }

  // =====================================================================
  // 11c Criar agente / skill local
  // =====================================================================
  function defTemplate(isAgent) {
    return isAgent ? [
      '---', 'consome: historias, solution-design?', 'produz: meu-artefato', 'ferramentas: ler-codigo', '---',
      'Você é … Seu trabalho é …', '', 'Como trabalhar:', '- …', '',
      '## Layout do artefato', '### Primeira seção (obrigatória)', 'O que escrever aqui, com o formato e um exemplo de ID.', '', '### Segunda seção (opcional)', '…', '',
    ].join('\n') : [
      '---', 'ferramentas: ler-codigo', 'ao-concluir: aplicar-no-workspace, pausar-para-aprovacao', 'pull-request: ao-aprovar', '---',
      'Escreva … (diga o que a skill faz com o rascunho)', '',
      '## Layout do artefato', '### Código de produção (obrigatória)', 'Um bloco por arquivo: ### `caminho` (criar|alterar|remover) e o conteúdo completo.', '',
    ].join('\n');
  }

  function defReference() {
    const keys = App.view.manifestKeys || {};
    return h('details', { class: 'instr', 'data-tour': 'it-ref' }, h('summary', { class: 'small' }, 'Referência do cabeçalho (chaves aceitas)'),
      h('div', { class: 'kv small' }, Object.entries(keys).flatMap(([k, v]) => [h('span', { class: 'mono' }, `${k}:`), h('span', {}, v)])),
      h('p', { class: 'muted small' }, 'O cabeçalho fica no início, entre linhas "---". O layout é uma seção "## Layout do artefato" com um "### Título (obrigatória|opcional)" por seção. O cabeçalho não vai para o modelo: vira uma frase sobre os acessos do passo.'));
  }

  function createItem() {
    const f = ui.itemForm || (ui.itemForm = { kind: 'agent' });
    if (f.kind === 'artifactType') return typeForm(f);
    const isAgent = f.kind === 'agent';
    const errors = f.errors || {};
    const tagsText = (arr) => (Array.isArray(arr) ? arr.join(', ') : arr || '');
    const tags = (isAgent ? f.compatibleSkillTags : f.tags);
    const tagList = (Array.isArray(tags) ? tags : String(tags || '').split(',')).map((t) => t.trim().toLowerCase()).filter(Boolean);
    const preview = isAgent ? S().catalog.skills.filter((sk) => sk.tags.some((t) => tagList.includes(t))) : S().catalog.agents.filter((a) => a.compatibleSkillTags.some((t) => tagList.includes(t)));
    const save = async () => {
      const payload = { id: f.id, key: f.key, name: f.name, description: f.description, instructions: f.instructions || '' };
      if (isAgent) Object.assign(payload, { compatibleSkillTags: tagList, suggestedRoleKeys: f.suggestedRoleKeys || [], model: f.model || '', tools: f.tools || [] });
      else Object.assign(payload, { tags: tagList, inputs: f.inputs, outputs: f.outputs, sections: f.sections || (f.id ? (App.view.skillSections || {})[f.id] || [] : []) });
      try {
        const r = await U.send(isAgent ? 'agent.save' : 'skill.save', payload);
        U.toast(`${isAgent ? 'Agente' : 'Skill'} salvo no catálogo.`);
        ui.itemForm = null; ui.cat = { tab: f.kind, q: '', selId: r.itemId }; go('catalog');
      } catch (e) { f.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
    };
    return [
      h('div', { class: 'page-h' }, h('button', { class: 'link back', onclick: () => { ui.itemForm = null; go('catalog'); } }, icon('back', 12), 'Catálogo'),
        h('h1', {}, `${f.id ? 'Editar' : 'Criar'} ${isAgent ? 'agente' : 'skill'} local`)),
      h('div', { class: 'note' }, isAgent
        ? 'Tudo o que o agente faz vem da definição: o cabeçalho diz o que ele consome, o que produz e os acessos; as instruções vão para o modelo; o layout define as seções do artefato. A fase só escolhe o agente, as skills e os papéis.'
        : 'Tudo o que a skill faz vem da definição: o cabeçalho diz os acessos, as ações ao concluir (aplicar no repositório, pausar para aprovação) e se abre o PR; o layout diz as seções que ela escreve.'),
      h('div', { class: 'split' },
        h('div', { class: 'card col gap12' },
          !f.id ? h('div', { class: 'tabs', 'data-tour': 'it-kind' }, ['agent', 'skill'].map((k) => h('button', { class: `tab${f.kind === k ? ' active' : ''}`, onclick: () => { ui.itemForm = { kind: k }; U.rerender(); } }, k === 'agent' ? 'Agente' : 'Skill'))) : null,
          h('div', { class: 'grid2', 'data-tour': 'it-ids' },
            U.field('Chave', U.input('it-key', f.key, (v) => { f.key = v; }, { class: 'mono', maxlength: 48, placeholder: isAgent ? 'pix-compliance-checker' : 'checklist-pix' }), { required: true, error: errors.key, help: 'kebab-case, única no catálogo.' }),
            U.field('Nome', U.input('it-name', f.name, (v) => { f.name = v; }, { maxlength: 60 }), { required: true, error: errors.name })),
          U.field('Descrição', h('textarea', { id: 'it-desc', maxlength: 2000, rows: 2, value: f.description || '', oninput: (e) => { f.description = e.target.value; } }), { error: errors.description, help: 'Resumo mostrado no catálogo (até 2.000 caracteres).' }),
          h('div', { class: 'row' }, h('span', { class: 'label grow' }, 'Definição: cabeçalho (capacidades), instruções e layout do artefato'),
            h('button', { class: 'btn small ghost', onclick: () => { f.instructions = `${defTemplate(isAgent)}${f.instructions ? `\n${f.instructions}` : ''}`; U.rerender(); } }, 'Inserir modelo')),
          defReference(),
          U.tag(U.field(isAgent ? 'Definição do agente' : 'Definição da skill', h('textarea', { id: 'it-instr', class: 'mono instructions', maxlength: 100000, rows: 14, value: f.instructions || '',
            placeholder: isAgent ? 'Você é… Seu trabalho é… Regras: …' : 'Ao aplicar esta skill, garanta que o artefato…',
            oninput: (e) => { f.instructions = e.target.value; const c = document.getElementById('it-instr-count'); if (c) c.textContent = `${e.target.value.length.toLocaleString('pt-BR')} caracteres`; } }),
            { error: errors.instructions, help: h('span', {}, 'Markdown livre, até 100.000 caracteres. ', h('span', { id: 'it-instr-count', class: 'mono' }, `${(f.instructions || '').length.toLocaleString('pt-BR')} caracteres`)) }), 'it-def'),
          isAgent ? U.tag(U.field('Modelo preferido (opcional)', U.input('it-model', f.model, (v) => { f.model = v; }, { class: 'mono', maxlength: 60, placeholder: 'auto (ou ex.: gpt-4.1, claude-sonnet-4)' }), { error: errors.model, help: 'Família do modelo do Copilot, ou auto. Vazio ou auto: o modelo escolhido no chat (inclusive o Auto) ou a configuração "aidlcFig.model".' }), 'it-model') : null,
          h('div', { class: 'kv' }, h('span', { class: 'muted' }, 'Versão'), h('span', { class: 'mono' }, f.id ? `${f.version} → próxima patch ao salvar` : '0.1.0'), h('span', { class: 'muted' }, 'Origem'), h('span', {}, 'Local')),
          isAgent
            ? U.tag(U.field('Tags de skills compatíveis', U.input('it-tags', tagsText(f.compatibleSkillTags), (v) => { f.compatibleSkillTags = v; U.rerender(); }, { placeholder: 'ex.: security, compliance' }), { required: true, error: errors.compatibleSkillTags, help: 'Uma skill é compatível se tiver ao menos uma destas tags (RN-02).' }), 'it-tags')
            : U.tag(U.field('Tags', U.input('it-tags', tagsText(f.tags), (v) => { f.tags = v; U.rerender(); }, { placeholder: 'ex.: privacy, compliance' }), { required: true, error: errors.tags }), 'it-tags'),
          isAgent ? h('div', { class: 'field', 'data-tour': 'it-roles' }, h('span', { class: 'label' }, 'Papéis sugeridos'), h('div', { class: 'row wrap' }, S().workspace.roles.map((r) => h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: (f.suggestedRoleKeys || []).includes(r.key), onchange: (e) => { const s = new Set(f.suggestedRoleKeys || []); if (e.target.checked) s.add(r.key); else s.delete(r.key); f.suggestedRoleKeys = [...s]; } }), r.key)))) : null,
          !isAgent ? h('div', { class: 'grid2' },
            U.field('Entradas', U.input('it-in', tagsText(f.inputs), (v) => { f.inputs = v; }, { placeholder: 'separadas por vírgula' }), { error: errors.inputs }),
            U.field('Saídas', U.input('it-out', tagsText(f.outputs), (v) => { f.outputs = v; }, { placeholder: 'separadas por vírgula' }), { error: errors.outputs })) : null,
          h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn ghost', onclick: () => { ui.itemForm = null; go('catalog'); } }, 'Cancelar'), h('button', { class: 'btn', 'data-tour': 'it-save', onclick: save }, 'Salvar no catálogo'))),
        h('div', { class: 'card col gap4' },
          h('span', { class: 'label' }, isAgent ? `Prévia: skills compatíveis (${preview.length})` : `Prévia: agentes que poderão usar (${preview.length})`),
          preview.length ? preview.map((x) => h('div', { class: 'row small' }, h('span', { class: 'grow' }, x.name), h('span', { class: 'badge outline' }, U.ORIGIN[x.origin]))) : h('span', { class: 'muted small' }, 'Nenhum item compatível com estas tags.'))),
    ];
  }

  // =====================================================================
  // 12 Configurações e equipe (RN-60..64, RN-68, RN-69)
  // =====================================================================
  /** RN-81/82: estado da conexão com o repositório da squad. */
  function repoCard() {
    const r = App.view.repo || {};
    const rows = [
      ['Clone da extensão', r.root || 'ainda não clonado'],
      ['Remoto', r.remoteUrl || (r.connected ? 'sem remoto (só local)' : '—')],
      ['Branch', r.branch || '—'],
      ['Última sincronização', r.lastSync ? U.fmtDate(r.lastSync) : '—'],
    ];
    return h('div', { class: 'card col gap12' },
      h('div', { class: 'row' }, h('h2', { class: 'grow' }, 'Repositório Git'), U.repoBadge()),
      h('p', { class: 'small' }, `Squad, workflows publicados, demandas, artefatos e travas ficam em .aidlc/ no repositório. Cada ação é um commit enviado ao remoto, e quem estiver conectado recebe o status das demandas a cada ${r.syncSeconds || 60}s. O clone fica numa pasta da extensão, separado da pasta aberta no VS Code, e usa as credenciais Git desta máquina; a extensão nunca pede senha ou token.`),
      h('div', { class: 'card prov' }, rows.flatMap(([k, v]) => [h('span', { class: 'muted' }, k), h('span', { class: 'mono small' }, v)])),
      r.lastError ? h('div', { class: 'note warn' }, r.lastError) : null,
      r.check && !r.connected ? U.checkList(r.check) : null,
      h('div', { class: 'row wrap' },
        !r.root ? h('button', { class: 'btn', onclick: () => U.ui('cloneRepo') }, icon('git-branch', 12), 'Clonar repositório da squad')
          : r.connected
            ? h('button', { class: 'btn secondary', onclick: () => act('repo.sync', {}, 'Sincronizado.') }, icon('sync', 12), 'Sincronizar agora')
            : h('button', { class: 'btn', onclick: () => U.repoFlow(null) }, 'Validar e conectar'),
        r.root ? h('button', { class: 'btn ghost', onclick: () => U.ui('recloneRepo') }, 'Clonar de novo') : null),
      r.root ? h('div', { class: 'col gap4' },
        h('span', { class: 'label' }, 'Ver os artefatos fora da barra lateral'),
        h('p', { class: 'small muted' }, 'O clone não aparece no explorador. Para o Copilot Agent editar artefatos, ou para usar a busca e o histórico do Git, adicione-o ao workspace. A trava e a publicação continuam valendo.'),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn secondary', onclick: () => U.ui('addToWorkspace') }, 'Adicionar artefatos ao workspace'),
          h('button', { class: 'btn ghost', onclick: () => U.ui('openConfigFolder') }, 'Abrir numa nova janela'))) : null);
  }

  function settings() {
    const ws = S().workspace;
    const st = ui.set;
    if (!st.form) st.form = { name: ws.name, repo: ws.repo, harness: ws.harness, okf: ws.okf, branch: ws.branch, channel: ws.channel, teamsSimulation: ws.teamsSimulation, defaultWorkflowId: ws.defaultWorkflowId, currentMemberId: ws.currentMemberId };
    const f = st.form;
    const memberRow = (m) => h('tr', {},
      h('td', {}, m.name, m.id === ws.currentMemberId ? h('span', { class: 'badge info' }, ' você') : null),
      h('td', {}, h('span', { class: 'badge outline' }, U.roleKey(m.roleId))),
      h('td', { class: 'mono' }, m.git), h('td', {}, m.email),
      h('td', {}, h('div', { class: 'row' },
        h('button', { class: 'btn small ghost', onclick: () => { st.member = Object.assign({ errors: {} }, clone(m)); U.rerender(); } }, 'Editar'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (!(await U.confirm('Remover membro', `Remover ${m.name} da squad?`, 'Remover', true))) return;
          await act('member.remove', { id: m.id }, 'Membro removido.');
        } }, 'Remover'))));
    const mf = st.member;
    return [
      h('div', { class: 'page-h' }, h('div', { class: 'col gap4 grow' }, h('h1', {}, 'Configurações da squad'),
        h('span', { class: 'muted' }, 'Nome, repositório, workflow padrão, ao menos um TL e quem é você continuam obrigatórios (RN-68).')),
        h('button', { class: 'btn secondary', title: 'Tours guiados por funcionalidade', onclick: () => go('help', { helpFrom: 'settings' }) }, icon('help', 12), 'Ajuda e tours')),
      h('div', { class: 'card col gap12', 'data-tour': 'set-squad' },
        h('h2', {}, 'Squad'),
        squadFields(f, st.errors, 'set'),
        U.tag(U.field('Quem é você', U.select('set-you', f.currentMemberId, ws.members.map((m) => ({ value: m.id, label: `${m.name} (${U.roleKey(m.roleId)})` })), (v) => { f.currentMemberId = v; }), { error: errFor(st.errors, 'currentMemberId'), help: 'Usado como autor de aprovações e rejeições.' }), 'set-you'),
        h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { class: 'btn', onclick: async () => {
          try { await U.send('settings.save', f); st.errors = {}; st.form = null; U.toast('Configurações salvas.'); U.rerender(); } catch (e) { st.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
        } }, 'Salvar configurações'))),
      h('div', { class: 'card col gap12', 'data-tour': 'set-team' },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, `Equipe (${ws.members.length})`), h('button', { class: 'btn small', 'data-tour': 'set-add-member', onclick: () => { st.member = { id: U.uuid(), name: '', roleId: '', git: '', email: '', errors: {}, isNew: true }; U.rerender(); } }, icon('plus', 12), 'Adicionar membro')),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Nome', 'Papel', 'GitHub', 'E-mail', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ws.members.map(memberRow))),
        mf ? h('div', { class: 'card col gap12' },
          h('h3', {}, mf.isNew ? 'Novo membro' : `Editar ${mf.name}`),
          h('div', { class: 'grid2' },
            U.field('Nome', U.input('mf-name', mf.name, (v) => { mf.name = v; }), { required: true, error: mf.errors.name }),
            U.field('Papel', U.select('mf-role', mf.roleId, roleOptions(true), (v) => { mf.roleId = v; }), { required: true, error: mf.errors.roleId })),
          h('div', { class: 'grid2' },
            U.field('GitHub', U.input('mf-git', mf.git, (v) => { mf.git = v; }), { required: true, error: mf.errors.git }),
            U.field('E-mail', U.input('mf-email', mf.email, (v) => { mf.email = v; }, { type: 'email' }), { required: true, error: mf.errors.email })),
          h('div', { class: 'row' }, h('span', { class: 'muted small grow' }, 'Dados fictícios: não use dados reais.'),
            h('button', { class: 'btn ghost', onclick: () => { st.member = null; U.rerender(); } }, 'Cancelar'),
            h('button', { class: 'btn', onclick: async () => {
              try { await U.send('member.save', { id: mf.id, name: mf.name, roleId: mf.roleId, git: mf.git, email: mf.email }); st.member = null; U.toast('Membro salvo.'); U.rerender(); } catch (e) { mf.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
            } }, 'Salvar membro'))) : null),
      h('div', { class: 'card col gap12', 'data-tour': 'set-roles' },
        h('h2', {}, 'Papéis'),
        h('div', { class: 'row wrap' }, ws.roles.map((r) => h('span', { class: 'badge outline' }, `${r.key} · ${r.name}`, r.builtin ? '' : ' ',
          !r.builtin ? h('button', { class: 'icon-btn', 'aria-label': `Remover papel ${r.key}`, onclick: () => act('role.remove', { id: r.id }, 'Papel removido.') }, icon('x', 10)) : null))),
        roleForm()),
      U.tag(repoCard(), 'set-repo'),
      h('div', { class: 'card col gap12', 'data-tour': 'set-teams' },
        h('h2', {}, 'Teams (em segundo plano)'),
        h('p', { class: 'small' }, 'Handoffs, aprovações, rejeições e conclusões avisam os colaboradores pelo Teams. A extensão não tem tela de mensagens. Na PoC nada é enviado: as mensagens aparecem só no canal de saída "AI-DLC · Teams (simulado)".'),
        h('div', { class: 'row' },
          h('button', { class: 'btn secondary', onclick: () => act('teams.test', {}, 'Mensagem de teste registrada no canal de saída.') }, 'Testar Teams'),
          h('button', { class: 'btn ghost', onclick: () => U.ui('showTeamsLog') }, 'Abrir canal de saída'))),
      h('div', { class: 'card col gap12', 'data-tour': 'set-reset' },
        h('h2', {}, 'Restaurar exemplo'),
        h('p', { class: 'small' }, 'Volta ao estado de primeira execução: squad vazia, cadastro obrigatório e dados fictícios de exemplo (RN-64, RN-69).'),
        h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: async () => {
          const r = await act('reset', {});
          if (r) { ui.set = { form: null, errors: {}, member: null, role: null }; ui.ob = { step: null, s1: null, s2: null, errors: {} }; ed = null; go('onboarding'); U.ui('openSidebar', { screen: 'demands' }); }
        } }, 'Restaurar exemplo'))),
    ];
  }

  function roleForm() {
    const st = ui.set;
    const r = st.role || (st.role = { key: '', name: '', errors: {} });
    return h('div', { class: 'row top' },
      U.field('Sigla', U.input('rf-key', r.key, (v) => { r.key = v; }, { maxlength: 16, placeholder: 'UX' }), { error: r.errors.key }),
      U.field('Nome do papel', U.input('rf-name', r.name, (v) => { r.name = v; }, { maxlength: 40, placeholder: 'UX Design' }), { error: r.errors.name, class: 'grow' }),
      h('div', { class: 'field' }, h('span', { class: 'label' }, ' '), h('button', { class: 'btn ghost', onclick: async () => {
        try { await U.send('role.save', { key: r.key, name: r.name }); st.role = null; U.toast('Papel criado.'); U.rerender(); } catch (e) { r.errors = e.fields || {}; U.toast(e.message, true); U.rerender(); }
      } }, 'Adicionar papel local')));
  }

  U.init(render);
})();
