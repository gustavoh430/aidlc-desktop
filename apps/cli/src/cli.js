#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const MAX_ARTIFACT_BYTES = 204800;
const MIN_NODE_MAJOR = 22;

const HELP_SHORT = 'Uso: aidlc <status|proximo|ler|entregar|abrir|mcp> [argumentos]\nDigite "aidlc --help" para ver a ajuda completa.';
const HELP = `aidlc — comando do AI-DLC Workbench

Uso:
  aidlc status [demanda]                      Situação das fases (marca "Sua vez")
  aidlc proximo [demanda]                     O que está esperando por você
  aidlc ler <demanda> <fase> [--versao N]     Mostra o artefato de uma fase
  aidlc entregar <demanda> <fase> <arquivo|-> Entrega o artefato (- lê a entrada padrão; até 200 KB)
  aidlc abrir [demanda]                       Abre o app (na demanda, se informada)
  aidlc mcp                                   Servidor MCP por stdio
  aidlc --version                             Versão do comando
  aidlc --help                                Esta ajuda

Opções:
  --json    Em status, proximo e ler: imprime o resultado como JSON.

O AI-DLC Workbench precisa estar aberto. Com AIDLC_SERVIDOR (URL) e AIDLC_TOKEN, o comando usa o serviço da squad.
Códigos de saída: 0 ok; 1 erro; 2 uso errado.`;

function nodeMajor(v) {
  return parseInt(String(v).replace(/^v/, ''), 10);
}

function usage(stderr, msg) {
  stderr.write(`${msg ? msg + '\n' : ''}${HELP_SHORT}\n`);
  return 2;
}

function parseArgs(args) {
  const pos = [];
  const flags = { json: false, versao: undefined, help: false, version: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') flags.json = true;
    else if (a === '--help' || a === '-h') flags.help = true;
    else if (a === '--version' || a === '-v') flags.version = true;
    else if (a === '--versao') {
      const n = args[++i];
      if (!/^\d+$/.test(n || '') || Number(n) < 1) return { error: 'A opção --versao pede um número inteiro maior que zero.' };
      flags.versao = Number(n);
    } else if (a.startsWith('--versao=')) {
      const n = a.slice(9);
      if (!/^\d+$/.test(n) || Number(n) < 1) return { error: 'A opção --versao pede um número inteiro maior que zero.' };
      flags.versao = Number(n);
    } else if (a !== '-' && a.startsWith('-')) return { error: `Opção desconhecida: ${a.slice(0, 40)}` };
    else pos.push(a);
  }
  return { pos, flags };
}

async function readStdin(stdin, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of stdin) {
    const b = Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8');
    size += b.length;
    if (size > limit) return null;
    chunks.push(b);
  }
  return Buffer.concat(chunks);
}

