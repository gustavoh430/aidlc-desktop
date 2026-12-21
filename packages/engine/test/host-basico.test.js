'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkPorts, createAct, statusOf, SETTINGS, normalizeSettings, validateSetting } = require('../src/host');

test('checkPorts lista as portas faltando', () => {
  assert.throws(() => checkPorts({ ui: {}, log: null }, ['ui.confirm', 'log']), { message: 'Portas faltando: ui.confirm, log' });
  assert.doesNotThrow(() => checkPorts({ ui: { confirm() {} }, log() {} }, ['ui.confirm', 'log']));
});

function fakeEngine(codes) {
  const calls = [];
  return {
    revision: 7, calls,
    handle(msg) { calls.push(msg); const c = codes[Math.min(calls.length - 1, codes.length - 1)]; return c ? { ok: false, error: { code: c, message: c } } : { ok: true, result: 1 }; },
  };
}

test('createAct repete uma vez em STALE_STATE', async () => {
  const e = fakeEngine(['STALE_STATE', null]);
  const r = await createAct(e)('x', { a: 1 });
  assert.equal(r.ok, true);
  assert.equal(e.calls.length, 2);
  assert.deepEqual(e.calls[0], { requestId: 'host', action: 'x', payload: { a: 1 }, stateRevision: 7 });
});
test('createAct não repete em VALIDATION nem duas vezes', async () => {
  const v = fakeEngine(['VALIDATION']);
  assert.equal((await createAct(v)('x')).ok, false);
  assert.equal(v.calls.length, 1);
  assert.deepEqual(v.calls[0].payload, {});
  const s = fakeEngine(['STALE_STATE']);
  assert.equal((await createAct(s)('x')).ok, false);
  assert.equal(s.calls.length, 2);
});

const mk = (o = {}) => ({ repo: 'r', connected: true, info: { lastError: null, pendingPush: false, lastSync: '2026-12-18T14:05:00' }, ...o });
const opts = (o = {}) => ({ demo: false, now: () => new Date(), folder: null, ...o });

test('statusOf cobre cada kind', () => {
  assert.deepEqual(statusOf(mk(), opts({ demo: true })), { kind: 'demo', text: 'AI-DLC: modo demo', tooltip: 'Tour em andamento: nada é gravado.' });
  const l = statusOf(mk({ repo: null }), opts());
  assert.equal(l.kind, 'local'); assert.equal(l.text, 'AI-DLC: só nesta máquina');
  assert.equal(l.tooltip, 'Sem repositório da squad: os dados ficam só neste computador.');
  assert.equal(statusOf(mk({ connected: false }), opts()).kind, 'local');
  const er = statusOf(mk({ info: { lastError: 'falhou' } }), opts());
  assert.deepEqual(er, { kind: 'erro', text: 'AI-DLC: atenção', tooltip: 'falhou' });
  const pp = statusOf(mk({ info: { pendingPush: true } }), opts());
  assert.deepEqual(pp, { kind: 'push-pendente', text: 'AI-DLC: envio pendente', tooltip: 'Commit local feito; o envio será tentado de novo.' });
  const ok = statusOf(mk(), opts());
  const hhmm = new Date('2026-12-18T14:05:00').toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  assert.deepEqual(ok, { kind: 'sincronizado', text: `AI-DLC: sincronizado ${hhmm}`, tooltip: 'Sincronizado com o repositório.' });
});
test('statusOf: lastSync inválido não mostra hora; envio pendente vence o erro; sincronizando', () => {
  const x = statusOf(mk({ info: { lastSync: 'x' } }), opts());
  assert.equal(x.text, 'AI-DLC: sincronizado');
  assert.ok(!/Invalid/.test(x.text));
  const pp = statusOf(mk({ info: { pendingPush: true, lastError: 'push recusado' } }), opts());
  assert.equal(pp.kind, 'push-pendente'); assert.equal(pp.text, 'AI-DLC: envio pendente'); assert.equal(pp.tooltip, 'push recusado');
  const ck = statusOf(mk({ info: { checking: true, lastError: 'velho' } }), opts());
  assert.equal(ck.text, 'AI-DLC: sincronizando…');
  assert.equal(statusOf(mk({ repo: null, info: { checking: true } }), opts()).kind, 'local');
});
test('statusOf: tooltip com a pasta', () => {
  const a = statusOf(mk(), opts({ folder: { path: '/p', exists: true } }));
  assert.ok(a.tooltip.endsWith('\nPasta de trabalho: /p'));
  const b = statusOf(mk(), opts({ folder: { path: '/p', exists: false } }));
  assert.ok(b.tooltip.endsWith('\nPasta de trabalho não encontrada: /p'));
});

