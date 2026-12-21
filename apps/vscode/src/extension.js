'use strict';
// Extensão fina do VS Code (incremento 10). Não tem motor: pede tudo ao AI-DLC Workbench aberto (canal de controle
// local) ou ao serviço da squad (aidlc.servidor + token no SecretStorage). As regras de papel, trava e Git ficam lá.
const os = require('node:os');
const { controlFilePath } = require('@aidlc/mcp/src/protocol');
const { formatResult } = require('@aidlc/mcp/src/format');

const TOKEN_KEY = 'aidlc.token';
const MAX_ARTIFACT_BYTES = 204800;
const KIND_PT = { execute: 'executar', approve: 'revisar' };

/**
 * deps (testes): createClient, createHttpClient, controlFile, setInterval, clearInterval.
 * Devolve { refresh(), dispose() } além de registrar os comandos em context.subscriptions.
 */
function createExtension(vscode, context, deps = {}) {
  const d = Object.assign({
    createClient: (o) => require('@aidlc/mcp/src/client').createClient(o),
    createHttpClient: (o) => require('@aidlc/mcp/src/http-client').createHttpClient(o),
    controlFile: () => controlFilePath({ platform: process.platform, env: process.env, homedir: os.homedir() }),
    setInterval, clearInterval,
  }, deps);
  const cfg = () => vscode.workspace.getConfiguration('aidlc');
  const servidor = () => String(cfg().get('servidor') || '').trim();
  const output = vscode.window.createOutputChannel('AI-DLC');
  const bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  bar.command = 'aidlc.proximo';
  bar.text = '$(sync~spin) AI-DLC';
  bar.show();

  async function client() {
    if (servidor()) return d.createHttpClient({ url: servidor(), token: await context.secrets.get(TOKEN_KEY) });
    return d.createClient({ controlFile: d.controlFile() });
  }
  const call = async (method, params) => (await client()).call(method, params || {});
  const fail = (e) => { vscode.window.showErrorMessage(`AI-DLC: ${(e && e.message) || e}`); };

  let last = [];
  async function refresh() {
    try {
      const r = await call('nextStep', {});
      last = (r && r.items) || [];
      const mine = last.filter((i) => i.mine).length;
      bar.text = mine ? `$(bell-dot) AI-DLC: ${mine} na sua vez` : '$(check) AI-DLC';
      bar.tooltip = mine ? last.filter((i) => i.mine).map((i) => `${i.demandKey} · ${i.phaseName} (${KIND_PT[i.kind] || i.kind})`).join('\n') : 'Nada esperando por você.';
    } catch (e) {
      last = [];
      bar.text = '$(debug-disconnect) AI-DLC';
      bar.tooltip = (e && e.message) || 'Sem conexão.';
    }
    return last;
  }

  const label = (i) => `${i.mine ? '$(bell-dot) ' : ''}${i.demandKey} · ${i.phaseName}`;
  async function pickItem(placeHolder, filter = () => true) {
    const items = (await refresh()).filter(filter);
    if (!items.length) { vscode.window.showInformationMessage('AI-DLC: nada esperando por você.'); return null; }
    const pick = await vscode.window.showQuickPick(items.map((i) => ({ label: label(i), description: `${KIND_PT[i.kind] || i.kind}${i.mine ? '' : ` · vez de ${(i.people || []).join(', ') || i.roleKey}`}`, item: i })), { placeHolder });
    return pick ? pick.item : null;
  }

  async function openMarkdown(content) {
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
    await vscode.window.showTextDocument(doc, { preview: false });
  }

  /** Esqueleto do artefato com as seções que a fase pede: ponto de partida para escrever e entregar. */
  const skeleton = (i) => `# ${i.phaseName} · ${i.demandKey}\n\n${(i.artifact.sections || []).map((s) => `## ${s.title}\n\n<!-- ${s.required ? 'obrigatória' : 'opcional'}${s.guidance ? `: ${s.guidance}` : ''} -->\n`).join('\n')}`;

  const commands = {
    async 'aidlc.proximo'() {
      const i = await pickItem('O que está esperando (as suas primeiro)');
      if (!i) return;
      const actions = [];
      if (i.artifact) actions.push('Começar o artefato');
      actions.push('Ler o artefato atual');
      if (!servidor()) actions.push('Abrir no app');
      const a = await vscode.window.showQuickPick(actions, { placeHolder: `${i.demandKey} · ${i.phaseName}` });
      if (a === 'Começar o artefato') return openMarkdown(skeleton(i));
      if (a === 'Ler o artefato atual') return commands['aidlc.ler'](i);
      if (a === 'Abrir no app') return call('open', { demanda: i.demandKey });
    },
    async 'aidlc.status'() {
      const r = await call('status', {});
      output.clear();
      output.appendLine(formatResult('status', r));
      output.show(true);
    },
    async 'aidlc.ler'(item) {
      let demanda = item && item.demandKey;
      let fase = item && item.phaseKey;
      if (!demanda) demanda = await vscode.window.showInputBox({ prompt: 'Demanda (ex.: PIX-123)' });
      if (!demanda) return;
      if (!fase) fase = await vscode.window.showInputBox({ prompt: 'Fase (chave ou nome, ex.: discovery)' });
      if (!fase) return;
      const r = await call('readArtifact', { demanda, fase });
      return openMarkdown(r.content);
    },
    async 'aidlc.entregar'() {
      const ed = vscode.window.activeTextEditor;
      if (!ed) { vscode.window.showWarningMessage('AI-DLC: abra o arquivo do artefato antes de entregar.'); return; }
      const conteudo = ed.document.getText();
      const bytes = Buffer.byteLength(conteudo, 'utf8');
      if (!conteudo.trim()) { vscode.window.showWarningMessage('AI-DLC: o arquivo está vazio.'); return; }
      if (bytes > MAX_ARTIFACT_BYTES) { vscode.window.showWarningMessage('AI-DLC: o artefato passa de 200 KB.'); return; }
      const i = await pickItem('Para qual fase é este artefato?', (x) => x.mine && x.kind === 'execute' && !x.running);
      if (!i) return;
      const kb = (bytes / 1024).toFixed(1).replace('.', ',');
      const ok = await vscode.window.showWarningMessage(`Entregar ${kb} KB como o artefato de ${i.phaseName} da ${i.demandKey}? A fase vai para revisão.`, { modal: true }, 'Entregar');
      if (ok !== 'Entregar') return;
      const r = await call('deliver', { demanda: i.demandKey, fase: i.phaseKey, conteudo, cliente: 'VS Code' });
      vscode.window.showInformationMessage(`AI-DLC: entregue como versão ${r.version} de ${i.phaseName} (${i.demandKey}).`);
      await refresh();
    },
    async 'aidlc.abrir'() {
      if (servidor()) { vscode.window.showInformationMessage('AI-DLC: com o serviço da squad, abra o app na sua máquina.'); return; }
      await call('open', {});
    },
    async 'aidlc.definirToken'() {
      const t = await vscode.window.showInputBox({ prompt: 'Token do serviço da squad (gerado por "aidlc-servico token")', password: true, ignoreFocusOut: true });
      if (t === undefined) return;
      if (!t.trim()) { await context.secrets.delete(TOKEN_KEY); vscode.window.showInformationMessage('AI-DLC: token apagado.'); return; }
      await context.secrets.store(TOKEN_KEY, t.trim());
      vscode.window.showInformationMessage('AI-DLC: token guardado no cofre do VS Code.');
      await refresh();
    },
  };

  for (const [name, fn] of Object.entries(commands)) {
    context.subscriptions.push(vscode.commands.registerCommand(name, (...a) => Promise.resolve(fn(...a)).catch(fail)));
  }
  const seconds = () => Math.max(15, Math.min(3600, Number(cfg().get('intervaloSegundos')) || 60));
  let timer = d.setInterval(refresh, seconds() * 1000);
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (!e.affectsConfiguration('aidlc')) return;
    d.clearInterval(timer);
    timer = d.setInterval(refresh, seconds() * 1000);
    refresh();
  }));
  const api = { refresh, commands, dispose() { d.clearInterval(timer); bar.dispose(); output.dispose(); } };
  context.subscriptions.push({ dispose: api.dispose });
  refresh();
  return api;
}

function activate(context) { return createExtension(require('vscode'), context); }
function deactivate() {}

module.exports = { activate, deactivate, createExtension, TOKEN_KEY };
