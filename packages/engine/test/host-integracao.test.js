'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/engine');
const { dispatch } = require('../src/core/actions');
const { MARKETPLACE } = require('../src/core/fixture');
const { makeCtx } = require('../src/core/util');
const caps = require('../src/core/capabilities');
const lc = require('../src/core/lifecycle');
const { createAct, createIntegrationService, createTurnWatch } = require('../src/host');
const { turnsFor } = require('../src/core/turns');

const KEY = 'dm-pix-123', SOL = 'ph-solution';

async function setup(o = {}) {
  let stored;
  const e = new Engine({ load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); }, repo: null,
    onState() {}, onProgress() {}, onNotices() {}, onEffect() {} });
  await e.init();
  const ok = async (a, p) => { const r = await e.handle({ requestId: 't', action: a, payload: p || {}, stateRevision: e.revision }); assert.ok(r.ok, `${a}: ${r.error && r.error.message}`); return r.result; };
  if (!o.noSetup) { await ok('setup.fillExample'); await ok('setup.complete'); }
  const dialogs = [];
  const focused = [];
  const h = { confirm: async () => true };
  const svc = createIntegrationService({
    engine: e, act: createAct(e), dispatch, makeCtx: () => makeCtx({ listings: MARKETPLACE }),
    confirmDelivery: (a) => { dialogs.push(a); return h.confirm(a); },
    isDemo: () => !!o.demo, focus: (id) => focused.push(id), log() {}, timeoutMs: o.timeoutMs,
  });
  return { e, ok, svc, dialogs, focused, h };
}
const sectionsOf = (s) => caps.phaseCaps(s, lc.phaseOf(s, KEY, SOL).def).type.sections;
const DOC = (s, skip) => `# Solução\n\n${sectionsOf(s).filter((t) => t.title !== skip).map((t) => `## ${t.title}\n\nTexto suficiente para passar da validação do corpo.\n`).join('\n')}`;
const inst = (e, key, pid) => e.state.demands.find((d) => d.key === key).phases.find((p) => p.phaseId === pid);

test('status: lista as demandas com o status em pt-BR e a vez; com demanda, só ela', async () => {
  const { svc } = await setup();
  const r = await svc.status({});
  assert.equal(r.ok, true);
  assert.equal(typeof r.squad, 'string');
  assert.deepEqual(r.demands.map((d) => d.key).sort(), ['PIX-123', 'PIX-200']);
  const d = r.demands.find((x) => x.key === 'PIX-123');
  assert.equal(d.title, 'Pix por aproximação no app');
  assert.ok(d.workflow && d.progress);
  const sol = d.phases.find((p) => p.key === 'solution-design');
  assert.equal(sol.status, 'ready');
  assert.equal(sol.statusLabel, 'pronta');
  assert.equal(sol.turn.kind, 'execute');
  assert.equal(sol.turn.mine, true);
  assert.equal(d.phases.find((p) => p.key === 'discovery').statusLabel, 'aprovada');
  assert.equal(d.phases.find((p) => p.key === 'discovery').turn, null);
  const one = await svc.status({ demanda: 'pix-200' });
  assert.deepEqual(one.demands.map((x) => x.key), ['PIX-200']);
});

test('nextStep: minhas vezes primeiro; execute traz seções do tipo, entradas aprovadas e o "how"', async () => {
  const { svc, ok, e } = await setup();
  await ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-bruno' }));
  const r = await svc.nextStep({});
  assert.equal(r.ok, true);
  assert.equal(r.items.length, 3);
  assert.ok(r.items.every((i) => i.mine !== false));
  const it = r.items.find((i) => i.demandKey === 'PIX-123');
  assert.equal(it.phaseKey, 'solution-design');
  assert.equal(it.kind, 'execute');
  assert.equal(it.artifact.fileName, e.state.workflows[0].versions[0].stages.flatMap((s) => s.phases).find((p) => p.id === SOL).artifact.fileName);
  assert.ok(it.artifact.sections.some((s) => s.title === 'Visão geral' && s.required === true && typeof s.guidance === 'string'));
  assert.ok(it.inputs.length >= 1);
  assert.deepEqual(Object.keys(it.inputs[0]).sort(), ['fileName', 'phaseName', 'version']);
  assert.equal(it.how, 'Gere o artefato em Markdown com as seções acima e chame aidlc_entregar_passo com demanda, fase e conteudo.');
  const approve = r.items.find((i) => i.kind === 'approve');
  assert.equal(approve.how, undefined);
  // as minhas vêm antes das dos outros
  await ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-ana' }));
  const other = await svc.nextStep({});
  assert.ok(other.items.every((i) => i.mine === false));
  assert.equal(other.items.find((i) => i.kind === 'execute').how, undefined);
  const only = await svc.nextStep({ demanda: 'PIX-123' });
  assert.deepEqual(only.items.map((i) => i.demandKey), ['PIX-123']);
});

