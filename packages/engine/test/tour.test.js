'use strict';
// 0.12.0–0.14.0 (RN-125 a RN-133): tours por funcionalidade, modo guia, modo demo, Ajuda e tours de configuração.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../src/core/tour');
const D = require('../src/core/demo');
const { Tour } = require('../src/tour');
const { Engine } = require('../src/engine');
const { buildFixture } = require('../src/core/fixture');
const { dispatch } = require('../src/core/actions');
const { makeCtx } = require('../src/core/util');

const MEDIA = ['sidebar.js', 'panel.js', 'ui.js', 'tour.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', 'ui', 'media', f), 'utf8')).join('\n');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(10); }
  return false;
}
const allSteps = () => T.TOURS.flatMap((t) => t.chapters.flatMap((c) => c.steps.map((s) => ({ t, c, s }))));

function makeTour(prefs, realState) {
  const log = { nav: [], posts: [], states: 0, exits: [] };
  let stored = prefs;
  const tour = new Tour({
    prefs: { get: () => stored, set: async (v) => { stored = v; } },
    post: (m) => log.posts.push(m),
    navigate: (view, screen, params) => log.nav.push({ view, screen, params }),
    onDemoState: () => { log.states += 1; },
    onExit: (x) => { log.exits.push(x); },
    realState: realState || (() => null),
    stepMs: 0,
    autoNextMs: 0,
  });
  return { tour, log, prefs: () => stored };
}
const act = (tour, action, payload) => tour.handle({ requestId: 't', action, payload, stateRevision: tour.engine.revision });
const at = (tour) => `${tour.run.tour.chapters[tour.run.ci].id}/${tour.step().id}`;

test('tours: cada passo aponta para um elemento que as telas desenham', () => {
  const ids = new Set();
  for (const { t, c, s } of allSteps()) {
    const where = `${t.id}/${c.id}/${s.id}`;
    assert.ok(!ids.has(where), `id repetido: ${where}`);
    ids.add(where);
    assert.ok(['sidebar', 'panel'].includes(s.view), where);
    assert.ok(s.nav && s.nav.screen, `${where}: sem tela`);
    assert.ok(s.title && s.body, where);
    if (!s.anchor) continue;
    for (const [, val] of s.anchor.matchAll(/\[data-tour="([^"]+)"\]/g)) {
      const literal = MEDIA.includes(`'data-tour': '${val}'`) || MEDIA.includes(`tag(repoBadgeInner(), '${val}')`) || MEDIA.includes(`), '${val}')`);
      const prefix = val.replace(/-(DEMO-\d+|\d+|discovery|solution-design|implementacao|security-review)$/, '-');
      const templ = prefix !== val && MEDIA.includes(`'data-tour': \`${prefix}\${`);
      assert.ok(literal || templ, `${where}: nenhum elemento com data-tour="${val}"`);
    }
    for (const [, cls] of s.anchor.matchAll(/\s\.([a-z-]+)/g)) assert.ok(MEDIA.includes(`'${cls}`) || MEDIA.includes(` ${cls}`), `${where}: classe ${cls}`);
    if (s.dialog) { const id = s.dialog.anchor.slice(1); assert.ok(MEDIA.includes(`id: '${id}'`) || MEDIA.includes(`select('${id}'`), `${where}: campo do diálogo`); }
  }
  // as fases citadas existem no workflow da demo; ações do "Faça por mim" existem
  const keys = D.readyState().workflows[0].versions[0].stages.flatMap((st) => st.phases.map((p) => p.key));
  for (const { s } of allSteps()) if (s.nav.phase || s.nav.expand) assert.ok(keys.includes(s.nav.phase || s.nav.expand), s.id);
  assert.ok(allSteps().filter(({ s }) => s.wait).every(({ t, s }) => t.guide || s.auto || s.id === 'acompanhar'), 'todo passo que espera uma ação tem "Faça por mim" na demo');
});

