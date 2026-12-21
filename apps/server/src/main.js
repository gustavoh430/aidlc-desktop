#!/usr/bin/env node
'use strict';
// aidlc-servico: o motor do AI-DLC como serviço da squad.
const path = require('node:path');
const { readConfig, issueToken, ConfigError } = require('./config');

const HELP = `aidlc-servico — motor do AI-DLC Workbench como serviço da squad

Uso:
  aidlc-servico iniciar --config <servico.json> --estado <state.json> [--repo <clone da squad>]
  aidlc-servico token --config <servico.json> --membro <id ou nome>
  aidlc-servico --help

iniciar  Sobe o serviço HTTP (padrão 127.0.0.1:7420). Com --repo, o estado segue o repositório da squad
         (o mesmo dos apps, sincronizado a cada 60 s); sem --repo, usa só o arquivo de estado.
token    Gera o token de um membro e grava só o hash no servico.json. O token aparece uma única vez.

Clientes: AIDLC_SERVIDOR=<url> e AIDLC_TOKEN=<token> fazem o comando "aidlc" e o MCP usarem o serviço.`;

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const a = args(argv);
  const cmd = a._[0];
  if (a.help || !cmd) { stdout.write(`${HELP}\n`); return cmd || a.help ? 0 : 2; }
  try {
    if (cmd === 'token') {
      if (!a.config) throw new ConfigError('informe --config <servico.json>.');
      const token = issueToken(a.config, a.membro);
      stdout.write(`Token de ${a.membro} (guarde agora; ele não aparece de novo):\n${token}\n`);
      return 0;
    }
    if (cmd === 'iniciar') {
      if (!a.config || !a.estado) throw new ConfigError('informe --config <servico.json> e --estado <state.json>.');
      const { config } = readConfig(a.config);
      const { createSquadService } = require('./service');
      const { createHttpServer } = require('./http');
      const log = (l) => stderr.write(`[${new Date().toISOString()}] ${l}\n`);
      const service = createSquadService({ statePath: path.resolve(a.estado), repoDir: a.repo ? path.resolve(a.repo) : null, config, log });
      await service.init();
      const web = createHttpServer({ service, config, log, version: require('../package.json').version });
      const addr = await web.listen();
      log(`escutando em ${config.tls ? 'https' : 'http'}://${addr.address}:${addr.port} (${config.membros.length} membro(s) com token).`);
      const stop = () => { log('encerrando…'); web.close().then(() => { service.close(); process.exit(0); }); };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      return await new Promise(() => {});
    }
    stderr.write(`Comando desconhecido: ${String(cmd).slice(0, 40)}\n${HELP}\n`);
    return 2;
  } catch (e) {
    stderr.write(`aidlc-servico: ${(e && e.message) || e}\n`);
    return 1;
  }
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; });

module.exports = { main };