test('nextStep: fase que falhou, do executor, aparece com o payload e o how; de outro papel, não', async () => {
  const { svc, e, ok } = await setup();
  inst(e, 'PIX-123', SOL).status = 'failed';
  let it = (await svc.nextStep({ demanda: 'PIX-123' })).items.find((i) => i.phaseKey === 'solution-design');
  assert.equal(it.kind, 'execute'); assert.equal(it.mine, true);
  assert.ok(it.artifact.sections.length); assert.ok(Array.isArray(it.inputs));
  assert.match(it.how, /aidlc_entregar_passo/);
  await ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-ana' }));
  const r = await svc.nextStep({ demanda: 'PIX-123' });
  assert.equal(r.items.some((i) => i.phaseKey === 'solution-design'), false);
});

test('nextStep: fase em execução aparece sem o how', async () => {
  const { svc, e } = await setup();
  inst(e, 'PIX-123', SOL).status = 'running';
  const r = await svc.nextStep({ demanda: 'PIX-123' });
  const it = r.items.find((i) => i.phaseKey === 'solution-design');
  assert.equal(it.running, true);
  assert.match(it.note, /em execução no app/);
  assert.equal(it.how, undefined);
  assert.equal(it.artifact, undefined);
});

test('readArtifact: o aprovado mais recente; sem artefato → NOT_FOUND', async () => {
  const { svc, e } = await setup();
  const r = await svc.readArtifact({ demanda: 'PIX-123', fase: 'discovery' });
  assert.equal(r.ok, true);
  const arts = inst(e, 'PIX-123', 'ph-discovery').artifacts;
  const appr = arts.filter((a) => a.state === 'approved').pop();
  assert.equal(r.version, appr.version);
  assert.equal(r.state, 'approved');
  assert.equal(r.content, appr.content);
  assert.equal(r.fileName, appr.fileName);
  const v1 = await svc.readArtifact({ demanda: 'PIX-123', fase: 'discovery', versao: 1 });
  assert.equal(v1.version, 1);
  const no = await svc.readArtifact({ demanda: 'PIX-123', fase: 'solution-design' });
  assert.deepEqual(no, { ok: false, code: 'NOT_FOUND', message: 'A fase solution-design ainda não tem artefato.' });
});

test('deliver: confirma e grava (fase em revisão); recusar → DECLINED e nada muda', async () => {
  const { svc, e, dialogs, h } = await setup();
  const content = DOC(e.state);
  const r = await svc.deliver({ demanda: 'pix-123', fase: 'Solution Design', conteudo: content, cliente: 'Claude Code' });
  assert.equal(r.ok, true);
  assert.equal(r.version, 1);
  assert.equal(inst(e, 'PIX-123', SOL).status, 'review');
  assert.equal(inst(e, 'PIX-123', SOL).artifacts[0].provenance.external.source, 'Claude Code');
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].message, /^Um agente que se identifica como "Claude Code" quer entregar o artefato de Solution Design da PIX-123 \(\d+(,\d)? KB\)\. Gravar e mandar para revisão\?$/);
  assert.match(dialogs[0].detail, /## Visão geral/);
  assert.ok(dialogs[0].signal instanceof AbortSignal);
  // recusa, em outra fase pronta (PIX-200 Security, TL)
  h.confirm = async () => false;
  const before = JSON.stringify(e.state);
  const sec = lc.phaseOf(e.state, 'dm-pix-200', 'ph-security');
  const d = await svc.deliver({ demanda: 'PIX-200', fase: sec.def.key, conteudo: DOC2(e.state, sec), cliente: 'X' });
  assert.deepEqual(d, { ok: false, code: 'DECLINED', message: 'A pessoa não aceitou a entrega.' });
  assert.equal(JSON.stringify(e.state), before);
});
function DOC2(s, x) {
  const t = caps.phaseCaps(s, x.def).type;
  return `# Doc\n\n${t.sections.map((q) => `## ${q.title}\n\nTexto suficiente para passar da validação do corpo.\n`).join('\n')}`;
}

