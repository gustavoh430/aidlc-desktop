'use strict';
// Conversa de discovery com o PO numa janela do app (Task 8): provedor falso (AIDLC_E2E_PROVIDER=falso), sem rede.
// O executor da Discovery é o PO (RN-86): o estado-semente põe Ana Lima (PO) como a pessoa atual.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../../../packages/engine/src/core/workflow');
const { pastasDoSistema } = require('./pastas-do-sistema');

const CWD = path.resolve(__dirname, '..');
const RAIZ = path.resolve(CWD, '..', '..');

test.describe.configure({ mode: 'serial' });

let base;
let semente;
let app = null;
let seq = 0;

const achar = (a, sufixo) => a.windows().find((p) => p.url().endsWith(sufixo));
const contar = (a, sufixo) => a.windows().filter((p) => p.url().endsWith(sufixo)).length;

function ambiente(userData) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData), AIDLC_E2E_PROVIDER: 'falso' };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

async function abrir(userData) {
  app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData) });
  await expect.poll(() => app.windows().filter((p) => /\/(sidebar|panel|status)\.html$/.test(p.url())).length, { timeout: 30_000 }).toBe(3);
  return { panel: achar(app, 'panel.html') };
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

/** Novo userData com a Discovery pronta e a conversa vazia; Ana Lima (PO) ou, com `outro`, Bruno (não executor) é quem usa o app. */
function semear({ membro = 'mb-ana' } = {}) {
  const ud = path.join(base, `ud-${++seq}`);
  fs.mkdirSync(ud, { recursive: true });
  const estado = JSON.parse(fs.readFileSync(semente, 'utf8'));
  const d = estado.demands[0];
  const v = estado.workflows.find((w) => w.id === d.workflow.workflowId || w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  const def = wf.flatten(v.stages).find((f) => f.def.key === 'discovery').def;
  const inst = d.phases.find((p) => p.phaseId === def.id);
  inst.status = 'ready';
  delete inst.conversation;
  estado.workspace.currentMemberId = membro;
  fs.writeFileSync(path.join(ud, 'state.json'), JSON.stringify(estado));
  return { ud, demandId: d.id, phaseId: def.id, chave: d.key };
}

function faseNoDisco(ud, s) {
  try {
    const e = JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8'));
    return e.demands.find((x) => x.id === s.demandId).phases.find((p) => p.phaseId === s.phaseId);
  } catch (e) { return null; }
}
const falasDoPo = (ud, s) => ((faseNoDisco(ud, s) || {}).conversation || { messages: [] }).messages.filter((m) => m.role === 'po').map((m) => m.text);

test.beforeAll(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-conversa-'));
  const ud = path.join(base, 'semente-ud');
  fs.mkdirSync(ud);
  await abrir(ud).then(async (ctx) => {
    await acao(ctx.panel, 'setup.fillExample');
    await acao(ctx.panel, 'setup.complete');
    await acao(ctx.panel, 'demand.create', { title: 'Limite noturno configurável', workflowId: 'wf-padrao' });
  });
  await fechar();
  semente = path.join(base, 'estado-semente.json');
  fs.copyFileSync(path.join(ud, 'state.json'), semente);
});

test.afterEach(async () => { await fechar(); });

test.afterAll(async () => {
  await fechar();
  if (base) fs.rmSync(base, { recursive: true, force: true });
});

test('o rótulo da barra lateral é "Conversar com o agente"', () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'packages/ui/media/sidebar.js'), 'utf8');
  expect(fonte).not.toContain('Conversar no chat @aidlc');
  expect(fonte.match(/icon\('chat', 12\), 'Conversar com o agente'/g)).toHaveLength(2); // os dois botões; os textos de ajuda só citam o nome
});

test('Conversar com o agente abre a janela; responder grava no estado; Gerar dispara a execução', async () => {
  const s = semear();
  const { panel } = await abrir(s.ud);
  const janelaP = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('chat.html'), timeout: 30_000 });
  await panel.evaluate((chave) => window.aidlc.post({ type: 'ui', command: 'openChat', query: `@aidlc /discovery ${chave} ` }), s.chave);
  const chat = await janelaP;
  await expect(chat.locator('#titulo')).toContainText(s.chave, { timeout: 15_000 });
  // A abertura: o agente faz a primeira pergunta (o roteiro/provedor falso) e a conversa fica aberta.
  await expect(chat.locator('.chat-msg.agente')).toHaveCount(1, { timeout: 30_000 });
  await expect(chat.locator('#btn-concluir')).toBeDisabled();

  // Uma segunda chamada com a mesma demanda só foca a janela existente.
  await panel.evaluate((chave) => window.aidlc.post({ type: 'ui', command: 'openChat', query: `@aidlc /discovery ${chave} ` }), s.chave);
  await new Promise((r) => setTimeout(r, 500));
  expect(contar(app, 'chat.html')).toBe(1);

  // Três respostas do PO: cada uma é gravada e traz a próxima pergunta; o botão de concluir se libera.
  for (let i = 1; i <= 3; i += 1) {
    await expect(chat.locator('#btn-enviar')).toBeEnabled({ timeout: 30_000 });
    await chat.locator('#texto').fill(`Resposta ${i} do PO (suposição).`);
    await chat.locator('#btn-enviar').click();
    await expect.poll(() => falasDoPo(s.ud, s).length, { timeout: 30_000 }).toBe(i);
    await expect(chat.locator('.chat-msg.agente')).toHaveCount(i + 1, { timeout: 30_000 });
  }
  expect(falasDoPo(s.ud, s)).toEqual(['Resposta 1 do PO (suposição).', 'Resposta 2 do PO (suposição).', 'Resposta 3 do PO (suposição).']);
  await expect(chat.locator('#btn-concluir')).toBeEnabled({ timeout: 30_000 });
  await chat.locator('#btn-concluir').click();
  await expect(chat.locator('#btn-gerar')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => (faseNoDisco(s.ud, s).conversation || {}).status, { timeout: 15_000 }).toBe('complete');

  // Gerar: a fase roda com o provedor falso e chega à revisão.
  await chat.locator('#btn-gerar').click();
  await expect.poll(() => (faseNoDisco(s.ud, s) || {}).status, { timeout: 60_000 }).toBe('review');
  const f = faseNoDisco(s.ud, s);
  expect(f.artifacts[f.artifacts.length - 1].content).toContain('simulad');
  await expect(chat.locator('#estado')).toContainText('acompanhe o artefato', { timeout: 15_000 });
});

test('quem não é executor vê o motivo e não consegue escrever', async () => {
  const s = semear({ membro: 'mb-bruno' });
  const { panel } = await abrir(s.ud);
  const janelaP = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('chat.html'), timeout: 30_000 });
  await panel.evaluate((chave) => window.aidlc.post({ type: 'ui', command: 'openChat', query: `@aidlc /discovery ${chave} ` }), s.chave);
  const chat = await janelaP;
  await expect(chat.locator('#erro')).toContainText('Fase do', { timeout: 15_000 });
  await expect(chat.locator('#texto')).toBeDisabled();
  await new Promise((r) => setTimeout(r, 500));
  expect(falasDoPo(s.ud, s)).toEqual([]);
  expect((faseNoDisco(s.ud, s).conversation || { messages: [] }).messages).toEqual([]);
});
