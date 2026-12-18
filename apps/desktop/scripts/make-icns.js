'use strict';
// Gera build/icon.icns com o iconutil (só macOS), a partir de build/icons/N.png.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.platform !== 'darwin') {
  console.log('iconutil só existe no macOS: icon.icns não foi regenerado (o arquivo commitado continua valendo).');
  process.exit(0);
}
const build = path.join(__dirname, '..', 'build');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-iconset-'));
const iconset = path.join(tmp, 'icon.iconset');
try {
  fs.mkdirSync(iconset);
  const mapa = [['icon_16x16', 16], ['icon_16x16@2x', 32], ['icon_32x32', 32], ['icon_32x32@2x', 64], ['icon_128x128', 128],
    ['icon_128x128@2x', 256], ['icon_256x256', 256], ['icon_256x256@2x', 512], ['icon_512x512', 512], ['icon_512x512@2x', 1024]];
  for (const [nome, n] of mapa) fs.copyFileSync(path.join(build, 'icons', `${n}.png`), path.join(iconset, `${nome}.png`));
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(build, 'icon.icns')], { stdio: 'inherit' });
  console.log(`icon.icns ${fs.statSync(path.join(build, 'icon.icns')).size} bytes`);
} catch (erro) {
  console.error('Falha ao gerar o .icns:', erro.message);
  process.exit(1);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
