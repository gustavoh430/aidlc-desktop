'use strict';
// 0.12.0–0.13.0: controlador dos tours. Dois modos:
// - guia: o tour do cadastro roda nas telas reais enquanto a squad não foi cadastrada (a pessoa cadastra de verdade);
// - demo: um segundo Engine só em memória, que começa no cenário do tour ou do capítulo e é descartado ao sair.
// Não depende de vscode: a extensão e o servidor de prévia injetam como guardar a escolha da pessoa, como falar com
// as webviews, como abrir cada tela e como ler o estado real.
const { Engine } = require('./engine');
const demo = require('./core/demo');
const T = require('./core/tour');

/** Ações que não fazem sentido na demo (Git, restauração). */
const BLOCKED = /^(repo\.|reset$)/;
const AUTO_NEXT_MS = 700;

class Tour {
  /**
   * @param {object} o
   * @param {{get: () => any, set: (v) => any}} o.prefs  escolha da pessoa (globalState no VS Code)
   * @param {(msg) => void} o.post  mensagem para as duas webviews
   * @param {(view, screen, params) => void} o.navigate  abre a sidebar ou o painel numa tela
   * @param {(view, revision, requestId?, result?) => void} o.onDemoState  estado da demo para as webviews
   * @param {({demo}) => void} o.onExit  volta ao estado real
   * @param {() => object|null} [o.realState]  estado real (modo guia)
   * @param {number} [o.stepMs]  duração de cada skill na demo (testes usam 0)
   * @param {number} [o.autoNextMs]  pausa antes de seguir quando a pessoa cumpre o passo
   */
  constructor(o) {
    this.o = o;
    this.run = null;   // { tour, ci, si, engine, back }
    this.session = { hidden: false, active: false };
    this.timer = null;
  }

  get active() { return !!this.run; }
  get demo() { return !!(this.run && this.run.engine); }
  get engine() { return this.run ? this.run.engine : null; }
  prefs() { return T.normalizePrefs(this.o.prefs.get()); }
  async savePrefs(patch) {
    const p = this.prefs();
    const next = { offer: patch.offer || p.offer, tours: Object.assign({}, p.tours, patch.tours || {}), version: T.TOUR_VERSION };
    return this.o.prefs.set(next);
  }
  state() { return this.demo ? this.run.engine.state : (this.o.realState ? this.o.realState() : null); }
  step() { const r = this.run; return r ? r.tour.chapters[r.ci].steps[r.si] : null; }

  /** Estado dos tours para as webviews: oferta (faixa), passo atual e o catálogo da Ajuda. */
  status() {
    const r = this.run;
    let step = null;
    if (r) step = T.stepView(r.tour, r.ci, r.si, { mode: this.demo ? 'demo' : 'guia', met: T.reached(this.step(), this.state()) });
    return { type: 'tour', offer: T.shouldOffer(this.o.prefs.get(), this.session), active: this.active, step, catalog: T.catalog(this.o.prefs.get()) };
  }
  broadcast() { this.o.post(this.status()); }

  /** Começa um tour (ou um capítulo). 'auto' = o cadastro se a squad está pendente, senão a tela inicial. */
  async start(tourId, chapterId) {
    const real = this.o.realState ? this.o.realState() : null;
    const pending = !!(real && !real.workspace.setupCompletedAt);
    const tour = T.byId(!tourId || tourId === 'auto' ? (pending ? 'cadastro' : 'inicio') : tourId);
    if (!tour) return;
    if (this.active) await this.exit(false, { switching: true });
    const ci = T.chapterIndex(tour, chapterId);
    const guide = !!(tour.guide && pending && ci === 0);
    this.run = { tour, ci, si: 0, engine: null, back: false };
    this.session.active = true;
    if (!guide) {
      const initial = T.scenarioFor(tour, ci);
      const engine = new Engine({
        load: () => initial,
        save: async () => {},
        repo: null,
        requireRepo: false,
        onState: (view, revision, requestId, result) => {
          if (!this.run || this.run.engine !== engine) return;
          view.demo = true;
          this.o.onDemoState(view, revision, requestId, result);
          this.broadcast();
          this.check();
        },
        onProgress: (m) => { if (this.run && this.run.engine === engine) this.o.post(m); },
        pipeline: (s, d, p, hooks) => demo.demoPipeline(s, d, p, hooks, { stepMs: this.o.stepMs }),
        realRuns: () => true,
        onEffect: (ef) => this.onEffect(engine, ef),
      });
      this.run.engine = engine;
      await engine.init();
      const v = engine.view();
      v.demo = true;
      this.o.onDemoState(v, engine.revision);
    }
    const p = this.prefs();
    if (p.offer === 'new' || p.offer === 'later') await this.savePrefs({ offer: 'offered' });
    this.show(true);
  }

  /** PR simulado na demo: o mesmo registro que o push real deixaria. */
  onEffect(engine, ef) {
    if (!ef || ef.type !== 'pr.open' || !this.run || this.run.engine !== engine) return;
    engine.internal((s) => demo.simulatePr(s, { demandId: ef.demandId, phaseId: ef.phaseId }), 'pr.opened');
  }

