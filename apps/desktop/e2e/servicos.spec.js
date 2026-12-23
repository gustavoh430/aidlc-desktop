'use strict';
// Serviços do host (Task 4): barra de status, Configurações, log e pasta de trabalho. Roda com `npm run e2e -w @aidlc/desktop`.
const { test, expect, _electron } = require('@playwright/test');
const { abrirBancada } = require('./bancada');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CWD = path.resolve(__dirname, '..');
const RAIZ = path.resolve(CWD, '..', '..');

const { pastasDoSistema } = require('./pastas-do-sistema');

function ambiente(userData) {
  const env = { ...process.env, AIDLC_USER_DATA: userData, ...pastasDoSistema(userData) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

// Publicar fecha o editor entre o keydown e o keyup do atalho: a página some e o press rejeita. Isso é o esperado; quem confere o resultado é o poll seguinte.
async function salvarComAtalho(ed) {
  try {
    await ed.keyboard.down('ControlOrMeta');
    await ed.keyboard.press('S');
    await ed.keyboard.up('ControlOrMeta');
  } catch (e) {
    if (!/closed|destroyed|crashed|disposed/i.test(String(e && e.message))) throw e;
  }
}

const achar = (app, sufixo) => app.windows().find((p) => p.url().endsWith(sufixo));

async function abrir(userData) {
  const app = await _electron.launch({ args: ['.'], cwd: CWD, env: ambiente(userData) });
  const __b = await abrirBancada(app);
  return { app, sidebar: __b.sidebar, panel: __b.panel, status: __b.status };
}

// Registra a espera da janela ANTES de disparar a abertura.
async function abrirJanela(app, sufixo, disparar) {
  const espera = app.waitForEvent('window', { predicate: (p) => p.url().endsWith(sufixo), timeout: 20_000 });
  await disparar();
  return espera;
}

const clicarMenu = (app, id) => app.evaluate(({ Menu }, i) => Menu.getApplicationMenu().getMenuItemById(i).click(), id);
const janelas = (app) => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);

test.describe.configure({ mode: 'serial' });

let pasta;
let userData;
let ctx;

test.beforeAll(async () => {
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-e2e-serv-'));
  userData = path.join(pasta, 'Área de Teste');
  fs.mkdirSync(userData, { recursive: true });
  // Foco 4: configuração inválida pré-gravada.
  fs.writeFileSync(path.join(userData, 'config.json'), JSON.stringify({ settings: { parallelApps: 99 } }));
  ctx = await abrir(userData);
});

test.afterAll(async () => {
  if (ctx) await ctx.app.close().catch(() => {});
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

test('a barra de status mostra "AI-DLC: só nesta máquina" e o tooltip', async () => {
  await expect(ctx.status.locator('#status')).toHaveText('AI-DLC: só nesta máquina');
  await expect(ctx.status.locator('#status')).toHaveAttribute('title', /Sem repositório da squad/);
  await expect(ctx.status.locator('#pasta')).toBeHidden();
  // O layout pode se acomodar depois da criação (no Windows a barra de menu encolhe a área útil): espera estabilizar.
  await expect.poll(async () => {
    const b = await ctx.app.evaluate(({ BaseWindow }) => {
      const w = BaseWindow.getAllWindows()[0];
      return { content: w.getContentSize(), status: w.contentView.children.map((v) => v.getBounds()) };
    });
    // Incremento 12: uma view só, a bancada, ocupa a janela; a barra de status é a área do rodapé, com 24 px.
    const v = b.status[0];
    if (!(b.status.length === 1 && v.x === 0 && v.y === 0 && v.width === b.content[0] && v.height === b.content[1])) return false;
    const r = await ctx.status.raiz.evaluate((el) => { const q = el.getBoundingClientRect(); return { x: q.x, w: q.width, h: q.height, fim: q.bottom, alto: window.innerHeight, largo: window.innerWidth }; });
    return r.x === 0 && r.h === 24 && r.w === r.largo && r.fim === r.alto;
  }, { timeout: 5000 }).toBe(true);
});

test('o aviso de configuração inválida chega ao painel como toast (Foco 4)', async () => {
  await expect(ctx.panel.locator('#toast')).toContainText('Aplicações em paralelo', { timeout: 15_000 });
});

test('Configurações abre com 10 campos e mostra o problema do config.json (Foco 4)', async () => {
  const prefs = await abrirJanela(ctx.app, 'prefs.html', () => clicarMenu(ctx.app, 'prefs'));
  await expect(prefs.locator('[data-key]')).toHaveCount(10);
  await expect(prefs.locator('#campo-agentMode')).not.toBeChecked(); // modo agente (incremento 7): desligado por padrão
  await expect(prefs.locator('#problemas')).toContainText('Aplicações em paralelo: valor inválido');
  await expect(prefs.locator('#aviso')).toHaveText('As opções valem para as próximas execuções de fase; trocar o provedor também atualiza a lista de modelos.');
  await expect(prefs.locator('#campo-parallelApps')).toHaveValue('3');
  // Clicar de novo no atalho não cria outra janela.
  const antes = await janelas(ctx.app);
  await clicarMenu(ctx.app, 'prefs');
  expect(await janelas(ctx.app)).toBe(antes);
});

test('mudar parallelApps para 4 grava em config.json; valor inválido mostra o erro e não grava', async () => {
  const prefs = achar(ctx.app, 'prefs.html');
  const campo = prefs.locator('#campo-parallelApps');
  await campo.fill('4');
  await campo.dispatchEvent('change');
  await expect.poll(() => {
    try { return JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).settings.parallelApps; } catch { return null; }
  }).toBe(4);
  await expect(prefs.locator('#problemas')).not.toContainText('Aplicações em paralelo');
  await campo.fill('99');
  await campo.dispatchEvent('change');
  await expect(prefs.locator('.campo').filter({ has: campo }).locator('.erro')).toContainText('de 1 a 6');
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).settings.parallelApps).toBe(4);
});

