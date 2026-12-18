'use strict';
// Integração com Git real: um remoto "bare" local e dois clones (Bruno e Ana) com engines separados.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Engine } = require('../src/engine');
const { Repo } = require('../src/git/repo');
const sim = require('../src/core/simulator');

sim.makePlan = (n) => Array.from({ length: Math.max(1, n - 1) }, () => 30); // execução rápida nos testes

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-git-'));
const g = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();
const origin = path.join(tmp, 'origin.git');
fs.mkdirSync(origin);
g(origin, 'init', '-q', '--bare', '-b', 'main');
function clone(name, email) {
  const dir = path.join(tmp, name);
  g(tmp, 'clone', '-q', origin, dir);
  g(dir, 'config', 'user.name', name);
  g(dir, 'config', 'user.email', email);
  g(dir, 'checkout', '-q', '-B', 'main');
  return dir;
}

function makeEngine(dir) {
  let stored;
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); },
    repo: new Repo(dir), requireRepo: true, onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {}, onRemote: (l) => { e.remote = (e.remote || []).concat(l); },
  });
  e.call = async (action, payload) => {
    const r = await e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
    return r;
  };
  e.ok = async (action, payload) => { const r = await e.call(action, payload); assert.ok(r.ok, `${action}: ${r.error && r.error.message}`); return r.result; };
  return e;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demandOf = (e, key) => e.state.demands.find((d) => d.key === key);
const inst = (e, key, pid) => demandOf(e, key).phases.find((p) => p.phaseId === pid);

