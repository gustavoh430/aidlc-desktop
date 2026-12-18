'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/engine');
const { createAct, createArtifactService } = require('../src/host');

const D = 'dm-pix-200', P = 'ph-quality';
async function setup() {
  let stored;
  const e = new Engine({ load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); }, repo: null,
    onState() {}, onProgress() {}, onNotices() {}, onEffect() {} });
  e.call = (action, payload) => e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
  e.ok = async (a, p) => { const r = await e.call(a, p); assert.ok(r.ok, `${a}: ${r.error && r.error.message}`); return r.result; };
  await e.init();
  await e.ok('setup.fillExample'); await e.ok('setup.complete');
  await e.ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: 'mb-diego' }));
  const calls = [];
  const rec = (n, ret) => (...a) => { calls.push([n, ...a]); return ret; };
  const ui = { confirmWith: true, notify: rec('notify'), confirm: async (...a) => { calls.push(['confirm', ...a]); return ui.confirmWith; },
    status: rec('status'), openDocument: async (d) => { calls.push(['openDocument', d]); }, showConflict: rec('showConflict'), closeDocument: rec('closeDocument') };
  const svc = createArtifactService({ engine: e, act: createAct(e), ui });
  const of = (n) => calls.filter((c) => c[0] === n);
  return { e, svc, ui, calls, of };
}
const instOf = (e) => e.state.demands.find((d) => d.id === D).phases.find((p) => p.phaseId === P);
const last = (e) => { const a = instOf(e).artifacts; return a[a.length - 1]; };
const docId = `${D}|${P}`;

test('edit abre editável com a trava de Diego', async () => {
  const { svc, of } = await setup();
  await svc.edit(D, P);
  const d = of('openDocument')[0][1];
  assert.equal(d.readOnly, false); assert.equal(d.lock.memberName, 'Diego Reis'); assert.equal(d.docId, docId);
  assert.match(of('status')[0][1], /trava sua até/);
});

test('open abre só leitura; sem fase não faz nada', async () => {
  const { svc, of } = await setup();
  await svc.open(D, P); await svc.open(D, 'nao-existe');
  assert.equal(of('openDocument').length, 1);
  assert.equal(of('openDocument')[0][1].readOnly, true);
  assert.match(of('openDocument')[0][1].title, /\(v1\)$/);
});

test('publish grava v2, fecha e notifica', async () => {
  const { e, svc, of } = await setup();
  await svc.edit(D, P);
  const r = await svc.publish(docId, last(e).content + '\nlinha nova');
  assert.equal(r.ok, true); assert.equal(last(e).version, 2);
  assert.equal(of('closeDocument').length, 1);
  assert.match(of('notify')[0][2], /v2 publicada para revisão\. Trava liberada\./);
  assert.equal(e.state.locks.length, 0);
});

test('publish com o mesmo texto: nada mudou', async () => {
  const { e, svc, of } = await setup();
  await svc.edit(D, P);
  const r = await svc.publish(docId, last(e).content);
  assert.equal(r.ok, false); assert.equal(last(e).version, 1);
  assert.match(of('notify')[0][2], /Nada mudou/);
});

test('foco 1: publicar sobre versão velha mostra o conflito e não perde nada', async () => {
  const { e, svc, of } = await setup();
  await svc.edit(D, P);
  await e.ok('artifact.saveVersion', { demandId: D, phaseId: P, content: 'conteúdo da v2', baseVersion: 1 });
  assert.equal(last(e).version, 2);
  const r = await svc.publish(docId, 'minha edição');
  assert.equal(r.ok, false);
  const c = of('showConflict')[0][1];
  assert.equal(c.theirs, 'conteúdo da v2'); assert.equal(c.mine, 'minha edição');
  assert.match(c.message, /v1 → v2/);
  assert.equal(last(e).version, 2);
  assert.match(of('notify')[0][2], /Sua edição não foi publicada/);
});

test('foco 2: trava da Ana impede a edição', async () => {
  const { e, svc, of } = await setup();
  e.state.locks.push({ id: 'l1', demandId: D, phaseId: P, demandKey: 'k', phaseKey: 'k', memberId: 'mb-ana', memberName: 'Ana Lima',
    at: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600e3).toISOString(), baseVersion: 1 });
  await svc.edit(D, P);
  assert.equal(of('openDocument').length, 0);
  assert.equal(of('notify')[0][1], 'warn'); assert.match(of('notify')[0][2], /Ana Lima está editando/);
});

