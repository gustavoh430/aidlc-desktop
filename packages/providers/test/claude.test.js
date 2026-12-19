'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Anthropic = require('@anthropic-ai/sdk');
const { createClaudeProvider } = require('../src/claude');
const { createProvider } = require('../src');

const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-sonnet-5-5'];

/** Cliente falso: `respostas` é a fila de rodadas { chunks, message }; guarda cópias dos parâmetros. */
function fakeClient(respostas, { models = [], listError } = {}) {
  const chamadas = [];
  const streams = [];
  return {
    chamadas, streams,
    beta: { messages: { stream(params) {
      chamadas.push(JSON.parse(JSON.stringify(params)));
      const r = respostas.shift();
      const ouvintes = {};
      let abortou = false;
      let rejeitar;
      const s = {
        on(ev, fn) { ouvintes[ev] = fn; return s; },
        abort() { abortou = true; if (rejeitar) rejeitar(new Anthropic.APIUserAbortError()); },
        get abortou() { return abortou; },
        async finalMessage() {
          if (r.hang) return new Promise((_, rej) => { rejeitar = rej; });
          for (const c of r.chunks || []) { await new Promise((x) => setImmediate(x)); ouvintes.text && ouvintes.text(c, ''); }
          return r.message;
        },
      };
      streams.push(s);
      return s;
    } } },
    models: { list() {
      if (listError) return { async *[Symbol.asyncIterator]() { throw listError; } };
      const it = { async *[Symbol.asyncIterator]() { for (const m of models) yield m; }, then(res, rej) { return Promise.resolve({ data: models }).then(res, rej); } };
      return it;
    } },
  };
}

const texto = (t, extra = {}) => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn', ...extra });
const prov = (client, extra = {}) => createClaudeProvider({ makeClient: () => client, platform: 'darwin', log() {}, ...extra });

test('claude: junta os deltas e devolve o texto; a primeira mensagem vai em system', async () => {
  const c = fakeClient([{ chunks: ['Olá, ', 'mundo'], message: texto('Olá, mundo') }]);
  const p = prov(c);
  const vistos = [];
  const out = await p.stream({ name: 'claude-opus-5-5' }, ['SISTEMA', 'pedido 1', 'pedido 2'], (n, ch) => vistos.push([n, ch]));
  assert.equal(out, 'Olá, mundo');
  assert.deepEqual(vistos, [[5, 'Olá, '], [10, 'mundo']]);
  const req = c.chamadas[0];
  assert.equal(req.system, 'SISTEMA');
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.max_tokens, 64000);
  assert.deepEqual(req.messages, [{ role: 'user', content: 'pedido 1' }, { role: 'user', content: 'pedido 2' }]);
  assert.deepEqual(req.output_config, { effort: 'high' });
  assert.equal(req.tools, undefined);
});

test('claude: tool_use → tool_result com o mesmo id numa só mensagem, preservando o pensamento', async () => {
  const bloco1 = [
    { type: 'thinking', thinking: 'hmm', signature: 'sig' },
    { type: 'text', text: 'vou ler' },
    { type: 'tool_use', id: 'tu1', name: 'ler_arquivo', input: { caminho: 'a' } },
    { type: 'tool_use', id: 'tu2', name: 'ler_arquivo', input: { caminho: 'b' } },
  ];
  const c = fakeClient([
    { message: { content: bloco1, stop_reason: 'tool_use' } },
    { chunks: ['fim'], message: texto('fim') },
  ]);
  const invocadas = [];
  const tools = {
    defs: [{ name: 'ler_arquivo', description: 'lê', inputSchema: { type: 'object', properties: { caminho: { type: 'string' } } } }],
    invoke: async (name, input) => { invocadas.push([name, input.caminho]); return `conteudo ${input.caminho}`; },
  };
  const out = await prov(c).stream({ name: 'claude-opus-5-5' }, ['S', 'p'], null, { tools });
  assert.equal(out, 'fim');
  assert.deepEqual(invocadas, [['ler_arquivo', 'a'], ['ler_arquivo', 'b']]);
  assert.deepEqual(c.chamadas[0].tools, [{ name: 'ler_arquivo', description: 'lê', input_schema: { type: 'object', properties: { caminho: { type: 'string' } } } }]);
  const msgs = c.chamadas[1].messages;
  assert.deepEqual(msgs[1], { role: 'assistant', content: bloco1 }); // conteúdo inteiro, sem alterar
  assert.equal(msgs.length, 3);
  assert.deepEqual(msgs[2], { role: 'user', content: [
    { type: 'tool_result', tool_use_id: 'tu1', content: 'conteudo a' },
    { type: 'tool_result', tool_use_id: 'tu2', content: 'conteudo b' },
  ] });
});

