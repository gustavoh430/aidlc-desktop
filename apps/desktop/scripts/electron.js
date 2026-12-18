'use strict';
// Abre o Electron sem ELECTRON_RUN_AS_NODE (herdado do terminal do VS Code, faz o Electron subir como Node).
// Funciona igual no macOS e no Windows, ao contrário de `env -u`.
const { spawn } = require('node:child_process');
const path = require('node:path');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const filho = spawn(require('electron'), process.argv.slice(2), { cwd: path.resolve(__dirname, '..'), env, stdio: 'inherit' });
filho.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => filho.kill(s));