test('"Log" na barra de status abre a janela de log com linhas do canal app', async () => {
  const log = await abrirJanela(ctx.app, 'log.html', () => ctx.status.locator('#btn-log').click());
  await expect.poll(() => log.locator('.linha').count()).toBeGreaterThan(0);
  await expect(log.locator('#linhas')).toContainText('[app]');
  // Linhas novas chegam ao vivo e abrir de novo reaproveita a janela.
  const antes = await janelas(ctx.app);
  await ctx.status.locator('#btn-log').click();
  await expect.poll(() => janelas(ctx.app)).toBe(antes);
  // Linha NOVA aparece com a janela aberta, sem reabrir (log.line ao vivo).
  await ctx.sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'linha-ao-vivo-e2e' }));
  await expect(log.locator('#linhas')).toContainText('linha-ao-vivo-e2e', { timeout: 10_000 });
  await log.locator('#canal').selectOption('teams');
  await expect(log.locator('#canal')).toHaveValue('teams');
});

test('segredos não aparecem no log nem no arquivo main.log', async () => {
  const segredo = 'ghp_' + 'a1B2'.repeat(8);
  await ctx.sidebar.evaluate((s) => window.aidlc.post({ type: 'ui', command: s }), segredo);
  const log = achar(ctx.app, 'log.html');
  await log.locator('#canal').selectOption('app');
  await expect(log.locator('#linhas')).toContainText('«segredo»', { timeout: 10_000 });
  expect(await log.locator('#linhas').innerText()).not.toContain(segredo);
  await expect.poll(() => {
    try { return fs.readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8'); } catch { return ''; }
  }).toContain('[app]');
  expect(fs.readFileSync(path.join(userData, 'logs', 'main.log'), 'utf8')).not.toContain(segredo);
});

test('mensagem { type: "host" } da barra lateral é ignorada (nenhuma janela nova)', async () => {
  for (const p of [achar(ctx.app, 'prefs.html'), achar(ctx.app, 'log.html')]) await p.evaluate(() => window.close()).catch(() => {});
  await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter((w) => w.getTitle() !== 'PACO').forEach((w) => w.close()));
  await expect.poll(() => janelas(ctx.app)).toBe(1);
  for (const origem of [ctx.sidebar, ctx.panel]) {
    await origem.evaluate(() => {
      window.aidlc.post({ type: 'host', command: 'openPrefs' });
      window.aidlc.post({ type: 'host', command: 'openLog' });
    });
  }
  await new Promise((r) => setTimeout(r, 1500));
  expect(await janelas(ctx.app)).toBe(1);
  // Página de status também não aceita `action` nem comandos de outras páginas.
  await ctx.status.evaluate(() => {
    window.aidlc.post({ type: 'host', command: 'prefsSave', key: 'parallelApps', value: 1 });
    window.aidlc.post({ type: 'host', command: 'openPrefs', action: 'ready' });
  });
  await new Promise((r) => setTimeout(r, 1000));
  expect(await janelas(ctx.app)).toBe(1);
  expect(JSON.parse(fs.readFileSync(path.join(userData, 'config.json'), 'utf8')).settings.parallelApps).toBe(4);
});