test('deliver: o nome do cliente no diálogo vem limpo (bidi removido, 60 caracteres)', async () => {
  const { svc, e, dialogs } = await setup();
  await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: `Ev\u202Eil\u200B${'x'.repeat(100)}` });
  assert.doesNotMatch(dialogs[0].message, /[\u202E\u200B]/);
  assert.match(dialogs[0].message, new RegExp(`"Evil${'x'.repeat(56)}"`));
});

test('deliver: modo demo, fase bloqueada, aprovador e conteúdo grande não abrem o diálogo', async () => {
  const demo = await setup({ demo: true });
  assert.deepEqual(await demo.svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: 'x', cliente: 'c' }),
    { ok: false, code: 'DEMO', message: 'No modo demonstração não dá para entregar artefatos.' });
  assert.equal(demo.dialogs.length, 0);
  const { svc, e, ok, dialogs } = await setup();
  const content = DOC(e.state);
  await ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-carla' }));
  const blocked = await svc.deliver({ demanda: 'PIX-123', fase: 'engineering', conteudo: content, cliente: 'c' });
  assert.equal(blocked.ok, false); assert.equal(blocked.code, 'INVALID_TRANSITION');
  await ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-bruno' }));
  const big = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: 'a'.repeat(204801), cliente: 'c' });
  assert.equal(big.code, 'VALIDATION');
  const empty = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: '  ', cliente: 'c' });
  assert.equal(empty.code, 'VALIDATION');
  await ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-ana' }));
  const appr = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: content, cliente: 'c' });
  assert.equal(appr.code, 'FORBIDDEN'); assert.match(appr.message, /RN-86/);
  assert.equal(dialogs.length, 0);
});

test('deliver: trava de outra pessoa, seção faltando e entrada não aprovada não abrem o diálogo', async () => {
  const { svc, e, dialogs } = await setup();
  const miss = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state, 'Arquitetura'), cliente: 'c' });
  assert.equal(miss.code, 'VALIDATION'); assert.match(miss.message, /Arquitetura/);
  const x0 = lc.phaseOf(e.state, KEY, SOL);
  const need = (x0.def.inputs || []).filter((i) => i.required);
  assert.ok(need.length, 'a fase de exemplo tem entrada obrigatória');
  const prev = inst(e, 'PIX-123', need[0].phaseId).status;
  inst(e, 'PIX-123', need[0].phaseId).status = 'review'; // entrada obrigatória não aprovada
  const inp = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: 'c' });
  assert.equal(inp.ok, false); assert.equal(inp.code, 'INVALID_TRANSITION'); assert.match(inp.message, /Entradas obrigatórias/);
  inst(e, 'PIX-123', need[0].phaseId).status = prev;
  // trava de outra pessoa: Ana edita o artefato da fase e Bruno tenta entregar
  e.state.locks = [{ id: 'lk1', demandId: KEY, phaseId: SOL, demandKey: 'PIX-123', phaseKey: 'solution-design', memberId: 'mb-ana', memberName: 'Ana', at: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600e3).toISOString(), baseVersion: 1 }];
  const lk = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: 'c' });
  assert.equal(lk.ok, false); assert.equal(lk.code, 'CONFLICT'); assert.match(lk.message, /RN-76/);
  assert.equal(dialogs.length, 0);
});

test('deliver: confirmDelivery que não responde no prazo → DECLINED', async () => {
  const { svc, e, h } = await setup({ timeoutMs: 20 });
  h.confirm = ({ signal }) => new Promise((res) => { signal.addEventListener('abort', () => res(false)); });
  const r = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: 'c' });
  assert.deepEqual(r, { ok: false, code: 'DECLINED', message: 'A pessoa não aceitou a entrega.' });
  assert.equal(inst(e, 'PIX-123', SOL).status, 'ready');
  // mesmo que o confirmDelivery ignore o sinal, o prazo vale
  h.confirm = () => new Promise(() => {});
  const r2 = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: 'c' });
  assert.equal(r2.code, 'DECLINED');
  assert.equal(inst(e, 'PIX-123', SOL).status, 'ready');
});

test('deliver: segunda entrega com uma pendente → BUSY', async () => {
  const { svc, e, h } = await setup();
  let release;
  h.confirm = () => new Promise((res) => { release = res; });
  const p1 = svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: 'c' });
  await new Promise((r) => setImmediate(r));
  const r2 = await svc.deliver({ demanda: 'PIX-123', fase: 'solution-design', conteudo: DOC(e.state), cliente: 'c' });
  assert.deepEqual(r2, { ok: false, code: 'BUSY', message: 'Já há uma entrega esperando confirmação.' });
  release(true);
  assert.equal((await p1).ok, true);
  h.confirm = async () => true;
  const r3 = await svc.deliver({ demanda: 'PIX-200', fase: 'security', conteudo: 'x', cliente: 'c' });
  assert.notEqual(r3.code, 'BUSY');
});

