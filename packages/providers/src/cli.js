'use strict';
// Provedor CLI genérico (D4): um comando externo, sem interação, com o prompt pelo stdin. As predefinições fixam o
// modo somente leitura da CLI, porque uma CLI agêntica poderia editar arquivos sozinha.
const nodeFs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { which } = require('./which');
const { redact } = require('./redact');
const { isAutoName } = require('./models');

const MODEL_RE = /^[A-Za-z0-9._:/-]{1,60}$/;
const KILL_GRACE_MS = 2000;
const MSG_TOOLS = 'o provedor CLI não usa as ferramentas do app; a CLI lê a pasta da aplicação em modo somente leitura';

/** Predefinições. Só as opções marcadas `verified: true` foram conferidas no `--help` de uma CLI instalada. */
const CLI_PRESETS = {
  cursor: 'cursor-agent -p --mode ask --output-format text --model {modelo}',
  codex: 'codex exec --sandbox read-only --skip-git-repo-check --model {modelo} -',
};
const CLI_PRESET_INFO = {
  cursor: { readOnlyFlag: '--mode ask', verified: false, note: 'conferir no `cursor-agent --help` se o prompt é aceito pelo stdin (o -p pode esperá-lo como argumento)' },
  codex: { readOnlyFlag: '--sandbox read-only', verified: false },
};

/** Parte o comando em tokens respeitando aspas simples e duplas (sem escapes de shell). */
function splitCommand(command) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of String(command || '')) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (has || cur) { out.push(cur); cur = ''; has = false; } continue; }
    cur += ch;
  }
  if (has || cur) out.push(cur);
  return out;
}

/** Aplica `{modelo}`: modelo válido entra; automático ou inválido tira o token (e a opção `-m`/`--model` antes dele). */
function applyModel(tokens, model) {
  const valido = !isAutoName(model) && MODEL_RE.test(String(model));
  const out = [];
  for (const t of tokens) {
    if (!t.includes('{modelo}')) { out.push(t); continue; }
    if (valido) { out.push(t.split('{modelo}').join(String(model))); continue; }
    if (t === '{modelo}' && out.length && out[out.length - 1].startsWith('-') && !out[out.length - 1].includes('=')) out.pop();
  }
  return { args: out, usouPadrao: !valido };
}

/** Um argumento entre aspas para o cmd.exe. */
function quoteCmd(arg) { return `"${String(arg).replace(/"/g, '""')}"`; }

function lastLine(text, max) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return redact(lines[lines.length - 1] || '').slice(0, max);
}

