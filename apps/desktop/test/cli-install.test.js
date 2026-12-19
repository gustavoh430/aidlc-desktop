'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { findNode, launcherFor, installCli, mcpConfig, copyMcpConfig, resolveCliPath, SEM_NODE, SEM_APLICATIVOS } = require('../src/cli-install');

const TEXTO_NODE = 'O comando aidlc precisa do Node 22 ou mais novo. Instale em https://nodejs.org e tente de novo.';
const TEXTO_VOLUME = 'Mova o AI-DLC Workbench para Aplicativos e abra de novo antes de instalar o comando.';

// fs falso: `which` só precisa de accessSync; o instalador, de mkdirSync/writeFileSync/chmodSync.
function fakeFs(existentes = []) {
  const gravados = [];
  const set = new Set(existentes);
  return {
    gravados,
    constants: { X_OK: 1 },
    accessSync: (p) => { if (!set.has(p)) throw new Error('ENOENT'); },
    mkdirSync: (p, o) => { gravados.push({ op: 'mkdir', p, o }); },
    writeFileSync: (p, c, o) => { gravados.push({ op: 'write', p, c, o }); },
    chmodSync: (p, m) => { gravados.push({ op: 'chmod', p, m }); },
  };
}
const execNode = (versao = 'v22.3.0') => async (file, args) => {
  if (args && args[0] === '--version') return { stdout: `${versao}\n` };
  throw new Error(`exec inesperado: ${file} ${args}`);
};

test('findNode: primeiro node do PATH com a versão; null sem node ou com versão < 22', async () => {
  const fs = fakeFs(['/opt/n/node', '/usr/bin/node']);
  const r = await findNode({ platform: 'darwin', env: { PATH: '/x:/opt/n:/usr/bin' }, exec: execNode(), fs });
  assert.deepEqual(r, { path: '/opt/n/node', version: '22.3.0' });
  assert.equal(await findNode({ platform: 'darwin', env: { PATH: '/x' }, exec: execNode(), fs }), null);
  assert.equal(await findNode({ platform: 'darwin', env: { PATH: '/opt/n' }, exec: execNode('v20.11.1'), fs }), null);
  assert.equal(await findNode({ platform: 'darwin', env: { PATH: '/opt/n' }, exec: async () => { throw new Error('x'); }, fs }), null);
  const w = await findNode({ platform: 'win32', env: { Path: 'C:\\n', PATHEXT: '.EXE' }, exec: execNode('v24.0.0'), fs: fakeFs(['C:\\n\\node.exe']) });
  assert.deepEqual(w, { path: 'C:\\n\\node.exe', version: '24.0.0' });
});