test('normalizeSettings corrige inválidos', () => {
  const { values, problems } = normalizeSettings({ parallelApps: 99, chatDetail: 'x', model: '', extra: 1 });
  assert.equal(values.parallelApps, 3); assert.equal(values.chatDetail, 'resumo'); assert.equal(values.model, 'auto');
  assert.equal(problems.length, 3);
  assert.ok(problems.every((p) => p.includes('valor inválido, usando o padrão')));
  assert.equal('extra' in values, false);
  assert.ok(problems.includes(`${SETTINGS.parallelApps.label}: valor inválido, usando o padrão (3).`));
});
test('normalizeSettings(undefined) dá os padrões', () => {
  const { values, problems } = normalizeSettings(undefined);
  assert.deepEqual(values, { copilotGeneration: true, model: 'auto', provider: 'copilot', cliCommand: SETTINGS.cliCommand.default, parallelApps: 3, agentMode: false, chatDetail: 'resumo', runInChat: true, notifyTurn: true, closeToTray: true });
  assert.deepEqual(problems, []);
  assert.ok(Object.isFrozen(SETTINGS));
});
test('validateSetting', () => {
  assert.equal(typeof validateSetting('parallelApps', 2.5), 'string');
  assert.equal(typeof validateSetting('runInChat', 'sim'), 'string');
  assert.equal(typeof validateSetting('model', 'a'.repeat(61)), 'string');
  assert.equal(typeof validateSetting('nada', 1), 'string');
  for (const [k, v] of [['parallelApps', 6], ['runInChat', false], ['model', 'gpt-4.1'], ['chatDetail', 'completo'], ['copilotGeneration', true]]) assert.equal(validateSetting(k, v), null);
});
test('provider inválido volta a copilot com o problema', () => {
  const { values, problems } = normalizeSettings({ provider: 'gemini' });
  assert.equal(values.provider, 'copilot');
  assert.deepEqual(problems, [`${SETTINGS.provider.label}: valor inválido, usando o padrão (copilot).`]);
  for (const v of ['copilot', 'claude', 'cli']) assert.equal(validateSetting('provider', v), null);
  assert.equal(typeof validateSetting('provider', 'gemini'), 'string');
});
test('cliCommand vazio é inválido', () => {
  assert.equal(typeof validateSetting('cliCommand', ''), 'string');
  assert.equal(typeof validateSetting('cliCommand', 'x'.repeat(301)), 'string');
  assert.equal(validateSetting('cliCommand', 'codex exec -'), null);
  assert.equal(normalizeSettings({ cliCommand: '' }).values.cliCommand, SETTINGS.cliCommand.default);
});

test('notifyTurn e closeToTray: booleanos com padrão ligado', () => {
  for (const k of ['notifyTurn', 'closeToTray']) {
    assert.equal(SETTINGS[k].type, 'boolean');
    assert.equal(SETTINGS[k].default, true);
    assert.equal(validateSetting(k, false), null);
    assert.equal(typeof validateSetting(k, 'sim'), 'string');
  }
  assert.equal(SETTINGS.notifyTurn.label, 'Avisar quando for sua vez');
  assert.equal(SETTINGS.closeToTray.label, 'Manter na bandeja ao fechar');
});
