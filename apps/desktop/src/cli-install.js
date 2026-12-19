'use strict';
// Instala o lançador do comando `aidlc` na pasta do usuário (sem administrador) e monta a configuração do MCP.
// Puro: exec, fs e área de transferência vêm de fora. Não importa o Electron.
// O comando e o MCP rodam no Node 22+ da pessoa (D5): o lançador usa o caminho absoluto do `node` achado no PATH.
const nodeFs = require('node:fs');
const nodeOs = require('node:os');
const path = require('node:path');
const { which } = require('@aidlc/providers/src/which');
const { loginShellPath } = require('./shell-env');

const SEM_NODE = 'O comando aidlc precisa do Node 22 ou mais novo. Instale em https://nodejs.org e tente de novo.';
const SEM_APLICATIVOS = 'Mova o AI-DLC Workbench para Aplicativos e abra de novo antes de instalar o comando.';
const NODE_MIN = 22;
const PASTA_WIN = 'AI-DLC Workbench';

const asText = (r) => String(r && typeof r === 'object' && 'stdout' in r ? r.stdout : r);

/** Primeiro `node` do PATH, com a versão. null se não achar, se não rodar ou se a versão for menor que 22. */
async function findNode({ platform = process.platform, env = process.env, exec, fs = nodeFs } = {}) {
  const win = platform === 'win32';
  const achado = which(win ? 'node.exe' : 'node', { platform, env, fs });
  if (!achado) return null;
  let saida;
  try { saida = asText(await exec(achado.path, ['--version'], { timeout: 5000 })); } catch (e) { return null; }
  const m = /v?(\d+)\.(\d+)\.(\d+)/.exec(saida);
  if (!m || Number(m[1]) < NODE_MIN) return null;
  return { path: achado.path, version: `${m[1]}.${m[2]}.${m[3]}` };
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function envGetWin(env, key) {
  if (env[key] != null) return env[key];
  const k = Object.keys(env).find((x) => x.toUpperCase() === key);
  return k ? env[k] : undefined;
}

/** Caminho para dentro do .cmd: prefixo %LOCALAPPDATA% ou %APPDATA% vira a variável; todo outro % vira %%. */
function cmdPath(p, env) {
  const s = String(p);
  for (const nome of ['LOCALAPPDATA', 'APPDATA']) {
    const base = envGetWin(env, nome);
    if (!base) continue;
    const b = base.replace(/[\\/]+$/, '');
    if (s.length >= b.length && s.slice(0, b.length).toLowerCase() === b.toLowerCase() && (s.length === b.length || /[\\/]/.test(s[b.length]))) {
      return `%${nome}%${s.slice(b.length).replace(/%/g, '%%')}`;
    }
  }
  return s.replace(/%/g, '%%');
}

function binDirWin(env, homedir) {
  const local = envGetWin(env, 'LOCALAPPDATA') || path.win32.join(homedir || '', 'AppData', 'Local');
  return path.win32.join(local, PASTA_WIN, 'bin');
}

function launcherFor({ platform = process.platform, env = process.env, homedir, nodePath, cliPath, controlFile, dev = false } = {}) {
  if (platform === 'win32') {
    const linhas = ['@echo off', 'chcp 65001 >nul', 'setlocal'];
    if (dev) linhas.push(`set "AIDLC_CONTROL_FILE=${cmdPath(controlFile, env)}"`);
    linhas.push(`"${cmdPath(nodePath, env)}" "${cmdPath(cliPath, env)}" %*`);
    return { file: path.win32.join(binDirWin(env, homedir), 'aidlc.cmd'), content: `${linhas.join('\r\n')}\r\n` };
  }
  const home = homedir || nodeOs.homedir();
  let content = '#!/bin/sh\n';
  if (dev) content += `AIDLC_CONTROL_FILE=${shq(controlFile)}; export AIDLC_CONTROL_FILE\n`;
  content += `exec ${shq(nodePath)} ${shq(cliPath)} "$@"\n`;
  return { file: path.posix.join(home, '.local', 'bin', 'aidlc'), content };
}

/** require.resolve do comando; no pacote o Node comum não lê asar: usa a cópia desempacotada. */
function resolveCliPath(resolve = () => require.resolve('@aidlc/cli/src/cli.js')) {
  return resolve().replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

function hintFor(shell, home) {
  const nome = /(^|\/)(fish|bash|zsh)$/.exec(String(shell || ''));
  const sh = nome ? nome[2] : 'zsh';
  const [arquivo, linha] = sh === 'fish' ? ['~/.config/fish/config.fish', 'fish_add_path $HOME/.local/bin']
    : sh === 'bash' ? ['~/.bash_profile', 'export PATH="$HOME/.local/bin:$PATH"']
      : ['~/.zprofile', 'export PATH="$HOME/.local/bin:$PATH"'];
  return `A pasta ~/.local/bin não está no PATH do seu shell. Acrescente esta linha ao arquivo ${arquivo} e abra um novo terminal:\n${linha}`;
}

const PS_UTF8 = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8';
// A conferência fica no PowerShell (o texto lido do registro chega na página de código dele, não em UTF-8, e um é/ã quebraria a comparação no Node).
// A pasta chega por $env:AIDLC_BIN (nunca interpolada); o PATH é lido cru e regravado como ExpandString, sem expandir %VAR%.
const PS_GRAVAR = [
  PS_UTF8,
  "$k = Get-Item 'HKCU:\\Environment'",
  "$cur = $k.GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
  "$alvo = $env:AIDLC_BIN.Trim().TrimEnd('\\', '/')",
  '$achou = $false',
  "foreach ($e in ($cur -split ';')) { $n = $e.Trim().Trim([char]34); if (($n.TrimEnd('\\', '/') -ieq $alvo) -or ([Environment]::ExpandEnvironmentVariables($n).TrimEnd('\\', '/') -ieq $alvo)) { $achou = $true } }",
  "if (-not $achou) {",
  "$novo = if ($cur) { $cur.TrimEnd(';') + ';' + $env:AIDLC_BIN } else { $env:AIDLC_BIN }",
  "Set-ItemProperty -Path 'HKCU:\\Environment' -Name Path -Type ExpandString -Value $novo",
  "[Environment]::SetEnvironmentVariable('AIDLC_PATH_REFRESH', $null, 'User')",
  '}',
].join('; ').replace('{; ', '{ ').replace('; }', ' }');
const PS_ARGS = (script) => ['-NoProfile', '-NonInteractive', '-Command', script];

async function pathWindows({ env, exec, bin }) {
  await exec('powershell', PS_ARGS(PS_GRAVAR), { timeout: 15000, env: { ...env, AIDLC_BIN: bin } });
}

/** Grava o lançador e, no Windows, põe a pasta no PATH do usuário. */
async function installCli({ platform = process.platform, env = process.env, homedir, fs = nodeFs, exec, execPath = '', cliPath, controlFile, dev = false } = {}) {
  const node = await findNode({ platform, env, exec, fs });
  if (!node) throw new Error(SEM_NODE);
  const mac = platform !== 'win32';
  if (mac && (String(execPath).startsWith('/Volumes/') || String(execPath).includes('/AppTranslocation/'))) throw new Error(SEM_APLICATIVOS);
  const home = homedir || nodeOs.homedir();
  const { file, content } = launcherFor({ platform, env, homedir: home, nodePath: node.path, cliPath, controlFile, dev });
  const p = mac ? path.posix : path.win32;
  fs.mkdirSync(p.dirname(file), { recursive: true });
  if (mac) {
    fs.writeFileSync(file, content, { mode: 0o755 });
    fs.chmodSync(file, 0o755); // o umask pode ter tirado bits do modo da criação
    const bin = path.posix.join(home, '.local', 'bin');
    const login = await loginShellPath({ platform, env, exec });
    const pathOk = !!login && login.split(':').some((e) => e.replace(/\/+$/, '') === bin);
    return { file, nodePath: node.path, pathOk, pathHint: pathOk ? null : hintFor(env.SHELL, home) };
  }
  fs.writeFileSync(file, content, 'utf8'); // UTF-8 sem BOM
  const bin = p.dirname(file);
  try {
    await pathWindows({ env, exec, bin });
  } catch {
    // O lançador já foi gravado: só o PATH do usuário falhou.
    return { file, nodePath: node.path, pathOk: false, pathHint: `O comando foi gravado, mas não foi possível pôr a pasta no PATH do usuário. Acrescente esta pasta ao PATH: ${bin}` };
  }
  return { file, nodePath: node.path, pathOk: true, pathHint: null };
}

function mcpConfig({ nodePath, cliPath, controlFile, dev = false, flavor }) {
  const item = { command: nodePath, args: [cliPath, 'mcp'] };
  if (flavor === 'servers') item.type = 'stdio';
  else if (flavor !== 'mcpServers') throw new Error(`formato de MCP desconhecido: ${flavor}`);
  const ordenado = flavor === 'servers' ? { type: item.type, command: item.command, args: item.args } : item;
  if (dev) ordenado.env = { AIDLC_CONTROL_FILE: controlFile };
  return JSON.stringify({ [flavor]: { aidlc: ordenado } }, null, 2);
}

/** Procura o Node, copia a configuração do MCP e devolve o caminho usado. */
async function copyMcpConfig({ flavor, platform = process.platform, env = process.env, exec, fs = nodeFs, cliPath, controlFile, dev = false, clipboard }) {
  const node = await findNode({ platform, env, exec, fs });
  if (!node) throw new Error(SEM_NODE);
  clipboard.writeText(mcpConfig({ nodePath: node.path, cliPath, controlFile, dev, flavor }));
  return { nodePath: node.path };
}

module.exports = { findNode, launcherFor, installCli, mcpConfig, copyMcpConfig, resolveCliPath, SEM_NODE, SEM_APLICATIVOS };