test("launcher: macOS com aspas simples no caminho; Windows com espaços, acentos e %, chcp 65001, CRLF, %LOCALAPPDATA% e %*", () => {
  const m = launcherFor({ platform: 'darwin', homedir: '/Users/jo', nodePath: "/opt/o'neil/node", cliPath: "/Apps/AI's/cli.js", controlFile: '/x/control.json', dev: false });
  assert.equal(m.file, '/Users/jo/.local/bin/aidlc');
  assert.equal(m.content, `#!/bin/sh\nexec '/opt/o'\\''neil/node' '/Apps/AI'\\''s/cli.js' "$@"\n`);

  const env = { LOCALAPPDATA: 'C:\\Users\\José\\AppData\\Local', APPDATA: 'C:\\Users\\José\\AppData\\Roaming' };
  const w = launcherFor({
    platform: 'win32', env, homedir: 'C:\\Users\\José',
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    cliPath: 'C:\\Users\\José\\AppData\\Local\\Programs\\AI-DLC Workbench\\resources\\app.asar.unpacked\\cli.js',
    controlFile: 'D:\\100%\\control.json', dev: false,
  });
  assert.equal(w.file, 'C:\\Users\\José\\AppData\\Local\\AI-DLC Workbench\\bin\\aidlc.cmd');
  assert.equal(w.content, [
    '@echo off', 'chcp 65001 >nul', 'setlocal',
    '"C:\\Program Files\\nodejs\\node.exe" "%LOCALAPPDATA%\\Programs\\AI-DLC Workbench\\resources\\app.asar.unpacked\\cli.js" %*',
    '',
  ].join('\r\n'));
  assert.ok(!w.content.includes('\n') || w.content.split('\n').every((l, i, a) => i === a.length - 1 || l.endsWith('\r')), 'só CRLF');
  assert.notEqual(w.content.charCodeAt(0), 0xFEFF);

  const w2 = launcherFor({ platform: 'win32', env, nodePath: 'C:\\n\\node.exe', cliPath: 'D:\\50%\\Ação\\cli.js', controlFile: 'x', dev: false });
  assert.match(w2.content, /"D:\\50%%\\Ação\\cli\.js" %\*/);
  const w3 = launcherFor({ platform: 'win32', env, nodePath: 'C:\\n\\node.exe', cliPath: 'C:\\Users\\José\\AppData\\Roaming\\x\\cli.js', controlFile: 'x', dev: false });
  assert.match(w3.content, /"%APPDATA%\\x\\cli\.js"/);
  // prefixo só vale na fronteira da pasta
  const w4 = launcherFor({ platform: 'win32', env, nodePath: 'C:\\n\\node.exe', cliPath: 'C:\\Users\\José\\AppData\\LocalX\\cli.js', controlFile: 'x', dev: false });
  assert.ok(!w4.content.includes('%LOCALAPPDATA%'));
});

test('launcher: AIDLC_CONTROL_FILE só com dev', () => {
  const base = { platform: 'darwin', homedir: '/h', nodePath: '/n', cliPath: '/c.js', controlFile: "/d/it's/control.json" };
  assert.ok(!launcherFor({ ...base, dev: false }).content.includes('AIDLC_CONTROL_FILE'));
  assert.equal(launcherFor({ ...base, dev: true }).content,
    `#!/bin/sh\nAIDLC_CONTROL_FILE='/d/it'\\''s/control.json'; export AIDLC_CONTROL_FILE\nexec '/n' '/c.js' "$@"\n`);
  const env = { LOCALAPPDATA: 'C:\\L' };
  const w = { platform: 'win32', env, nodePath: 'C:\\n.exe', cliPath: 'C:\\c.js', controlFile: 'C:\\L\\d 50%\\control.json' };
  assert.ok(!launcherFor({ ...w, dev: false }).content.includes('AIDLC_CONTROL_FILE'));
  const c = launcherFor({ ...w, dev: true }).content.split('\r\n');
  assert.equal(c[3], 'set "AIDLC_CONTROL_FILE=%LOCALAPPDATA%\\d 50%%\\control.json"');
});

test('install: sem Node 22+ não grava nada e dá o texto exato', async () => {
  assert.equal(SEM_NODE, TEXTO_NODE);
  for (const exec of [execNode('v20.0.0'), async () => { throw new Error('x'); }]) {
    const fs = fakeFs(['/n/node']);
    await assert.rejects(
      installCli({ platform: 'darwin', env: { PATH: '/n', SHELL: '/bin/zsh' }, homedir: '/h', fs, exec, execPath: '/Applications/A.app/x', cliPath: '/c.js', controlFile: '/d', dev: false }),
      { message: TEXTO_NODE });
    assert.deepEqual(fs.gravados, []);
  }
  const fs = fakeFs([]);
  await assert.rejects(installCli({ platform: 'win32', env: { PATH: 'C:\\x' }, homedir: 'C:\\h', fs, exec: execNode(), execPath: 'C:\\a.exe', cliPath: 'C:\\c.js', controlFile: 'C:\\d', dev: false }), { message: TEXTO_NODE });
  assert.deepEqual(fs.gravados, []);
});

