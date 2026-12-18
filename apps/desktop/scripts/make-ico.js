'use strict';
// Monta build/icon.ico a partir de build/icons/N.png (só fs e zlib).
// 256 entra como PNG; as demais como BMP de 32 bpp (BGRA, de baixo para cima, mais a máscara AND), compatível com o NSIS.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const LADOS = [16, 24, 32, 48, 64, 128, 256];
const build = path.join(__dirname, '..', 'build');
const ASSINATURA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

// Decodifica PNG 8 bits RGBA (color type 6, sem entrelaçamento) em { w, h, rgba }.
function decodificarPng(buf) {
  if (!buf.subarray(0, 8).equals(ASSINATURA)) throw new Error('Não é PNG');
  let off = 8, w = 0, h = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const tipo = buf.toString('latin1', off + 4, off + 8);
    const dados = buf.subarray(off + 8, off + 8 + len);
    if (tipo === 'IHDR') {
      w = dados.readUInt32BE(0); h = dados.readUInt32BE(4);
      const [prof, cor, , , entrelac] = [dados[8], dados[9], dados[10], dados[11], dados[12]];
      if (prof !== 8 || cor !== 6 || entrelac !== 0) throw new Error(`PNG não suportado (profundidade ${prof}, cor ${cor}, entrelaçamento ${entrelac})`);
    } else if (tipo === 'IDAT') idat.push(dados);
    else if (tipo === 'IEND') break;
    off += 12 + len;
  }
  const cru = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4;
  if (cru.length !== (stride + 1) * h) throw new Error('Tamanho dos dados do PNG inesperado');
  const rgba = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const filtro = cru[y * (stride + 1)];
    const lin = cru.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? rgba[y * stride + x - 4] : 0;
      const b = y > 0 ? rgba[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y > 0 ? rgba[(y - 1) * stride + x - 4] : 0;
      let v;
      switch (filtro) {
        case 0: v = lin[x]; break;
        case 1: v = lin[x] + a; break;
        case 2: v = lin[x] + b; break;
        case 3: v = lin[x] + ((a + b) >> 1); break;
        case 4: v = lin[x] + paeth(a, b, c); break;
        default: throw new Error(`Filtro PNG ${filtro} inválido`);
      }
      rgba[y * stride + x] = v & 255;
    }
  }
  return { w, h, rgba };
}

function bmp({ w, h, rgba }) {
  const cab = Buffer.alloc(40);
  cab.writeUInt32LE(40, 0);
  cab.writeInt32LE(w, 4);
  cab.writeInt32LE(h * 2, 8);
  cab.writeUInt16LE(1, 12);
  cab.writeUInt16LE(32, 14);
  const xor = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = ((h - 1 - y) * w + x) * 4;
      xor[d] = rgba[s + 2]; xor[d + 1] = rgba[s + 1]; xor[d + 2] = rgba[s]; xor[d + 3] = rgba[s + 3];
    }
  }
  const linhaAnd = Math.ceil(w / 32) * 4;
  const and = Buffer.alloc(linhaAnd * h); // zeros: a transparência vem do canal alfa
  return Buffer.concat([cab, xor, and]);
}

function montar() {
  const imagens = LADOS.map((n) => {
    const png = fs.readFileSync(path.join(build, 'icons', `${n}.png`));
    if (n === 256) return png;
    const dec = decodificarPng(png);
    if (dec.w !== n || dec.h !== n) throw new Error(`${n}.png tem ${dec.w}x${dec.h}`);
    return bmp(dec);
  });
  const cab = Buffer.alloc(6);
  cab.writeUInt16LE(1, 2);
  cab.writeUInt16LE(LADOS.length, 4);
  let off = 6 + 16 * LADOS.length;
  const entradas = LADOS.map((n, i) => {
    const e = Buffer.alloc(16);
    e[0] = n === 256 ? 0 : n;
    e[1] = n === 256 ? 0 : n;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(imagens[i].length, 8);
    e.writeUInt32LE(off, 12);
    off += imagens[i].length;
    return e;
  });
  const ico = Buffer.concat([cab, ...entradas, ...imagens]);
  fs.writeFileSync(path.join(build, 'icon.ico'), ico);
  console.log(`icon.ico ${ico.length} bytes`);
}

try { montar(); } catch (erro) {
  console.error('Falha ao montar o .ico:', erro.message);
  process.exit(1);
}