function createCliProvider({ command, cwdFor, spawn = childProcess.spawn, platform = process.platform, env = process.env, log, fs = nodeFs, killGroup = process.kill } = {}) {
  const say = (line) => { if (log) log(redact(line)); };
  const win = platform === 'win32';
  const tokens = splitCommand(command);
  const exe = tokens[0] || '';
  const exeName = path.basename(exe.replace(/\\/g, '/')) || 'cli';

  function locate() { return which(exe, { platform, env, fs }); }

  async function available() {
    if (!exe) return { ok: false, motivo: 'CLI: nenhum comando configurado. Defina o comando em Configurações.' };
    if (locate() || /[\\/]/.test(exe) && fs.existsSync(exe)) return { ok: true };
    return { ok: false, motivo: `CLI: o comando "${exeName}" não foi encontrado. Confira o caminho em Configurações.` };
  }

  async function pickModel(pref) {
    const valido = !isAutoName(pref) && MODEL_RE.test(String(pref));
    if (!isAutoName(pref) && !valido) say(`modelo "${String(pref).slice(0, 60)}" inválido para a CLI; usando o padrão da CLI`);
    return { id: valido ? String(pref) : '', name: pref || 'padrão da CLI' };
  }

  function killTree(child) {
    if (!child || child.pid == null) return;
    if (win) { try { const k = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); if (k && k.on) k.on('error', () => {}); } catch (e) { /* já saiu */ } return; }
    const send = (sig) => { try { killGroup(-child.pid, sig); } catch (e) { try { child.kill(sig); } catch (e2) { /* já saiu */ } } };
    send('SIGTERM');
    const t = setTimeout(() => send('SIGKILL'), KILL_GRACE_MS);
    if (t.unref) t.unref();
    child.once('close', () => clearTimeout(t));
  }

  async function run(model, prompt, onChars, { signal, tools } = {}) {
    if (signal && signal.aborted) throw new Error('cancelada');
    if (!exe) throw new Error('CLI: nenhum comando configurado. Defina o comando em Configurações.');
    if (tools && tools.defs && tools.defs.length) say(MSG_TOOLS);
    const pedido = model && (model.id != null ? model.id : model.name);
    const { args, usouPadrao } = applyModel(tokens.slice(1), pedido);
    if (usouPadrao && !isAutoName(pedido)) say(`modelo "${String(pedido).slice(0, 60)}" inválido para a CLI; usando o padrão da CLI`);

    let tmp = null;
    let cwd = typeof cwdFor === 'function' ? cwdFor() : null;
    if (!cwd) { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-cli-')); cwd = tmp; }
    const found = locate();
    const viaShell = win && !(found && found.ext === '.exe');
    let child;
    // A pasta temporária só é apagada depois que o processo termina (no Windows ele ainda a usa logo após o cancelamento).
    const cleanup = () => { if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* já apagada */ } tmp = null; } };
    try {
      if (viaShell) {
        const line = `chcp 65001>nul && ${[exe, ...args].map(quoteCmd).join(' ')}`;
        child = spawn(line, [], { cwd, env, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } else {
        child = spawn(found ? found.path : exe, args, { cwd, env, shell: false, windowsHide: true, detached: !win, stdio: ['pipe', 'pipe', 'pipe'] });
      }
      say(`CLI: ${exeName}`);
      return await new Promise((resolve, reject) => {
        const decoder = new StringDecoder('utf8');
        let out = '';
        let err = '';
        let finished = false;
        const finish = (fn, v) => { if (finished) return; finished = true; if (signal) signal.removeEventListener('abort', onAbort); fn(v); };
        const onAbort = () => { killTree(child); finish(reject, new Error('cancelada')); };
        child.stdout.on('data', (d) => {
          const chunk = decoder.write(d);
          if (!chunk) return;
          out += chunk;
          if (onChars) onChars(out.length, chunk);
        });
        child.stderr.on('data', (d) => { err = (err + String(d)).slice(-8192); });
        child.stdin.on('error', () => {}); // EPIPE se a CLI sair antes de ler tudo
        child.on('error', (e) => { cleanup(); finish(reject, new Error(e && e.code === 'ENOENT'
          ? `CLI: o comando "${exeName}" não foi encontrado. Confira o caminho em Configurações.`
          : `CLI: não foi possível iniciar "${exeName}" (${redact(String(e && e.message).split('\n')[0]).slice(0, 200)}).`)); });
        child.on('close', (code) => {
          cleanup();
          const rest = decoder.end();
          if (rest) { out += rest; if (onChars) onChars(out.length, rest); }
          if (signal && signal.aborted) return finish(reject, new Error('cancelada'));
          if (code === 0) return finish(resolve, out);
          // No Windows, pelo cmd.exe, um executável que não está no PATH não dá ENOENT: sai com código diferente de 0.
          if (viaShell && !found && !(/[\\/]/.test(exe) && fs.existsSync(exe))) return finish(reject, new Error(`CLI: o comando "${exeName}" não foi encontrado. Confira o caminho em Configurações.`));
          finish(reject, new Error(`a CLI terminou com código ${code}: ${lastLine(err, 300)}`));
        });
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        child.stdin.end(String(prompt));
      });
    } finally {
      if (!child) cleanup(); // o spawn nem chegou a abrir processo
    }
  }

  return {
    id: 'cli',
    label: `CLI: ${exeName.replace(/\.(exe|cmd|bat)$/i, '')}`,
    available,
    pickModel,
    async listModels() { return []; },
    stream(model, messages, onChars, opts = {}) { return run(model, messages.join('\n\n'), onChars, opts); },
    complete(model, prompt, { signal } = {}) { return run(model, String(prompt), null, { signal }); },
  };
}

module.exports = { createCliProvider, CLI_PRESETS, CLI_PRESET_INFO, splitCommand, applyModel };