test('install: macOS grava 755; pathHint segue o $SHELL (zsh, bash, fish)', async () => {
  const casos = [
    ['/bin/zsh', '~/.zprofile', 'export PATH="$HOME/.local/bin:$PATH"'],
    ['/bin/bash', '~/.bash_profile', 'export PATH="$HOME/.local/bin:$PATH"'],
    ['/opt/homebrew/bin/fish', '~/.config/fish/config.fish', 'fish_add_path $HOME/.local/bin'],
  ];
  for (const [shell, arquivo, linha] of casos) {
    const fs = fakeFs(['/n/node']);
    const chamadas = [];
    const exec = async (file, args, o) => {
      chamadas.push(file);
      if (args[0] === '--version') return { stdout: 'v22.0.0' };
      return { stdout: '__AIDLC__/usr/bin:/n__AIDLC__' }; // shell de login sem ~/.local/bin
    };
    const r = await installCli({ platform: 'darwin', env: { PATH: '/n', SHELL: shell }, homedir: '/Users/jo', fs, exec, execPath: '/Applications/AI-DLC Workbench.app/Contents/MacOS/x', cliPath: '/c.js', controlFile: '/d', dev: false });
    assert.equal(r.file, '/Users/jo/.local/bin/aidlc');
    assert.equal(r.nodePath, '/n/node');
    assert.equal(r.pathOk, false);
    assert.ok(r.pathHint.includes(arquivo) && r.pathHint.includes(linha), r.pathHint);
    const w = fs.gravados.find((g) => g.op === 'write');
    assert.equal(w.p, '/Users/jo/.local/bin/aidlc');
    assert.equal(w.o.mode, 0o755);
    assert.ok(fs.gravados.some((g) => g.op === 'chmod' && g.m === 0o755));
    assert.ok(fs.gravados.some((g) => g.op === 'mkdir' && g.p === '/Users/jo/.local/bin' && g.o.recursive));
  }
  // pasta já no PATH do shell de login
  const fs = fakeFs(['/n/node']);
  const exec = async (f, a) => (a[0] === '--version' ? { stdout: 'v22.0.0' } : { stdout: '__AIDLC__/Users/jo/.local/bin:/usr/bin__AIDLC__' });
  const r = await installCli({ platform: 'darwin', env: { PATH: '/n', SHELL: '/bin/zsh' }, homedir: '/Users/jo', fs, exec, execPath: '/Applications/A.app/x', cliPath: '/c.js', controlFile: '/d', dev: false });
  assert.equal(r.pathOk, true);
  assert.equal(r.pathHint, null);
});

test('install: macOS em /Volumes/ ou AppTranslocation recusa com o texto exato', async () => {
  assert.equal(SEM_APLICATIVOS, TEXTO_VOLUME);
  for (const execPath of ['/Volumes/AI-DLC/AI-DLC Workbench.app/Contents/MacOS/x', '/private/var/folders/x/AppTranslocation/ABC/d/A.app/Contents/MacOS/x']) {
    const fs = fakeFs(['/n/node']);
    await assert.rejects(installCli({ platform: 'darwin', env: { PATH: '/n', SHELL: '/bin/zsh' }, homedir: '/h', fs, exec: execNode(), execPath, cliPath: '/c.js', controlFile: '/d', dev: false }), { message: TEXTO_VOLUME });
    assert.deepEqual(fs.gravados, []);
  }
});