test('pasta de trabalho: escolher mostra no tooltip; apagar e focar mostra "pasta não encontrada" (Foco 5)', async () => {
  const trabalho = path.join(pasta, 'Trabalho Pix');
  fs.mkdirSync(trabalho);
  await ctx.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, trabalho);
  await ctx.status.locator('#btn-pasta').click();
  await expect(ctx.status.locator('#status')).toHaveAttribute('title', new RegExp('Pasta de trabalho: ' + trabalho.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')));
  await expect(ctx.status.locator('#pasta')).toBeHidden();
  fs.rmdirSync(trabalho);
  await ctx.app.evaluate(({ BaseWindow }) => { const w = BaseWindow.getAllWindows()[0]; w.blur(); w.focus(); });
  await expect(ctx.status.locator('#pasta')).toBeVisible();
  await expect(ctx.status.locator('#pasta')).toContainText('pasta não encontrada');
  // "Escolher outra" oferece uma pasta nova.
  const outra = path.join(pasta, 'Outra');
  fs.mkdirSync(outra);
  await ctx.app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, outra);
  await ctx.status.locator('#btn-outra').click();
  await expect(ctx.status.locator('#pasta')).toBeHidden();
  await expect(ctx.status.locator('#status')).toHaveAttribute('title', /Outra/);
});

test('captura da janela com a barra de status', async () => {
  const dest = process.env.AIDLC_SHOT;
  test.skip(!dest, 'defina AIDLC_SHOT para gravar a captura');
  await ctx.status.screenshot({ path: dest.replace(/\.png$/, '-status.png') });
  await ctx.panel.screenshot({ path: dest });
});

// ---------- Task 5: editor Monaco só para leitura (Rulings P7, P8 e P9) ----------
const textoDoModelo = (pagina) => pagina.evaluate(() => window.monaco.editor.getModels().map((m) => m.getValue()));
const mensagensDoEditor = (app) => app.evaluate(() => globalThis.__consoleEditor.slice());

