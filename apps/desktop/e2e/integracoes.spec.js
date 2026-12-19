'use strict';
// Canal de controle (Task 4): o teste fala com o app pelo control.json, como o comando `aidlc` e o MCP.
// AIDLC_E2E_CONFIRM=gravar (só fora do pacote) responde "Gravar" no diálogo de entrega.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createClient } = require('@aidlc/mcp/src/client');
const wf = require('../../../packages/engine/src/core/workflow');
const { pastasDoSistema } = require('./pastas-do-sistema');

const CWD = path.resolve(__dirname, '..');

test.describe.configure({ mode: 'serial' });

let base;
let userData;
let app = null;
let panel;
let sidebar;
let controlFile;
let client;
let semeado;

function ambiente(ud) {
  const env = { ...process.env, AIDLC_USER_DATA: ud, ...pastasDoSistema(ud), AIDLC_E2E_CONFIRM: 'gravar' };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function abrir(ud) {
  app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(ud) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  panel = app.windows().find((p) => p.url().endsWith('panel.html'));
  sidebar = app.windows().find((p) => p.url().endsWith('sidebar.html'));
}

async function fechar() {
  if (app) await app.close().catch(() => {});
  app = null;
}

const acao = (pagina, action, payload = {}) => pagina.evaluate(({ action: a, payload: p }) => new Promise((resolve) => {
  const E = (window.__e2e = window.__e2e || { rev: 0, n: 0, espera: {}, pronto: null });
  const postar = (act, pay) => new Promise((ok) => {
    const id = `e2e-${++E.n}`;
    E.espera[id] = ok;
    window.aidlc.post({ requestId: id, action: act, payload: pay, stateRevision: E.rev });
  });
  if (!E.pronto) {
    window.aidlc.onMessage((m) => {
      if (!m) return;
      if (m.type === 'state') E.rev = m.revision;
      if (m.requestId && E.espera[m.requestId]) { const f = E.espera[m.requestId]; delete E.espera[m.requestId]; f(m); }
    });
    E.pronto = postar('ready', {});
  }
  E.pronto.then(() => postar(a, p)).then(resolve);
}), { action, payload });

const lerControle = () => JSON.parse(fs.readFileSync(controlFile, 'utf8'));

test.beforeAll(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-int-'));
  userData = path.join(base, 'Área de Teste');
  fs.mkdirSync(userData);
  controlFile = path.join(userData, 'control.json');
  // Estado-semente: Discovery pronta e a pessoa atual é a executora (como em execucao.spec.js).
  await abrir(userData);
  await acao(panel, 'setup.fillExample');
  await acao(panel, 'setup.complete');
  await acao(panel, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  await fechar();
  const estado = JSON.parse(fs.readFileSync(path.join(userData, 'state.json'), 'utf8'));
  const d = estado.demands[0];
  const v = estado.workflows.find((w) => w.id === d.workflow.workflowId || w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  const def = wf.flatten(v.stages).find((f) => f.def.key === 'discovery').def;
  const inst = d.phases.find((p) => p.phaseId === def.id);
  inst.status = 'ready';
  inst.conversation = { status: 'complete', messages: [{ role: 'po', by: 'Ana Lima', text: 'O limite noturno deve ser configurável pelo cliente (suposição).' }] };
  estado.workspace.currentMemberId = 'mb-ana';
  fs.writeFileSync(path.join(userData, 'state.json'), JSON.stringify(estado));
  semeado = { demandId: d.id, key: d.key, phaseId: def.id };
  await abrir(userData);
  await expect.poll(() => fs.existsSync(controlFile), { timeout: 20_000 }).toBe(true);
  client = createClient({ controlFile });
});

test.afterAll(async () => {
  await fechar();
  if (base) fs.rmSync(base, { recursive: true, force: true });
});

test('integracoes: uma segunda instância sai sem mudar o control.json da primeira', async () => {
  const antes = fs.readFileSync(controlFile, 'utf8');
  const electron = require('electron');
  const filho = spawn(electron, ['.'], { cwd: CWD, env: ambiente(userData), stdio: 'ignore' });
  const codigo = await new Promise((resolve, reject) => {
    const t = setTimeout(() => { filho.kill(); reject(new Error('a segunda instância não saiu em 10 s')); }, 10_000);
    filho.on('exit', (c) => { clearTimeout(t); resolve(c); });
  });
  expect(codigo).toBe(0);
  expect(fs.readFileSync(controlFile, 'utf8')).toBe(antes);
  const c = lerControle();
  expect(c.v).toBe(1);
  expect(typeof c.token).toBe('string');
  expect(typeof c.pid).toBe('number');
  if (process.platform !== 'win32') expect(fs.statSync(controlFile).mode & 0o777).toBe(0o600);
  expect((await client.call('ping')) || {}).toEqual({});
});

test('integracoes: status pelo canal lista as demandas do exemplo; open navega para a demanda', async () => {
  const st = await client.call('status', {});
  expect(st.squad).toBeTruthy();
  expect(st.demands.map((d) => d.key)).toContain(semeado.key);
  expect(st.demands[0].phases.length).toBeGreaterThan(0);

  await sidebar.evaluate(() => { window.__nav = []; window.aidlc.onMessage((m) => { if (m && m.type === 'navigate') window.__nav.push(m); }); });
  await client.call('open', { demanda: semeado.key });
  await expect.poll(() => sidebar.evaluate(() => window.__nav)).toEqual([{ type: 'navigate', screen: 'lifecycle', params: { demandId: semeado.demandId } }]);

  await expect(client.call('status', { demanda: 'NAO-EXISTE' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

test('integracoes: deliver abre o diálogo; o gancho de teste responde "Gravar" e a fase vai para revisão', async () => {
  const prox = await client.call('nextStep', { demanda: semeado.key });
  const item = prox.items.find((i) => i.phaseKey === 'discovery' && i.artifact);
  expect(item, 'a Discovery pronta tem passo para entregar').toBeTruthy();
  const conteudo = [`# ${item.artifact.fileName}`, ...item.artifact.sections.map((s) => `\n## ${s.title}\n\nTexto entregue pelo agente externo.`)].join('\n');
  const r = await client.call('deliver', { demanda: semeado.key, fase: 'discovery', conteudo, cliente: 'agente-e2e' });
  expect(r.version).toBe(1);
  const lido = await client.call('readArtifact', { demanda: semeado.key, fase: 'discovery' });
  expect(lido.content).toContain('Texto entregue pelo agente externo.');
  await expect.poll(() => {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(userData, 'state.json'), 'utf8'));
      return e.demands[0].phases.find((p) => p.phaseId === semeado.phaseId).status;
    } catch (e) { return null; }
  }, { timeout: 15_000 }).toBe('review');
});

test('integracoes: ao sair, o app apaga o control.json que é dele', async () => {
  await fechar();
  expect(fs.existsSync(controlFile)).toBe(false);
  await expect(createClient({ controlFile, timeoutMs: 2000 }).call('ping')).rejects.toMatchObject({ code: 'APP_CLOSED' });
});