// Registro falso do Windows: emula o script PowerShell de gravação (confere presença e acrescenta).
function fakeRegistry(rawInicial) {
  const reg = { raw: rawInicial, tipo: null, chamadas: [], gravacoes: 0 };
  const norm = (x) => x.trim().replace(/^"(.*)"$/, '$1').replace(/[\\/]+$/, '').toLowerCase();
  reg.exec = async (file, args, opts = {}) => {
    if (args[0] === '--version') return { stdout: 'v22.0.0' };
    reg.chamadas.push({ file, args, env: opts.env });
    const script = args[args.length - 1];
    if (/setx/i.test(file + args.join(' '))) throw new Error('setx');
    if (!script.includes('Set-ItemProperty') || !script.includes('$env:AIDLC_BIN')) throw new Error('script inesperado');
    const bin = opts.env.AIDLC_BIN;
    const achou = reg.raw.split(';').some((e) => e.trim() && norm(e) === norm(bin));
    if (!achou) {
      reg.raw = reg.raw ? `${reg.raw.replace(/;+$/, '')};${bin}` : bin;
      reg.tipo = /-Type ExpandString/.test(script) ? 'ExpandString' : 'outro';
      reg.gravacoes++;
    }
    return { stdout: '' };
  };
  return reg;
}
const winBase = (reg, extra = {}) => ({
  platform: 'win32',
  env: { PATH: 'C:\\n', Path: undefined, LOCALAPPDATA: 'C:\\Users\\José\\AppData\\Local', APPDATA: 'C:\\Users\\José\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\José' },
  homedir: 'C:\\Users\\José', fs: fakeFs(['C:\\n\\node.exe']), exec: reg.exec, execPath: 'C:\\App\\AI.exe', cliPath: 'C:\\c.js', controlFile: 'C:\\d', dev: false, ...extra,
});
const BIN = 'C:\\Users\\José\\AppData\\Local\\AI-DLC Workbench\\bin';

test('install: Windows acrescenta a pasta uma vez só; PATH de 1500 caracteres volta inteiro; %USERPROFILE%\\x volta cru e o tipo é ExpandString; a pasta vai por AIDLC_BIN; nunca chama setx', async () => {
  const longo = Array.from({ length: 150 }, (_, i) => `C:\\pasta-comprida${i}`).join(';') + ';%USERPROFILE%\\x';
  assert.ok(longo.length > 1500);
  const reg = fakeRegistry(longo);
  const args = winBase(reg);
  const r1 = await installCli(args);
  assert.equal(r1.file, `${BIN}\\aidlc.cmd`);
  assert.equal(r1.pathOk, true);
  assert.equal(r1.pathHint, null);
  assert.equal(reg.raw, `${longo};${BIN}`);
  assert.ok(reg.raw.includes('%USERPROFILE%\\x'), 'entrada %VAR% sem expandir');
  assert.equal(reg.tipo, 'ExpandString');
  const escrita = reg.chamadas[0];
  assert.ok(escrita.args.join(' ').includes('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'));
  assert.ok(/-ieq/.test(escrita.args.join(' ')), 'a conferência de presença roda no PowerShell');
  assert.equal(escrita.env.AIDLC_BIN, BIN);
  assert.ok(!escrita.args.join(' ').includes('AI-DLC Workbench'), 'a pasta nunca é interpolada no comando');
  assert.ok(escrita.args.join(' ').includes('$env:AIDLC_BIN'));
  assert.ok(escrita.args.join(' ').includes('DoNotExpandEnvironmentNames'));
  assert.ok(escrita.args.join(' ').includes("SetEnvironmentVariable('AIDLC_PATH_REFRESH', $null, 'User')"));
  assert.deepEqual(escrita.args.slice(0, 2), ['-NoProfile', '-NonInteractive']);
  const gravado = args.fs.gravados.find((g) => g.op === 'write');
  assert.equal(gravado.p, `${BIN}\\aidlc.cmd`);

  // segunda instalação: já está lá (sem diferenciar maiúsculas nem barra final)
  const grav = reg.gravacoes;
  reg.raw = `C:\\x;${BIN.toUpperCase()}\\`;
  const r2 = await installCli(winBase(reg));
  assert.equal(reg.gravacoes, grav, 'não gravou de novo');
  assert.equal(reg.raw, `C:\\x;${BIN.toUpperCase()}\\`);
  assert.equal(r2.pathOk, true);

  // pasta com acento (José): instalar duas vezes acrescenta uma vez só
  reg.raw = 'C:\\x';
  await installCli(winBase(reg));
  await installCli(winBase(reg));
  assert.equal(reg.raw, `C:\\x;${BIN}`);

  // PATH vazio
  reg.raw = '';
  await installCli(winBase(reg));
  assert.equal(reg.raw, BIN);
  assert.ok(reg.chamadas.every((c) => !/setx/i.test(c.file)));
});

