'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createCliProvider, CLI_PRESETS, CLI_PRESET_INFO, splitCommand, applyModel } = require('../src/cli');
const { createProvider } = require('../src');

const AGENT = require('node:path').join(__dirname, 'fixtures', 'fake-agent.js');
const cmd = (extra = '') => `"${process.execPath}" "${AGENT}" ${extra}`.trim();
const mk = (command, deps = {}) => createCliProvider({ command, env: process.env, ...deps });

/** spawn falso: registra as chamadas e devolve um filho controlável. */
function fakeSpawn() {
  const calls = [];
  const children = [];
  function spawn(file, args, opts) {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.pid = 4242; child.input = '';
    child.stdin.on('data', (d) => { child.input += d; });
    child.kill = () => {};
    calls.push({ file, args, opts, child });
    children.push(child);
    return child;
  }
  return { spawn, calls, children };
}

test('cli: prompt pelo stdin, nunca no argv; saída com acentos intacta', async () => {
  const p = mk(cmd('--model {modelo}'));
  const chars = [];
  const out = await p.stream(await p.pickModel('modelo-1'), ['sistema ação', 'pedido ✓ ç'], (n, c) => chars.push([n, c]), {});
  const r = JSON.parse(out);
  assert.equal(r.stdin, 'sistema ação\n\npedido ✓ ç');
  assert.deepEqual(r.argv, ['--model', 'modelo-1']);
  assert.ok(!JSON.stringify(r.argv).includes('ação'));
  assert.ok(chars.length >= 1 && chars[chars.length - 1][0] === out.length);
});

test('cli: um caractere de 2 bytes dividido entre dois blocos sai inteiro', async () => {
  const p = mk(cmd('split'));
  assert.equal(await p.complete({ id: '' }, 'x'), 'é');
});

test('cli: complete usa um único prompt e ignora tools no stream (com registro no log)', async () => {
  const logs = [];
  const p = mk(cmd('eco'), { log: (l) => logs.push(l) });
  assert.equal(await p.complete({ id: '' }, 'oi'), 'oi');
  await p.stream({ id: '' }, ['a'], null, { tools: { defs: [{ name: 'ler_arquivo' }] } });
  assert.ok(logs.some((l) => /não usa as ferramentas do app/.test(l)));
});

test('cli: modelo "x & calc" não entra no comando (vai o padrão) e o win32 põe aspas nos argumentos', async () => {
  const logs = [];
  const p = mk(cmd('--model {modelo} -x'), { log: (l) => logs.push(l) });
  const r = JSON.parse(await p.stream(await p.pickModel('x & calc'), ['p'], null, {}));
  assert.deepEqual(r.argv, ['-x']);
  assert.ok(logs.some((l) => /inválido/.test(l)));

  const f = fakeSpawn();
  const w = createCliProvider({ command: 'meucli --opt "a b" --model {modelo}', platform: 'win32', env: { Path: 'C:\\x', PATHEXT: '.CMD' }, spawn: f.spawn, fs: { ...fs, accessSync: () => { throw new Error('ENOENT'); } } });
  const pr = w.complete({ id: 'gpt-5' }, 'oi');
  f.children[0].stdout.end(); f.children[0].emit('close', 0);
  await pr;
  const c = f.calls[0];
  assert.equal(c.opts.shell, true);
  assert.equal(c.file, 'chcp 65001>nul && "meucli" "--opt" "a b" "--model" "gpt-5"');
  assert.equal(c.child.input, 'oi');
});

test('cli: win32 com .exe roda sem shell', async () => {
  const f = fakeSpawn();
  const fsx = { ...fs, accessSync: (p) => { if (p !== 'C:\\bin\\tool.exe') throw new Error('ENOENT'); }, constants: fs.constants };
  const w = createCliProvider({ command: 'tool --m {modelo}', platform: 'win32', env: { Path: 'C:\\bin', PATHEXT: '.EXE' }, spawn: f.spawn, fs: fsx });
  const pr = w.complete({ id: '' }, 'oi');
  f.children[0].stdout.end(); f.children[0].emit('close', 0);
  await pr;
  assert.equal(f.calls[0].opts.shell, false);
  assert.equal(f.calls[0].file, 'C:\\bin\\tool.exe');
  assert.deepEqual(f.calls[0].args, []); // auto: "{modelo}" sai junto com a opção
});

