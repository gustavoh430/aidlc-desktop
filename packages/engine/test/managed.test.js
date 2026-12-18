'use strict';
// Clone gerenciado: a extensão guarda o próprio clone do repositório da squad, independente da pasta aberta.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Engine } = require('../src/engine');
const { Repo, cloneInto, cloneKey, sameRepo } = require('../src/git/repo');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-managed-'));
const g = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();
const origin = path.join(tmp, 'origin.git');
fs.mkdirSync(origin);
g(origin, 'init', '-q', '--bare', '-b', 'main');

function makeEngine() {
  let stored;
  const e = new Engine({
    load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); },
    repo: null, managed: true, requireRepo: true,
    onState: () => {}, onProgress: () => {}, onNotices: () => {}, onEffect: () => {},
    onSalvage: (items, reason) => { e.salvaged = (e.salvaged || []).concat([{ items, reason }]); },
  });
  e.call = (action, payload) => e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
  e.ok = async (action, payload) => { const r = await e.call(action, payload); assert.ok(r.ok, `${action}: ${r.error && r.error.message}`); return r.result; };
  return e;
}
async function managedClone(name) {
  const dir = path.join(tmp, 'storage', name, 'repos', cloneKey(origin), 'origin');
  const r = await cloneInto(origin, dir, 'main');
  assert.ok(r.ok, r.error);
  g(dir, 'config', 'user.name', name);
  g(dir, 'config', 'user.email', `${name}@exemplo.test`);
  return new Repo(dir, { managed: true });
}

test('clone gerenciado: conecta sem pasta aberta, recupera conflito e clone danificado', async (t) => {
  const A = makeEngine();
  const B = makeEngine();
  t.after(() => { A.dispose(); B.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); });

  // Cadastro aceita URL de clone ou caminho, além de owner/repo
  await A.init();
  await A.ok('setup.fillExample');
  await A.ok('setup.complete');
  const bad = await A.call('settings.save', Object.assign({}, A.state.workspace, { repo: 'não é repo' }));
  assert.equal(bad.error.code, 'VALIDATION');
  await A.ok('settings.save', Object.assign({}, A.state.workspace, { repo: origin }));

  // Sem clone: o motivo fala do clone da extensão, não da pasta aberta
  const r0 = await A.call('demand.create', { title: 'Pix por biometria', workflowId: 'wf-padrao' });
  assert.equal(r0.error.code, 'REPO_REQUIRED');
  assert.ok(r0.error.extra.check.noFolder && r0.error.extra.check.managed);
  assert.match(r0.error.message, /pasta dela/);

  // Clona na pasta da extensão e cria a estrutura
  A.setRepo(await managedClone('bruno'));
  const chk = (await A.ok('repo.check')).check;
  assert.ok(chk.ok, JSON.stringify(chk.checks));
  assert.match(chk.checks[0].label, /Clone da extensão/);
  assert.equal((await A.ok('repo.connect', { includeLocal: true })).created, true);
  assert.match(g(origin, 'log', '--oneline', 'main'), /estrutura padrão/);

  // Outra máquina: clone gerenciado reutiliza a estrutura
  await B.init();
  B.setRepo(await managedClone('ana'));
  await B.autoConnect();
  assert.equal(B.connected, true);
  await B.ok('setup.save', { step: 2, data: { members: B.state.workspace.members, currentMemberId: 'mb-ana' } });
  await B.ok('setup.complete');

  // Conflito no clone da Ana: edição não publicada (autosave) + commit local que conflita com o remoto
  const art = fs.readdirSync(path.join(B.repo.root, '.aidlc', 'demands', 'PIX-200', 'artefatos'))[0];
  const artPath = path.join(B.repo.root, '.aidlc', 'demands', 'PIX-200', 'artefatos', art);
  await A.ok('settings.save', Object.assign({}, A.state.workspace, { channel: 'Canal do Bruno' }));
  const squad = path.join(B.repo.root, '.aidlc', 'squad.json');
  fs.writeFileSync(squad, fs.readFileSync(squad, 'utf8').replace(/"channel": "[^"]*"/, '"channel": "Canal da Ana"'));
  g(B.repo.root, 'commit', '-qam', 'edição local que conflita');
  fs.appendFileSync(artPath, '\nTrecho que a Ana ainda não publicou.\n');
  assert.equal(await B.pullAndReload(), true);
  const sv = B.salvaged.pop();
  assert.match(sv.reason, /conflito/);
  assert.ok(sv.items.some((i) => i.name.endsWith(art) && i.content.includes('ainda não publicou')), 'edição do artefato guardada');
  assert.ok(sv.items.some((i) => i.language === 'diff' && i.content.includes('Canal da Ana')), 'commit local guardado como diff');
  assert.equal(B.state.workspace.channel, 'Canal do Bruno');
  assert.equal(g(B.repo.root, 'status', '--porcelain').trim(), '');

  // Clone danificado (rebase pela metade): ao conectar, guarda e volta ao remoto
  const C = makeEngine();
  t.after(() => C.dispose());
  await C.init();
  const repoC = await managedClone('carla');
  fs.mkdirSync(path.join(repoC.root, '.git', 'rebase-merge'));
  assert.equal((await repoC.health()).ok, false);
  C.setRepo(repoC);
  await C.autoConnect();
  assert.equal(C.connected, true);
  assert.match(C.salvaged[0].reason, /rebase/);
  assert.equal((await repoC.health()).ok, true);

  // Clone que falha não deixa pasta pela metade
  const failDir = path.join(tmp, 'falha', 'x');
  const f = await cloneInto(path.join(tmp, 'nao-existe.git'), failDir);
  assert.equal(f.ok, false);
  assert.equal(fs.existsSync(failDir), false);

  // Utilitários
  assert.ok(sameRepo('https://github.com/banco/pix-artefatos.git', 'banco/pix-artefatos'));
  assert.ok(!sameRepo('https://github.com/banco/outro.git', 'banco/pix-artefatos'));
  assert.notEqual(cloneKey('banco/pix'), cloneKey('banco/pix2'));
});