test.describe('editor Monaco (só leitura)', () => {
  test.beforeAll(async () => {
    // Antes de abrir qualquer editor: guarda as mensagens de console de todo webContents, atual e futuro.
    await ctx.app.evaluate(({ app, webContents }) => {
      globalThis.__consoleEditor = [];
      const ligar = (wc) => wc.on('console-message', (e) => { globalThis.__consoleEditor.push(String(e.message)); });
      app.on('web-contents-created', (_e, wc) => ligar(wc));
      webContents.getAllWebContents().forEach(ligar);
    });
  });

  test('openArtifactFile abre editor.html só para leitura com o texto da v1', async () => {
    const antes = await janelas(ctx.app);
    const ed = await abrirJanela(ctx.app, 'editor.html', () =>
      ctx.sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'openArtifactFile', demandId: 'dm-pix-200', phaseId: 'ph-quality' })));
    await expect.poll(() => janelas(ctx.app)).toBe(antes + 1);
    await expect.poll(() => ed.evaluate(() => !!(window.monaco && window.monaco.editor.getModels().length)), { timeout: 30_000 }).toBe(true);
    const [texto] = await textoDoModelo(ed);
    expect(texto).toContain('# Quality · PIX-200');
    expect(await ed.evaluate(() => window.monaco.editor.getEditors()[0].getOption(window.monaco.editor.EditorOption.readOnly))).toBe(true);
    await expect(ed.locator('button:visible')).toHaveCount(0); // os botões de edição ficam ocultos no modo leitura
    expect(await ed.evaluate(() => window._VSCODE_NLS_LANGUAGE)).toBe('pt-br');
    expect(await ed.title()).toContain('PIX-200');
    // Abrir de novo o mesmo documento foca a janela existente.
    await ctx.sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'openArtifactFile', demandId: 'dm-pix-200', phaseId: 'ph-quality' }));
    await new Promise((r) => setTimeout(r, 1000));
    expect(await janelas(ctx.app)).toBe(antes + 1);
  });

  test('artifact.open (efeito doc.open) abre outra janela só para leitura', async () => {
    const antes = await janelas(ctx.app);
    // As ações do motor pedem a squad cadastrada (RN-65) e a revisão atual (senão STALE_STATE).
    const revisao = await ctx.panel.evaluate(() => new Promise((resolve) => {
      const passos = ['setup.fillExample', 'setup.complete'];
      window.aidlc.onMessage((m) => {
        if (!m || m.type !== 'state') return;
        if (passos.length) window.aidlc.post({ requestId: 'e2e-' + passos[0], action: passos.shift(), payload: {}, stateRevision: m.revision });
        else resolve(m.revision);
      });
      window.aidlc.post({ requestId: 'e2e-rev', action: 'ready', payload: {}, stateRevision: 0 });
    }));
    const ed = await abrirJanela(ctx.app, 'editor.html', () =>
      ctx.panel.evaluate((rev) => window.aidlc.post({ action: 'artifact.open', payload: { demandId: 'dm-pix-200', artifactId: 'art-PIX-200-discovery-1' }, requestId: 'e2e-open', stateRevision: rev }), revisao));
    await expect.poll(() => janelas(ctx.app)).toBe(antes + 1);
    await expect.poll(() => ed.evaluate(() => !!(window.monaco && window.monaco.editor.getModels().length)), { timeout: 30_000 }).toBe(true);
    expect((await textoDoModelo(ed))[0]).toContain('# Discovery · PIX-200');
    expect(await ed.evaluate(() => window.monaco.editor.getEditors()[0].getOption(window.monaco.editor.EditorOption.readOnly))).toBe(true);
  });

  test('o worker do Monaco sobe sem violar a CSP (Ruling P8)', async () => {
    const ed = ctx.app.windows().filter((p) => p.url().endsWith('editor.html'))[0];
    // O diff editor calcula as diferenças no worker padrão do Monaco (blob: com import de app://ui/monaco/...).
    const mudancas = await ed.evaluate(async () => {
      const mo = window.monaco;
      const div = document.createElement('div');
      div.style.height = '200px';
      document.body.appendChild(div);
      const de = mo.editor.createDiffEditor(div, {});
      de.setModel({ original: mo.editor.createModel('a\nb\nc', 'markdown'), modified: mo.editor.createModel('a\nx\nc', 'markdown') });
      for (let i = 0; i < 40 && !de.getLineChanges(); i++) await new Promise((r) => setTimeout(r, 100));
      const r = de.getLineChanges();
      de.dispose();
      div.remove();
      return r ? r.length : -1;
    });
    expect(mudancas).toBe(1);
    await new Promise((r) => setTimeout(r, 1500));
    const msgs = await mensagensDoEditor(ctx.app);
    expect(msgs.filter((m) => /Content Security Policy|Could not create web worker/i.test(m))).toEqual([]);
  });

  test('o editor não aceita comandos de outras páginas nem action', async () => {
    const ed = ctx.app.windows().filter((p) => p.url().endsWith('editor.html'))[0];
    await ed.evaluate(() => {
      window.aidlc.post({ type: 'host', command: 'openPrefs' });
      window.aidlc.post({ type: 'host', command: 'openLog', action: 'ready' });
      window.aidlc.post({ type: 'host', command: 'prefsSave', key: 'parallelApps', value: 1 });
    });
    await new Promise((r) => setTimeout(r, 1000));
    expect(ctx.app.windows().filter((p) => /(prefs|log)\.html$/.test(p.url())).length).toBe(0);
  });
});

