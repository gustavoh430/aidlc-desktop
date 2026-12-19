'use strict';
// Execução real (Task 7b): provedor falso (AIDLC_E2E_PROVIDER=falso), log da execução, cancelamento e janela de pausa.
// Nada acessa a rede. A Discovery é a fase usada: não lê código, e a conversa com o PO é gravada pronta no estado-semente.
const { test, expect, _electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wf = require('../../../packages/engine/src/core/workflow');
const { pastasDoSistema } = require('./pastas-do-sistema');

const CWD = path.resolve(__dirname, '..');
const PAUSA = '---\nao-concluir: pausar-para-aprovacao\n---\n';

test.describe.configure({ mode: 'serial' });

let base;
let semente;
let app = null;
let seq = 0;

const achar = (a, sufixo) => a.windows().find((p) => p.url().endsWith(sufixo));
const contar = (a, sufixo) => a.windows().filter((p) => p.url().endsWith(sufixo)).length;

function ambiente(userData) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData), AIDLC_E2E_PROVIDER: 'falso', AIDLC_E2E_UI: '1' };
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

/**
 * Novo userData com a Discovery pronta (conversa com o PO completa). Com `pausa`, a primeira skill da fase
 * declara `ao-concluir: pausar-para-aprovacao` na definição gravada no catálogo.
 */
function semear({ pausa }) {
  const ud = path.join(base, `ud-${++seq}`);
  fs.mkdirSync(ud, { recursive: true });
  const estado = JSON.parse(fs.readFileSync(semente, 'utf8'));
  const d = estado.demands[0];
  const v = estado.workflows.find((w) => w.id === d.workflow.workflowId || w.id === 'wf-padrao').versions.find((x) => x.number === d.workflow.version);
  const def = wf.flatten(v.stages).find((f) => f.def.key === 'discovery').def;
  const inst = d.phases.find((p) => p.phaseId === def.id);
  inst.status = 'ready';
  inst.conversation = { status: 'complete', messages: [{ role: 'po', by: 'Ana Lima', text: 'O limite noturno deve ser configurável pelo cliente (suposição).' }] };
  if (pausa) {
    const sk = estado.catalog.skills.find((s) => s.id === def.skills[0].id);
    sk.instructions = PAUSA + sk.instructions;
  }
  estado.workspace.currentMemberId = 'mb-ana';
  fs.writeFileSync(path.join(ud, 'state.json'), JSON.stringify(estado));
  return { ud, demandId: d.id, phaseId: def.id };
}

/** Estado gravado em disco (a gravação é adiada: o teste consulta até valer). */
function faseNoDisco(ud, s) {
  try {
    const e = JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8'));
    return e.demands.find((x) => x.id === s.demandId).phases.find((p) => p.phaseId === s.phaseId);
  } catch (e) { return null; }
}

test.beforeAll(async () => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-exec-'));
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

test('executar uma fase gera o artefato pelo provedor falso e abre o log no canal execucao', async () => {
  const s = semear({ pausa: false });
  const { panel } = await abrir(s.ud);
  const log = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('log.html'), timeout: 30_000 });
  await acao(panel, 'phase.run', { demandId: s.demandId, phaseId: s.phaseId });
  const janela = await log; // runEvent 'plan' com "Abrir o log da execução" ligado
  await expect(janela.locator('#canal')).toHaveValue('execucao', { timeout: 15_000 });
  await expect(janela.locator('#linhas')).toContainText('[execucao]', { timeout: 30_000 });
  await expect.poll(() => (faseNoDisco(s.ud, s) || {}).status, { timeout: 60_000 }).toBe('review');
  const f = faseNoDisco(s.ud, s);
  const art = f.artifacts[f.artifacts.length - 1];
  expect(art.content).toContain('simulad'); // o texto veio do provedor falso, não do modelo da simulação local
  expect(art.content).not.toContain('simulação local da PoC');
  await expect(janela.locator('#linhas')).toContainText('artefato gerado por', { timeout: 15_000 });
});

test('cancelar durante o passo volta a fase a pronta em até 2 s', async () => {
  const s = semear({ pausa: true });
  const { panel } = await abrir(s.ud);
  await acao(panel, 'phase.run', { demandId: s.demandId, phaseId: s.phaseId });
  // O passo fica parado na pausa (a espera mais longa que o provedor falso oferece): é aí que o cancelamento age.
  await expect.poll(() => contar(app, 'pause.html'), { timeout: 60_000 }).toBe(1);
  expect((faseNoDisco(s.ud, s) || {}).status).not.toBe('ready');
  const t0 = Date.now();
  await acao(panel, 'phase.cancel', { demandId: s.demandId, phaseId: s.phaseId });
  await expect.poll(() => (faseNoDisco(s.ud, s) || {}).status, { timeout: 2_000 }).toBe('ready');
  await expect.poll(() => contar(app, 'pause.html'), { timeout: 2_000 }).toBe(0); // closePause fecha a janela
  expect(Date.now() - t0).toBeLessThan(2_000);
  await new Promise((r) => setTimeout(r, 800));
  expect(contar(app, 'pause.html')).toBe(0); // e não reabre
  expect((faseNoDisco(s.ud, s) || {}).status).toBe('ready');
});

