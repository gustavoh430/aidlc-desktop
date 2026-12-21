'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChatStore, LIMITS } = require('../src/host/chat-store');

function pasta() { return fs.mkdtempSync(path.join(os.tmpdir(), 'chats-')); }
function novo(dir, extra) {
  let t = 1000; let n = 0;
  return createChatStore({ file: path.join(dir, 'chats.json'), now: () => ++t, newId: () => `c${++n}`, ...extra });
}

test('cria e lista', async () => {
  const s = novo(pasta());
  const a = s.create();
  const b = s.create();
  assert.equal(a.title, 'Nova conversa');
  assert.deepEqual(s.list().map((x) => x.id), [b.id, a.id]);
  assert.deepEqual(Object.keys(s.list()[0]).sort(), ['id', 'title', 'updatedAt']);
  await s.flush();
});

test('título das primeiras palavras', () => {
  const s = novo(pasta());
  const c = s.create();
  const r = s.append(c.id, { role: 'pessoa', content: 'Resuma o artefato da Discovery da PIX-1, por favor, com detalhes' });
  assert.ok(r.title.length <= LIMITS.title);
  assert.ok(r.title.endsWith('…'));
  assert.ok(r.title.startsWith('Resuma o artefato da Discovery'));
  const r2 = s.append(c.id, { role: 'pessoa', content: 'Outra coisa' });
  assert.equal(r2.title, r.title);
  const d = s.create();
  assert.equal(s.append(d.id, { role: 'pessoa', content: 'Oi' }).title, 'Oi');
});

test('corta texto da pessoa acima de 8000', () => {
  const s = novo(pasta());
  const c = s.create();
  assert.throws(() => s.append(c.id, { role: 'pessoa', content: 'x'.repeat(8001) }), (e) => e.code === 'TOO_LONG');
  s.append(c.id, { role: 'pessoa', content: 'x'.repeat(8000) });
  s.append(c.id, { role: 'agente', content: 'y'.repeat(20000) }); // o limite vale só para a pessoa
});

test('acima de 200 mensagens descarta as mais antigas', () => {
  const s = novo(pasta());
  const c = s.create();
  for (let i = 0; i < 205; i++) s.append(c.id, { role: 'agente', content: `m${i}` });
  const m = s.get(c.id).messages;
  assert.equal(m.length, LIMITS.messages);
  assert.equal(m[0].content, 'm5');
  assert.equal(m[199].content, 'm204');
});

test('acima de 200 conversas descarta a menos recente', () => {
  const s = novo(pasta());
  const primeira = s.create();
  for (let i = 0; i < 200; i++) s.create();
  assert.equal(s.list().length, LIMITS.conversations);
  assert.equal(s.get(primeira.id), null);
});

test('persiste e relê de outro store no mesmo arquivo', async () => {
  const dir = pasta();
  const s = novo(dir);
  const c = s.create();
  s.append(c.id, { role: 'pessoa', content: 'Olá' });
  s.append(c.id, { role: 'ferramenta', content: 'ok', tool: { name: 'ler_status', args: {}, status: 'ok', result: 'ok' } });
  s.rename(c.id, 'Renomeada');
  const x = s.create();
  assert.equal(s.remove(x.id), true);
  assert.equal(s.remove('nada'), false);
  await s.flush();
  const outro = novo(dir);
  assert.equal(outro.list().length, 1);
  const g = outro.get(c.id);
  assert.equal(g.title, 'Renomeada');
  assert.equal(g.messages.length, 2);
  assert.equal(g.messages[1].tool.name, 'ler_status');
});

test('arquivo corrompido vira lista vazia e é preservado como chats.json.corrompido', () => {
  const dir = pasta();
  fs.writeFileSync(path.join(dir, 'chats.json'), '{ quebrado');
  const s = novo(dir);
  assert.deepEqual(s.list(), []);
  assert.equal(fs.readFileSync(path.join(dir, 'chats.json.corrompido'), 'utf8'), '{ quebrado');
});

test('conversa inexistente e papel inválido dão erro', () => {
  const s = novo(pasta());
  assert.throws(() => s.append('nada', { role: 'pessoa', content: 'a' }), (e) => e.code === 'NOT_FOUND');
  const c = s.create();
  assert.throws(() => s.append(c.id, { role: 'admin', content: 'a' }), (e) => e.code === 'BAD_INPUT');
});

test('falha de gravação pode ser detectada e repetida',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-chat-fail-'));
  try{
    const broken=path.join(dir,'blocked');
    fs.writeFileSync(broken,'x');
    const store=createChatStore({file:path.join(broken,'chats.json')});
    const id=store.create().id;
    await assert.rejects(store.flush());
    fs.unlinkSync(broken);
    await store.retryFailed();
    await store.flush();
    assert.equal(createChatStore({file:path.join(broken,'chats.json')}).get(id).id,id);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