test.describe('fechar janelas secundárias sem exceção no principal', () => {
  test('abrir e fechar log, Configurações e editor logo em seguida, duas vezes, não lança exceção', async () => {
    await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter((w) => w.getTitle() !== 'PACO').forEach((w) => w.close()));
    await expect.poll(() => janelas(ctx.app)).toBe(1);
    await ctx.app.evaluate(() => {
      globalThis.__excecoes = [];
      globalThis.__ouvinteExcecao = (e) => globalThis.__excecoes.push(String(e && e.message));
      process.on('uncaughtException', globalThis.__ouvinteExcecao);
    });
    for (let i = 0; i < 2; i++) {
      await clicarMenu(ctx.app, 'log');
      await clicarMenu(ctx.app, 'prefs');
      await ctx.sidebar.evaluate(() => window.aidlc.post({ type: 'ui', command: 'openArtifactFile', demandId: 'dm-pix-200', phaseId: 'ph-quality' }));
      // Confere que os três pedidos criaram janelas nativas, sem aguardar o carregamento das páginas.
      await expect.poll(() => janelas(ctx.app)).toBe(4);
      // Cada ciclo fecha as três janelas. close() pode ser assíncrono no Windows:
      // isDestroyed() ainda falso não significa que a janela pode receber outro close() imediatamente.
      await ctx.app.evaluate(({ BaseWindow }) => {
        const ws = BaseWindow.getAllWindows().filter((w) => w.getTitle() !== 'PACO');
        ws.forEach((w) => { if (!w.isDestroyed()) w.close(); });
      });
      await expect.poll(() => janelas(ctx.app)).toBe(1);
    }
    await new Promise((r) => setTimeout(r, 500));
    const excecoes = await ctx.app.evaluate(() => {
      process.removeListener('uncaughtException', globalThis.__ouvinteExcecao); // o ouvinte não fica instalado para os testes seguintes
      return globalThis.__excecoes;
    });
    expect(excecoes).toEqual([]);
  });
});

// ---------- Task 6: edição com trava, publicação, conflito, fechar e sair (Rulings P10, P12 e P15) ----------
const DEMANDA = 'dm-pix-200';
const FASE = 'ph-quality';
const abrirEditores = (app) => app.windows().filter((p) => p.url().endsWith('editor.html'));
const fecharTodasSecundarias = (app) => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter((w) => w.getTitle() !== 'PACO').forEach((w) => w.close()));
const respostaDialogo = (app, response) => app.evaluate(({ dialog }, r) => { globalThis.__dialogos = []; dialog.showMessageBox = async (...a) => { globalThis.__dialogos.push(a.length); return { response: r }; }; }, response);
const fecharJanelaDoc = (app) => app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows().find((w) => w.getTitle().includes('PIX-200')).close(); });
const monacoPronto = (ed) => expect.poll(() => ed.evaluate(() => !!(window.monaco && window.monaco.editor.getEditors().length)), { timeout: 30_000 }).toBe(true);
const telaDoEditor = (ed) => ed.evaluate(() => ({
  editores: window.monaco.editor.getEditors().length,
  diff: window.monaco.editor.getDiffEditors().length,
}));

async function rastrear(page) {
  await page.evaluate(() => {
    if (window.__rastro) return;
    window.__rastro = true;
    window.aidlc.onMessage((m) => { if (m && m.type === 'state') { window.__rev = m.revision; window.__view = m.view; } });
    window.aidlc.post({ action: 'ready', payload: {}, requestId: 'e2e-rastro', stateRevision: 0 });
  });
  await expect.poll(() => page.evaluate(() => window.__rev || 0)).toBeGreaterThan(0);
}

async function acao(page, action, payload) {
  const antes = await page.evaluate(() => window.__rev);
  await page.evaluate(([a, p, r]) => window.aidlc.post({ action: a, payload: p, requestId: 'e2e-' + a, stateRevision: r }), [action, payload, antes]);
  await expect.poll(() => page.evaluate(() => window.__rev)).toBeGreaterThan(antes);
}

