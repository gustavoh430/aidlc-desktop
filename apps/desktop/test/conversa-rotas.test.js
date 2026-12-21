'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validarConversa } = require('../src/conversa-validar');
const msg = (command, extra={}) => ({type:'host',command,...extra});
test('comandos válidos da conversa',()=>{
  for(const value of [
    msg('conversaReady'),msg('conversaNova'),msg('conversaOpcoes'),
    msg('conversaEnviar',{text:'Oi',context:[],mode:'perguntar'}),
    msg('conversaParar',{conversationId:'a'}),msg('conversaAbrir',{conversationId:'a'}),
    msg('conversaRenomear',{conversationId:'a',title:'Teste'}),msg('conversaApagar',{conversationId:'a'}),
    msg('openExternal',{url:'https://example.com'})
  ]) assert.equal(validarConversa(value).ok,true);
});
test('rejeita dados inválidos',()=>{
  const base={text:'Oi',context:[],mode:'perguntar'};
  for(const extra of [{text:''},{text:'a'.repeat(8001)},{mode:'admin'},{context:Array(11).fill({kind:'demanda',demandKey:'x'})},{context:[{kind:'arquivo'}]},{conversationId:'x'.repeat(65)},{type:'ui'}]) {
    assert.equal(validarConversa(msg('conversaEnviar',{...base,...extra})).ok,false);
  }
  assert.equal(validarConversa(msg('openExternal',{url:'javascript:alert(1)'})).ok,false);
});
test('conversaDecidir valida os três estados e o identificador',()=>{
 for(const decision of ['permitir','conversa','recusar'])assert.equal(validarConversa(msg('conversaDecidir',{conversationId:'c',requestId:'r',decision})).ok,true);
 assert.equal(validarConversa(msg('conversaDecidir',{conversationId:'c',requestId:'r',decision:'admin'})).ok,false);
});
