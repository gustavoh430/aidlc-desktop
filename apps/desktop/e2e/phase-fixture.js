'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { dispatch } = require('@aidlc/engine/src/core/actions');
const { buildFixture, MARKETPLACE } = require('@aidlc/engine/src/core/fixture');
const { makeCtx } = require('@aidlc/engine/src/core/util');
const wf = require('@aidlc/engine/src/core/workflow');
const run = (s, a, p) => dispatch(s, a, p, makeCtx({ listings: MARKETPLACE })).state;

const SD_APPS = `# Solution Design · PIX-201

## Visão geral
Limite noturno na API e no app (HU-01).

## Aplicações impactadas

| Repositório | O que muda |
|---|---|
| \`org/api-pix\` | endpoint do limite |
| https://github.com/org/app-mobile.git | tela de configuração |
`;
/** Demanda na v4 com tudo aprovado até o Planejamento (como no multiapp.test.js). */
function atImplementation(sd) {
  let s = buildFixture();
  s = run(s, 'setup.fillExample');
  s = run(s, 'setup.complete');
  s.workspace.currentMemberId = 'mb-carla';
  const r = dispatch(s, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' }, makeCtx({ listings: MARKETPLACE }));
  s = r.state;
  const d = s.demands.find((x) => x.id === r.result.demandId);
  const v = s.workflows.find((w) => w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  for (const f of wf.flatten(v.stages)) {
    const inst = d.phases.find((p) => p.phaseId === f.def.id);
    if (['discovery', 'inception', 'solution-design', 'planejamento'].includes(f.def.key)) {
      inst.status = 'approved';
      inst.artifacts = [{ id: `a-${f.def.key}`, version: 1, fileName: f.def.artifact.fileName, state: 'approved', createdAt: '2026-12-14T00:00:00Z',
        content: f.def.key === 'solution-design' ? sd : `# ${f.def.name}\n\n## Tarefas\n\nT-01 api: src/Limite.java · T-02 app: src/Tela.kt\n`, provenance: { agent: 'x', skills: [] } }];
    } else inst.status = f.def.key === 'implementacao' ? 'ready' : 'locked';
  }
  d.currentStageId = 'st-engineering';
  const impl = wf.flatten(v.stages).find((f) => f.def.key === 'implementacao').def;
  return { s, d, impl };
}

const { app, utilityProcess } = require('electron');
const { asLlm } = require('@aidlc/providers');
const { createFakeProvider } = require('@aidlc/providers/src/fake');
const { createRunService } = require('@aidlc/engine/src/host');
const { createPhaseBridge } = require('../src/phase-bridge');

function text(p) {
  const F = '```';
  const api = /SOMENTE no repositório `org\/api-pix`/.test(p);
  const file = api ? `### \`src/Limite.java\` (criar)\n${F}java\nclass Limite { int valor() { return 1000; } }\n${F}` : `### \`src/Tela.kt\` (alterar)\n${F}kotlin\nclass Tela { val limite = 1000 }\n${F}`;
  const tst = api ? `### \`test/LimiteTest.java\` (criar)\n${F}java\nclass LimiteTest {}\n${F}` : `### \`test/TelaTest.kt\` (criar)\n${F}kotlin\nclass TelaTest\n${F}`;
  const doc = `# Implementação · PIX-201\n\n## Descrição do PR\n\nTítulo: limite noturno ${api ? 'na API' : 'no app'}\nHU-01.\n\n## Rastreabilidade\n\n| T-0${api ? 1 : 2} | HU-01 / CA-01.1 | ${api ? 'src/Limite.java' : 'src/Tela.kt'} | testes da tarefa |\n\n## Código de produção\n\n${file}\n\n## Testes automatizados\n\n${tst}\n\n## Como validar\n\nRode a suíte de testes do projeto e confira o roteiro manual do CA-01.1.\n`;
  if (/Skill a aplicar agora: Implementar mudança/.test(p)) return doc.slice(doc.indexOf('## Rastreabilidade'), doc.indexOf('## Testes automatizados'));
  if (/Skill a aplicar agora: Escrever testes/.test(p)) return doc.slice(doc.indexOf('## Testes automatizados'), doc.indexOf('## Como validar'));
  if (/Skill a aplicar agora: Validar build/.test(p)) { return '## Resultado do build e testes\n\nPassou.'; }
  if (/Skill a aplicar agora: Descrever PR/.test(p)) return `${doc.slice(doc.indexOf('## Descrição do PR'), doc.indexOf('## Rastreabilidade'))}\n${doc.slice(doc.indexOf('## Como validar'))}`;
  return doc;
}

global.runFixture = async () => {
  await app.whenReady();
  const { s, d, impl } = atImplementation(SD_APPS);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fase ação '));
  let child, mode, canceled;
  let closed = 0, deltas = 0;
  const bridge = createPhaseBridge({ fork: (...args) => (child = utilityProcess.fork(...args)) });
  const provider = createFakeProvider({ script: { text, tool: { name: 'listar_arquivos', input: {} } } });
  const generate = provider.stream;
  provider.stream = async (model, messages, delta, options) => {
    if (options.tools?.defs.some(d => d.name === 'executar_comando')) {
      await options.tools.invoke('executar_comando', { comando: 'npm test' });
    }
    return generate(model, messages, delta, options);
  };
  const commands = [];
  const svc = createRunService({
    engine: { state: s }, asLlm, getProvider: () => provider, runPhaseJob: bridge.runPhaseJob,
    settings: { get: k => k === 'chatDetail' ? 'completo' : 2 }, log() {},
    spawnCommand: async (cmd, { cwd }) => {
      if (mode === 'continue') commands.push([cmd, path.basename(cwd)]);
      return { code: 0, output: 'ok' };
    },
    async git(root, args) {
      const stdout = args.includes('--show-toplevel') ? root : args.includes('--abbrev-ref') ? 'main' : '';
      return { code: args.includes('--verify') ? 1 : 0, stdout, stderr: '' };
    },
    delivery: { codeRoot: () => null, resolveApp(repo) {
      const root = path.join(base, mode, repo);
      fs.mkdirSync(root, { recursive: true });
      if (repo === 'org/app-mobile') {
        fs.mkdirSync(path.join(root, 'src'), { recursive: true });
        fs.writeFileSync(path.join(root, 'src', 'Tela.kt'), 'class Tela {}');
      }
      return { root, source: 'aberta' };
    } },
    ui: {
      notify() {}, confirmCommand: () => true,
      runEvent(e) { if (e.type === 'text' && e.chunk) deltas++; },
      closePause() { closed++; },
      askPause({ id }) {
        if (mode === 'crash') child.kill();
        else if (mode === 'cancel') canceled = true;
        else svc.decidePause(id, 'continue');
      },
    },
  });
  const run = (action) => {
    mode = action;
    canceled = false;
    return svc.run(s, d.id, impl.id, { onStep() {}, isCanceled: () => canceled });
  };
  try {
    const crash = await run('crash').catch(e => e.message);
    const cancel = await run('cancel').catch(e => e.message);
    const result = await run('continue');
    const applied = ['api-pix/src/Limite.java', 'app-mobile/src/Tela.kt'].map(file =>
      fs.readFileSync(path.join(base, 'continue', 'org', file), 'utf8').includes('1000'));
    return { crash, cancel, commands, applied, closed, deltas, reads: result.reads, apps: result.apps.map(a => a.repo), active: bridge.activeCount() };
  } finally {
    bridge.dispose();
    fs.rmSync(base, { recursive: true, force: true });
  }
};