test('claude: fallbacks só nos modelos da lista; sem thinking nem tool_choice', async () => {
  for (const m of [...FALLBACK_MODELS, 'claude-haiku-4-5', 'outro']) {
    const c = fakeClient([{ message: texto('x') }]);
    await prov(c).stream({ name: m }, ['S', 'p'], null, { tools: { defs: [{ name: 't' }], invoke: async () => '' } });
    const req = c.chamadas[0];
    if (FALLBACK_MODELS.includes(m)) {
      assert.deepEqual(req.betas, ['server-side-fallback-2026-07-01'], m);
      assert.equal(req.fallbacks, 'default', m);
    } else {
      assert.equal(req.betas, undefined, m);
      assert.equal(req.fallbacks, undefined, m);
    }
    assert.ok(!('thinking' in req) && !('tool_choice' in req), m);
  }
});

test('claude: abortar chama stream.abort e lança "cancelada"', async () => {
  const c = fakeClient([{ hang: true }]);
  const ac = new AbortController();
  const p = prov(c).stream({ name: 'claude-opus-5-5' }, ['S', 'p'], null, { signal: ac.signal });
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(p, { message: 'cancelada' });
  assert.equal(c.streams[0].abortou, true);
  // já abortado antes de começar: nem abre o stream
  const c2 = fakeClient([{ message: texto('x') }]);
  await assert.rejects(prov(c2).stream({ name: 'm' }, ['S', 'p'], null, { signal: ac.signal }), { message: 'cancelada' });
  assert.equal(c2.chamadas.length, 0);
});

test('claude: cancelar durante as ferramentas não roda as restantes', async () => {
  const ac = new AbortController();
  const c = fakeClient([{ message: { content: [
    { type: 'tool_use', id: 'a', name: 'executar_comando', input: { n: 1 } },
    { type: 'tool_use', id: 'b', name: 'executar_comando', input: { n: 2 } },
  ], stop_reason: 'tool_use' } }]);
  const rodou = [];
  const tools = { defs: [{ name: 'executar_comando' }], invoke: async (n, i) => { rodou.push(i.n); ac.abort(); return 'ok'; } };
  await assert.rejects(prov(c).stream({ name: 'm' }, ['S', 'p'], null, { signal: ac.signal, tools }), { message: 'cancelada' });
  assert.deepEqual(rodou, [1]);
});

test('claude: max_tokens e refusal viram os erros exatos', async () => {
  const a = fakeClient([{ message: { content: [{ type: 'text', text: 'x' }], stop_reason: 'max_tokens' } }]);
  await assert.rejects(prov(a).stream({ name: 'm' }, ['S', 'p']), { message: 'a resposta passou do limite de tamanho do modelo' });
  const b = fakeClient([{ message: { content: [], stop_reason: 'refusal' } }]);
  await assert.rejects(prov(b).stream({ name: 'm' }, ['S', 'p']), { message: 'o modelo recusou o pedido' });
});

test('claude: available com os textos exatos (darwin e win32)', async () => {
  const auth = () => new Anthropic.AuthenticationError(401, undefined, 'invalid', new Headers());
  const darwin = await prov(fakeClient([], { listError: auth() }), { platform: 'darwin' }).available();
  assert.deepEqual(darwin, { ok: false, motivo: 'Claude: entre com "ant auth login" (conta do Console). Uma chave em ANTHROPIC_API_KEY só vale se o app for aberto pelo terminal.' });
  const win = await prov(fakeClient([], { listError: auth() }), { platform: 'win32' }).available();
  assert.deepEqual(win, { ok: false, motivo: 'Claude: entre com "ant auth login" (conta do Console) ou defina ANTHROPIC_API_KEY.' });
  const semCred = await prov(fakeClient([], { listError: new Anthropic.CredentialsError('sem credencial') }), { platform: 'linux' }).available();
  assert.equal(semCred.motivo, win.motivo);
  const credito = new Anthropic.BadRequestError(400, undefined, 'Your credit balance is too low to access the API', new Headers());
  assert.deepEqual(await prov(fakeClient([], { listError: credito })).available(), { ok: false, motivo: 'Claude: a organização do Console está sem créditos.' });
  const conexao = new Anthropic.APIConnectionError({ message: 'x' });
  assert.deepEqual(await prov(fakeClient([], { listError: conexao })).available(), { ok: false, motivo: 'Claude: sem conexão com a API.' });
  assert.deepEqual(await prov(fakeClient([], { models: [{ id: 'm', display_name: 'M' }] })).available(), { ok: true });
});

test('claude: o mesmo erro de credencial aparece ao transmitir', async () => {
  const c = fakeClient([]);
  c.beta.messages.stream = () => { throw new Anthropic.AuthenticationError(401, undefined, 'invalid', new Headers()); };
  await assert.rejects(prov(c, { platform: 'win32' }).stream({ name: 'm' }, ['S', 'p']), { message: 'Claude: entre com "ant auth login" (conta do Console) ou defina ANTHROPIC_API_KEY.' });
});

