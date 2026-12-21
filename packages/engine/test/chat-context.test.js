'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CONTEXT_MAX, contextOptions, resolveContext, buildMessages } = require('../src/host/chat-context');

const integ = (content) => ({
  async readArtifact(p) { return { ok: true, fileName: `${p.fase}.md`, version: 2, state: 'approved', content: typeof content === 'function' ? content(p) : content }; },
  async status(p) { return { ok: true, demands: [{ key: p.demanda, title: 'Pix', phases: [{ key: 'discovery', name: 'Discovery', statusLabel: 'aprovada' }] }] }; },
});

test('artefato entra com o conteúdo lido', async () => {
  const r = await resolveContext([{ kind: 'artefato', demandKey: 'PIX-1', phaseKey: 'discovery' }], integ('# Discovery\nconteúdo X'));
  assert.match(r.text, /## PIX-1 · discovery/);
  assert.match(r.text, /conteúdo X/);
  assert.equal(r.cut, false);
});

test('corte em 60 KB', async () => {
  const r = await resolveContext([{ kind: 'artefato', demandKey: 'PIX-1', phaseKey: 'discovery' }], integ('a'.repeat(100 * 1024)));
  assert.equal(r.cut, true);
  assert.ok(Buffer.byteLength(r.text) <= CONTEXT_MAX);
});

test('demanda e fase entram pelo status; erro do serviço vira linha', async () => {
  const i = integ('x');
  const r = await resolveContext([{ kind: 'demanda', demandKey: 'PIX-1' }, { kind: 'fase', demandKey: 'PIX-1', phaseKey: 'discovery' }], i);
  assert.match(r.text, /## PIX-1 · Pix/);
  assert.match(r.text, /Discovery: aprovada/);
  const r2 = await resolveContext([{ kind: 'artefato', demandKey: 'PIX-9', phaseKey: 'x' }], { async readArtifact() { return { ok: false, code: 'NOT_FOUND', message: 'A fase x ainda não tem artefato.' }; } });
  assert.match(r2.text, /ainda não tem artefato/);
});

test('seleção leva o nome do arquivo', async () => {
  const r = await resolveContext([{ kind: 'selecao', text: 'linha 1', fileName: 'discovery.md' }], integ(''));
  assert.match(r.text, /## Seleção de discovery\.md/);
  assert.match(r.text, /linha 1/);
});

test('histórico mais antigo sai primeiro', () => {
  const history = [];
  for (let i = 0; i < 40; i++) history.push({ role: i % 2 ? 'agente' : 'pessoa', content: `msg${i} ` + 'z'.repeat(3000) });
  const [system, corpo] = buildMessages({ system: 'S', context: { text: '' }, history, question: 'Pergunta?' });
  assert.equal(system, 'S');
  assert.ok(Buffer.byteLength(corpo) <= CONTEXT_MAX);
  assert.ok(!corpo.includes('msg0 '));
  assert.ok(corpo.includes('msg39 '));
  assert.ok(corpo.indexOf('# Conversa até aqui') < corpo.indexOf('# Pergunta'));
});

test('a pergunta sempre entra inteira', () => {
  const pergunta = 'q'.repeat(8000);
  const [, corpo] = buildMessages({ system: 'S', context: { text: 'c'.repeat(70 * 1024) }, history: [{ role: 'pessoa', content: 'oi' }], question: pergunta });
  assert.ok(corpo.endsWith(pergunta));
  assert.ok(Buffer.byteLength(corpo) <= CONTEXT_MAX);
});

test('formato das falas e resultado de ferramenta cortado em 2000', () => {
  const [, corpo] = buildMessages({ system: 'S', context: { text: 'CTX' }, history: [
    { role: 'pessoa', content: 'a' }, { role: 'agente', content: 'b' },
    { role: 'ferramenta', content: '', tool: { name: 'ler_status', result: 'r'.repeat(5000) } },
  ], question: 'Q' });
  assert.match(corpo, /^# Contexto anexado\nCTX\n\n# Conversa até aqui\nPessoa: a\nAgente: b\nFerramenta ler_status: r+\n\n# Pergunta\nQ$/);
  assert.ok(!corpo.includes('r'.repeat(2001)));
});

test('opções do #: demanda em foco primeiro, suas fases e artefatos com versão', () => {
  const status = { ok: true, demands: [
    { key: 'PIX-2', title: 'Outra', phases: [{ key: 'discovery', name: 'Discovery', status: 'ready' }] },
    { key: 'PIX-1', title: 'Pix', phases: [{ key: 'discovery', name: 'Discovery', status: 'approved' }, { key: 'design', name: 'Design', status: 'locked' }] },
  ] };
  const o = contextOptions(status, 'PIX-1');
  assert.deepEqual(o[0], { kind: 'demanda', label: 'PIX-1 · Pix', demandKey: 'PIX-1' });
  assert.ok(o.some((x) => x.kind === 'fase' && x.demandKey === 'PIX-1' && x.phaseKey === 'design'));
  assert.ok(o.some((x) => x.kind === 'artefato' && x.phaseKey === 'discovery' && x.demandKey === 'PIX-1'));
  assert.ok(!o.some((x) => x.kind === 'artefato' && x.phaseKey === 'design'));
  assert.ok(o.some((x) => x.kind === 'demanda' && x.demandKey === 'PIX-2'));
  assert.deepEqual(contextOptions({ ok: false }, null), []);
});