test('foco 3: release sujo respeita a confirmação', async () => {
  const { e, svc, ui, of } = await setup();
  await svc.edit(D, P);
  ui.confirmWith = false;
  assert.equal(await svc.release(docId, { dirty: true }), false);
  assert.equal(e.state.locks.length, 1);
  assert.equal(of('confirm')[0][2], 'Descartar e liberar');
  ui.confirmWith = true;
  assert.equal(await svc.release(docId, { dirty: true }), true);
  assert.equal(e.state.locks.length, 0);
  assert.equal(of('closeDocument').length, 1);
  assert.equal(of('status').pop()[1], 'AI-DLC: trava liberada.');
});

test('openFailureLog: sem falha avisa; com falha abre o log', async () => {
  const { e, svc, of } = await setup();
  await svc.openFailureLog(D, P);
  assert.match(of('notify')[0][2], /não tem falha registrada/);
  const inst = instOf(e);
  inst.failure = { at: new Date().toISOString(), step: 'x', kind: 'skill', message: 'falhou' };
  await svc.openFailureLog(D, P);
  const d = of('openDocument')[0][1];
  assert.equal(d.readOnly, true); assert.equal(d.docId, `falha:${docId}`);
  assert.match(d.content, /Qualidade|quality/i);
});

test('onDocEffect abre só leitura e ignora outros tipos', async () => {
  const { svc, of } = await setup();
  await svc.onDocEffect({ type: 'outro' });
  assert.equal(of('openDocument').length, 0);
  await svc.onDocEffect({ type: 'doc.open', content: 'x', title: 'T' });
  assert.deepEqual(of('openDocument')[0][1], { docId: 'doc:T', title: 'T', language: 'markdown', content: 'x', readOnly: true });
});

test('sem ui.showConflict lança Portas faltando', () => {
  const f = () => {};
  assert.throws(() => createArtifactService({ engine: {}, act: f, ui: { notify: f, confirm: f, status: f, openDocument: f, closeDocument: f } }), /Portas faltando/);
});

test('re-editar após a trava expirar não troca a base: publicar dá conflito', async () => {
  const { e, svc, of } = await setup();
  await svc.edit(D, P);
  e.state.locks.forEach((l) => { l.expiresAt = new Date(Date.now() - 1000).toISOString(); });
  await e.ok('artifact.lock', { demandId: D, phaseId: P });
  await e.ok('artifact.saveVersion', { demandId: D, phaseId: P, content: 'v2 de outra pessoa', baseVersion: 1 });
  await svc.edit(D, P);
  const r = await svc.publish(docId, 'minha edição baseada na v1');
  assert.equal(r.ok, false);
  assert.equal(of('showConflict').length, 1);
  assert.equal(last(e).version, 2);
});

test('publish sem base conhecida falha fechado', async () => {
  const { e, svc, of } = await setup();
  const r = await svc.publish(docId, 'texto sem origem');
  assert.equal(r.ok, false);
  assert.match(of('showConflict')[0][1].message, /Não sei de qual versão/);
  assert.equal(of('showConflict')[0][1].theirs, last(e).content);
  assert.equal(last(e).version, 1);
});

test('depois do conflito, publicar de novo é deliberado e grava a v3', async () => {
  const { e, svc, of } = await setup();
  await svc.edit(D, P);
  await e.ok('artifact.saveVersion', { demandId: D, phaseId: P, content: 'conteúdo da v2', baseVersion: 1 });
  assert.equal((await svc.publish(docId, 'minha edição')).ok, false);
  assert.equal((await svc.publish(docId, 'minha edição')).ok, true);
  assert.equal(last(e).version, 3); assert.equal(last(e).content, 'minha edição');
  assert.equal(of('showConflict').length, 1);
});

test('docId sem barra: publish e release não chamam o motor', async () => {
  const { e, svc } = await setup();
  const rev = e.revision;
  assert.deepEqual(await svc.publish('xyz', 'a'), { ok: false });
  assert.equal(await svc.release('xyz', { dirty: false }), false);
  assert.equal(e.revision, rev);
});

test('publicar texto vazio avisa, não abre o diff de conflito e mantém a base', async () => {
  const { e, svc, of } = await setup();
  await svc.edit(D, P);
  const antes = instOf(e).artifacts.length;
  const r = await svc.publish(docId, '   ');
  assert.equal(r.ok, false);
  assert.equal(of('showConflict').length, 0);
  assert.match(of('notify').at(-1)[2], /^Não deu para publicar: /);
  assert.equal(instOf(e).artifacts.length, antes);
  assert.equal(of('closeDocument').length, 0);
  // a base continua: uma edição válida publica normalmente
  assert.equal((await svc.publish(docId, '# novo texto')).ok, true);
});
