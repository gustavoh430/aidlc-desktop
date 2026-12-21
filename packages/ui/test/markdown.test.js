'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseMarkdown}=require('../media/markdown');
test('HTML é texto e links perigosos não viram links',()=>{
 const blocks=parseMarkdown('<script>alert(1)</script>\n\n[x](javascript:alert)');
 assert.equal(blocks[0].inl[0].text,'<script>alert(1)</script>');
 assert.ok(blocks.every(b=>b.inl.every(x=>x.t!=='link')));
});
test('links válidos e limite de tamanho',()=>{
 assert.equal(parseMarkdown('[site](https://example.org)')[0].inl[0].t,'link');
 assert.ok(parseMarkdown('[x](https://example.org/'+'a'.repeat(3000)+')')[0].inl.every(x=>x.t!=='link'));
});
test('blocos de código, listas e formatação',()=>{
 const b=parseMarkdown('# Título\n\n```js\nconst x=1;\n```\n\n- item\n- outro\n\n1. um\n2. dois\n\n**forte** e `código`');
 assert.deepEqual(b.map(x=>x.t),['h','code','ul','ol','p']);
 assert.equal(b[1].lang,'js');
 assert.deepEqual(b.at(-1).inl.map(x=>x.t),['strong','text','code']);
});