const travas = (page) => page.evaluate(([d, f]) => ((window.__view.state.locks) || []).filter((l) => l.demandId === d && l.phaseId === f).length, [DEMANDA, FASE]);
const versoes = (page) => page.evaluate(([d, f]) => {
  const dm = window.__view.state.demands.find((x) => x.id === d);
  const fase = dm.phases.find((x) => x.phaseId === f || x.id === f);
  return fase.artifacts.map((a) => ({ version: a.version, content: a.content }));
}, [DEMANDA, FASE]);

async function editar() {
  return abrirJanela(ctx.app, 'editor.html', () =>
    ctx.sidebar.evaluate(([d, f]) => window.aidlc.post({ type: 'ui', command: 'editArtifact', demandId: d, phaseId: f }), [DEMANDA, FASE]));
}

async function digitar(ed, texto) {
  await ed.locator('.monaco-editor .view-lines').first().click({ position: { x: 10, y: 8 }, force: true });
  // Garante o foco no textarea do Monaco (o clique no overlay nem sempre o foca) e põe o cursor no fim.
  await ed.evaluate(() => {
    const e = window.monaco.editor.getEditors().find((x) => !x.getOption(window.monaco.editor.EditorOption.readOnly)) || window.monaco.editor.getDiffEditors()[0].getModifiedEditor();
    e.focus();
    const m = e.getModel();
    e.setPosition(m.getPositionAt(m.getValueLength()));
  });
  await ed.keyboard.type(texto);
}