test('cli: auto remove "--model {modelo}", "-m {modelo}" e "--model={modelo}"', () => {
  for (const v of ['auto', '', undefined, 'Automático']) {
    assert.deepEqual(applyModel(splitCommand('x --model {modelo} -v').slice(1), v).args, ['-v']);
    assert.deepEqual(applyModel(splitCommand('x -m {modelo} -v').slice(1), v).args, ['-v']);
    assert.deepEqual(applyModel(splitCommand('x --model={modelo} -v').slice(1), v).args, ['-v']);
  }
  assert.deepEqual(applyModel(['--model={modelo}'], 'a/b:1.2').args, ['--model=a/b:1.2']);
  assert.deepEqual(applyModel(['-m', '{modelo}'], 'x'.repeat(61)).args, []);
});

test('cli: splitCommand respeita aspas', () => {
  assert.deepEqual(splitCommand(`a "b c" 'd e' ""`), ['a', 'b c', 'd e', '']);
});

test('cli: código 3 vira erro com a última linha do stderr, mascarada', async () => {
  const p = mk(cmd('exit3'));
  await assert.rejects(p.complete({ id: '' }, 'x'), (e) => {
    assert.match(e.message, /^a CLI terminou com código 3: /);
    assert.ok(!e.message.includes('ghp_abcdefghijklmnop123'));
    assert.ok(!e.message.includes('aviso antigo'));
    assert.ok(e.message.length <= 'a CLI terminou com código 3: '.length + 300);
    return true;
  });
});

test('cli: cancelar mata em até 2 s', async () => {
  const p = mk(cmd('hang'));
  const ac = new AbortController();
  const t0 = Date.now();
  const pr = p.complete({ id: '' }, 'x', { signal: ac.signal });
  pr.catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  ac.abort();
  await assert.rejects(pr, /cancelada/);
  assert.ok(Date.now() - t0 < 2000);
});

test('cli: já cancelado não abre processo', async () => {
  const f = fakeSpawn();
  const p = createCliProvider({ command: 'x', spawn: f.spawn });
  const ac = new AbortController(); ac.abort();
  await assert.rejects(p.complete({ id: '' }, 'x', { signal: ac.signal }), /cancelada/);
  assert.equal(f.calls.length, 0);
});

test('cli: no win32 cancelar chama taskkill /T /F', async () => {
  const f = fakeSpawn();
  const p = createCliProvider({ command: 'meucli', platform: 'win32', env: { Path: '' }, spawn: f.spawn });
  const ac = new AbortController();
  const pr = p.complete({ id: '' }, 'x', { signal: ac.signal });
  ac.abort();
  await assert.rejects(pr, /cancelada/);
  const k = f.calls.find((c) => c.file === 'taskkill');
  assert.deepEqual(k.args, ['/PID', '4242', '/T', '/F']);
});

test('cli: no posix cancelar manda SIGTERM ao grupo e SIGKILL depois de 2 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fakeSpawn();
  const sinais = [];
  const p = createCliProvider({ command: 'meucli', platform: 'linux', env: { PATH: '' }, spawn: f.spawn, killGroup: (pid, sig) => sinais.push([pid, sig]) });
  const ac = new AbortController();
  const pr = p.complete({ id: '' }, 'x', { signal: ac.signal });
  ac.abort();
  await assert.rejects(pr, /cancelada/);
  assert.deepEqual(sinais, [[-4242, 'SIGTERM']]);
  t.mock.timers.tick(2000);
  assert.deepEqual(sinais[1], [-4242, 'SIGKILL']);
});

