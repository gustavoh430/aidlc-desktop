'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createChatConfirm}=require('../src/conversa-decidir');
test('resolve apenas a decisão pendente certa',async()=>{
 const events=[];const c=createChatConfirm({send:e=>events.push(e)});
 const p=c.confirm({conversationId:'c',requestId:'r',tool:'executar_fase'});
 assert.equal(events[0].card.status,'aguardando');
 assert.equal(c.decide('other','r','permitir'),false);
 assert.equal(c.decide('c','r','admin'),false);
 assert.equal(c.decide('c','r','permitir'),true);
 assert.equal(await p,'permitir');
 assert.equal(c.decide('c','r','permitir'),false);
});
test('timeout recusa sozinho',async()=>{
 const c=createChatConfirm({send(){},timeoutMs:5});
 assert.equal(await c.confirm({conversationId:'c',requestId:'r'}),'recusar');
});
test('cancelAll recusa os pendentes da conversa e depois todos',async()=>{
 const c=createChatConfirm({send(){}});
 const p=c.confirm({conversationId:'c',requestId:'a'}),q=c.confirm({conversationId:'d',requestId:'b'});
 c.cancelAll('c');assert.equal(await p,'recusar');assert.equal(c.decide('c','a','permitir'),false);
 c.cancelAll();assert.equal(await q,'recusar');
});
