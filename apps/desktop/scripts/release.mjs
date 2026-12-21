// Candidato assinado, sem publicação (incremento 6, T5). Funções puras (testadas com relatórios fictícios, sem rede
// nem assinatura real) e uma CLI que só roda no runner de .github/workflows/candidate.yml:
//   node apps/desktop/scripts/release.mjs preflight --platform <win32|darwin>
//   node apps/desktop/scripts/release.mjs config    --platform P --version X.Y.Z [--out arquivo]
//   node apps/desktop/scripts/release.mjs notarize-dmg [--dir pasta]          (só macOS)
//   node apps/desktop/scripts/release.mjs run-with-api-key -- <comando ...>   (só macOS; APPLE_API_KEY vira o caminho do .p8)
//   node apps/desktop/scripts/release.mjs collect   --platform P --version X.Y.Z [--dir pasta] [--out relatório.json]
//   node apps/desktop/scripts/release.mjs verify    --report relatório.json
// Nenhum comando lê, imprime ou grava o valor de um segredo: só os nomes das variáveis aparecem nas mensagens.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(AQUI, '..');
const PRODUTO = 'PACO'; // productName (o .exe e o .app levam este nome)
const REPO = { owner: 'gustavoh430', repo: 'aidlc-desktop' };

const VERSAO = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PLATAFORMAS = ['win32', 'darwin'];
const SEGREDOS = {
  win32: ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_PUBLISHER_NAME'],
  darwin: ['CSC_LINK', 'CSC_KEY_PASSWORD', 'CSC_NAME', 'APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'],
};