test('pausa: Refazer com nota sem texto não envia; Continuar segue; fechar a janela sem decidir reabre', async () => {
  const s = semear({ pausa: true });
  const { panel } = await abrir(s.ud);
  await acao(panel, 'phase.run', { demandId: s.demandId, phaseId: s.phaseId });
  await expect.poll(() => contar(app, 'pause.html'), { timeout: 60_000 }).toBe(1);
  const pausa = achar(app, 'pause.html');
  await expect(pausa.locator('#titulo')).toContainText('Pausa em', { timeout: 15_000 });

  // Refazer sem nota: a página recusa e a pausa continua aberta (nada foi enviado).
  await pausa.locator('#btn-refazer').click();
  await expect(pausa.locator('#erro')).toContainText('Diga o que ajustar');
  await expect(pausa.locator('#btn-continuar')).toBeEnabled();
  expect(contar(app, 'pause.html')).toBe(1);

  // Fechar a janela sem decidir: a pausa volta (v2).
  const reaberta = app.waitForEvent('window', { predicate: (p) => p.url().endsWith('pause.html'), timeout: 20_000 });
  await app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows().find((w) => w.getTitle().includes('pausa em'))?.close(); });
  const nova = await reaberta;
  await expect(nova.locator('#titulo')).toContainText('Pausa em', { timeout: 15_000 });
  await expect.poll(() => contar(app, 'pause.html')).toBe(1);

  // Refazer com nota: o passo roda de novo e uma nova pausa abre (outro id, outra janela).
  const outra = app.waitForEvent('window', { predicate: (p) => p !== nova && p.url().endsWith('pause.html'), timeout: 30_000 });
  await nova.locator('#nota').fill('detalhe mais os riscos');
  await nova.locator('#btn-refazer').click();
  const segunda = await outra;
  await expect(segunda.locator('#titulo')).toContainText('Pausa em', { timeout: 15_000 });
  await expect.poll(() => contar(app, 'pause.html')).toBe(1);

  // Continuar: a pausa fecha e a fase segue até a revisão.
  await segunda.locator('#btn-continuar').click();
  await expect.poll(() => (faseNoDisco(s.ud, s) || {}).status, { timeout: 60_000 }).toBe('review');
  await expect.poll(() => contar(app, 'pause.html')).toBe(0);
  const f = faseNoDisco(s.ud, s);
  const pausas = f.artifacts[f.artifacts.length - 1].provenance.pauses; // a decisão e a nota ficam na procedência do artefato
  expect(pausas.map((x) => x.action)).toEqual(['redo', 'continue']);
  expect(pausas[0].note).toBe('detalhe mais os riscos');
});

test('confirmCommand mostra os textos da v2 e só roda com "Executar"', async () => {
  const s = semear({ pausa: false });
  await abrir(s.ud);
  // O diálogo é nativo e o Playwright não o enxerga: troca dialog.showMessageBox por um dublê que guarda os argumentos.
  const r = await app.evaluate(async ({ dialog }) => {
    const chamadas = [];
    const original = dialog.showMessageBox;
    let resposta = 0;
    dialog.showMessageBox = async (...a) => { chamadas.push(a.filter((x) => x && typeof x === 'object' && 'message' in x)[0]); return { response: resposta }; };
    try {
      const ui = globalThis.__aidlcUi;
      const ac = new AbortController();
      const confirmou = await ui.confirmCommand({ label: 'Validar build', command: 'npm test', root: '/x/app', signal: ac.signal });
      resposta = 1;
      const recusou = await ui.confirmCommand({ label: 'Validar build', command: 'npm test', root: '/x/app', signal: ac.signal });
      return { confirmou, recusou, chamadas: chamadas.map((o) => ({ message: o.message, detail: o.detail, buttons: o.buttons, defaultId: o.defaultId, cancelId: o.cancelId, temSignal: o.signal instanceof AbortSignal })) };
    } finally { dialog.showMessageBox = original; }
  });
  expect(r.confirmou).toBe(true);
  expect(r.recusou).toBe(false);
  expect(r.chamadas).toHaveLength(2);
  expect(r.chamadas[0].message).toBe('AI-DLC · Validar build quer executar um comando na pasta da aplicação.');
  expect(r.chamadas[0].detail).toContain('Comando: npm test\nPasta: /x/app');
  expect(r.chamadas[0].detail).toContain('Ele roda com as permissões do seu usuário.');
  expect(r.chamadas[0].buttons).toEqual(['Executar', 'Cancelar']);
  expect(r.chamadas[0].defaultId).toBe(1); // o padrão é Cancelar
  expect(r.chamadas[0].cancelId).toBe(1);
  expect(r.chamadas[0].temSignal).toBe(true); // cancelar a execução fecha a caixa
});