test('claude: pickModel auto/ausente → claude-opus-5-5; listModels usa display_name', async () => {
  const p = prov(fakeClient([], { models: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }, { id: 'b', display_name: 'B' }] }));
  assert.deepEqual(await p.pickModel(null), { name: 'claude-opus-5-5' });
  assert.deepEqual(await p.pickModel(undefined), { name: 'claude-opus-5-5' });
  assert.deepEqual(await p.pickModel('auto'), { name: 'claude-opus-5-5' });
  assert.deepEqual(await p.pickModel('claude-sonnet-5-5'), { name: 'claude-sonnet-5-5' });
  assert.deepEqual(await p.listModels(), [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, { id: 'b', name: 'B' }]);
  assert.equal(p.id, 'claude');
  assert.equal(p.label, 'Claude');
});

test('claude: nenhuma linha de log contém sk-ant nem o valor de ANTHROPIC_API_KEY definido no teste', async () => {
  const chave = 'sk-ant-api03-SEGREDO-DO-TESTE';
  const antes = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = chave;
  try {
    const linhas = [];
    const log = (l) => linhas.push(String(l));
    const err = new Anthropic.AuthenticationError(401, undefined, `invalid x-api-key ${chave}`, new Headers());
    const c = fakeClient([]);
    c.beta.messages.stream = () => { throw err; };
    c.models.list = () => ({ async *[Symbol.asyncIterator]() { throw err; } });
    const p = prov(c, { log });
    const r = await p.available();
    await assert.rejects(p.stream({ name: 'claude-opus-5-5' }, ['S', 'p']));
    const ok = fakeClient([{ chunks: ['a'], message: texto('a') }]);
    await prov(ok, { log }).stream({ name: 'claude-opus-5-5' }, ['S', 'p']);
    assert.ok(linhas.length > 0);
    for (const l of [...linhas, JSON.stringify(r)]) assert.ok(!l.includes('sk-ant') && !l.includes(chave), l);
  } finally { if (antes === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = antes; }
});

test('createProvider("claude") devolve o provedor Claude', () => {
  const p = createProvider('claude', { makeClient: () => fakeClient([]) });
  assert.equal(p.id, 'claude');
});

test('claude: complete envia uma só fala do usuário, sem system nem tools, e cancela por signal', async () => {
  const c = fakeClient([{ chunks: ['ok'], message: texto('ok') }]);
  assert.equal(await prov(c).complete({ name: 'claude-opus-5-5' }, 'oi'), 'ok');
  const req = c.chamadas[0];
  assert.deepEqual(req.messages, [{ role: 'user', content: 'oi' }]);
  assert.ok(!('system' in req) && !('tools' in req));
  const h = fakeClient([{ hang: true }]);
  const ac = new AbortController();
  const pr = prov(h).complete({ name: 'm' }, 'oi', { signal: ac.signal });
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(pr, { message: 'cancelada' });
  assert.equal(h.streams[0].abortou, true);
  const e = fakeClient([]);
  e.beta.messages.stream = () => { throw new Anthropic.APIConnectionError({ message: 'x' }); };
  await assert.rejects(prov(e).complete({ name: 'm' }, 'oi'), { message: 'Claude: sem conexão com a API.' });
});

test('claude: erros da API desconhecidos viram pt-BR com a primeira linha mascarada', async () => {
  const chave = 'sk-ant-api03-SEGREDO';
  const casos = [
    [new Anthropic.RateLimitError(429, undefined, `{"type":"error","error":{"message":"rate ${chave}"}}`, new Headers()), 'Claude: limite de requisições atingido; tente de novo em instantes.'],
    [new Anthropic.APIError(529, undefined, '{"type":"error","error":{"type":"overloaded_error"}}', new Headers()), 'Claude: a API está sobrecarregada; tente de novo em instantes.'],
    [new Anthropic.PermissionDeniedError(403, undefined, '{"error":"forbidden"}', new Headers()), 'Claude: a conta não tem permissão para este modelo ou recurso.'],
  ];
  for (const [err, esperado] of casos) {
    assert.equal((await prov(fakeClient([], { listError: err })).available()).motivo, esperado);
    const c = fakeClient([]);
    c.beta.messages.stream = () => { throw err; };
    await assert.rejects(prov(c).stream({ name: 'm' }, ['S', 'p']), { message: esperado });
  }
  const outro = new Anthropic.APIError(500, undefined, `linha um ${chave}\nlinha dois`, new Headers());
  const m = (await prov(fakeClient([], { listError: outro })).available()).motivo;
  assert.match(m, /^Claude: erro da API \(500\): /);
  assert.ok(!m.includes(chave) && !m.includes('linha dois') && m.length < 260, m);
});