const partes = (v) => v.split('.').map(Number);
function maior(a, b) {
  const [x, y] = [partes(a), partes(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

// Quais variáveis de assinatura faltam (só os nomes). Valor vazio ou só espaços conta como ausente.
export function signingStatus(platform, env) {
  const nomes = SEGREDOS[platform];
  if (!nomes) throw new Error(`plataforma desconhecida: ${platform}`);
  const missing = nomes.filter((n) => !String(env?.[n] ?? '').trim());
  return { ready: missing.length === 0, missing };
}

// Configuração do candidato, sobre a base interna (electron-builder.yml). Falha antes de qualquer build.
export function candidateConfig({ platform, version, signingReady, publisher, currentVersion } = {}) {
  if (!PLATAFORMAS.includes(platform)) throw new Error(`plataforma desconhecida: ${platform}`);
  if (signingReady !== true) throw new Error('Certificados de assinatura indisponíveis: o candidato não é gerado sem certificado.');
  if (typeof version !== 'string' || !VERSAO.test(version)) throw new Error(`A versão do candidato deve ser estável, no formato X.Y.Z (recebido: ${version ?? 'nenhuma'}).`);
  if (typeof currentVersion !== 'string' || !VERSAO.test(currentVersion)) throw new Error('A versão atual do app não foi informada.');
  if (!maior(version, currentVersion)) throw new Error(`A versão do candidato (${version}) deve ser maior que a atual (${currentVersion}).`);
  if (typeof publisher !== 'string' || !publisher.trim()) throw new Error('O publicador esperado não foi informado.');
  const config = {
    extends: 'electron-builder.yml',
    // updatesEnabled é lido pela T6 do package.json empacotado; o perfil interno o deixa false.
    extraMetadata: { version, updatesEnabled: true },
    forceCodeSigning: true,
    publish: { provider: 'github', ...REPO, private: true, releaseType: 'release' },
  };
  if (platform === 'win32') {
    config.win = { forceCodeSigning: true, signtoolOptions: { publisherName: publisher } };
  } else {
    config.mac = {
      identity: publisher,
      hardenedRuntime: true,
      notarize: true,
      forceCodeSigning: true,
      // O electron-builder concatena listas ao estender: a base já tem o DMG universal, aqui só entra o ZIP universal
      // do mesmo app validado (é o que o atualizador baixa).
      target: [{ target: 'zip', arch: ['universal'] }],
    };
    config.dmg = { sign: true };
  }
  return config;
}

const DOIS_PONTOS = /\r?\n/;
const campo = (texto, nome) => (texto.match(new RegExp(`^${nome}=(.*)$`, 'm')) || [])[1]?.trim();

function verificarMac(report, erros) {
  const por = new Map((report.signatures || []).map((s) => [s.label, s]));
  for (const rotulo of ['app', 'dmg']) {
    const s = por.get(rotulo);
    if (!s) { erros.push(`prova ausente: ${rotulo}`); continue; }
    const nome = `${rotulo} (${s.file ?? '?'})`;
    const cs = String(s.codesign ?? '');
    if (/^Signature=adhoc/m.test(cs)) erros.push(`${nome}: assinatura ad hoc (sem Developer ID)`);
    const team = campo(cs, 'TeamIdentifier');
    if (!team || /^not set$/i.test(team)) erros.push(`${nome}: TeamIdentifier ausente`);
    if (!/^Authority=Developer ID Application:/m.test(cs)) erros.push(`${nome}: sem Authority de Developer ID Application`);
    if (rotulo === 'app' && !/flags=0x[0-9a-f]+\([^)]*\bruntime\b[^)]*\)/i.test(cs)) erros.push(`${nome}: sem runtime endurecido (hardened runtime)`);
    if (s.stapler?.ok !== true) erros.push(`${nome}: notarização não grampeada (xcrun stapler validate falhou)`);
    if (s.spctl?.ok !== true) erros.push(`${nome}: spctl recusou (Gatekeeper)`);
    else if (!/source=Notarized Developer ID/.test(String(s.spctl.output ?? ''))) erros.push(`${nome}: spctl não indica Notarized Developer ID`);
  }
}

const cn = (subject) => {
  const m = String(subject ?? '').match(/(?:^|,\s*)CN=(?:"([^"]*)"|([^,]*))/);
  return m ? (m[1] ?? m[2]).trim() : '';
};

function verificarWin(report, erros) {
  if (typeof report.publisher !== 'string' || !report.publisher.trim()) { erros.push('publicador esperado não informado'); return; }
  const por = new Map((report.signatures || []).map((s) => [s.label, s]));
  for (const [rotulo, descricao] of [['app', 'app'], ['instalador', 'instalador NSIS']]) {
    const s = por.get(rotulo);
    if (!s) { erros.push(`prova ausente: ${descricao} (${rotulo})`); continue; }
    if (s.status !== 'Valid') erros.push(`${descricao} (${s.file ?? '?'}): assinatura Authenticode ${s.status ?? 'ausente'} (esperado Valid)`);
    else if (cn(s.subject) !== report.publisher.trim()) erros.push(`${descricao} (${s.file ?? '?'}): publicador diferente do esperado`);
  }
}

function verificarAtualizacao(report, erros) {
  const u = report.update;
  const rotulo = u?.manifestName ?? 'manifesto';
  if (!u?.manifest) { erros.push(`${rotulo} ausente`); return; }
  const m = u.manifest;
  if (m.version !== report.version) erros.push(`${rotulo}: versão ${m.version} diferente de ${report.version}`);
  const referenciados = Array.isArray(m.files) ? m.files : [];
  if (!referenciados.length) erros.push(`${rotulo}: nenhum arquivo referenciado`);
  const reais = new Map((u.files || []).map((f) => [f.name, f]));
  for (const ref of referenciados) {
    const f = reais.get(ref.url);
    if (!f) { erros.push(`${rotulo}: arquivo referenciado ausente: ${ref.url}`); continue; }
    if (f.sha512 !== ref.sha512) erros.push(`${ref.url}: sha512 diferente do manifesto`);
    if (f.size !== ref.size) erros.push(`${ref.url}: tamanho diferente do manifesto`);
  }
  const exigeBlockmap = (url) => (report.platform === 'win32' ? /\.exe$/ : /\.zip$/).test(url);
  for (const ref of referenciados) {
    if (exigeBlockmap(ref.url) && reais.get(ref.url)?.blockmap !== true) erros.push(`${ref.url}: blockmap ausente`);
  }
  if (report.platform === 'win32') {
    if (!referenciados.some((r) => /\.exe$/.test(r.url))) erros.push(`${rotulo}: instalador .exe não referenciado`);
    const alvo = referenciados.find((r) => r.url === m.path);
    if (!alvo) erros.push(`${rotulo}: path ${m.path} não aparece em files`);
    else if (alvo.sha512 !== m.sha512) erros.push(`${rotulo}: sha512 do path diferente do de files`);
  } else {
    const zip = referenciados.find((r) => /\.zip$/.test(r.url));
    if (!zip) erros.push(`${rotulo}: zip não referenciado`);
    else if (!/-universal\.zip$/.test(zip.url)) erros.push(`${rotulo}: zip não é universal (${zip.url})`);
    if (!referenciados.some((r) => /\.dmg$/.test(r.url))) erros.push(`${rotulo}: dmg não referenciado`);
  }
}

// `report`: provas coletadas no runner (ver `coletar`). Lança com todos os problemas encontrados.
export function verifyCandidate(report) {
  if (!report || typeof report !== 'object') throw new Error('relatório ausente ou inválido');
  if (!PLATAFORMAS.includes(report.platform)) throw new Error(`plataforma desconhecida no relatório: ${report.platform}`);
  const erros = [];
  if (report.platform === 'darwin') verificarMac(report, erros); else verificarWin(report, erros);
  verificarAtualizacao(report, erros);
  if (erros.length) throw new Error(`Candidato recusado:\n- ${erros.join('\n- ')}`);
}

// latest.yml / latest-mac.yml do electron-builder têm um formato fixo e simples; sem dependência de YAML.
export function parseManifest(texto) {
  const m = { files: [] };
  let atual = null;
  for (const linha of String(texto).split(DOIS_PONTOS)) {
    const item = linha.match(/^\s+-\s+url:\s*(.+)$/);
    if (item) { atual = { url: item[1].trim() }; m.files.push(atual); continue; }
    const filho = linha.match(/^\s+(sha512|size):\s*(.+)$/);
    if (filho && atual) { atual[filho[1]] = filho[1] === 'size' ? Number(filho[2]) : filho[2].trim(); continue; }
    const topo = linha.match(/^(version|path|sha512):\s*(.+)$/);
    if (topo) { atual = null; m[topo[1]] = topo[2].trim().replace(/^['"]|['"]$/g, ''); }
  }
  return m;
}

// Reescreve sha512 e size de um arquivo no manifesto (o DMG muda depois de notarizado e grampeado).
export function rehashManifest(texto, url, sha512, size) {
  const linhas = String(texto).split('\n');
  const i = linhas.findIndex((l) => new RegExp(`^\\s+-\\s+url:\\s*${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`).test(l));
  if (i < 0) throw new Error(`arquivo não referenciado no manifesto: ${url}`);
  for (let j = i + 1; j < linhas.length && !/^\s+-\s+url:/.test(linhas[j]) && /^\s/.test(linhas[j]); j++) {
    if (/^\s+sha512:/.test(linhas[j])) linhas[j] = linhas[j].replace(/sha512:.*/, `sha512: ${sha512}`);
    if (/^\s+size:/.test(linhas[j])) linhas[j] = linhas[j].replace(/size:.*/, `size: ${size}`);
  }
  return linhas.join('\n');
}

// ---------- CLI (só nos runners) ----------
const sha512 = (arquivo) => crypto.createHash('sha512').update(fs.readFileSync(arquivo)).digest('base64');

function opcoes(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) throw new Error(`argumento inesperado: ${args[i]}`);
    const v = args[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`falta o valor de ${args[i]}`);
    o[args[i].slice(2)] = v;
    i++;
  }
  return o;
}

function publicador(platform, env) {
  return platform === 'win32' ? env.WIN_PUBLISHER_NAME : env.CSC_NAME;
}

function versaoAtual() {
  return JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')).version;
}

function exigirPlataforma(o) {
  if (!PLATAFORMAS.includes(o.platform)) throw new Error('informe --platform win32 ou --platform darwin');
  return o.platform;
}

function preflight(o, env) {
  const s = signingStatus(exigirPlataforma(o), env);
  if (!s.ready) {
    throw new Error(`Assinatura indisponível para ${o.platform}: faltam os segredos ${s.missing.join(', ')}. Nada foi construído nem publicado.`);
  }
  console.log(`OK: segredos de assinatura presentes para ${o.platform} (${SEGREDOS[o.platform].join(', ')}).`);
}

function gerarConfig(o, env) {
  const platform = exigirPlataforma(o);
  const config = candidateConfig({
    platform,
    version: o.version,
    currentVersion: versaoAtual(),
    signingReady: signingStatus(platform, env).ready,
    publisher: publicador(platform, env),
  });
  // `extends` é relativo à pasta do arquivo: o padrão fica ao lado de electron-builder.yml.
  const saida = path.resolve(o.out || path.join(DESKTOP, 'electron-builder.candidate.json'));
  fs.writeFileSync(saida, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`configuração do candidato ${o.version} (${platform}): ${saida}`);
}

const pasta = (o) => path.resolve(o.dir || path.join(DESKTOP, 'release'));

// Roda um comando filho. Se falhar, a mensagem é um texto fixo mais o código de saída: nunca `e.message`, que o Node monta
// com o comando e os argumentos inteiros.
export function runChecked(rotulo, cmd, args, opcoes = {}) {
  try {
    return execFileSync(cmd, args, opcoes);
  } catch (e) {
    const codigo = typeof e?.status === 'number' ? `código de saída ${e.status}` : e?.signal ? `sinal ${e.signal}` : 'não pôde ser executado';
    throw new Error(`${rotulo} falhou (${codigo}).`);
  }
}

function powershell(script, env) {
  const exe = process.platform === 'win32' ? 'powershell' : 'pwsh';
  return runChecked('PowerShell (Get-AuthenticodeSignature)', exe, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, ...env } });
}

