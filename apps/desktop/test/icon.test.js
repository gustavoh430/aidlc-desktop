'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const build = path.join(__dirname, '..', 'build');
const ler = (...p) => fs.readFileSync(path.join(build, ...p));
const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function dimensoesPng(buf) {
  assert.ok(buf.subarray(0, 8).equals(ASSINATURA_PNG), 'assinatura PNG');
  assert.equal(buf.toString('latin1', 12, 16), 'IHDR');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

test('icon.svg usa o viewBox 1024, as cores da marca e nada de texto ou script', () => {
  const svg = ler('icon.svg').toString('utf8');
  assert.match(svg, /viewBox="0 0 1024 1024"/);
  assert.ok(svg.includes('#F5F5F4')); // fundo PACO
  assert.ok(/#cc092f/i.test(svg)); // acento do símbolo PACO
  assert.ok(!/<text/i.test(svg));
  assert.ok(!/<script/i.test(svg));
});

test('icon.png é um PNG de 1024x1024', () => {
  assert.deepEqual(dimensoesPng(ler('icon.png')), { w: 1024, h: 1024 });
});

test('icons/N.png tem N x N para todos os tamanhos', () => {
  for (const n of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    assert.deepEqual(dimensoesPng(ler('icons', `${n}.png`)), { w: n, h: n }, `${n}.png`);
  }
});

test('icon.ico tem cabeçalho ICO e 7 imagens (16 a 256)', () => {
  const ico = ler('icon.ico');
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 7);
  const lados = [];
  for (let i = 0; i < 7; i++) {
    const w = ico[6 + i * 16];
    lados.push(w === 0 ? 256 : w);
  }
  assert.deepEqual(lados, [16, 24, 32, 48, 64, 128, 256]);
});

test('icon.ico: 256 é PNG e as demais são BMP de 32 bpp com máscara AND', () => {
  const ico = ler('icon.ico');
  for (let i = 0; i < 7; i++) {
    const e = 6 + i * 16;
    const lado = ico[e] === 0 ? 256 : ico[e];
    const tam = ico.readUInt32LE(e + 8);
    const off = ico.readUInt32LE(e + 12);
    assert.ok(off + tam <= ico.length, 'entrada dentro do arquivo');
    if (lado === 256) {
      assert.ok(ico.subarray(off, off + 8).equals(ASSINATURA_PNG), '256 é PNG');
    } else {
      assert.equal(ico.readUInt32LE(off), 40, 'BITMAPINFOHEADER');
      assert.equal(ico.readInt32LE(off + 4), lado, 'biWidth');
      assert.equal(ico.readInt32LE(off + 8), lado * 2, 'biHeight é o dobro');
      assert.equal(ico.readUInt16LE(off + 14), 32, 'biBitCount');
    }
  }
});

test('icon.icns começa com "icns" e o tamanho do cabeçalho é o do arquivo', () => {
  const icns = ler('icon.icns');
  assert.equal(icns.toString('latin1', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
});

test('assets/tray: PNGs da bandeja (colorido e Template do macOS) em 1x e 2x', () => {
  const dir = path.join(__dirname, '..', 'assets', 'tray');
  for (const [nome, lado] of [['tray.png', 16], ['tray@2x.png', 32], ['trayTemplate.png', 16], ['trayTemplate@2x.png', 32]]) {
    assert.deepEqual(dimensoesPng(fs.readFileSync(path.join(dir, nome))), { w: lado, h: lado }, nome);
  }
});