test('tours: aceitar, adiar, recusar e a escolha da 0.12.0', async () => {
  assert.equal(T.shouldOffer(undefined), true, 'primeira abertura');
  assert.equal(T.shouldOffer({ offer: 'later' }), true, '"Agora não" volta a perguntar na próxima sessão');
  assert.equal(T.shouldOffer({ offer: 'declined' }), false);
  assert.equal(T.shouldOffer({ status: 'done' }), false, 'formato da 0.12.0');
  assert.equal(T.normalizePrefs({ status: 'done' }).tours.demanda.status, 'done');
  assert.equal(T.shouldOffer({ offer: 'later' }, { hidden: true }), false, 'na mesma sessão, a faixa some');
  const a = makeTour(undefined);
  assert.equal(a.tour.status().offer, true);
  await a.tour.command('later');
  assert.equal(a.prefs().offer, 'later');
  assert.equal(a.tour.status().offer, false);
  const b = makeTour(undefined);
  await b.tour.command('decline');
  assert.equal(b.prefs().offer, 'declined');
  const cat = b.tour.status().catalog;
  assert.deepEqual(cat.tours.map((t) => t.id), ['cadastro', 'inicio', 'demanda', 'c-workflow', 'c-item', 'c-montar', 'c-comportamento', 'c-artefatos', 'c-squad']);
  assert.equal(cat.tours[2].chapters.length, 9);
  assert.equal(cat.tours.filter((t) => t.group === 'config').length, 6, 'os seis tours de configuração (0.14.0)');
  assert.equal(cat.soon.length, 0, 'nada mais "em breve"');
});

test('tours: cadastro no modo guia segue o que a pessoa salva nas telas reais', async () => {
  let real = buildFixture();
  const { tour, log, prefs } = makeTour(undefined, () => real);
  const save = (a, p) => { real = dispatch(real, a, p, makeCtx()).state; tour.onRealState(); };
  await tour.command('start', 'auto');
  assert.equal(tour.run.tour.id, 'cadastro');
  assert.equal(tour.demo, false, 'sem demo: as telas são as reais');
  assert.equal(tour.status().step.mode, 'guia');
  while (tour.step().id !== 'salvar1') await tour.command('next');
  assert.equal(log.nav.find((n) => n.params && n.params.obStep === 1).screen, 'onboarding');
  await tour.command('next');
  assert.equal(tour.step().id, 'salvar1', 'sem salvar, não segue');
  await tour.command('doit');
  assert.equal(real.workspace.setupStep, 1, '"Faça por mim" não mexe nos dados reais');
  save('setup.fillExample', {});
  assert.ok(await until(() => tour.step().id === 'membros'));
  assert.equal(log.nav[log.nav.length - 1].params.obStep, 2);
  await tour.command('back');
  assert.equal(tour.step().id, 'salvar1');
  await sleep(20);
  assert.equal(tour.step().id, 'salvar1', 'voltar até um passo cumprido não pula para frente');
  assert.equal(tour.status().step.met, true);
  while (tour.step().id !== 'concluir') await tour.command('next');
  save('setup.complete', {});
  assert.ok(await until(() => tour.step().id === 'liberado'));
  assert.equal(tour.status().step.nextTour.id, 'inicio');
  await tour.command('nextTour');
  assert.equal(tour.run.tour.id, 'inicio');
  assert.equal(tour.demo, true, 'a tela inicial usa a demo');
  assert.equal(prefs().tours.cadastro.status, 'done');
  assert.deepEqual(log.exits[0], { demo: false, switching: true });
  await tour.command('exit');
});

