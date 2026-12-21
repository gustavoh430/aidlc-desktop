'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {toolsFor,ACT_TOOLS,READ_TOOLS}=require('../src/host/chat-tools');
function fixture(decisions=['permitir']){
 const calls=[], confirms=[];
 const tools=toolsFor({mode:'agente',providerKind:'falso',integration:{},member:{id:'a'},conversationId:'c',permissions:new Set(),confirm:async req=>{confirms.push(req);return decisions.shift()||'permitir';},dispatchAs:async (member,action,args)=>{calls.push({member,action,args});return {ok:true};}});
 return {tools,calls,confirms};
}
test('Perguntar não expõe mutações',()=>assert.deepEqual(toolsFor({mode:'perguntar',providerKind:'falso',integration:{}}).defs.map(x=>x.name),READ_TOOLS));
test('permitir executa só após confirmação',async()=>{
 const f=fixture();await f.tools.invoke('executar_fase',{demanda:'PIX-1',fase:'discovery'});
 assert.equal(f.confirms.length,1);assert.equal(f.calls[0].action,'phase.run');assert.deepEqual(f.calls[0].args,{demanda:'PIX-1',fase:'discovery'});
});
test('permissão nesta conversa vale apenas para ferramenta escolhida',async()=>{
 const f=fixture(['conversa','recusar']);const args={demanda:'PIX-1',fase:'discovery'};
 await f.tools.invoke('executar_fase',args);await f.tools.invoke('executar_fase',args);
 assert.match(await f.tools.invoke('cancelar_execucao',args),/recusou/);
 assert.equal(f.confirms.length,2);assert.equal(f.calls.length,2);
});
test('recusa e ferramentas proibidas não despacham',async()=>{
 const f=fixture(['recusar']);assert.match(await f.tools.invoke('executar_fase',{demanda:'PIX-1',fase:'discovery'}),/recusou/);
 assert.match(await f.tools.invoke('aprovar_fase',{}),/indisponível|desconhecida/);assert.equal(f.calls.length,0);
 assert.ok(Object.values(ACT_TOOLS).every(x=>!['phase.approve','phase.reject','phase.reopen','demand.cancel','draft.publish'].includes(x.action)));
});
test('entrega grande recusada antes do cartão',async()=>{
 const f=fixture();assert.match(await f.tools.invoke('entregar_artefato',{demanda:'PIX-1',fase:'discovery',conteudo:'a'.repeat(204801)}),/200 KB/);assert.equal(f.confirms.length,0);
});
test('rascunho destrava após erro',async()=>{
 const calls=[];
 const tools=toolsFor({mode:'agente',providerKind:'falso',integration:{},member:{id:'a'},conversationId:'c',permissions:new Set(),confirm:async()=>'permitir',dispatchAs:async(m,a)=>{calls.push(a);return a==='artifact.saveVersion'?{ok:false,code:'LOCKED',message:'Trava'}:{ok:true};}});
 assert.match(await tools.invoke('salvar_rascunho_artefato',{demanda:'PIX-1',fase:'discovery',conteudo:'Texto'}),/LOCKED/);
 assert.deepEqual(calls,['artifact.lock','artifact.saveVersion','artifact.unlock']);
});
test('abortar enquanto cartão aguarda impede despacho',async()=>{
 let calls=0;const controller=new AbortController();
 const tools=toolsFor({mode:'agente',providerKind:'falso',integration:{},member:{id:'a'},conversationId:'c',permissions:new Set(),signal:controller.signal,confirm:()=>new Promise(()=>{}),dispatchAs:async()=>{calls++;return {ok:true};}});
 const result=tools.invoke('executar_fase',{demanda:'PIX-1',fase:'discovery'});controller.abort();
 assert.match(await result,/recusou/);assert.equal(calls,0);
});
test('salvar bem sucedido não libera uma trava posterior',async()=>{
 const calls=[]; const tools=toolsFor({mode:'agente',providerKind:'falso',integration:{},member:{id:'a'},confirm:async()=>'permitir',dispatchAs:async(m,a)=>{calls.push(a);return {ok:true,result:{lock:{id:'l',baseVersion:1}}};}});
 await tools.invoke('salvar_rascunho_artefato',{demanda:'PIX-1',fase:'discovery',conteudo:'Texto'});
 assert.deepEqual(calls,['artifact.lock','artifact.saveVersion']);
});