test('dois clones colaborando pelo Git', async (t) => {
  const A = makeEngine(clone('bruno', 'bruno@exemplo.test'));
  const B = makeEngine(clone('ana', 'ana@exemplo.test'));
  t.after(() => { A.dispose(); B.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });
  await A.init();
  await A.ok('setup.fillExample');
  await A.ok('setup.complete');

  // RN-81: nada compartilhado muda sem o repositório conectado (nem demandas existentes)
  assert.equal((await A.call('phase.run', { demandId: 'dm-pix-123', phaseId: 'ph-solution' })).error.code, 'REPO_REQUIRED');
  const r1 = await A.call('demand.create', { title: 'Pix por biometria', workflowId: 'wf-padrao' });
  assert.equal(r1.error.code, 'REPO_REQUIRED');
  assert.equal(r1.error.extra.check.hasStructure, false);
  // A squad aponta para outro repositório: a validação acusa e oferece adotar a pasta aberta
  await A.ok('settings.save', Object.assign({}, A.state.workspace, { repo: 'gustavo/outro-repo' }));
  const r2 = await A.call('repo.connect', {});
  assert.equal(r2.error.code, 'REPO_REQUIRED');
  assert.ok(r2.error.extra.check.mismatch);
  assert.equal((await A.ok('repo.connect', { adopt: true })).created, true);
  assert.notEqual(A.state.workspace.repo, 'gustavo/outro-repo');
  assert.ok(fs.existsSync(path.join(A.repo.root, '.aidlc', 'squad.json')));
  // As demandas que já estavam na máquina foram junto, com artefatos
  assert.ok(fs.existsSync(path.join(A.repo.root, '.aidlc', 'demands', 'PIX-200', 'artefatos')));
  const { demandId } = await A.ok('demand.create', { title: 'Pix por biometria', workflowId: 'wf-padrao' });
  const key = A.state.demands.find((d) => d.id === demandId).key;
  assert.match(g(origin, 'log', '--oneline', 'main'), /demand\.create/);

  // Outra pessoa abre o mesmo repositório: estrutura reutilizada
  await B.init();
  await B.autoConnect();
  assert.equal(B.connected, true);
  assert.ok(demandOf(B, key));
  await B.ok('setup.save', { step: 2, data: { members: B.state.workspace.members, currentMemberId: 'mb-ana' } });
  await B.ok('setup.complete');

  // RN-73 + RN-86: discovery é do PO (Ana); o Bruno (TL) não conduz a conversa
  const P = { demandId, phaseId: 'ph-discovery' };
  assert.equal((await A.call('discovery.ask', { ...P, text: 'Qual problema?' })).error.code, 'FORBIDDEN');
  assert.equal((await B.call('phase.run', P)).error.code, 'INVALID_TRANSITION');
  await B.ok('discovery.ask', { ...P, text: 'Qual problema queremos resolver?' });
  for (const a of ['Fraude em Pix noturno', 'Hoje o limite é fixo', 'Reduzir fraude em 30%']) await B.ok('discovery.answer', { ...P, text: a });
  await B.ok('discovery.complete', P);
  await B.ok('phase.run', P);
  for (let i = 0; i < 40 && inst(B, key, 'ph-discovery').status !== 'review'; i++) await sleep(50);
  await B.queue;
  assert.equal(inst(B, key, 'ph-discovery').status, 'review');
  const file = path.join(B.repo.root, '.aidlc', 'demands', key, 'artefatos', '01-discovery.md');
  assert.match(fs.readFileSync(file, 'utf8'), /Fraude em Pix noturno/);

  // RN-82: a outra pessoa recebe a atualização na sincronização
  assert.equal((await A.ok('repo.sync')).changed, true);
  assert.equal(inst(A, key, 'ph-discovery').status, 'review');
  assert.ok(A.remote.some((l) => l.includes('em revisão')));

  // RN-75..77 + RN-86: a Ana (executora) trava; o Bruno (aprovador) não edita nem aprova enquanto isso
  await B.ok('artifact.lock', P);
  assert.equal((await A.call('artifact.lock', P)).error.code, 'STALE_STATE'); // chegou a trava pelo pull
  assert.equal((await A.call('artifact.lock', P)).error.code, 'FORBIDDEN');
  assert.equal((await A.call('phase.approve', P)).error.code, 'CONFLICT');
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8')}\n## Ajuste da Ana\n`);
  const base = inst(B, key, 'ph-discovery').artifacts.length;
  await B.ok('artifact.saveVersion', { ...P, content: fs.readFileSync(file, 'utf8'), baseVersion: base });
  assert.equal(inst(B, key, 'ph-discovery').artifacts.length, base + 1);
  assert.equal(B.state.locks.length, 0);

  // Aprovação e devolução pelo Bruno, aprovador da fase (RN-70, RN-86)
  await A.call('repo.sync');
  assert.equal((await B.call('phase.approve', P)).error.code, 'FORBIDDEN');
  await A.ok('phase.approve', P);
  await B.ok('repo.sync');
  assert.equal(inst(B, key, 'ph-inception').status, 'ready');
  await A.ok('phase.reopen', { ...P, reason: 'PO pediu para incluir limite por horário' });
  assert.equal(inst(A, key, 'ph-discovery').status, 'ready');
  assert.equal(inst(A, key, 'ph-inception').status, 'locked');
  assert.equal(inst(A, key, 'ph-discovery').conversation.status, 'open');

  // Duas pessoas com o mesmo papel: nesta máquina o "quem é você" passa a ser a Ana também
  await A.ok('settings.save', Object.assign({}, A.state.workspace, { currentMemberId: 'mb-ana' }));
  // RN-78: escrita simultânea no mesmo arquivo → uma das ações recebe CONFLICT
  await B.call('repo.sync');
  const [ra, rbb] = await Promise.all([
    A.call('discovery.answer', { ...P, text: 'Resposta do Bruno' }),
    B.call('discovery.answer', { ...P, text: 'Resposta da Ana' }),
  ]);
  const codes = [ra, rbb].map((r) => (r.ok ? 'ok' : r.error.code)).sort();
  assert.deepEqual(codes, ['CONFLICT', 'ok']);
  const loser = ra.ok ? B : A;
  const winnerText = ra.ok ? 'Resposta do Bruno' : 'Resposta da Ana';
  assert.ok(inst(loser, key, 'ph-discovery').conversation.messages.some((m) => m.text === winnerText));
  assert.equal(g(loser.repo.root, 'status', '--porcelain').trim(), '');
});