// Chave de API do App Store Connect: o conteúdo do .p8 (APPLE_API_KEY) vai para um arquivo 0600 em RUNNER_TEMP/tmpdir e só o
// caminho circula (argv e variável do electron-builder). O arquivo é sempre apagado, com sucesso ou falha.
export function withApiKey(env, fn) {
  const conteudo = String(env?.APPLE_API_KEY ?? '');
  if (!conteudo.trim()) throw new Error('falta o segredo APPLE_API_KEY');
  const dir = fs.mkdtempSync(path.join(env.RUNNER_TEMP || os.tmpdir(), 'aidlc-apikey-'));
  const arquivo = path.join(dir, 'AuthKey.p8');
  try {
    fs.writeFileSync(arquivo, conteudo, { mode: 0o600 });
    return fn(arquivo);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function notarytoolArgs(dmg, keyPath, env) {
  return ['notarytool', 'submit', dmg, '--key', keyPath, '--key-id', env.APPLE_API_KEY_ID, '--issuer', env.APPLE_API_ISSUER, '--wait'];
}

function authenticode(arquivo) {
  const s = powershell(
    '$s = Get-AuthenticodeSignature -LiteralPath $env:AIDLC_ALVO; ' +
    '[pscustomobject]@{ Status = $s.Status.ToString(); Subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress',
    { AIDLC_ALVO: arquivo },
  );
  const j = JSON.parse(s);
  return { file: path.basename(arquivo), status: j.Status, subject: j.Subject };
}

function executar(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function provaMac(rotulo, alvo, tipoSpctl) {
  const cs = executar('codesign', ['-dvv', alvo]);
  if (!cs.output) throw new Error(`codesign não respondeu para ${alvo}`);
  const st = executar('xcrun', ['stapler', 'validate', alvo]);
  const sp = executar('spctl', ['-a', '-vvv', ...tipoSpctl, alvo]);
  return { label: rotulo, file: path.basename(alvo), codesign: cs.output, stapler: { ok: st.ok }, spctl: { ok: sp.ok, output: sp.output } };
}

function provasDeAtualizacao(dir, nomeManifesto) {
  const manifesto = parseManifest(fs.readFileSync(path.join(dir, nomeManifesto), 'utf8'));
  const files = manifesto.files.map((f) => {
    const arq = path.join(dir, f.url);
    if (!fs.existsSync(arq)) return { name: f.url, sha512: null, size: null, blockmap: false };
    return { name: f.url, sha512: sha512(arq), size: fs.statSync(arq).size, blockmap: fs.existsSync(`${arq}.blockmap`) };
  });
  return { manifestName: nomeManifesto, manifest: manifesto, files };
}

function coletar(o, env) {
  const platform = exigirPlataforma(o);
  if (!VERSAO.test(o.version || '')) throw new Error('informe --version X.Y.Z');
  const dir = pasta(o);
  const report = { platform, version: o.version, signatures: [] };
  if (platform === 'win32') {
    report.publisher = publicador(platform, env);
    const app = authenticode(path.join(dir, 'win-unpacked', `${PRODUTO}.exe`));
    const inst = authenticode(path.join(dir, `AI-DLC-Workbench-${o.version}-x64.exe`));
    report.signatures.push({ label: 'app', ...app }, { label: 'instalador', ...inst });
    report.update = provasDeAtualizacao(dir, 'latest.yml');
  } else {
    const app = path.join(dir, 'mac-universal', `${PRODUTO}.app`);
    const dmg = path.join(dir, `AI-DLC-Workbench-${o.version}-universal.dmg`);
    const verificacao = executar('codesign', ['--verify', '--deep', '--strict', app]);
    if (!verificacao.ok) throw new Error(`codesign --verify falhou: ${verificacao.output}`);
    report.signatures.push(provaMac('app', app, ['-t', 'exec']), provaMac('dmg', dmg, ['-t', 'open', '--context', 'context:primary-signature']));
    report.update = provasDeAtualizacao(dir, 'latest-mac.yml');
  }
  const saida = path.resolve(o.out || path.join(dir, 'candidate-report.json'));
  fs.writeFileSync(saida, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`relatório de provas (${platform}): ${saida}`);
}

// O electron-builder notariza e grampeia o app, não o DMG: notariza e grampeia o DMG aqui e refaz o hash no manifesto.
function notarizarDmg(o, env) {
  const dir = pasta(o);
  const dmgs = fs.readdirSync(dir).filter((n) => /-universal\.dmg$/.test(n));
  if (dmgs.length !== 1) throw new Error(`esperado um DMG universal em ${dir}; encontrados ${dmgs.length}`);
  const dmg = path.join(dir, dmgs[0]);
  const faltam = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'].filter((n) => !String(env?.[n] ?? '').trim());
  if (faltam.length) throw new Error(`faltam os segredos ${faltam.join(', ')}`);
  // Só o caminho do .p8 vai em argv; erros do filho viram texto fixo + código.
  withApiKey(env, (chave) => runChecked('xcrun notarytool submit (notarização do DMG)', 'xcrun', notarytoolArgs(dmg, chave, env), { stdio: ['ignore', 'ignore', 'inherit'] }));
  runChecked('xcrun stapler staple (DMG)', 'xcrun', ['stapler', 'staple', dmg], { stdio: 'inherit' });
  const manifesto = path.join(dir, 'latest-mac.yml');
  fs.writeFileSync(manifesto, rehashManifest(fs.readFileSync(manifesto, 'utf8'), dmgs[0], sha512(dmg), fs.statSync(dmg).size));
  console.log(`DMG notarizado, grampeado e manifesto atualizado: ${dmgs[0]}`);
}

function verificar(o) {
  if (!o.report) throw new Error('informe --report arquivo.json');
  verifyCandidate(JSON.parse(fs.readFileSync(path.resolve(o.report), 'utf8')));
  console.log('OK: candidato verificado (assinatura, notarização, manifestos, hashes e blockmaps).');
}

// Roda um comando (depois de `--`) com APPLE_API_KEY apontando para o .p8 temporário, que o electron-builder espera como caminho.
function rodarComChave(args, env) {
  const i = args.indexOf('--');
  if (i < 0 || i === args.length - 1) throw new Error('uso: run-with-api-key -- <comando> [argumentos]');
  const [cmd, ...resto] = args.slice(i + 1);
  withApiKey(env, (chave) => runChecked(`Comando ${cmd}`, cmd, resto, { stdio: 'inherit', env: { ...process.env, ...env, APPLE_API_KEY: chave } }));
}

const COMANDOS = { preflight, config: gerarConfig, 'notarize-dmg': notarizarDmg, collect: coletar, verify: verificar };

export function main(argv, env = process.env) {
  const [comando, ...resto] = argv;
  if (comando === 'run-with-api-key') return rodarComChave(resto, env);
  if (!comando || !COMANDOS[comando]) throw new Error(`comando ausente ou desconhecido: ${comando ?? '(nenhum)'}. Use: ${Object.keys(COMANDOS).join(', ')}`);
  COMANDOS[comando](opcoes(resto), env);
}

// Sem `import.meta.main` (Node < 24.2) compara caminhos reais; qualquer dúvida roda a CLI em vez de sair 0 calado.
const comoPrograma = import.meta.main
  ?? (!process.argv[1] || fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)) || pathToFileURL(process.argv[1]).href === import.meta.url);
if (comoPrograma) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`::error::${e.message}`); process.exit(1); }
}
