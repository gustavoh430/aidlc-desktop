'use strict';
// 0.8.0: fase "por-aplicacao: sim". Roda o pipeline uma vez por repositório listado em "Aplicações impactadas",
// em paralelo (com limite), cada um na própria pasta (aberta no VS Code ou clonada pela extensão), e junta tudo
// num artefato só, com uma parte por aplicação. Sem vscode: a resolução das pastas e os ganchos vêm de fora.
const pipeline = require('./pipeline');
const appsMod = require('./core/apps');
const lc = require('./core/lifecycle');

/** Executa fn(item, i) com no máximo n ao mesmo tempo; devolve os resultados como Promise.allSettled. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = { status: 'fulfilled', value: await fn(items[i], i) }; } catch (e) { out[i] = { status: 'rejected', reason: e }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  return out;
}

/**
 * @param llm      { pickModel, stream }
 * @param o        { apps:[{repo, note}], concurrency, isCanceled(), onStep(i, status, pct),
 *                   resolve(app) → Promise<{root, source:'aberta'|'clone'}>,
 *                   hooksFor(app, root) → ganchos do pipeline para esta aplicação (code, applyLocal, pause…),
 *                   onApp({repo, status:'resolving'|'running'|'done'|'failed', root, source, error}) }
 */
async function runPerApp(llm, state, demandId, phaseId, o) {
  const x = lc.phaseOf(state, demandId, phaseId);
  const apps = o.apps;
  const nSteps = pipeline.buildSteps(state, x, {}).steps.length;
  const prog = Array.from({ length: nSteps }, () => apps.map(() => ({ status: 'queued', pct: 0 })));
  const report = (i) => {
    if (i < 0 || i >= nSteps || !o.onStep) return;
    const row = prog[i];
    const status = row.every((c) => c.status === 'done') ? 'done' : row.some((c) => c.status === 'running' || c.status === 'done') ? 'running' : 'queued';
    o.onStep(i, status, Math.round(row.reduce((a, c) => a + (c.status === 'done' ? 100 : c.pct), 0) / row.length));
  };
  const names = apps.map((a) => a.repo);
  const settled = await pool(apps, o.concurrency || 3, async (app, k) => {
    if (o.isCanceled && o.isCanceled()) throw new Error('cancelada');
    if (o.onApp) o.onApp({ repo: app.repo, status: 'resolving' });
    const where = await o.resolve(app);
    if (o.onApp) o.onApp({ repo: app.repo, status: 'running', root: where.root, source: where.source });
    const h = o.hooksFor(app, where.root);
    const hooks = Object.assign({}, h, {
      app: { repo: app.repo, note: app.note, others: names.filter((r) => r !== app.repo) },
      isCanceled: o.isCanceled || (() => false),
      onStep: (i, status, pct) => { if (prog[i]) { prog[i][k] = { status, pct: pct || 0 }; report(i); } if (h.onStep) h.onStep(i, status, pct); },
    });
    try {
      const r = await pipeline.runPhase(llm, state, demandId, phaseId, hooks);
      if (o.onApp) o.onApp({ repo: app.repo, status: 'done', root: where.root, source: where.source });
      return Object.assign(r, { repo: app.repo, source: where.source });
    } catch (e) {
      if (o.onApp) o.onApp({ repo: app.repo, status: 'failed', error: e.message });
      throw e;
    }
  });
  if (o.isCanceled && o.isCanceled()) throw new Error('cancelada');
  const ok = settled.map((s, i) => (s.status === 'fulfilled' ? s.value : null));
  const failed = settled.map((s, i) => (s.status === 'rejected' ? { repo: apps[i].repo, error: s.reason && s.reason.message ? s.reason.message : String(s.reason) } : null)).filter(Boolean);
  if (!ok.some(Boolean)) throw new Error(failed.map((f) => `${f.repo}: ${f.error}`).join(' · '));
  return combine(x, apps, ok, failed);
}

