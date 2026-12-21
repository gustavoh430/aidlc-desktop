'use strict';
// Serviço de integração: o que o servidor MCP e o comando `aidlc` pedem ao app (status, próximo passo, ler e entregar).
// Sem Electron: o host injeta as portas. Cada método devolve { ok: true, ... } ou { ok: false, code, message }; nunca lança.
const { STATUS_PT } = require('../engine');
const lc = require('../core/lifecycle');
const caps = require('../core/capabilities');
const { flatten } = require('../core/workflow');
const { turnsFor } = require('../core/turns');
const { check } = require('../core/permissions');

const HOW = 'Gere o artefato em Markdown com as seções acima e chame aidlc_entregar_passo com demanda, fase e conteudo.';
const fail = (code, message) => ({ ok: false, code, message });
const plain = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function createIntegrationService({ engine, act, dispatch, makeCtx, confirmDelivery, isDemo, focus, log, timeoutMs = 120000 }) {
  let pending = false;
  const say = (t) => { try { if (log) log(String(t)); } catch (e) { /* log nunca derruba o pedido */ } };

  const stateOf = () => {
    const s = engine.state;
    return s && s.workspace && s.workspace.setupCompletedAt ? s : null;
  };
  const demandOf = (s, x) => {
    const t = String(x == null ? '' : x).trim().toLowerCase();
    return (s.demands || []).find((d) => d.id.toLowerCase() === t || String(d.key).toLowerCase() === t) || null;
  };
  /** Resolve a demanda (e a fase, se vier). Devolve { s, demand, x } ou { error }. */
  function resolve(p, needPhase) {
    const s = stateOf();
    if (!s) return { error: fail('SETUP_REQUIRED', 'Cadastre a squad no app antes.') };
    const out = { s };
    if (p && p.demanda != null && p.demanda !== '') {
      out.demand = demandOf(s, p.demanda);
      if (!out.demand) return { error: fail('NOT_FOUND', `Demanda ${p.demanda} não encontrada.`) };
    } else if (needPhase) return { error: fail('NOT_FOUND', `Demanda ${p && p.demanda} não encontrada.`) };
    if (needPhase) {
      const want = plain(p.fase);
      const flat = flatten(lc.context(s, out.demand).version.stages);
      const f = flat.find((y) => plain(y.def.key) === want) || flat.find((y) => plain(y.def.name) === want);
      if (!f) return { error: fail('NOT_FOUND', `Fase ${p.fase} não encontrada em ${out.demand.key}.`) };
      out.x = lc.phaseOf(s, out.demand.id, f.def.id);
    }
    return out;
  }
  const guard = (fn) => async (p) => {
    try { return await fn(p || {}); } catch (e) { say(`integração: ${e && e.message}`); return fail((e && e.code) || 'INTERNAL', (e && e.message) || 'Erro inesperado.'); }
  };

  async function status(p) {
    const r = resolve(p);
    if (r.error) return r.error;
    const turns = turnsFor(r.s);
    const demands = (r.demand ? [r.demand] : r.s.demands || []).map((d) => {
      const c = lc.context(r.s, d);
      return {
        key: d.key, title: d.title, workflow: { name: c.wf.name, version: c.version.number }, progress: lc.demandProgress(d),
        phases: c.flat.map((f) => {
          const inst = d.phases.find((i) => i.phaseId === f.def.id);
          const t = turns.find((y) => y.demandId === d.id && y.phaseId === f.def.id);
          return {
            key: f.def.key, name: f.def.name, artifactVersion: inst?.artifacts?.at(-1)?.version || null, status: inst ? inst.status : 'locked', statusLabel: STATUS_PT[inst ? inst.status : 'locked'] || (inst && inst.status),
            turn: t ? { kind: t.kind, mine: t.mine, open: t.open, roleKey: t.roleKey, people: t.people } : null,
          };
        }),
      };
    });
    return { ok: true, squad: r.s.workspace.name, demands };
  }

  /** turnsFor não dá vez a fase "falhou" (como a tela), mas o executor pode entregar nela: entra aqui na ordem da fase. */
  function withFailed(s, turns) {
    const out = [];
    const roles = s.workspace.roles || [];
    for (const d of s.demands || []) {
      if (d.status === 'done' || d.status === 'canceled' || d.status === 'cancelled') continue;
      const c = lc.context(s, d);
      for (const f of c.flat) {
        const inst = d.phases.find((i) => i.phaseId === f.def.id);
        const t = turns.find((y) => y.demandId === d.id && y.phaseId === f.def.id);
        if (t) { out.push(t); continue; }
        if (!inst || inst.status !== 'failed') continue;
        const k = check(s, f.def, 'execute');
        if (!k.ok) continue;
        const role = roles.find((q) => q.id === f.def.executorRoleId);
        out.push({
          demandId: d.id, demandKey: d.key, demandTitle: d.title, phaseId: f.def.id, phaseKey: f.def.key, phaseName: f.def.name,
          kind: 'execute', mine: !k.unstaffed, open: !!k.unstaffed, roleKey: role ? role.key : '?',
          people: (s.workspace.members || []).filter((m) => m.roleId === f.def.executorRoleId).map((m) => String(m.name).split(' ')[0]),
        });
      }
    }
    return out;
  }

  async function nextStep(p) {
    const r = resolve(p);
    if (r.error) return r.error;
    let turns = withFailed(r.s, turnsFor(r.s));
    if (r.demand) turns = turns.filter((t) => t.demandId === r.demand.id);
    turns = turns.filter((t) => t.mine).concat(turns.filter((t) => !t.mine));
    const items = turns.map((t) => {
      const item = { demandKey: t.demandKey, phaseKey: t.phaseKey, phaseName: t.phaseName, kind: t.kind, mine: t.mine, roleKey: t.roleKey, people: t.people };
      const x = lc.phaseOf(r.s, t.demandId, t.phaseId);
      if (x.inst.status === 'running') return Object.assign(item, { running: true, note: 'em execução no app' });
      if (!(t.mine && t.kind === 'execute' && (x.inst.status === 'ready' || x.inst.status === 'failed'))) return item;
      const pc = caps.phaseCaps(r.s, x.def);
      const sections = ((pc.type && pc.type.sections) || []).map((q) => ({ title: q.title, required: !!q.required, guidance: q.guidance || '' }));
      const inputs = caps.consumedArtifacts(r.s, x, pc).found.map((f) => ({ phaseName: f.def.name, fileName: f.artifact.fileName, version: f.artifact.version }));
      return Object.assign(item, {
        artifact: { fileName: x.def.artifact.fileName, sections },
        guidance: (pc.type && pc.type.description) || x.def.description || '',
        inputs, how: HOW,
      });
    });
    return { ok: true, items };
  }

  async function readArtifact(p) {
    const r = resolve(p, true);
    if (r.error) return r.error;
    const list = r.x.inst.artifacts || [];
    let a;
    if (p.versao != null && p.versao !== '') {
      a = list.find((y) => y.version === Number(p.versao));
      if (!a && list.length) return fail('NOT_FOUND', `A versão ${p.versao} de ${p.fase} não existe.`);
    } else a = list.filter((y) => y.state === 'approved').pop() || list[list.length - 1];
    if (!a) return fail('NOT_FOUND', `A fase ${p.fase} ainda não tem artefato.`);
    return { ok: true, fileName: a.fileName, version: a.version, state: a.state, content: a.content };
  }

  function detailOf(content, writesCode) {
    const lines = content.split('\n');
    const heads = lines.filter((l) => /^##\s/.test(l));
    const parts = [];
    if (heads.length) parts.push(`Seções:\n${heads.join('\n')}`);
    parts.push(`Início do conteúdo:\n${lines.slice(0, 10).join('\n')}`);
    if (writesCode) parts.push('Esta fase gera código; o PR só abre quando a fase for aprovada.');
    return parts.join('\n\n');
  }

  /** Pergunta à pessoa; recusa, erro ou prazo esgotado valem como "não" (mesmo que o diálogo ignore o sinal). */
  async function ask(args) {
    const signal = AbortSignal.timeout(timeoutMs);
    const expired = new Promise((res) => signal.addEventListener('abort', () => res(false), { once: true }));
    const answer = Promise.resolve().then(() => confirmDelivery(Object.assign({}, args, { signal }))).catch(() => false);
    return !!(await Promise.race([answer, expired]));
  }

  async function deliver(p) {
    if (isDemo()) return fail('DEMO', 'No modo demonstração não dá para entregar artefatos.');
    if (pending) return fail('BUSY', 'Já há uma entrega esperando confirmação.');
    const r = resolve(p, true);
    if (r.error) return r.error;
    const content = typeof p.conteudo === 'string' ? p.conteudo : '';
    const source = lc.cleanSource(p.cliente);
    const payload = { demandId: r.demand.id, phaseId: r.x.def.id, content, source };
    try { dispatch(engine.state, 'phase.deliver', payload, makeCtx()); } catch (e) { return fail(e.code || 'INTERNAL', e.message); }
    pending = true;
    try {
      const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1).replace('.', ',');
      const ok = await ask({
        message: `Um agente que se identifica como "${source}" quer entregar o artefato de ${r.x.def.name} da ${r.demand.key} (${kb} KB). Gravar e mandar para revisão?`,
        detail: detailOf(content, caps.phaseCaps(r.s, r.x.def).writesCode),
      });
      if (!ok) return fail('DECLINED', 'A pessoa não aceitou a entrega.');
      const res = await act('phase.deliver', payload);
      if (!res.ok) return fail(res.error.code, res.error.message);
      say(`entrega externa gravada: ${r.demand.key} · ${r.x.def.name} v${res.result.version}`);
      return { ok: true, version: res.result.version, demanda: r.demand.key, fase: r.x.def.key };
    } finally { pending = false; }
  }

  async function open(p) {
    const r = resolve(p);
    if (r.error) return r.error;
    focus(r.demand ? r.demand.id : null);
    return { ok: true };
  }

  return { status: guard(status), nextStep: guard(nextStep), readArtifact: guard(readArtifact), deliver: guard(deliver), open: guard(open) };
}

module.exports = { createIntegrationService };