test('cli: cada predefinição tem {modelo} e a opção somente leitura registrada', () => {
  assert.deepEqual(Object.keys(CLI_PRESETS).sort(), ['codex', 'cursor']);
  for (const [nome, comando] of Object.entries(CLI_PRESETS)) {
    assert.ok(comando.includes('{modelo}'), nome);
    const info = CLI_PRESET_INFO[nome];
    assert.ok(info.readOnlyFlag && comando.includes(info.readOnlyFlag), nome);
    assert.equal(typeof info.verified, 'boolean');
    assert.ok(!/(^|\s)(-p|--prompt)\s+\S*\{?prompt/i.test(comando), nome);
    assert.ok(!/allow-all|--yolo|--force|full-auto|dangerously/.test(comando), nome);
  }
});

test('cli: comando inexistente → motivo exato', async () => {
  const p = mk('comando-que-nao-existe-xyz --a');
  assert.deepEqual(await p.available(), { ok: false, motivo: 'CLI: o comando "comando-que-nao-existe-xyz" não foi encontrado. Confira o caminho em Configurações.' });
  await assert.rejects(p.complete({ id: '' }, 'x'), /não foi encontrado/);
});

test('cli: no win32, comando fora do PATH que o cmd.exe recusa (código ≠ 0) → motivo exato', async () => {
  const f = fakeSpawn();
  const p = createCliProvider({ command: 'comando-que-nao-existe-xyz', platform: 'win32', env: { Path: '' }, spawn: f.spawn });
  const pr = p.complete({ id: '' }, 'x');
  await new Promise((r) => setImmediate(r));
  f.children[0].emit('close', 1);
  await assert.rejects(pr, { message: 'CLI: o comando "comando-que-nao-existe-xyz" não foi encontrado. Confira o caminho em Configurações.' });
});

test('cli: no win32, caminho absoluto que existe e sai com código ≠ 0 mantém "a CLI terminou com código"', async () => {
  const f = fakeSpawn();
  const fsx = { ...fs, existsSync: (p) => p === 'C:\\ferramentas\\node.exe' || fs.existsSync(p) };
  const p = createCliProvider({ command: '"C:\\ferramentas\\node.exe" agente.js', platform: 'win32', env: { Path: '' }, spawn: f.spawn, fs: fsx });
  const pr = p.complete({ id: '' }, 'x');
  await new Promise((r) => setImmediate(r));
  f.children[0].emit('close', 3);
  await assert.rejects(pr, { message: /^a CLI terminou com código 3: / });
});

test('cli: available ok para o node e rótulo CLI: <executável>', async () => {
  const p = mk(`node ${AGENT}`);
  assert.deepEqual(await p.available(), { ok: true });
  assert.equal(p.id, 'cli');
  assert.equal(p.label, 'CLI: node');
  assert.deepEqual(await p.listModels(), []);
  assert.deepEqual(await p.pickModel(''), { id: '', name: 'padrão da CLI' });
  assert.deepEqual(await p.pickModel('m1'), { id: 'm1', name: 'm1' });
});

test('cli: a pasta temporária é apagada; cwdFor, quando dado, é usado e preservado', async () => {
  const p = mk(cmd());
  const r = JSON.parse(await p.complete({ id: '' }, 'x'));
  assert.ok(r.cwd.includes('aidlc-cli-'));
  assert.equal(fs.existsSync(r.cwd), false);
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'aidlc-fixo-'));
  try {
    const q = mk(cmd(), { cwdFor: () => dir });
    const r2 = JSON.parse(await q.complete({ id: '' }, 'x'));
    assert.equal(fs.realpathSync(r2.cwd), fs.realpathSync(dir));
    assert.equal(fs.existsSync(dir), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const f = fakeSpawn();
  const e = createCliProvider({ command: 'x', spawn: f.spawn });
  const pr = e.complete({ id: '' }, 'x');
  const tmp = f.calls[0].opts.cwd;
  assert.equal(fs.existsSync(tmp), true);
  f.children[0].emit('close', 1);
  await assert.rejects(pr);
  assert.equal(fs.existsSync(tmp), false);
});

test('cli: cancelar não apaga a pasta temporária antes do close do processo', async () => {
  const f = fakeSpawn();
  const p = createCliProvider({ command: 'meucli', platform: 'win32', env: { Path: '' }, spawn: f.spawn });
  const ac = new AbortController();
  const pr = p.complete({ id: '' }, 'x', { signal: ac.signal });
  const tmp = f.calls[0].opts.cwd;
  ac.abort();
  await assert.rejects(pr, /cancelada/);
  assert.equal(fs.existsSync(tmp), true);
  f.children[0].emit('close', 1);
  assert.equal(fs.existsSync(tmp), false);
});

test('cli: createProvider("cli") cria o provedor', () => {
  assert.equal(createProvider('cli', { command: 'x' }).id, 'cli');
});