/** Junta os resultados das aplicações num resultado de fase. As que falharam entram com o motivo (validação não ok). */
function combine(x, apps, results, failed) {
  const parts = apps.map((a, i) => {
    const r = results[i];
    if (r) return { repo: a.repo, content: r.content };
    const f = failed.find((y) => y.repo === a.repo);
    return { repo: a.repo, content: `## Falha na execução\n\nA execução desta aplicação falhou: ${f ? f.error : 'motivo desconhecido'}. Rejeite com uma nota ou rode a fase de novo.\n` };
  });
  const ok = results.filter(Boolean);
  const slug = (repo) => appsMod.slugOfRepo(repo) || repo;
  const vals = ok.map((r) => r.validation).filter(Boolean);
  const codes = ok.map((r) => (r.validation && r.validation.code ? { repo: r.repo, code: r.validation.code } : null)).filter(Boolean);
  const content = appsMod.joinParts(x.def.artifact.title, x.demand.key, parts);
  const validation = vals.length || failed.length ? Object.assign(
    { typeKey: vals[0] && vals[0].typeKey, typeName: vals[0] && vals[0].typeName, checked: vals.reduce((a, v) => a + (v.checked || 0), 0),
      missing: ok.flatMap((r) => (r.validation ? r.validation.missing.map((m) => `${slug(r.repo)}: ${m}`) : [])).concat(failed.map((f) => `${slug(f.repo)}: execução falhou`)) },
    { ok: !failed.length && vals.every((v) => v.ok) },
    codes.length ? { code: {
      files: codes.reduce((a, c) => a + (c.code.files || 0), 0),
      summary: appsMod.summaryAll(appsMod.filesByApp(content).filter((g) => results.some((r) => r && r.repo === g.repo))),
      problems: codes.flatMap((c) => (c.code.problems || []).map((p) => `${slug(c.repo)}: ${p}`)).slice(0, 20),
    } } : {}) : null;
  // 0.11.0: qualquer aplicação com falha (sinal ou erro da execução) faz a fase falhar.
  const sigs = ok.flatMap((r) => (r.signals || []).map((g) => Object.assign({}, g, { repo: slug(r.repo) })));
  const fails = ok.filter((r) => r.failure).map((r) => Object.assign({}, r.failure, { repo: slug(r.repo) }))
    .concat(failed.map((f) => ({ level: 'falha', cause: 'execucao', reason: f.error, step: '', kind: 'execucao', itemKey: '', failBack: null, repo: slug(f.repo), commands: [], excerpt: '' })));
  const failure = fails.length ? Object.assign({}, fails[0], {
    reason: fails.map((f) => `${f.repo}: ${f.reason}`).join(' · ').slice(0, 400),
    // volta para outra fase só se todas as falhas pedem a mesma volta por causa do código
    failBack: fails.every((f) => f.cause === 'codigo' && f.failBack && f.failBack === fails[0].failBack) ? fails[0].failBack : null,
    cause: (fails.find((f) => f.cause !== 'codigo') || fails[0]).cause,
    all: fails,
  }) : null;
  return {
    content,
    signals: sigs,
    failure,
    model: (ok[0] || {}).model,
    steps: ok.flatMap((r) => r.steps.map((s) => Object.assign({}, s, { name: `${slug(r.repo)} · ${s.name}` }))),
    reads: ok.reduce((a, r) => a + (r.reads || 0), 0),
    commands: ok.flatMap((r) => (r.commands || []).map((c) => Object.assign({}, c, { command: `[${slug(r.repo)}] ${c.command}` }))),
    pauses: ok.flatMap((r) => (r.pauses || []).map((p) => Object.assign({}, p, { step: `${slug(r.repo)} · ${p.step}` }))),
    workspace: null,
    produces: (ok[0] || {}).produces,
    apps: apps.map((a, i) => {
      const r = results[i];
      const f = failed.find((y) => y.repo === a.repo);
      return {
        repo: a.repo, note: a.note || '', source: r ? r.source : '', failed: f ? f.error : '',
        workspace: r && r.workspace ? r.workspace : null,
        validation: r && r.validation ? { ok: r.validation.ok, missing: r.validation.missing, code: r.validation.code || null } : null,
        reads: r ? r.reads : 0,
      };
    }),
    validation,
  };
}

module.exports = { runPerApp, combine, pool };
