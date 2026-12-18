'use strict';
// 0.7.1: modelo "Auto" sem configuração prévia e clone gerenciado com caminho curto no Windows.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const { managedParents, worktreeBase, gitEnv } = require('../src/git/repo');

/** Carrega copilot.js com um vscode falso: modelos listados, sendRequest que falha no Auto. */
function loadCopilot(models, cfg) {
  class TextPart { constructor(v) { this.value = v; } }
  const fake = {
    workspace: { getConfiguration: () => ({ get: (k) => (cfg || {})[k] }) },
    lm: { selectChatModels: async (q) => models.filter((m) => !q.family || m.family === q.family) },
    LanguageModelChatMessage: { User: (t) => ({ role: 'user', t }), Assistant: (t) => ({ role: 'assistant', t }) },
    LanguageModelTextPart: TextPart, LanguageModelToolCallPart: class {}, LanguageModelToolResultPart: class {},
    LanguageModelChatToolMode: { Auto: 1 },
    CancellationTokenSource: class { constructor() { this.token = {}; } cancel() {} dispose() {} },
  };
  const orig = Module._load;
  Module._load = function (req, ...a) { return req === 'vscode' ? fake : orig.call(this, req, ...a); };
  delete require.cache[require.resolve('../src/copilot')];
  try { return require('../src/copilot'); } finally { Module._load = orig; }
}
const model = (id, family, maxInputTokens, reply) => ({
  id, family, name: id, maxInputTokens,
  sendRequest: async () => {
    if (reply instanceof Error) throw reply;
    return { text: (async function* () { yield reply; })() };
  },
});

test('modelo automático: sem configuração, escolhe o melhor modelo concreto (sem mini) e aceita "auto" na definição', async () => {
  const models = [model('gpt-4o-mini', 'gpt-4o-mini', 128000, 'x'), model('auto', 'auto', 0, 'x'), model('gpt-4.1', 'gpt-4.1', 128000, 'x'), model('claude-sonnet-4', 'claude-sonnet-4', 200000, 'x')];
  const cp = loadCopilot(models, {});
  assert.equal((await cp.pickModel()).id, 'claude-sonnet-4');
  assert.equal((await cp.pickModel('auto')).id, 'claude-sonnet-4');
  assert.equal((await cp.pickModel('gpt-4.1')).id, 'gpt-4.1');
  const cp2 = loadCopilot(models, { model: 'auto' });
  assert.equal((await cp2.pickModel('')).id, 'claude-sonnet-4');
  assert.equal(cp.isAuto(models[1]), true);
  assert.equal(cp.modelLabel(models[1]), 'Auto (Copilot)');
});

test('modelo Auto do chat: se recusar o pedido da extensão, a fase segue no melhor modelo concreto', async () => {
  const auto = model('auto', 'auto', 0, new Error('model not supported for extensions'));
  const cp = loadCopilot([auto, model('gpt-4.1', 'gpt-4.1', 128000, 'resposta do gpt-4.1')], {});
  const seen = [];
  cp.stream.onFallback = (m, alt) => seen.push(alt.id);
  assert.equal(await cp.stream(auto, ['oi'], null, () => false, 5000), 'resposta do gpt-4.1');
  assert.equal(await cp.stream(auto, ['de novo'], null, () => false, 5000), 'resposta do gpt-4.1'); // lembra a troca
  assert.deepEqual(seen, ['gpt-4.1']);
  const ok = model('auto', 'auto', 0, 'resposta do Auto');
  assert.equal(await cp.stream(ok, ['oi'], null, () => false, 5000), 'resposta do Auto');
});

test('Windows: clone gerenciado em caminho curto (%LOCALAPPDATA%\\aidlc\\r\\<hash>) e git com core.longpaths', () => {
  const storageDir = 'C:\\Users\\fulano.de.tal\\AppData\\Roaming\\Code\\User\\globalStorage\\aidlc-local.aidlc-workbench-figma';
  const env = { LOCALAPPDATA: 'C:\\Users\\fulano.de.tal\\AppData\\Local' };
  const [short, legacy] = managedParents('gustavoh430/doc-repo', { storageDir, platform: 'win32', env });
  assert.match(short, /^C:\\Users\\fulano\.de\.tal\\AppData\\Local\\aidlc\\r\\[0-9a-f]{8}$/);
  assert.ok(short.length < 60, short);
  assert.ok(legacy.length > 130, 'o caminho antigo era longo demais');
  assert.match(worktreeBase({ storageDir, platform: 'win32', env }), /\\Local\\aidlc\\w$/);
  // macOS/Linux: o mesmo lugar de antes (clones existentes continuam valendo)
  assert.deepEqual(managedParents('gustavoh430/doc-repo', { storageDir: '/tmp/s', platform: 'darwin' }).length, 1);
  const e = gitEnv('win32');
  const n = Number(e.GIT_CONFIG_COUNT) - 1;
  assert.equal(e[`GIT_CONFIG_KEY_${n}`], 'core.longpaths');
  assert.equal(e[`GIT_CONFIG_VALUE_${n}`], 'true');
  assert.equal(gitEnv('darwin').GIT_CONFIG_KEY_0, process.env.GIT_CONFIG_KEY_0);
});
