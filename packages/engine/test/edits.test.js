'use strict';
// Modo agente (incremento 7): o modelo edita o código por ferramentas; as mudanças ficam pendentes até o fim do passo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createEditStage, EDIT_FNS, EDIT_DEFS } = require('../src/edits');
const codebase = require('../src/codebase');
const changes = require('../src/core/changes');

function repo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-edits-ação '));
  for (const [p, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), c);
  }
  return root;
}

function stage(files = {}, o = {}) {
  const root = repo(files);
  const asked = [];
  const st = createEditStage({
    root,
    exists: o.exists || ((p) => fs.existsSync(path.join(root, p))),
    confirm: async (req) => { asked.push(req); return o.confirm ? o.confirm(req) : true; },
  });
  return { root, st, asked };
}

test('edits: as três ferramentas e suas definições', () => {
  assert.deepEqual(EDIT_FNS, ['escrever_arquivo', 'editar_arquivo', 'remover_arquivo']);
  assert.deepEqual(EDIT_DEFS.map((d) => d.name), EDIT_FNS);
  for (const d of EDIT_DEFS) assert.equal(d.inputSchema.type, 'object');
});

test('edits: escrever arquivo novo vira criar; existente vira alterar; o disco não muda', async () => {
  const { root, st, asked } = stage({ 'src/App.java': 'class App {}\n' });
  assert.match(await st.invoke('escrever_arquivo', { caminho: 'src/Novo.java', conteudo: 'class Novo {}\n' }), /Pendente: src\/Novo\.java \(criar, 1 linha/);
  assert.match(await st.invoke('escrever_arquivo', { caminho: './src/App.java', conteudo: 'class App { int x; }\n' }), /\(alterar, 1 linha/);
  assert.deepEqual(st.files().map((f) => [f.path, f.action]), [['src/Novo.java', 'criar'], ['src/App.java', 'alterar']]);
  assert.equal(fs.readFileSync(path.join(root, 'src/App.java'), 'utf8'), 'class App {}\n', 'nada foi gravado no disco');
  assert.equal(fs.existsSync(path.join(root, 'src/Novo.java')), false);
  assert.deepEqual(asked.map((r) => [r.path, r.action, r.lines]), [['src/Novo.java', 'criar', 1], ['src/App.java', 'alterar', 1]]);
});

test('edits: editar troca um trecho que aparece uma única vez, sobre o pendente ou o disco', async () => {
  const { st } = stage({ 'a.txt': 'um\ndois\ntrês\n', 'b.txt': 'x\nx\n' });
  assert.match(await st.invoke('editar_arquivo', { caminho: 'a.txt', trecho_atual: 'dois', trecho_novo: 'DOIS' }), /alterar/);
  assert.match(await st.invoke('editar_arquivo', { caminho: 'a.txt', trecho_atual: 'DOIS\ntrês', trecho_novo: 'quatro' }), /alterar/);
  assert.equal(st.read('a.txt'), 'um\nquatro\n');
  assert.match(await st.invoke('editar_arquivo', { caminho: 'b.txt', trecho_atual: 'x', trecho_novo: 'y' }), /aparece 2 vezes/);
  assert.match(await st.invoke('editar_arquivo', { caminho: 'a.txt', trecho_atual: 'cinco', trecho_novo: 'y' }), /não foi encontrado/);
  assert.match(await st.invoke('editar_arquivo', { caminho: 'nao-existe.txt', trecho_atual: 'a', trecho_novo: 'b' }), /não existe/);
  assert.equal(st.files().length, 1);
});

test('edits: remover arquivo existente; remover o criado no passo só descarta a mudança', async () => {
  const { st } = stage({ 'velho.txt': 'x' });
  assert.match(await st.invoke('remover_arquivo', { caminho: 'velho.txt' }), /\(remover\)/);
  assert.equal(st.read('velho.txt'), null);
  await st.invoke('escrever_arquivo', { caminho: 'novo.txt', conteudo: 'n' });
  assert.match(await st.invoke('remover_arquivo', { caminho: 'novo.txt' }), /descartada/);
  assert.deepEqual(st.files().map((f) => [f.path, f.action]), [['velho.txt', 'remover']]);
  assert.match(await st.invoke('remover_arquivo', { caminho: 'nada.txt' }), /não existe/);
  // escrever depois de remover volta a ser alterar
  await st.invoke('escrever_arquivo', { caminho: 'velho.txt', conteudo: 'y' });
  assert.deepEqual(st.files().map((f) => [f.path, f.action, f.content]), [['velho.txt', 'alterar', 'y']]);
});

test('edits: ação relativa ao repositório antes da fase (exists da pipeline)', async () => {
  // arquivo criado por um passo anterior já está no disco, mas para a fase ainda é "criar"
  const { st } = stage({ 'feito.txt': 'a' }, { exists: () => false });
  await st.invoke('escrever_arquivo', { caminho: 'feito.txt', conteudo: 'b' });
  assert.equal(st.files()[0].action, 'criar');
});

test('edits: caminhos proibidos não perguntam nada', async () => {
  const { st, asked } = stage({});
  for (const caminho of ['../fora.txt', '/abs.txt', '.git/config', '.env', 'conf/secrets.yml', 'a//b.txt', 'C:/x.txt', '']) {
    const out = await st.invoke('escrever_arquivo', { caminho, conteudo: 'x' });
    assert.match(out, /^Erro: /, caminho);
  }
  assert.equal(asked.length, 0);
  assert.equal(st.files().length, 0);
});

test('edits: recusa da pessoa devolve o aviso e não guarda a mudança', async () => {
  const { st } = stage({}, { confirm: () => false });
  assert.match(await st.invoke('escrever_arquivo', { caminho: 'a.txt', conteudo: 'x' }), /não autorizou/);
  assert.equal(st.files().length, 0);
});

test('edits: confirmação que falha vale como recusa', async () => {
  const { st } = stage({}, { confirm: () => { throw new Error('caixa fechada'); } });
  assert.match(await st.invoke('escrever_arquivo', { caminho: 'a.txt', conteudo: 'x' }), /não autorizou/);
  assert.equal(st.files().length, 0);
});

test('edits: limites de arquivos e de tamanho', async () => {
  const { st } = stage({});
  for (let i = 0; i < changes.MAX_FILES; i++) await st.invoke('escrever_arquivo', { caminho: `f${i}.txt`, conteudo: 'x' });
  assert.match(await st.invoke('escrever_arquivo', { caminho: 'mais.txt', conteudo: 'x' }), /limite de \d+ arquivos/);
  // reescrever um arquivo já pendente continua valendo
  assert.match(await st.invoke('escrever_arquivo', { caminho: 'f0.txt', conteudo: 'y' }), /Pendente/);
  const big = stage({});
  assert.match(await big.st.invoke('escrever_arquivo', { caminho: 'g.txt', conteudo: 'x'.repeat(500 * 1024) }), /grande demais/);
  assert.match(await big.st.invoke('escrever_arquivo', { caminho: 'g.txt', conteudo: 42 }), /conteudo/);
});

test('edits: drain devolve e limpa; ferramenta desconhecida', async () => {
  const { st } = stage({});
  await st.invoke('escrever_arquivo', { caminho: 'a.txt', conteudo: 'x' });
  assert.equal(st.drain().length, 1);
  assert.equal(st.files().length, 0);
  assert.equal(st.read('a.txt'), undefined, 'depois do drain, a leitura volta ao disco');
  assert.match(await st.invoke('apagar_tudo', {}), /desconhecida/);
});

test('toolsFor com edits: publica as ferramentas e ler_arquivo vê o pendente', async () => {
  const root = repo({ 'src/A.java': 'class A {}\n' });
  const tools = codebase.toolsFor(root, {
    fns: ['ler_arquivo', ...EDIT_FNS],
    edits: { exists: (p) => fs.existsSync(path.join(root, p)), confirm: async () => true },
  });
  assert.deepEqual(tools.defs.map((d) => d.name), ['ler_arquivo', ...EDIT_FNS]);
  assert.ok(tools.edits);
  await tools.invoke('escrever_arquivo', { caminho: 'src/A.java', conteudo: 'class A { int y; }\n' });
  assert.match(await tools.invoke('ler_arquivo', { caminho: 'src/A.java' }), /pendente[\s\S]*int y/);
  await tools.invoke('remover_arquivo', { caminho: 'src/A.java' });
  assert.match(await tools.invoke('ler_arquivo', { caminho: 'src/A.java' }), /removido neste passo/);
  assert.deepEqual(tools.calls.map((c) => c.name), ['escrever_arquivo', 'ler_arquivo', 'remover_arquivo', 'ler_arquivo']);
});

test('toolsFor sem edits: as ferramentas de edição não aparecem nem rodam', async () => {
  const root = repo({ 'a.txt': 'x' });
  const tools = codebase.toolsFor(root, { fns: ['ler_arquivo', ...EDIT_FNS] });
  assert.deepEqual(tools.defs.map((d) => d.name), ['ler_arquivo']);
  assert.equal(tools.edits, null);
  assert.match(await tools.invoke('escrever_arquivo', { caminho: 'a.txt', conteudo: 'y' }), /não disponível/);
});

test('upsertBlocks: sem bloco, entra no fim da seção indicada', () => {
  const md = '# T\n\n## Código de produção\n\nTexto.\n\n## Como validar\n\nRode.\n';
  const out = changes.upsertBlocks(md, [{ path: 'a.txt', action: 'criar', content: 'x\n' }], { section: 'Código de produção' });
  assert.ok(out.indexOf('### `a.txt` (criar)') > out.indexOf('Texto.'));
  assert.ok(out.indexOf('### `a.txt` (criar)') < out.indexOf('## Como validar'));
  assert.deepEqual(changes.parseChanges(out).files.map((f) => f.path), ['a.txt']);
  // seção inexistente: no fim do documento, como antes
  const end = changes.upsertBlocks(md, [{ path: 'b.txt', action: 'remover' }], { section: 'Nada' });
  assert.ok(end.trimEnd().endsWith('### `b.txt` (remover)'));
});

// ---- Incremento 8: comando livre no modo agente ----
test('comando livre: grava o pendente antes, roda e não entra nos comandos que decidem a falha', async () => {
  const root = repo({ 'a.txt': 'x' });
  const order = [];
  const tools = codebase.toolsFor(root, {
    fns: [...EDIT_FNS, codebase.FREE_COMMAND],
    edits: { exists: (p) => fs.existsSync(path.join(root, p)), confirm: async () => true },
    beforeFreeCommand: async () => order.push('flush'),
    runFreeCommand: async (cmd) => { order.push(cmd); return { code: 3, output: 'falhou' }; },
  });
  assert.ok(tools.defs.some((d) => d.name === 'executar_comando_livre'));
  const out = await tools.invoke('executar_comando_livre', { comando: ' npm test ' });
  assert.match(out, /\$ npm test\ncódigo de saída: 3\nfalhou/);
  assert.deepEqual(order, ['flush', 'npm test']);
  assert.equal(tools.commands.length, 0);
  assert.deepEqual(tools.freeCommands.map((c) => [c.command, c.code, c.free]), [['npm test', 3, true]]);
});

test('comando livre: formato inválido não roda; recusa vira aviso; sem runFreeCommand a ferramenta não existe', async () => {
  const root = repo({});
  let ran = 0;
  const tools = codebase.toolsFor(root, { fns: [codebase.FREE_COMMAND], runFreeCommand: async () => { ran++; return { refused: true }; } });
  for (const comando of ['', '   ', 'a\nb', 'x'.repeat(codebase.FREE_COMMAND_MAX + 1), 'echo \u0007']) {
    assert.match(await tools.invoke('executar_comando_livre', { comando }), /^Erro: /);
  }
  assert.equal(ran, 0);
  assert.match(await tools.invoke('executar_comando_livre', { comando: 'ls' }), /não autorizou/);
  assert.equal(codebase.badFreeCommand('npm test -- --grep "a b"'), '');
  const sem = codebase.toolsFor(root, { fns: [codebase.FREE_COMMAND] });
  assert.ok(!sem.defs.some((d) => d.name === 'executar_comando_livre'));
});