test('tours: a demanda do início ao fim, com conversa, trava, devolução, falha, PR, pular e migração', async () => {
  const { tour, log, prefs } = makeTour(undefined);
  await tour.command('start', 'demanda');
  assert.equal(at(tour), 'criar/nova');
  assert.equal(D.demoDemand(tour.engine.state), null, 'começa sem demanda');
  await tour.command('next');
  assert.deepEqual(log.nav[log.nav.length - 1].params.newDemand, { title: D.DEMO_TITLE, workflowId: D.DEMO_WF }, 'formulário já preenchido');
  const doUntil = async (target) => {
    for (let i = 0; i < 80 && at(tour) !== target; i += 1) {
      const s = tour.step();
      if (s.wait && !T.reached(s, tour.engine.state)) {
        if (s.auto) await tour.doIt();
        assert.ok(await until(() => tour.step() !== s), `${at(tour)}: não seguiu`);
      } else await tour.command('next');
    }
    assert.equal(at(tour), target);
  };
  await doUntil('conversa/questionario');
  assert.equal(D.demoDemand(tour.engine.state).key, D.DEMO_KEY);
  await doUntil('executar/acompanhar');
  assert.ok(log.nav[log.nav.length - 2].params.expandKey, 'abre o detalhamento para acompanhar');
  await doUntil('trava/trava');
  await sleep(20);
  assert.equal(tour.engine.state.locks[0].memberName, D.ANA.name, 'Ana abriu a trava');
  assert.equal((await act(tour, 'phase.approve', D.phaseIds(tour.engine.state, 'solution-design'))).ok, false, 'trava de outra pessoa bloqueia aprovar');
  await doUntil('trava/aprovar');
  await sleep(20);
  assert.equal(tour.engine.state.locks.length, 0);
  assert.equal(D.phase(tour.engine.state, 'solution-design').artifacts.length, 2, 'Ana publicou a v2');
  await doUntil('devolver/reaberto');
  assert.equal(D.phase(tour.engine.state, 'solution-design').status, 'ready');
  await doUntil('falha/falhou');
  const impl = () => D.phase(tour.engine.state, 'implementacao');
  assert.equal(impl().status, 'failed');
  assert.deepEqual(impl().run.steps.map((x) => x.status), ['done', 'done', 'done', 'failed', 'skipped']);
  assert.match(impl().artifacts[0].provenance.failure.commands[0].tail, /BUILD FAILURE/);
  await doUntil('falha/pr');
  assert.ok(await until(() => impl().pr && impl().pr.status === 'open'), 'PR simulado');
  assert.equal(impl().pr.number, 42);
  await doUntil('fim/versao');
  await sleep(20);
  assert.equal(D.phase(tour.engine.state, 'security-review').status, 'skipped');
  assert.equal(tour.engine.state.workflows.find((w) => w.id === D.DEMO_WF).versions.length, 2, 'v2 publicada para mostrar a migração');
  await doUntil('fim/pronto');
  assert.equal(tour.status().step.last, true);
  await tour.command('finish');
  assert.equal(tour.active, false);
  assert.equal(prefs().tours.demanda.status, 'done');
});

test('tours: cada capítulo abre sozinho, com o ponto de partida certo', async () => {
  const { tour, prefs } = makeTour(undefined);
  const expect = {
    criar: (s) => !D.demoDemand(s), conversa: (s) => D.phase(s, 'discovery').status === 'ready',
    executar: (s) => D.phase(s, 'discovery').conversation.status === 'complete', revisar: (s) => D.phase(s, 'discovery').status === 'review',
    trava: (s) => D.phase(s, 'solution-design').status === 'ready', devolver: (s) => D.phase(s, 'solution-design').status === 'approved',
    falha: (s) => D.phase(s, 'implementacao').status === 'ready', abas: (s) => D.phase(s, 'implementacao').pr.status === 'open',
    fim: (s) => D.phase(s, 'quality').status === 'ready',
  };
  for (const c of T.byId('demanda').chapters) {
    await tour.command('start', 'demanda', c.id);
    assert.equal(tour.run.tour.chapters[tour.run.ci].id, c.id);
    assert.ok(expect[c.id](tour.engine.state), `ponto de partida de ${c.id}`);
  }
  await tour.command('exit');
  assert.deepEqual(prefs().tours.demanda, Object.assign({ status: 'left', chapter: 'fim' }, { at: prefs().tours.demanda.at }), 'Ajuda oferece continuar de onde parou');
});