  /** Abre a tela do passo e avisa as webviews. Indo para frente, aplica o `enter` do passo na demo. */
  show(forward) {
    if (!this.active) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; } // o avanço automático era do passo anterior
    const step = this.step();
    if (forward && step.enter && this.demo) {
      this.run.engine.internal((s) => { step.enter(s); }, 'tour.enter').then(() => this.navigateTo(step));
    } else this.navigateTo(step);
  }

  navigateTo(step) {
    if (!this.active || this.step() !== step) return;
    const nav = T.resolveNav(step, this.state());
    this.o.navigate(step.view, nav.screen, nav.params);
    this.broadcast();
    this.check();
  }

  /** Passo cumprido: segue sozinho (menos quando a pessoa voltou até ele: aí aparece Próximo). */
  check() {
    if (!this.active || this.timer || this.run.back) return;
    const step = this.step();
    if (step && T.reached(step, this.state())) {
      const ms = this.o.autoNextMs !== undefined ? this.o.autoNextMs : AUTO_NEXT_MS;
      this.timer = setTimeout(() => { this.timer = null; if (this.active && this.step() === step) this.next(); }, ms);
    }
  }
  /** Estado real mudou (modo guia). */
  onRealState() { if (this.active && !this.demo) { this.broadcast(); this.check(); } }

  next() {
    const r = this.run;
    if (!r) return undefined;
    r.back = false;
    if (r.si + 1 < r.tour.chapters[r.ci].steps.length) r.si += 1;
    else if (r.ci + 1 < r.tour.chapters.length) { r.ci += 1; r.si = 0; }
    else return this.exit(true);
    this.show(true);
    return undefined;
  }

  back() {
    const r = this.run;
    if (!r) return;
    if (r.si > 0) r.si -= 1;
    else if (r.ci > 0) { r.ci -= 1; r.si = r.tour.chapters[r.ci].steps.length - 1; } else return;
    r.back = true;
    this.show(false);
  }

  /** "Faça por mim" (só na demo): executa a ação do passo. */
  async doIt() {
    const step = this.step();
    if (!this.demo || !step || !step.auto) return;
    const e = this.run.engine;
    const a = step.auto(e.state);
    if (!a || !a.action) return;
    const r = await e.handle({ requestId: 'tour-auto', action: a.action, payload: a.payload || {}, stateRevision: e.revision });
    if (r && !r.ok && r.error) this.o.post(r.error);
  }

  /** Mensagens das webviews: { op, tourId?, chapterId? }. */
  async command(op, tourId, chapterId) {
    if (op === 'start') return this.start(tourId, chapterId);
    if (op === 'later') { this.session.hidden = true; await this.savePrefs({ offer: 'later' }); return this.broadcast(); }
    if (op === 'decline') { this.session.hidden = true; await this.savePrefs({ offer: 'declined' }); return this.broadcast(); }
    if (op === 'next') { const s = this.step(); if (s && s.wait && !T.reached(s, this.state())) return undefined; return this.next(); } // passo que espera uma ação não se pula
    if (op === 'back') return this.back();
    if (op === 'doit') return this.doIt();
    if (op === 'exit') return this.exit(false);
    if (op === 'finish') return this.exit(true);
    if (op === 'nextTour') { const t = this.run && this.run.tour.next; await this.exit(true, { switching: true }); return t ? this.start(t) : undefined; }
    if (op === 'status') return this.broadcast();
    if (op === 'show') { if (this.active) this.navigateTo(this.step()); return undefined; } // 0.14.1: "Mostrar o painel" no aviso da outra tela
    return undefined;
  }

  async exit(done, opts) {
    const r = this.run;
    if (!r) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const wasDemo = !!r.engine;
    if (r.engine) r.engine.dispose();
    this.run = null;
    this.session.active = false;
    this.session.hidden = true;
    const mark = done ? { status: 'done', chapter: null } : { status: 'left', chapter: r.tour.chapters[r.ci].id };
    await this.savePrefs({ offer: done ? 'done' : 'left', tours: { [r.tour.id]: Object.assign(mark, { at: new Date().toISOString() }) } });
    this.o.onExit({ demo: wasDemo, switching: !!(opts && opts.switching) });
    this.broadcast();
  }

  /** Ação de uma webview durante a demo. Devolve o resultado do Engine (ou um erro pronto). */
  handle(msg) {
    if (msg && typeof msg.action === 'string' && BLOCKED.test(msg.action)) {
      return { ok: false, error: { type: 'error', requestId: msg.requestId || '', code: 'VALIDATION', message: 'No modo demo isso fica desligado: nada vai para o repositório. Saia do tour para usar.' } };
    }
    return this.run.engine.handle(msg);
  }

  dispose() { if (this.run && this.run.engine) this.run.engine.dispose(); this.run = null; if (this.timer) clearTimeout(this.timer); }
}

module.exports = { Tour };
