'use strict';
// Execução real de uma fase (extraída da runPipeline/commandRunner/pausas da extension.js da v2), com portas no
// lugar da API do VS Code. O motor não importa os provedores: `asLlm` e `getProvider` chegam por injeção.
const crypto = require('crypto');
const path = require('path');
const childProcess = require('child_process');
const pipeline = require('../pipeline');
const local = require('./phase-runner');
const workspace = require('../workspace');
const buildMod = require('../core/build');
const appsMod = require('../core/apps');
const lc = require('../core/lifecycle');
const repoMod = require('../git/repo');
const { checkPorts } = require('./ports');
const { badFreeCommand } = require('../codebase');

const POLL_MS = 200;
const COMMAND_TIMEOUT_MS = 15 * 60 * 1000;
const COMMAND_OUTPUT_MAX = 10 * 1024 * 1024;
const AVAILABLE_TTL_MS = 60 * 1000;
const NOTE_MAX = 2000;
const PAUSE_ACTIONS = new Set(['continue', 'redo', 'stop']);
const DICA = ' Ou desligue "Geração com IA" em Configurações.';

/** As mensagens da pipeline (que não muda) ainda citam o VS Code: traduz antes do aviso e do log. */
function semVsCode(msg) {
  return String(msg)
    .replace(/nenhum modelo do Copilot disponível nesta máquina\. Entre no GitHub Copilot no VS Code ou desligue "aidlcFig\.copilotGeneration"/g,
      'nenhum modelo disponível no provedor escolhido. Confira o provedor e o modelo em Configurações, ou desligue "Geração com IA"')
    .replace(/nesta janela do VS Code/g, 'como pasta de trabalho')
    .replace(/Entre no GitHub Copilot no VS Code/g, 'Confira o provedor em Configurações')
    .replace(/desligue "aidlcFig\.copilotGeneration"/g, 'desligue "Geração com IA" em Configurações');
}

const comPonto = (s) => (/[.!?]$/.test(s) ? s : s + '.');

/**
 * Roda um comando com shell, na pasta, com tempo e saída limitados. Cancelar (ou estourar o tempo) mata a
 * árvore do processo: `taskkill /T /F` no Windows; nos demais, o grupo do processo (detached + kill(-pid)).
 * Fora do Windows o shell é o /bin/sh -c (como o exec da v2), sem `shell: true`.
 */
