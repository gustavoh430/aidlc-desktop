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
test('cancelar aguarda operação de ferramenta já despachada e libera lease após limpeza',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-chat-mutation-'));
  const store=createChatStore({file:path.join(dir,'chat.json')});
  t.after(async()=>{await store.flush();fs.rmSync(dir,{recursive:true,force:true});});
  const id=store.create().id;
  let release=0,finish,started;
  const entered=new Promise(resolve=>{started=resolve;});
  const provider=createFakeProvider({script:{tool:{name:'executar_fase',input:{demanda:'PIX-1',fase:'discovery'}},text:'Fim'}});
  const service=createChatService({store,integration:{},leaseProvider:()=>({provider,release(){release++;}}),asLlm,model:()=>'',member:()=>({id:'a',epoch:1}),confirm:async()=>'permitir',dispatchAs:async()=>{started();return new Promise(resolve=>{finish=resolve;});}});
  const operation=service.send({conversationId:id,text:'Executar',mode:'agente',context:[]});
  await entered;service.cancel(id);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(service.busy(id),true);
  assert.equal(release,0);
  finish({ok:true});await operation;
  assert.equal(release,1);
  assert.ok(store.get(id).messages.some(m=>m.tool?.status==='feita'));
});
test('identidade é capturada antes da disponibilidade',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'paco-chat-member-'));
  const store=createChatStore({file:path.join(dir,'chat.json')});
  t.after(async()=>{await store.flush();fs.rmSync(dir,{recursive:true,force:true});});
  const id=store.create().id;let current={id:'a',epoch:1},available,seen;
  const provider={...createFakeProvider({script:{tool:{name:'executar_fase',input:{demanda:'PIX-1',fase:'discovery'}},text:'Fim'}}),available:()=>new Promise(resolve=>{available=resolve;})};
  const service=createChatService({store,integration:{},leaseProvider:()=>({provider,release(){}}),asLlm,model:()=>'',member:()=>current,confirm:async()=>'permitir',dispatchAs:async m=>{seen=m;return {ok:false,code:'FORBIDDEN'};}});
  const pending=service.send({conversationId:id,text:'Executar',mode:'agente',context:[]});
  current={id:'b',epoch:2};available({ok:true});await pending;
  assert.deepEqual(seen,{id:'a',epoch:1});
});