async function main(argv, { stdout = process.stdout, stderr = process.stderr, stdin = process.stdin, env = process.env, client, nodeVersion = process.versions.node } = {}) {
  if (nodeMajor(nodeVersion) < MIN_NODE_MAJOR) {
    stderr.write(`O comando aidlc precisa do Node 22 ou mais novo (encontrado: ${String(nodeVersion).replace(/^v/, '')}).\n`);
    return 1;
  }
  const parsed = parseArgs(argv);
  if (parsed.error) return usage(stderr, parsed.error);
  const { pos, flags } = parsed;

  if (flags.version) {
    stdout.write(`${require('../package.json').version}\n`);
    return 0;
  }
  if (flags.help || pos[0] === 'help') {
    stdout.write(`${HELP}\n`);
    return 0;
  }
  const [cmd, ...rest] = pos;
  if (!cmd) return usage(stderr);

  const SPEC = {
    status: { method: 'status', min: 0, max: 1 },
    proximo: { method: 'nextStep', min: 0, max: 1 },
    ler: { method: 'readArtifact', min: 2, max: 2 },
    entregar: { method: 'deliver', min: 3, max: 3 },
    abrir: { method: 'open', min: 0, max: 1 },
    mcp: { method: null, min: 0, max: 0 },
  };
  const spec = SPEC[cmd];
  if (!spec) return usage(stderr, `Comando desconhecido: ${cmd.slice(0, 40)}`);
  if (rest.length < spec.min || rest.length > spec.max) return usage(stderr, `Argumentos incorretos para "${cmd}".`);
  if (flags.versao !== undefined && cmd !== 'ler') return usage(stderr, 'A opção --versao só vale para "ler".');
  if (flags.json && !['status', 'proximo', 'ler'].includes(cmd)) return usage(stderr, 'A opção --json só vale para status, proximo e ler.');

  // Entrega: confere tamanho antes de conectar.
  let conteudo;
  if (cmd === 'entregar') {
    const [, , source] = rest;
    let buf;
    try {
      if (source === '-') {
        buf = await readStdin(stdin, MAX_ARTIFACT_BYTES);
      } else {
        const st = fs.statSync(source);
        if (!st.isFile()) throw new Error('não é um arquivo');
        if (st.size > MAX_ARTIFACT_BYTES) buf = null;
        else buf = fs.readFileSync(source);
      }
    } catch (e) {
      stderr.write(`Não consegui ler "${source}": ${e.code === 'ENOENT' ? 'arquivo não encontrado' : e.message}.\n`);
      return 1;
    }
    if (buf === null || buf.length > MAX_ARTIFACT_BYTES) {
      stderr.write('O artefato passa de 200 KB e não pode ser entregue.\n');
      return 2;
    }
    conteudo = buf.toString('utf8');
  }

  const pkgVersion = require('../package.json').version;
  const controlFile = () => {
    const { controlFilePath } = require('@aidlc/mcp/src/protocol');
    return controlFilePath({ platform: process.platform, env, homedir: require('node:os').homedir() });
  };
  // Incremento 9: com AIDLC_SERVIDOR, fala com o serviço da squad (token em AIDLC_TOKEN); senão, com o app aberto.
  const getClient = () => client || (env.AIDLC_SERVIDOR
    ? require('@aidlc/mcp/src/http-client').createHttpClient({ url: env.AIDLC_SERVIDOR, token: env.AIDLC_TOKEN })
    : require('@aidlc/mcp/src/client').createClient({ controlFile: controlFile() }));

  if (cmd === 'mcp') {
    // O SDK só é carregado aqui, depois da conferência de versão do Node.
    const { runStdio } = require('@aidlc/mcp');
    await runStdio({ client: getClient(), version: pkgVersion });
    return await new Promise(() => {}); // fica vivo enquanto o stdio estiver aberto
  }

  const params = {};
  if (cmd === 'status' || cmd === 'proximo' || cmd === 'abrir') {
    if (rest[0]) params.demanda = rest[0];
  } else if (cmd === 'ler') {
    params.demanda = rest[0];
    params.fase = rest[1];
    if (flags.versao !== undefined) params.versao = flags.versao;
  } else if (cmd === 'entregar') {
    params.demanda = rest[0];
    params.fase = rest[1];
    params.conteudo = conteudo;
    params.cliente = 'aidlc (terminal)';
  }

  try {
    const result = await getClient().call(spec.method, params);
    if (flags.json) {
      stdout.write(`${JSON.stringify(result ?? {}, null, 2)}\n`);
    } else {
      const { formatForCli } = require('./format');
      stdout.write(`${formatForCli(spec.method, result, { tty: Boolean(stdout.isTTY) })}\n`);
    }
    return 0;
  } catch (e) {
    stderr.write(`${(e && e.message) || 'Erro no AI-DLC Workbench.'}\n`);
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; }, // sem process.exit: ele truncaria a saída em pipe (64 KB)
    (e) => {
      process.stderr.write(`${(e && e.message) || 'Erro inesperado.'}\n`);
      process.exitCode = 1;
    },
  );
}

module.exports = { main, MAX_ARTIFACT_BYTES };