test('tours: o modo demo não grava nada fora da memória', async () => {
  let realSaves = 0;
  const real = new Engine({ load: () => undefined, save: async () => { realSaves += 1; }, repo: null, onState: () => {}, onProgress: () => {} });
  await real.init();
  const before = JSON.stringify(real.state);
  realSaves = 0;
  const { tour, prefs } = makeTour(undefined, () => real.state);
  await tour.command('start', 'inicio');
  assert.equal(tour.engine.repo, null, 'a demo não tem repositório');
  for (const a of ['repo.sync', 'repo.connect', 'reset']) {
    const r = await act(tour, a, {});
    assert.equal(r.ok, false, a);
    assert.match(r.error.message, /modo demo/);
  }
  const ids = D.phaseIds(tour.engine.state, 'discovery', D.DEMO_KEY2);
  await act(tour, 'discovery.answers', Object.assign({}, ids, { answers: [{ question: 'P?', answer: 'R' }] }));
  await sleep(50);
  await tour.command('exit');
  assert.equal(prefs().offer, 'left');
  assert.equal(JSON.stringify(real.state), before, 'o estado real fica como estava');
  assert.equal(realSaves, 0);
  assert.ok(!JSON.stringify(buildFixture()).includes(D.DEMO_KEY), 'nada da demo vaza para os dados de exemplo');
  real.dispose();
});

// ---------------------------------------------------------------- 0.14.0: configuração
const wfDemo = (s) => s.workflows.find((w) => w.id === D.DEMO_WF);
/** Anda pelo tour inteiro: nos passos de ação usa `doStep` (a pessoa) ou o "Faça por mim". Confere a tela de cada passo. */
async function walk(tour, log, doStep) {
  for (let i = 0; i < 40 && tour.active; i += 1) {
    const s = tour.step();
    const nav = log.nav[log.nav.length - 1];
    assert.equal(nav.screen, s.nav.screen, `${at(tour)}: abriu ${nav.screen} em vez de ${s.nav.screen}`);
    if (s.nav.screen === 'editor') assert.ok(nav.params.wfId, `${at(tour)}: editor sem workflow`);
    if (s.wait && !T.reached(s, tour.engine.state)) {
      if (doStep && doStep[s.id]) await doStep[s.id](tour, nav.params); else await tour.doIt();
      assert.ok(await until(() => tour.step() !== s || !tour.active), `${at(tour)}: não seguiu`);
    } else if (tour.status().step.last) await tour.command('finish');
    else await tour.command('next');
  }
  assert.equal(tour.active, false);
}

test('tours de configuração: os seis, do começo ao fim, com "Faça por mim"', async () => {
  const { tour, log, prefs } = makeTour(undefined);
  const after = {};
  for (const id of ['c-workflow', 'c-item', 'c-montar', 'c-comportamento', 'c-artefatos', 'c-squad']) {
    await tour.command('start', id);
    const me = tour.engine.state.workspace.members.find((m) => m.id === tour.engine.state.workspace.currentMemberId);
    assert.equal(me.roleId, 'role-tl', `${id}: você é TL, para poder publicar`);
    const eng = tour.engine;
    await walk(tour, log);
    after[id] = eng.state;
    assert.equal(prefs().tours[id].status, 'done');
  }
  const w = D.tourWorkflow(after['c-workflow']);
  assert.equal(w.name, D.NEW_WF);
  assert.equal(w.versions.length, 1, 'workflow novo publicado');
  assert.ok(D.item(after['c-item'], 'agent', D.PIX_AGENT.key) && D.item(after['c-item'], 'skill', D.PIX_SKILL.key), 'agente e skill no catálogo');
  const v2 = wfDemo(after['c-montar']).versions[1];
  const nova = v2.stages.find((st) => st.name === D.TOUR_STAGE).phases[2];
  assert.equal(nova.agent.id, D.item(after['c-montar'], 'agent', D.PIX_AGENT.key).id, 'o agente entrou na fase');
  assert.deepEqual(nova.skills.map((k) => k.id), [D.item(after['c-montar'], 'skill', D.PIX_SKILL.key).id], 'a skill entrou na fase');
  assert.ok(nova.executorRoleId && nova.approverRoleId);
  assert.equal(D.draftPhase(after['c-comportamento'], D.DEMO_WF, 'implementacao').phase.onFail, 'seguir');
  assert.ok(D.item(after['c-artefatos'], 'artifactType', D.TYPE_PIX.key), 'tipo de artefato criado');
  assert.equal(D.draftPhase(after['c-artefatos'], D.DEMO_WF, 'implementacao').phase.inputs.length, 1, 'entrada extra');
  assert.equal(after['c-squad'].workspace.members.length, 3);
  assert.ok(after['c-squad'].workspace.roles.some((r) => r.key === 'UX'));
});