function makeSpawnCommand({ spawn = childProcess.spawn, platform = process.platform, killProcess = (pid, sig) => process.kill(pid, sig), env = process.env } = {}) {
  const win = platform === 'win32';
  return (command, { cwd, timeout = COMMAND_TIMEOUT_MS, maxOutput = COMMAND_OUTPUT_MAX, signal, isCanceled } = {}) => new Promise((resolve) => {
    let child;
    try {
      child = win
        ? spawn(command, [], { cwd, shell: true, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn('/bin/sh', ['-c', command], { cwd, detached: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { resolve({ code: 1, output: e.message, timedOut: false, canceled: false }); return; }
    let out = '';
    let size = 0;
    let cut = false;
    let timedOut = false;
    let canceled = false;
    let killed = false;
    let done = false;
    let fallback = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
      clearInterval(watch);
      clearTimeout(fallback);
      resolve(r);
    };
    const killTree = () => {
      if (killed) return;
      killed = true;
      try {
        if (win) {
          const k = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
          if (k && typeof k.on === 'function') k.on('error', () => {});
        } else killProcess(-child.pid, 'SIGKILL');
      } catch (e) {
        try { child.kill('SIGKILL'); } catch (e2) { /* já saiu */ }
      }
      // um neto que segure a saída não prende a execução: no máximo 2 s depois de matar
      fallback = setTimeout(() => finish(result(null)), 2000);
    };
    const result = (code) => ({
      code: canceled ? null : code == null ? 1 : code,
      output: out + (cut ? '\n… (saída cortada em 10 MB)' : ''),
      timedOut,
      canceled,
    });
    const take = (b) => {
      if (cut) return;
      const s = String(b);
      if (size + s.length > maxOutput) { out += s.slice(0, Math.max(0, maxOutput - size)); size = maxOutput; cut = true; killTree(); return; }
      out += s;
      size += s.length;
    };
    if (child.stdout) child.stdout.on('data', take);
    if (child.stderr) child.stderr.on('data', take);
    const timer = setTimeout(() => { timedOut = true; killTree(); }, timeout);
    const watch = setInterval(() => { if (isCanceled && isCanceled()) { canceled = true; killTree(); } }, POLL_MS);
    const cancel = () => { canceled = true; killTree(); };
    signal?.addEventListener('abort', cancel, { once: true });
    child.on('error', (e) => { out += (out ? '\n' : '') + e.message; finish(result(1)); });
    child.on('close', (code) => finish(result(code)));
  });
}

function createRunService({ engine, asLlm, getProvider, settings, ui, log, git = repoMod.git, delivery, platform, spawnCommand, runPhaseJob = local.runPhaseJob } = {}) {
  checkPorts({ asLlm, getProvider, settings, ui, log, delivery }, [
    'asLlm', 'getProvider', 'settings.get', 'log',
    'ui.notify', 'ui.runEvent', 'ui.confirmCommand', 'ui.askPause', 'ui.closePause',
    'delivery.resolveApp', 'delivery.codeRoot',
  ]);
  const plat = platform || process.platform;
  const runCmd = spawnCommand || makeSpawnCommand({ platform: plat });
  const okCache = new WeakMap(); // provedor → quando available() deu ok (só os ok ficam guardados)
  const pendingPauses = new Map(); // id → { resolve }

  async function availability(provider) {
    if (!provider) return { ok: false, motivo: 'Nenhum provedor de IA configurado.' };
    const at = okCache.get(provider);
    if (at && Date.now() - at < AVAILABLE_TTL_MS) return { ok: true };
    let r;
    try { r = (await provider.available()) || {}; } catch (e) { r = { ok: false, motivo: e && e.message ? e.message : String(e) }; }
    if (r.ok) okCache.set(provider, Date.now()); else okCache.delete(provider);
    return r.ok ? { ok: true } : { ok: false, motivo: String(r.motivo || 'O provedor de IA não está disponível.') };
  }

  function decidePause(id, action, note) {
    const p = pendingPauses.get(id);
    if (!p) { ui.notify('info', 'AI-DLC: esta pausa já foi decidida.'); return { ok: false, motivo: 'esta pausa já foi decidida' }; }
    if (!PAUSE_ACTIONS.has(action)) return { ok: false, motivo: 'ação de pausa desconhecida' };
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length > NOTE_MAX) return { ok: false, motivo: `a nota passa de ${NOTE_MAX} caracteres` };
    if (action === 'redo' && !text) return { ok: false, motivo: 'diga o que ajustar para refazer o passo' };
    pendingPauses.delete(id);
    const ws = engine && engine.state && engine.state.workspace;
    const me = ws && Array.isArray(ws.members) ? ws.members.find((m) => m.id === ws.currentMemberId) : null;
    p.resolve({ action, note: action === 'redo' ? text : '', by: me ? me.name : '' });
    return { ok: true };
  }

  /** "executar-comando": só comandos da lista do item, com confirmação da pessoa (uma vez por comando e execução). */
  function commandRunner(root, label, lg, ev, isCanceled, signal, { livre = false } = {}) {
    const allowed = new Set();
    return async (cmd) => {
      if (isCanceled()) throw new Error('cancelada');
      // Incremento 8: o comando livre vem do modelo; o formato é conferido aqui de novo, antes da caixa.
      if (livre && badFreeCommand(cmd)) { lg(`comando livre inválido: ${badFreeCommand(cmd)}`); return { refused: true, code: null }; }
      if (!allowed.has(cmd)) {
        const ac = new AbortController();
        const abort = () => ac.abort();
        signal.addEventListener('abort', abort);
        const watch = setInterval(() => { if (isCanceled()) ac.abort(); }, POLL_MS);
        const aborted = new Promise((r) => ac.signal.addEventListener('abort', () => r(false), { once: true }));
        let ok = false;
        try { ok = await Promise.race([Promise.resolve(ui.confirmCommand(livre ? { label, command: cmd, root, signal: ac.signal, livre: true } : { label, command: cmd, root, signal: ac.signal })), aborted]); } catch (e) { ok = false; } finally { clearInterval(watch); signal.removeEventListener('abort', abort); }
        if (isCanceled()) throw new Error('cancelada');
        if (ok !== true) { lg(`comando${livre ? ' livre' : ''} recusado: ${cmd}`); ev(Object.assign({ type: 'command', command: cmd, refused: true }, livre ? { free: true } : {})); return { refused: true, code: null }; }
        allowed.add(cmd);
      }
      ev(Object.assign({ type: 'command', command: cmd, start: true }, livre ? { free: true } : {}));
      lg(`$ ${cmd}  (em ${root})`);
      const t0 = Date.now();
      const r = await runCmd(buildMod.shellCommand(cmd, plat), { cwd: root, timeout: COMMAND_TIMEOUT_MS, maxOutput: COMMAND_OUTPUT_MAX, signal, isCanceled });
      if ((r && r.canceled) || isCanceled()) { lg(`  → interrompido (cancelada) em ${Math.round((Date.now() - t0) / 1000)} s`); throw new Error('cancelada'); }
      const code = r && typeof r.code === 'number' ? r.code : 1;
      lg(`  → código ${code} em ${Math.round((Date.now() - t0) / 1000)} s`);
      ev({ type: 'command', command: cmd, code, ms: Date.now() - t0 });
      return { code, output: String((r && r.output) || ''), timedOut: !!(r && r.timedOut) };
    };
  }

  /**
   * Modo agente (incremento 7): a pessoa autoriza cada arquivo que o agente quer mudar. "todos" vale para o resto
   * desta execução (por aplicação). Qualquer outra resposta, fechar a caixa ou cancelar é recusa.
   */
  function editConfirmer(root, label, lg, ev, isCanceled, signal) {
    let all = false;
    return async (req) => {
      if (isCanceled()) throw new Error('cancelada');
      const r = req || {};
      const what = `${r.action} ${r.path}`;
      if (!all) {
        const ac = new AbortController();
        const abort = () => ac.abort();
        signal.addEventListener('abort', abort);
        const watch = setInterval(() => { if (isCanceled()) ac.abort(); }, POLL_MS);
        const aborted = new Promise((res) => ac.signal.addEventListener('abort', () => res(null), { once: true }));
        let answer = null;
        try { answer = await Promise.race([Promise.resolve(ui.confirmEdit({ label, root, path: r.path, action: r.action, lines: r.lines, bytes: r.bytes, signal: ac.signal })), aborted]); } catch (e) { answer = null; } finally { clearInterval(watch); signal.removeEventListener('abort', abort); }
        if (isCanceled()) throw new Error('cancelada');
        if (answer === 'todos') { all = true; lg('edições autorizadas para o resto desta execução'); } else if (answer !== 'permitir') {
          lg(`edição recusada: ${what}`);
          ev({ type: 'edit', path: r.path, action: r.action, refused: true });
          return false;
        }
      }
      lg(`edição autorizada: ${what}`);
      ev({ type: 'edit', path: r.path, action: r.action, lines: r.lines });
      return true;
    };
  }

  /** Executa a fase no provedor: agente + skills em sequência (pipeline real). Mostra o motivo se falhar. */
  async function run(state, demandId, phaseId, hooks) {
    let label = phaseId;
    try { const x0 = lc.phaseOf(state, demandId, phaseId); label = `${x0.demand.key} · ${x0.def ? x0.def.name : phaseId}`; } catch (e) { /* fase inexistente: a pipeline explica */ }
    const t = () => new Date().toLocaleTimeString('pt-BR');
    const emit = (ev) => { try { ui.runEvent(Object.assign({ demandId, phaseId }, ev)); } catch (e) { /* a tela foi fechada */ } };
    const fullText = settings.get('chatDetail') === 'completo';
    const agent = settings.get('agentMode') === true && typeof ui.confirmEdit === 'function';
    const names = [];
    const runLines = []; // as linhas desta execução vão para o log completo da falha
    const lgRun = (l) => { const line = `[${t()}] ${label} · ${l}`; runLines.push(line); log('execucao', line); };

    const controller = new AbortController();
    const { signal } = controller;
    const isCanceled = () => signal.aborted || hooks.isCanceled();
    // Também protege a próxima execução contra branches injetadas em resultados ou checkpoints.
    const branches = new Map();
    const trusted = (repo, ws) => !ws?.branch || branches.get(repo)?.has(ws.branch);
    const hooksFor = (llm, root, appRepo, x, steps) => {
      const { local } = pipeline.workspaceContext(x, appRepo, steps);
      const known = new Set(local.branch ? [local.branch] : []);
      branches.set(appRepo, known);
      let previous = local.branch ? { branch: local.branch, base: local.base } : null;
      const tag = appRepo ? `${appsMod.slugOfRepo(appRepo) || appRepo}` : '';
      const lg = (l) => lgRun(tag ? `[${tag}] ${l}` : l);
      const ev = (e) => emit(tag ? Object.assign({ app: tag }, e) : e);
      const h = {
        runCommand: root && commandRunner(root, tag ? `${label} · ${tag}` : label, lg, ev, isCanceled, signal),
        runFreeCommand: root && agent ? commandRunner(root, tag ? `${label} · ${tag}` : label, lg, ev, isCanceled, signal, { livre: true }) : undefined,
        confirmEdit: root && agent ? editConfirmer(root, tag ? `${label} · ${tag}` : label, lg, ev, isCanceled, signal) : undefined,
        onTool: (n, inp) => { lg(`${n} ${JSON.stringify(inp || {}).slice(0, 160)}`); ev({ type: 'tool', name: n, input: inp || {} }); },
        onStep: (i, status, progress) => {
          if (!appRepo) hooks.onStep(i, status, progress); // por aplicação, o progresso agregado vem do multiapp
          if (status === 'running' && progress === 1) lg(`passo ${i + 1}: ${names[i] || ''} → modelo…`);
          if (status === 'done') lg(`passo ${i + 1} concluído.`);
        },
        onStepStart: (i, st, model) => ev({ type: 'step', index: i, total: names.length, name: i >= 0 ? names[i] : st.name, model: llm.label(model) }),
        onStepDone: (i, st, tr) => ev({ type: 'stepDone', index: i, chars: tr.chars, ms: tr.ms }),
        onNote: (msg) => { lg(msg); ev({ type: 'note', message: msg }); },
        // "ao-concluir: aplicar-no-workspace": grava no repositório da pasta, numa branch aidlc/…
        applyLocal: async (o) => {
          const phaseGit = async (cwd, args, opts) => {
            if (isCanceled()) throw new Error('cancelada');
            const result = await git(cwd, args, { ...opts, signal });
            if (isCanceled()) throw new Error('cancelada');
            return result;
          };
          const r = await workspace.applyToWorkspace({ files: o.files, previous, demand: x.demand, root }, { git: phaseGit, log: (l) => log('git', `  ${l}`) });
          known.add(r.branch);
          previous = { branch: r.branch, base: r.base };
          lg(`${r.files.length} arquivo(s) aplicados em ${root} na branch ${r.branch}${r.created ? ` (criada a partir de ${r.base})` : ''}`);
          ev({ type: 'applied', branch: r.branch, base: r.base, created: r.created, files: o.files.map((f) => ({ path: f.path, action: f.action })) });
          return r;
        },
        // "ao-concluir: pausar-para-aprovacao": espera a decisão (janela de pausa)
        pause: (info) => new Promise((resolve, reject) => {
          const id = crypto.randomUUID();
          const name = tag ? `${tag} · ${info.name}` : info.name;
          const cancel = () => {
            if (!pendingPauses.has(id)) return;
            signal.removeEventListener('abort', cancel);
            clearInterval(watch);
            pendingPauses.delete(id);
            try { ui.closePause(id); } catch (e) { /* janela já fechada */ }
            reject(new Error('cancelada'));
          };
          signal.addEventListener('abort', cancel);
          const watch = setInterval(() => { if (isCanceled()) cancel(); }, POLL_MS);
          pendingPauses.set(id, { resolve: (d) => { signal.removeEventListener('abort', cancel); clearInterval(watch); lg(`pausa em ${info.name}: ${d.action}${d.by ? ` por ${d.by}` : ''}${d.note ? ` ("${d.note}")` : ''}`); resolve(d); } });
          lg(`pausa em ${info.name}: aguardando aprovação…`);
          const applied = info.applied || [];
          ev({ type: 'pause', id, name, applied });
          try { Promise.resolve(ui.askPause({ id, label, name, applied })).catch(() => {}); } catch (e) { /* a janela não abriu: a pausa segue esperando */ }
        }),
      };
      if (fullText) h.onText = (i, chunk) => ev({ type: 'text', index: i, chunk });
      return h;
    };

    try {
      const provider = getProvider();
      const av = await availability(provider);
      if (!av.ok) throw new Error(comPonto(av.motivo) + DICA);
      const llm = asLlm(provider, { onFallback: (p, e) => lgRun('modelo "' + p + '" indisponível no provedor; usando ' + e) });
      const xx = lc.phaseOf(state, demandId, phaseId);
      const plan = pipeline.buildSteps(state, xx);
      plan.steps.forEach((st) => names.push(`${st.kind === 'agent' ? 'agente' : 'skill'} ${st.name}`));
      const found = plan.caps.perApp ? appsMod.appsFor(state, xx) : { apps: [], source: null };
      const root = found.apps.length ? null : delivery.codeRoot();
      lgRun(`pipeline com ${plan.steps.length} passo(s): ${names.join(' → ')}${found.apps.length ? ` · por aplicação: ${found.apps.map((a) => a.repo).join(', ')} (de ${found.source.phase})` : plan.tools ? ` · lê o código de ${root || '(nenhuma pasta de trabalho)'}` : ''}`);
      emit({ type: 'plan', label, names, reads: !!plan.tools, code: root ? path.basename(root) : null, opensPr: !!plan.opensPr,
        apps: found.apps.map((a) => a.repo), appsSource: found.source, agent: agent && plan.caps.applies.length > 0,
        consumes: plan.caps.consumes.map((c) => c.key + (c.optional ? '?' : '')), produces: plan.caps.produces, applies: plan.caps.applies, pauses: plan.caps.pauses, pr: plan.caps.pr, commands: plan.caps.runsCommands });
      if (agent && plan.caps.applies.length) lgRun('modo agente: o agente muda o código por ferramentas; cada arquivo pede autorização.');
      const scopes = new Map();
      if (!found.apps.length) scopes.set(null, hooksFor(llm, root, null, xx, plan.steps));
      const commands = new Set(plan.steps.flatMap(st => [...st.commands, ...st.compile]));
      const r = await runPhaseJob({
        state, demandId, phaseId, root, apps: found.apps,
        concurrency: Math.max(1, Math.min(6, Number(settings.get('parallelApps')) || 3)),
        agent: agent && plan.caps.applies.length > 0,
      }, {
        llm, controller, isCanceled, onStep: hooks.onStep, commands, fullText, applies: plan.caps.applies.length > 0,
        agent: agent && plan.caps.applies.length > 0,
        async resolveApp(repo) {
          const { root: dir, source } = await delivery.resolveApp(repo, xx.inst, signal);
          if (isCanceled()) throw new Error('cancelada');
          scopes.set(repo, hooksFor(llm, dir, repo, xx, plan.steps));
          return { root: dir, source };
        },
        hooksFor: repo => scopes.get(repo),
        onApp: (e) => {
          lgRun(`[${appsMod.slugOfRepo(e.repo) || e.repo}] ${{ resolving: 'localizando o repositório…', running: `trabalhando em ${e.root}${e.source === 'clone' ? ' (clone do app)' : ' (pasta aberta)'}`, done: 'concluída', failed: `falhou: ${e.error}` }[e.status]}`);
          emit({ type: 'app', repo: appsMod.slugOfRepo(e.repo) || e.repo, status: e.status, source: e.source, root: e.root, error: e.error });
        },
      });
      if (!trusted(null, r.workspace) || !trusted(null, r.checkpoint?.local)
        || r.apps?.some(app => !trusted(app.repo, app.workspace))) {
        throw new Error('O processo da fase devolveu uma branch inválida.');
      }
      lgRun(`artefato gerado por ${r.model} (${r.content.length} caracteres).`);
      emit({ type: 'done', model: r.model, chars: r.content.length, validation: r.validation, reads: r.reads });
      if (r.failure) { lgRun(`falha em ${r.failure.step}: ${r.failure.reason}`); r.log = runLines.join('\n'); }
      return r;
    } catch (e0) {
      const e = e0 instanceof Error ? e0 : new Error(String(e0));
      if (!trusted(null, e.checkpoint?.local)) delete e.checkpoint;
      e.message = semVsCode(e.message);
      lgRun(`falhou${e.step ? ` (${e.kind === 'agent' ? 'agente' : 'skill'} ${e.step})` : ''}: ${e.message}`);
      if (Array.isArray(e.problems)) for (const pb of e.problems) lgRun(`  - ${pb}`);
      e.log = runLines.join('\n');
      emit({ type: 'error', message: e.message });
      if (e.message !== 'cancelada') {
        ui.notify('warn', `AI-DLC: a execução de ${label} falhou${e.step ? ` em ${e.step}` : ''}: ${comPonto(e.message)}`,
          { label: 'Ver o log completo', command: 'openFailureLog', demandId, phaseId });
      }
      throw e;
    }
  }

  return {
    run,
    decidePause,
    realRuns: () => settings.get('copilotGeneration') !== false,
  };
}

module.exports = { createRunService, makeSpawnCommand, semVsCode };
