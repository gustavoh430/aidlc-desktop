'use strict';
// Gera build/icon.png e build/icons/N.png a partir de build/icon.svg (e a bandeja Template de build/tray-template.svg) com o próprio Electron.
// Cada tamanho é desenhado num <canvas> próprio (nada de capturePage, que depende de DPI).
// Rode por `node scripts/electron.js scripts/render-icon.js`. Sai com 0 em sucesso e 1 em qualquer falha.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const TAMANHOS = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const build = path.join(__dirname, '..', 'build');
const tray = path.join(__dirname, '..', 'assets', 'tray');
// Ícones da bandeja: `tray` colorido (Windows/Linux) e `trayTemplate` monocromático (macOS, o nome termina em Template), em 1x e 2x.
const TRAY = [['tray', 16], ['tray@2x', 32], ['trayTemplate', 16], ['trayTemplate@2x', 32]];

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
  // Template: desenho próprio em preto sobre transparente (o macOS pinta conforme o tema da barra de menus).
  const svgTemplate = fs.readFileSync(path.join(build, 'tray-template.svg'), 'utf8');
  if (svgTemplate.includes('url(#')) throw new Error('tray-template.svg não pode usar gradiente nem máscara');
  const dataUrlTemplate = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgTemplate);
  const script = `(async () => {
    const carregar = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i; };
    const img = await carregar(${JSON.stringify(dataUrlSvg)});
    const imgTemplate = await carregar(${JSON.stringify(dataUrlTemplate)});
    const saida = {};
    for (const [nome, n] of ${JSON.stringify(TRAY)}) {
      const c = document.createElement('canvas');
      c.width = n; c.height = n;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, n, n);
      ctx.drawImage(nome.startsWith('trayTemplate') ? imgTemplate : img, 0, 0, n, n);
      saida[nome] = c.toDataURL('image/png');
    }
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

  fs.mkdirSync(tray, { recursive: true });
  for (const [nome] of TRAY) {
    const dataUrl = resultado[nome];
    const prefixo = 'data:image/png;base64,';
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefixo)) throw new Error(`Sem PNG para ${nome}`);
    const png = Buffer.from(dataUrl.slice(prefixo.length), 'base64');
    fs.writeFileSync(path.join(tray, `${nome}.png`), png);
    console.log(`tray/${nome}.png ${png.length} bytes`);
  }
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