test('resolução: chave minúscula, nome da fase sem acento; inexistentes → NOT_FOUND com o texto exato; sem squad → SETUP_REQUIRED', async () => {
  const { svc } = await setup();
  assert.equal((await svc.readArtifact({ demanda: 'pix-123', fase: 'DISCOVERY' })).ok, true);
  assert.equal((await svc.readArtifact({ demanda: 'dm-pix-123', fase: 'discovery' })).ok, true);
  assert.deepEqual(await svc.status({ demanda: 'XYZ-1' }), { ok: false, code: 'NOT_FOUND', message: 'Demanda XYZ-1 não encontrada.' });
  assert.deepEqual(await svc.readArtifact({ demanda: 'PIX-123', fase: 'nada' }), { ok: false, code: 'NOT_FOUND', message: 'Fase nada não encontrada em PIX-123.' });
  const s = await setup({ noSetup: true });
  assert.deepEqual(await s.svc.status({}), { ok: false, code: 'SETUP_REQUIRED', message: 'Cadastre a squad no app antes.' });
  assert.equal((await s.svc.nextStep({})).code, 'SETUP_REQUIRED');
});

test('resolução: nome da fase com acento ignora acentos e maiúsculas', async () => {
  const { svc, e } = await setup();
  const x = lc.phaseOf(e.state, KEY, SOL);
  x.def.name = 'Solução Técnica';
  const r = await svc.nextStep({ demanda: 'PIX-123' });
  assert.equal(r.ok, true);
  const d = await svc.readArtifact({ demanda: 'PIX-123', fase: 'solucao tecnica' });
  assert.equal(d.code, 'NOT_FOUND'); assert.match(d.message, /ainda não tem artefato/); // achou a fase
});

test('open: chama focus com o id da demanda ou null', async () => {
  const { svc, focused } = await setup();
  assert.deepEqual(await svc.open({ demanda: 'pix-123' }), { ok: true });
  assert.deepEqual(await svc.open({}), { ok: true });
  assert.deepEqual(focused, ['dm-pix-123', null]);
  assert.equal((await svc.open({ demanda: 'nada' })).code, 'NOT_FOUND');
});

test('turnWatch: base sem added; nova vez aparece em added; vez que some vai para removed', async () => {
  const { e } = await setup();
  const w = createTurnWatch();
  const t0 = turnsFor(e.state);
  assert.deepEqual(w.update(t0), { added: [], removed: [] });
  assert.deepEqual(w.update(t0), { added: [], removed: [] });
  const gone = t0[0];
  const extra = Object.assign({}, t0[1], { phaseId: 'ph-novo', phaseKey: 'novo', kind: 'execute' });
  const r = w.update(t0.slice(1).concat(extra));
  assert.deepEqual(r.added.map((x) => x.phaseId), ['ph-novo']);
  assert.deepEqual(r.removed.map((x) => `${x.demandId}|${x.phaseId}|${x.kind}`), [`${gone.demandId}|${gone.phaseId}|${gone.kind}`]);
  w.reset();
  assert.deepEqual(w.update(t0), { added: [], removed: [] });
});

test('guard interno é conferido quando a ação chega à fila do motor',async()=>{
  const {e}=await setup();
  let release;
  const gate=e.exclusive(()=>new Promise(resolve=>release=resolve));
  await new Promise(resolve=>setImmediate(resolve));
  let allowed=true;
  const before=e.state.demands.length;
  const queued=e.handle({requestId:'chat',action:'demand.create',payload:{title:'Demanda fictícia'},stateRevision:e.revision},{guard:()=>allowed});
  allowed=false;
  release();
  await gate;
  const result=await queued;
  assert.equal(result.ok,false);
  assert.equal(result.error.code,'CANCELED');
  assert.equal(e.state.demands.length,before);
});
test('limpeza interna libera só a aquisição exata mesmo após mudança do membro',async()=>{
  const {e}=await setup();
  const original={id:'chat-acquisition',memberId:'mb-ana',demandId:KEY,phaseId:SOL};
  const other={...original,id:'other-acquisition'};
  await e.internal(next=>{next.locks=[original,other];next.workspace.currentMemberId='mb-bruno';},'test');
  assert.equal((await e.releaseChatLock(original)).ok,true);
  assert.deepEqual(e.state.locks.map(l=>l.id),['other-acquisition']);
});