test('install: Windows com falha do PowerShell grava o .cmd e devolve pathOk false com a dica em pt-BR', async () => {
  const reg = fakeRegistry('C:\\x');
  const args = winBase(reg, { exec: async (file, a) => { if (file === 'powershell') throw new Error('saiu com 1'); return reg.exec(file, a); } });
  const r = await installCli(args);
  assert.equal(r.file, `${BIN}\\aidlc.cmd`);
  assert.equal(r.pathOk, false);
  assert.equal(r.pathHint, `O comando foi gravado, mas não foi possível pôr a pasta no PATH do usuário. Acrescente esta pasta ao PATH: ${BIN}`);
  assert.ok(args.fs.gravados.some((g) => g.op === 'write'), 'o .cmd foi gravado');
});

test('mcpConfig: os dois formatos com nodePath e args [cliPath, "mcp"]; env só com dev', () => {
  const base = { nodePath: '/n/node', cliPath: '/c/cli.js', controlFile: '/d/control.json' };
  assert.deepEqual(JSON.parse(mcpConfig({ ...base, dev: false, flavor: 'mcpServers' })), { mcpServers: { aidlc: { command: '/n/node', args: ['/c/cli.js', 'mcp'] } } });
  assert.deepEqual(JSON.parse(mcpConfig({ ...base, dev: false, flavor: 'servers' })), { servers: { aidlc: { type: 'stdio', command: '/n/node', args: ['/c/cli.js', 'mcp'] } } });
  assert.deepEqual(JSON.parse(mcpConfig({ ...base, dev: true, flavor: 'mcpServers' })).mcpServers.aidlc.env, { AIDLC_CONTROL_FILE: '/d/control.json' });
  assert.deepEqual(JSON.parse(mcpConfig({ ...base, dev: true, flavor: 'servers' })).servers.aidlc.env, { AIDLC_CONTROL_FILE: '/d/control.json' });
  assert.equal(mcpConfig({ ...base, dev: false, flavor: 'servers' }), JSON.stringify(JSON.parse(mcpConfig({ ...base, dev: false, flavor: 'servers' })), null, 2));
  assert.throws(() => mcpConfig({ ...base, flavor: 'x' }));
});

test('copyMcpConfig: acha o Node, copia o JSON e devolve o aviso; sem Node, erro com o texto da D5', async () => {
  const fs = fakeFs(['/n/node']);
  let copiado = null;
  const clipboard = { writeText: (t) => { copiado = t; } };
  const r = await copyMcpConfig({ flavor: 'servers', platform: 'darwin', env: { PATH: '/n' }, exec: execNode(), fs, cliPath: '/c.js', controlFile: '/d', dev: false, clipboard });
  assert.equal(r.nodePath, '/n/node');
  assert.equal(JSON.parse(copiado).servers.aidlc.command, '/n/node');
  copiado = null;
  await assert.rejects(copyMcpConfig({ flavor: 'servers', platform: 'darwin', env: { PATH: '/x' }, exec: execNode(), fs, cliPath: '/c.js', controlFile: '/d', dev: false, clipboard }), { message: TEXTO_NODE });
  assert.equal(copiado, null);
});

test('resolveCliPath: troca app.asar por app.asar.unpacked só no pacote', () => {
  assert.equal(resolveCliPath(() => '/Applications/A.app/Contents/Resources/app.asar/node_modules/@aidlc/cli/src/cli.js'), '/Applications/A.app/Contents/Resources/app.asar.unpacked/node_modules/@aidlc/cli/src/cli.js');
  assert.equal(resolveCliPath(() => 'C:\\R\\app.asar\\node_modules\\cli.js'), 'C:\\R\\app.asar.unpacked\\node_modules\\cli.js');
  assert.equal(resolveCliPath(() => '/repo/apps/cli/src/cli.js'), '/repo/apps/cli/src/cli.js');
  assert.ok(path.isAbsolute(resolveCliPath()));
});