test('tours de configuração: pelas telas, como a pessoa faria', async () => {
  const { tour, log } = makeTour(undefined);
  // o editor do painel manda o rascunho inteiro em draft.update
  const editDraft = (t, fn) => { const stages = JSON.parse(JSON.stringify(wfDemo(t.engine.state).draft.stages)); fn(stages); return act(t, 'draft.update', { workflowId: D.DEMO_WF, stages }); };
  await tour.command('start', 'c-montar');
  const eng = tour.engine;
  const val = () => eng.state.workflows.find((x) => x.id === D.DEMO_WF);
  await walk(tour, log, {
    fase: (t) => editDraft(t, (st) => st.find((x) => x.name === D.TOUR_STAGE).phases.push({ id: 'ph-x', key: 'fase-6', name: 'Fase 6', executorRoleId: '', approverRoleId: '', agent: { id: '', version: '' }, skills: [], inputs: [], artifact: { fileName: 'fase-6.md', title: 'Fase 6', template: '' }, approval: { required: true, minApprovals: 1 }, optional: false, guidance: '', conversation: { enabled: false, questions: [] } })),
    aplicar: (t, params) => {
      assert.equal(params.picker, undefined, 'o passo herdado não fecha o seletor');
      const a = D.item(t.engine.state, 'agent', D.PIX_AGENT.key);
      return editDraft(t, (st) => { const p = st.find((x) => x.name === D.TOUR_STAGE).phases[2]; p.agent = { id: a.id, version: a.version }; });
    },
    papeis: (t) => editDraft(t, (st) => { const p = st.find((x) => x.name === D.TOUR_STAGE).phases[2]; p.executorRoleId = 'role-qa'; p.approverRoleId = 'role-tl'; }),
    publicar: (t) => act(t, 'draft.publish', { workflowId: D.DEMO_WF, changelog: 'Fase nova.', publisherId: t.engine.state.workspace.currentMemberId, acknowledgeWarnings: true }),
  });
  assert.equal(val().versions.length, 2, 'publicou com a fase criada na tela (Fase 6)');
  // o seletor abre na fase nova, sem agente escolhido
  const opened = log.nav.find((n) => n.params && n.params.picker);
  assert.ok(opened && opened.params.picker.agentId === null && opened.params.sel.phaseId === opened.params.picker.phaseId);

  await tour.command('start', 'c-squad');
  const eng2 = tour.engine;
  await walk(tour, log, {
    membro: (t) => act(t, 'member.save', { name: 'Bia (demo)', roleId: 'role-qa', git: 'bia-demo', email: 'bia@demo.invalid' }),
    papeis: (t) => act(t, 'role.save', { key: 'UX', name: 'UX Design' }),
  });
  assert.equal(eng2.state.workspace.members.find((m) => m.git === 'bia-demo').roleId, 'role-qa', 'membro salvo pela tela');
  assert.equal(log.nav.filter((n) => n.screen === 'settings' && n.params.set).length, 1, 'só a chegada limpa o formulário de Configurações');
});

test('tours 0.14.1: "Mostrar o painel" reabre a tela do passo; o passo Equipe põe o balão acima', async () => {
  const { tour, log } = makeTour(undefined);
  await tour.command('start', 'c-squad');
  const n = log.nav.length;
  await tour.command('show');
  assert.equal(log.nav.length, n + 1);
  assert.deepEqual(log.nav[n], log.nav[n - 1], 'mesma tela e mesmos parâmetros do passo');
  await tour.command('exit');
  await tour.command('show');
  assert.equal(log.nav.length, n + 1, 'sem tour, não navega');
  const membros = T.byId('cadastro').chapters[0].steps.find((s) => s.id === 'membros');
  assert.equal(T.stepView(T.byId('cadastro'), 0, T.byId('cadastro').chapters[0].steps.indexOf(membros)).place, 'above');
});
