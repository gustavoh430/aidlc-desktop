'use strict';
// Gera build/icon.png e build/icons/N.png a partir de build/icon.svg com o próprio Electron.
// Cada tamanho é desenhado num <canvas> próprio (nada de capturePage, que depende de DPI).
// Rode por `node scripts/electron.js scripts/render-icon.js`. Sai com 0 em sucesso e 1 em qualquer falha.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const TAMANHOS = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const build = path.join(__dirname, '..', 'build');

async function renderizar() {
  const svg = fs.readFileSync(path.join(build, 'icon.svg'), 'utf8');
  const janela = new BrowserWindow({
    show: false,
    width: 64,
    height: 64,
    webPreferences: { offscreen: false, sandbox: true, contextIsolation: true },
  });
  await janela.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset="utf-8"><body></body>'));
  const dataUrlSvg = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const script = `(async () => {
    const img = new Image();
    img.src = ${JSON.stringify(dataUrlSvg)};
    await img.decode();
    const saida = {};
    for (const n of ${JSON.stringify(TAMANHOS)}) {
      const c = document.createElement('canvas');
      c.width = n; c.height = n;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, n, n);
      ctx.drawImage(img, 0, 0, n, n);
      saida[n] = c.toDataURL('image/png');
    }
    return saida;
  })()`;
  const resultado = await janela.webContents.executeJavaScript(script);
  janela.destroy();

  fs.mkdirSync(path.join(build, 'icons'), { recursive: true });
  for (const n of TAMANHOS) {
    const dataUrl = resultado[n];
    const prefixo = 'data:image/png;base64,';
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefixo)) throw new Error(`Sem PNG para ${n}px`);
    const png = Buffer.from(dataUrl.slice(prefixo.length), 'base64');
    fs.writeFileSync(path.join(build, 'icons', `${n}.png`), png);
    if (n === 1024) fs.writeFileSync(path.join(build, 'icon.png'), png);
    console.log(`icons/${n}.png ${png.length} bytes`);
  }
}

app.whenReady().then(renderizar).then(
  () => app.exit(0),
  (erro) => {
    console.error('Falha ao gerar os ícones:', erro && erro.stack ? erro.stack : erro);
    app.exit(1);
  },
);
