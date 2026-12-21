'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createChatStore } = require('../src/host/chat-store');
const { createChatService } = require('../src/host/chat-service');
const { toolsFor, READ_TOOLS } = require('../src/host/chat-tools');
const { createFakeProvider } = require('../../providers/src/fake');
const { asLlm } = require('../../providers/src/llm');

function fixture(t, provider = createFakeProvider({ script: {text: 'Resposta simulada.'} })) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paco-chat-'));
  const store = createChatStore({ file: path.join(dir, 'chat.json') });
  t.after(async () => { await store.flush(); fs.rmSync(dir,{recursive:true,force:true}); });
  let acquired = 0, released = 0;
  const integration = { status: async () => ({ok:true,demands:[]}) };
  const service = createChatService({store,integration,leaseProvider: () => {
    if (!provider) throw new Error('indisponível');
    acquired++;
    return { provider, release() { released++; } };
  },asLlm,model:()=>'',log(){},member:()=>({id:'u',name:'U'})});
  const id = store.create().id;
  return {store,service,id,counts:()=>[acquired,released]};
}
test('responde em streaming e guarda', async t => {
  const f=fixture(t); const chunks=[];
  await f.service.send({conversationId:f.id,text:'Olá',context:[],mode:'perguntar'},{onDelta:c=>chunks.push(c)});
  assert.ok(chunks.length);
  assert.equal(f.store.get(f.id).messages.at(-1).role,'agente');
  assert.deepEqual(f.counts(),[1,1]);
});
test('modo Perguntar tem apenas leitura e CLI não recebe ferramentas',()=>{
  assert.deepEqual(toolsFor({mode:'perguntar',providerKind:'falso',integration:{}}).defs.map(t=>t.name),READ_TOOLS);
  assert.equal(toolsFor({mode:'perguntar',providerKind:'cli',integration:{}}),null);
});
test('sem provedor dá NO_PROVIDER',async t=>{
  const f=fixture(t,null); let error;
  await f.service.send({conversationId:f.id,text:'Oi'},{onError:e=>error=e});
  assert.equal(error.code,'NO_PROVIDER');
});
test('cancelar persiste parcial e devolve empréstimo, segundo pedido recebe BUSY',async t=>{
  const f=fixture(t,createFakeProvider({script:{text:'x'.repeat(10000)}})); let second;
  const pending=f.service.send({conversationId:f.id,text:'Oi'},{onDelta:()=>f.service.cancel(f.id)});
  await f.service.send({conversationId:f.id,text:'segunda'},{onError:e=>second=e});
  await pending;
  assert.equal(second.code,'BUSY');
  assert.match(f.store.get(f.id).messages.at(-1).content,/\(interrompida\)$/);
  assert.deepEqual(f.counts(),[1,1]);
});
test('CLI informa capacidade de agente indisponível e devolve empréstimo', async t => {
  const provider = { ...createFakeProvider(), id:'cli' };
  const f=fixture(t,provider);
  const capabilities=await f.service.capabilities();
  assert.equal(capabilities.agent,false);
  assert.match(capabilities.reason,/CLI/);
  assert.deepEqual(f.counts(),[1,1]);
});
test('erro no streaming libera o provedor e limpa estado ocupado',async t=>{
  const f=fixture(t,{...createFakeProvider(),async stream(){throw new Error('falha simulada');}});
  let error;
  await f.service.send({conversationId:f.id,text:'Oi'},{onError:e=>error=e});
  assert.equal(error.code,'CHAT_ERROR');
  assert.equal(f.service.busy(f.id),false);
  assert.deepEqual(f.counts(),[1,1]);
});
test('pergunta vazia é recusada',async t=>{
  const f=fixture(t);let error;
  await f.service.send({conversationId:f.id,text:'  '},{onError:e=>error=e});
  assert.equal(error.code,'BAD_INPUT');
  assert.deepEqual(f.counts(),[0,0]);
});
test('cancelar durante disponibilidade pendente encerra e libera',async t=>{
  const f=fixture(t,{...createFakeProvider(),available:()=>new Promise(()=>{})});
  const pending=f.service.send({conversationId:f.id,text:'Oi'});
  f.service.cancel(f.id);
  await Promise.race([pending,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Não cancelou')),500))]);
  assert.deepEqual(f.counts(),[1,1]);
  assert.equal(f.service.busy(f.id),false);
});
