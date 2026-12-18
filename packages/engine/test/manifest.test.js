'use strict';
// 3.2: definição modular de agentes e skills (cabeçalho + instruções + layout) e capacidades da fase (RN-112).
const test = require('node:test');
const assert = require('node:assert/strict');
const mf = require('../src/core/manifest');
const caps = require('../src/core/capabilities');
const { buildFixture } = require('../src/core/fixture');
const wf = require('../src/core/workflow');

const DEF = `---
consome: historias, solution-design?
produz: pull-request
ferramentas: ler-codigo, executar-comando
comandos: mvn -q -B test | npm test
ao-concluir: aplicar-no-workspace, pausar-para-aprovacao
pull-request: ao-concluir
modelo: gpt-4.1
---
Você é um engenheiro.

## Layout do artefato
### Código de produção (obrigatória)
Um bloco por arquivo.

### Riscos (opcional)
O que olhar.
`;

test('parseManifest: lê todas as chaves, o layout e tira o cabeçalho do prompt', () => {
  const m = mf.parseManifest(DEF);
  assert.deepEqual(m.consumes, [{ key: 'historias', optional: false }, { key: 'solution-design', optional: true }]);
  assert.equal(m.produces, 'pull-request');
  assert.deepEqual(m.fns, ['listar_arquivos', 'ler_arquivo', 'buscar_no_codigo', 'executar_comando']);
  assert.deepEqual(m.commands, ['mvn -q -B test', 'npm test']);
  assert.deepEqual(m.actions, ['aplicar-no-workspace', 'pausar-para-aprovacao']);
  assert.equal(m.pr, 'ao-concluir');
  assert.equal(m.model, 'gpt-4.1');
  assert.deepEqual(m.layout.map((x) => [x.title, x.required]), [['Código de produção', true], ['Riscos', false]]);
  assert.equal(m.warnings.length, 0);
  assert.equal(m.declared, true);
  assert.doesNotMatch(mf.promptBody(DEF), /^---|consome:/m);
  assert.match(mf.promptBody(DEF), /Você é um engenheiro/);
});

test('parseManifest: erros de digitação viram avisos; texto sem cabeçalho continua válido', () => {
  const m = mf.parseManifest('---\nferramentas: ler-tudo, executar-comando\nao-concluir: publicar\npull-request: sempre\nconsumo: x\n---\nTexto');
  assert.ok(m.warnings.some((w) => /Ferramenta desconhecida: "ler-tudo"/.test(w)));
  assert.ok(m.warnings.some((w) => /Ação desconhecida/.test(w)));
  assert.ok(m.warnings.some((w) => /pull-request: use/.test(w)));
  assert.ok(m.warnings.some((w) => /Chave desconhecida no cabeçalho: "consumo"/.test(w)));
  assert.ok(m.warnings.some((w) => /executar-comando sem "comandos:"/.test(w)));
  const plain = mf.parseManifest('Só instruções, sem cabeçalho.');
  assert.equal(plain.declared, false);
  assert.equal(plain.warnings.length, 0);
});

test('capacidades: a Implementação do v4 vem das definições; consumo sem produtor vira aviso de publicação', () => {
  const s = buildFixture();
  const w = s.workflows.find((x) => x.id === 'wf-padrao');
  const v = wf.latest(w);
  const impl = wf.flatten(v.stages).find((f) => f.def.key === 'implementacao').def;
  const pc = caps.phaseCaps(s, impl);
  assert.equal(pc.produces, 'pull-request');
  assert.equal(pc.pr, 'ao-aprovar');
  assert.deepEqual(pc.applies, ['Implementar mudança', 'Escrever testes']);
  assert.deepEqual(pc.pauses, ['Validar build']);
  assert.ok(pc.readsCode && pc.runsCommands && pc.writesCode);
  assert.deepEqual(caps.workflowWarnings(s, v.stages), []);
  // tirar a Inception (que produz "historias") faz a Implementação consumir algo que ninguém produz
  const stages = JSON.parse(JSON.stringify(v.stages)).map((st) => Object.assign(st, { phases: st.phases.filter((p) => p.key !== 'inception') })).filter((st) => st.phases.length);
  const ws = caps.workflowWarnings(s, stages);
  assert.ok(ws.some((x) => x.field === 'consumes' && /consome "historias"/.test(x.message)));
});
