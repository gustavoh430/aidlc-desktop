'use strict';
// Conversa de discovery com o PO (extraída do chat.js da v2): provedor falso injetado, sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine } = require('../src/engine');
const { createAct, createDiscoveryService } = require('../src/host');
const { createFakeProvider, asLlm } = require('../../providers/src');

async function setup({ member = 'mb-ana', provider } = {}) {
  let stored;
  const e = new Engine({ load: () => stored, save: async (s) => { stored = JSON.parse(JSON.stringify(s)); }, repo: null,
    onState() {}, onProgress() {}, onNotices() {}, onEffect() {} });
  e.call = (action, payload) => e.handle({ requestId: 't', action, payload: payload || {}, stateRevision: e.revision });
  e.ok = async (a, p) => { const r = await e.call(a, p); assert.ok(r.ok, `${a}: ${r.error && r.error.message}`); return r.result; };
  await e.init();
  await e.ok('setup.fillExample'); await e.ok('setup.complete');
  await e.ok('settings.save', Object.assign({}, e.state.workspace, { currentMemberId: member }));
  const r = await e.ok('demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  const demandId = r.demandId;
  const prompts = [];
  const leases = { n: 0, released: 0 };
  const p = provider || createFakeProvider({ script: { text: (prompt) => { prompts.push(prompt); return 'Qual é o problema que o limite resolve?'; } } });
  const svc = createDiscoveryService({
    engine: e, act: createAct(e), asLlm, log: (l) => prompts.logs.push(l),
    getProvider: () => { leases.n += 1; return { provider: p, release: () => { leases.released += 1; } }; },
  });
  prompts.logs = [];
  return { e, svc, demandId, prompts, leases };
}
const convOf = (e, demandId) => {
  const d = e.state.demands.find((x) => x.id === demandId);
  const inst = d.phases.find((x) => x.conversation);
  return inst && inst.conversation;
};
const SCRIPT_MAX = 3;

test('discovery: a abertura pergunta o item 1; a resposta do PO é gravada e vem a próxima pergunta', async () => {
  let n = 0;
  const provider = createFakeProvider({ script: { text: () => `Pergunta ${++n}?` } });
  const t = await setup({ provider });
  const v0 = t.svc.view(t.demandId);
  assert.equal(v0.status, 'open');
  assert.deepEqual(v0.messages, []);
  assert.equal(v0.canComplete, false);
  const v1 = await t.svc.send(t.demandId, '');
  assert.deepEqual(v1.messages, [{ role: 'agent', text: 'Pergunta 1?' }]);
  const v2 = await t.svc.send(t.demandId, 'O cliente quer limitar o Pix à noite.');
  assert.deepEqual(v2.messages.map((m) => m.role), ['agent', 'po', 'agent']);
  assert.equal(v2.messages[1].text, 'O cliente quer limitar o Pix à noite.');
  assert.equal(v2.messages[2].text, 'Pergunta 2?');
  assert.equal(convOf(t.e, t.demandId).messages.length, 3); // gravado no estado do motor
  assert.equal(t.leases.n, 2);
  assert.equal(t.leases.released, 2); // cada pergunta solta o empréstimo do provedor
});

test('discovery: o prompt é igual ao de chat.js para a mesma conversa', async () => {
  const t = await setup();
  await t.svc.send(t.demandId, '');
  await t.svc.send(t.demandId, 'Resposta um.');
  const d = t.e.state.demands.find((x) => x.id === t.demandId);
  const inst = d.phases.find((x) => x.conversation);
  const wf = t.e.state.workflows.find((w) => w.id === d.workflow.id);
  const def = require('../src/core/workflow').flatten(wf.versions.find((v) => v.number === d.workflow.version).stages).find((f) => f.def.id === inst.phaseId).def;
  const script = def.conversation.questions || [];
  // O mesmo roteiro de linhas que chat.js monta em nextQuestion (conversa antes da segunda pergunta: abertura + resposta).
  const conversa = 'Agente: Qual é o problema que o limite resolve?\nPO: Resposta um.';
  const esperado = [
    `Você é o agente de discovery do ciclo AI-DLC, conversando com o PO sobre a demanda ${d.key}: "${d.title}".`,
    `Objetivo: reunir informações para escrever a história de usuário com critérios de aceite. Orientação da fase: ${def.guidance}`,
    `Roteiro que precisa ser coberto:\n${script.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    `Conversa até agora:\n${conversa}`,
    'Faça UMA próxima pergunta, curta e específica, em português do Brasil: aprofunde a última resposta se ela for vaga, ou avance para um item do roteiro ainda não coberto.',
    'Se todos os itens do roteiro já tiverem resposta suficiente (e o PO já tiver respondido ao menos 3 vezes), responda começando com "PRONTO:" seguido de um resumo em até 5 tópicos do que foi entendido.',
    'Responda só com a pergunta (ou com PRONTO: e o resumo).',
  ].join('\n\n');
  assert.equal(t.prompts.at(-1), esperado);
});

test('discovery: provedor falhando → roteiro', async () => {
  const provider = { ...createFakeProvider(), async complete() { throw new Error('sem login'); }, async pickModel() { return { name: 'x' }; } };
  const t = await setup({ provider });
  const v1 = await t.svc.send(t.demandId, '');
  assert.equal(v1.messages.length, 1);
  assert.equal(v1.messages[0].role, 'agent');
  assert.ok(v1.messages[0].text.length > 3);
  assert.ok(!v1.error);
  const v2 = await t.svc.send(t.demandId, 'Uma resposta.');
  assert.notEqual(v2.messages[2].text, v1.messages[0].text); // o próximo item do roteiro
  assert.ok(t.prompts.logs.some((l) => /sem login/.test(l)));
  assert.equal(t.leases.released, t.leases.n);
});

test('discovery: quem não é executor recebe o motivo e nada é gravado', async () => {
  const t = await setup({ member: 'mb-ana' });
  await t.e.ok('settings.save', Object.assign({}, t.e.state.workspace, { currentMemberId: 'mb-bruno' }));
  const antes = JSON.stringify(t.e.state.demands);
  const v = await t.svc.send(t.demandId, 'Quero opinar.');
  assert.match(v.error, /Fase do/);
  assert.equal(v.readOnly, true);
  assert.equal(JSON.stringify(t.e.state.demands), antes);
  assert.equal(t.leases.n, 0); // nem chegou ao provedor
  const c = await t.svc.complete(t.demandId);
  assert.match(c.error, /Fase do/);
  assert.equal(JSON.stringify(t.e.state.demands), antes);
});

test('discovery: concluir com respostas suficientes libera Gerar; reabrir volta a conversar', async () => {
  const t = await setup();
  await t.svc.send(t.demandId, '');
  const cedo = await t.svc.complete(t.demandId);
  assert.match(cedo.error, /ao menos/);
  assert.equal(cedo.status, 'open');
  for (let i = 1; i <= SCRIPT_MAX; i += 1) await t.svc.send(t.demandId, `Resposta ${i}.`);
  const v = t.svc.view(t.demandId);
  assert.equal(v.canComplete, true);
  const fim = await t.svc.send(t.demandId, 'concluir');
  assert.equal(fim.status, 'complete');
  assert.ok(fim.artifactTitle);
  assert.equal(convOf(t.e, t.demandId).status, 'complete');
  assert.ok(t.svc.phaseId(t.demandId));
  const nega = await t.svc.send(t.demandId, 'mais uma');
  assert.match(nega.error, /já foi concluída/);
  const re = await t.svc.reopen(t.demandId);
  assert.equal(re.status, 'open');
});

test('discovery: resolve acha a demanda pela chave, pelo foco ou explica o que falta', async () => {
  const t = await setup();
  const d = t.e.state.demands.find((x) => x.id === t.demandId);
  assert.deepEqual(t.svc.resolve(`@aidlc /discovery ${d.key} `, null), { demandId: t.demandId });
  assert.deepEqual(t.svc.resolve('', t.demandId), { demandId: t.demandId });
  assert.match(t.svc.resolve('@aidlc /discovery ZZZ-999 ', null).message, /nenhuma demanda|qual demanda|não tem/i);
});

test('discovery: sem as portas, a montagem falha', () => {
  assert.throws(() => createDiscoveryService({ engine: {}, act: () => {} }), /Portas faltando/);
});
