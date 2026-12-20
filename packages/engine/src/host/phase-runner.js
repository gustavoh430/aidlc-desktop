'use strict';
const path = require('node:path');
const pipeline = require('../pipeline');
const multiapp = require('../multiapp');
const codebase = require('../codebase');
const { slugOfRepo } = require('../core/apps');

// Mesma execução no utilitário e no adaptador local dos testes do motor.
async function runPhaseJob({ state, demandId, phaseId, root, apps, concurrency }, ports) {
  const { llm, isCanceled, onStep, onApp } = ports;
  function hooksFor(repo, dir) {
    const h = ports.hooksFor(repo);
    const code = dir ? {
      root: dir,
      label: repo ? `${slugOfRepo(repo) || repo} (${path.basename(dir)})` : `${path.basename(dir)} (pasta de trabalho)`,
      tree: codebase.tree(dir),
      exists: p => codebase.currentOf(dir, p).exists,
      toolsFor(_, opts) {
        const tools = codebase.toolsFor(dir, opts);
        tools.onCall = h.onTool;
        return tools;
      },
      runCommand: h.runCommand,
    } : null;
    return { ...h, code, isCanceled };
  }
  if (!apps.length) return pipeline.runPhase(llm, state, demandId, phaseId, hooksFor(null, root));
  return multiapp.runPerApp(llm, state, demandId, phaseId, {
    apps, concurrency, isCanceled, onStep, onApp,
    resolve: app => ports.resolveApp(app.repo),
    hooksFor: (app, dir) => hooksFor(app.repo, dir),
  });
}

module.exports = { runPhaseJob };