test.describe('edição com trava, publicação e conflito', () => {
  test.beforeAll(async () => {
    await fecharTodasSecundarias(ctx.app);
    await expect.poll(() => janelas(ctx.app)).toBe(1);
    await rastrear(ctx.sidebar);
    const ws = await ctx.sidebar.evaluate(() => window.__view.state.workspace);
    await acao(ctx.sidebar, 'settings.save', { ...ws, currentMemberId: 'mb-diego' });
  });

  test('o botão "Editar com trava" aparece sem repositório (Ruling P15)', async () => {
    await ctx.sidebar.evaluate((d) => window.aidlc.post({ type: 'ui', command: 'openPanel', screen: 'demand', params: { demandId: d } }), DEMANDA).catch(() => {});
    const pode = await ctx.sidebar.evaluate(() => ({ root: window.__view.repo.root, conectado: window.__view.repo.connected }));
    expect(pode.conectado).toBe(false);
    expect(pode.root).toBeFalsy();
    // A condição vive no sidebar.js: sem clone nenhum, "Editar" aparece para quem executa a fase.
    const fonte = fs.readFileSync(path.join(RAIZ, 'packages/ui/media/sidebar.js'), 'utf8');
    expect((fonte.match(/canEdit &&/g) || []).length).toBe(2);
    expect(fonte).toContain('connected || !(App.view.repo && App.view.repo.root)');
  });

  test('editArtifact abre o Monaco editável com a faixa da trava e Ctrl/Cmd+S publica a v2', async () => {
    const ed = await editar();
    await monacoPronto(ed);
    expect(await ed.evaluate(() => window.monaco.editor.getEditors()[0].getOption(window.monaco.editor.EditorOption.readOnly))).toBe(false);
    await expect(ed.locator('#aviso-trava')).toContainText('Trava sua até');
    await expect(ed.getByRole('button', { name: 'Publicar nova versão' })).toBeVisible();
    await expect(ed.getByRole('button', { name: 'Liberar trava' })).toBeVisible();
    expect(await travas(ctx.sidebar)).toBe(1);
    await digitar(ed, '\n\nLinha escrita no e2e.');
    await salvarComAtalho(ed);
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(async () => (await versoes(ctx.sidebar)).length).toBe(2);
    expect((await versoes(ctx.sidebar))[1].content).toContain('Linha escrita no e2e.');
    expect(await travas(ctx.sidebar)).toBe(0);
    await expect(ctx.panel.locator('.toast')).toContainText('v2 publicada');
  });

  test('Foco 1: publicar sobre uma versão velha mostra o diff e mantém o texto digitado', async () => {
    const ed = await editar();
    await monacoPronto(ed);
    await digitar(ed, '\n\nMinha edição que não pode se perder.');
    // Outra pessoa (aqui: a mesma conta, por fora) publica a v3 com a mesma base.
    await acao(ctx.sidebar, 'artifact.saveVersion', { demandId: DEMANDA, phaseId: FASE, content: '# Versão atual da v3\n\nTexto publicado por fora.', baseVersion: 2 });
    await expect.poll(async () => (await versoes(ctx.sidebar)).length).toBe(3);
    await ed.getByRole('button', { name: 'Publicar nova versão' }).click();
    await expect.poll(async () => (await telaDoEditor(ed)).diff, { timeout: 15_000 }).toBe(1);
    const lados = await ed.evaluate(() => {
      const m = window.monaco.editor.getDiffEditors()[0].getModel();
      return { esquerda: m.original.getValue(), direita: m.modified.getValue() };
    });
    expect(lados.esquerda).toContain('Texto publicado por fora.');
    expect(lados.direita).toContain('Minha edição que não pode se perder.');
    expect(await ed.evaluate(() => window.monaco.editor.getDiffEditors()[0].getOriginalEditor().getOption(window.monaco.editor.EditorOption.readOnly))).toBe(true);
    expect(await ed.evaluate(() => window.monaco.editor.getDiffEditors()[0].getModifiedEditor().getOption(window.monaco.editor.EditorOption.readOnly))).toBe(false);
    await expect(ed.locator('#aviso-trava')).toContainText('mudou');
    if (process.env.AIDLC_SHOT) await ed.screenshot({ path: process.env.AIDLC_SHOT.replace(/\.png$/, '-conflito.png') });
    // Nada foi publicado: a v3 continua sendo a última.
    expect((await versoes(ctx.sidebar)).length).toBe(3);
    // Publicar o lado direito, já com a versão atual como base, gera a v4 com o texto da pessoa.
    await ed.evaluate(() => window.monaco.editor.getDiffEditors()[0].getModifiedEditor().focus());
    await salvarComAtalho(ed);
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(async () => (await versoes(ctx.sidebar)).length).toBe(4);
    expect((await versoes(ctx.sidebar))[3].content).toContain('Minha edição que não pode se perder.');
  });

  test('Foco 3: fechar a janela com alterações pergunta; Cancelar mantém, Descartar e liberar fecha e solta a trava', async () => {
    const ed = await editar();
    await monacoPronto(ed);
    await digitar(ed, ' texto não publicado');
    await new Promise((r) => setTimeout(r, 500));
    expect(await travas(ctx.sidebar)).toBe(1);
    await respostaDialogo(ctx.app, 1); // "Cancelar" (o botão de ação vem primeiro)
    await fecharJanelaDoc(ctx.app);
    await expect.poll(() => ctx.app.evaluate(() => globalThis.__dialogos.length)).toBe(1);
    await new Promise((r) => setTimeout(r, 500));
    expect(abrirEditores(ctx.app).length).toBe(1);
    expect(await travas(ctx.sidebar)).toBe(1);
    expect(await ed.evaluate(() => window.monaco.editor.getModels()[0].getValue())).toContain('texto não publicado');
    await respostaDialogo(ctx.app, 0); // "Descartar e liberar"
    await fecharJanelaDoc(ctx.app);
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(() => travas(ctx.sidebar)).toBe(0);
    expect((await versoes(ctx.sidebar)).length).toBe(4);
  });

  test('fechar a janela de um editor limpo solta a trava sem perguntar', async () => {
    await respostaDialogo(ctx.app, 1);
    const ed = await editar();
    await monacoPronto(ed);
    expect(await travas(ctx.sidebar)).toBe(1);
    await fecharJanelaDoc(ctx.app);
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(() => travas(ctx.sidebar)).toBe(0);
    expect(await ctx.app.evaluate(() => globalThis.__dialogos.length)).toBe(0);
  });

  test('editar seguido de abrir (antes do ready) mantém a janela editável e fechar solta a trava', async () => {
    await respostaDialogo(ctx.app, 1);
    const ed = await abrirJanela(ctx.app, 'editor.html', () =>
      ctx.sidebar.evaluate(([d, f]) => {
        window.aidlc.post({ type: 'ui', command: 'editArtifact', demandId: d, phaseId: f });
        window.aidlc.post({ type: 'ui', command: 'openArtifactFile', demandId: d, phaseId: f });
      }, [DEMANDA, FASE]));
    await monacoPronto(ed);
    await new Promise((r) => setTimeout(r, 1000));
    expect(abrirEditores(ctx.app).length).toBe(1);
    expect(await ed.evaluate(() => window.monaco.editor.getEditors()[0].getOption(window.monaco.editor.EditorOption.readOnly))).toBe(false);
    await expect(ed.getByRole('button', { name: 'Liberar trava' })).toBeVisible();
    expect(await travas(ctx.sidebar)).toBe(1);
    await fecharJanelaDoc(ctx.app);
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(() => travas(ctx.sidebar)).toBe(0);
  });

  test('"Liberar trava" com alterações pergunta antes e só solta depois de confirmar', async () => {
    const ed = await editar();
    await monacoPronto(ed);
    await digitar(ed, ' mais um texto');
    await new Promise((r) => setTimeout(r, 500));
    await respostaDialogo(ctx.app, 1);
    await ed.getByRole('button', { name: 'Liberar trava' }).click();
    await expect.poll(() => ctx.app.evaluate(() => globalThis.__dialogos.length)).toBe(1);
    await new Promise((r) => setTimeout(r, 500));
    expect(abrirEditores(ctx.app).length).toBe(1);
    expect(await travas(ctx.sidebar)).toBe(1);
    await respostaDialogo(ctx.app, 0);
    await ed.getByRole('button', { name: 'Liberar trava' }).click();
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(() => travas(ctx.sidebar)).toBe(0);
  });

  test('abrir "Editar" de novo com a janela suja não apaga o texto digitado', async () => {
    const ed = await editar();
    await monacoPronto(ed);
    await digitar(ed, ' texto a preservar');
    await new Promise((r) => setTimeout(r, 500));
    await ctx.sidebar.evaluate(([d, f]) => window.aidlc.post({ type: 'ui', command: 'editArtifact', demandId: d, phaseId: f }), [DEMANDA, FASE]);
    await new Promise((r) => setTimeout(r, 1000));
    expect(abrirEditores(ctx.app).length).toBe(1);
    expect(await ed.evaluate(() => window.monaco.editor.getModels()[0].getValue())).toContain('texto a preservar');
  });

  test('Foco 3: sair do app com um editor sujo pergunta e Cancelar mantém o app aberto', async () => {
    const ed = abrirEditores(ctx.app)[0];
    await respostaDialogo(ctx.app, 1);
    await ctx.app.evaluate(({ app }) => { app.quit(); });
    await expect.poll(() => ctx.app.evaluate(() => globalThis.__dialogos.length)).toBe(1);
    await new Promise((r) => setTimeout(r, 1000));
    expect(await janelas(ctx.app)).toBe(2);
    expect(await ed.evaluate(() => window.monaco.editor.getModels()[0].getValue())).toContain('texto a preservar');
    // Fechar a janela principal também cai no mesmo fluxo e não derruba nada.
    await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find((w) => w.getTitle() === 'PACO').close());
    await expect.poll(() => ctx.app.evaluate(() => globalThis.__dialogos.length)).toBe(2);
    await new Promise((r) => setTimeout(r, 1000));
    expect(await janelas(ctx.app)).toBe(2);
    expect(await travas(ctx.sidebar)).toBe(1);
  });

  test('o console do editor continua sem CSP violada nem falha de worker, e o principal sem exceção', async () => {
    const msgs = await mensagensDoEditor(ctx.app);
    expect(msgs.filter((m) => /Content Security Policy|Could not create web worker/i.test(m))).toEqual([]);
    // Descartar e liberar para o app poder encerrar no fim da suíte.
    await respostaDialogo(ctx.app, 0);
    await ctx.app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find((w) => w.getTitle().includes('PIX-200')).close());
    await expect.poll(() => abrirEditores(ctx.app).length).toBe(0);
    await expect.poll(() => travas(ctx.sidebar)).toBe(0);
  });
});
