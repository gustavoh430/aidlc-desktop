// Confere os fusíveis do Electron no binário empacotado (incremento 6, T4):
//   node apps/desktop/scripts/check-fuses.mjs "<caminho do executável>"
// RunAsNode, EnableNodeOptionsEnvironmentVariable e EnableNodeCliInspectArguments têm de estar desligados.
// No macOS os fusíveis ficam no Electron Framework (não no executável), e o @electron/fuses lê só a primeira
// arquitetura de um binário fat: por isso o framework é separado com `lipo -thin` em uma pasta temporária,
// uma cópia por arquitetura, e cada uma é lida.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DISABLE = 48; // '0' no fuse wire V1
const OBRIGATORIOS = [
  [0, 'RunAsNode'],
  [2, 'EnableNodeOptionsEnvironmentVariable'],
  [3, 'EnableNodeCliInspectArguments'],
];

// `wire` é o resultado de getCurrentFuseWire: { version, 0: estado, 1: estado, ... }. Lança se faltar ou estiver ligado.
export function assertFuses(wire) {
  if (!wire || typeof wire !== 'object' || wire.version == null) throw new Error('fuse wire ausente ou inválido');
  const erros = [];
  for (const [indice, nome] of OBRIGATORIOS) {
    const estado = wire[indice];
    if (estado === undefined) erros.push(`${nome}: ausente no fuse wire`);
    else if (estado !== DISABLE) erros.push(`${nome}: esperado desligado (48), obtido ${estado}`);
  }
  if (erros.length) throw new Error(`Fusíveis inseguros: ${erros.join('; ')}`);
}

async function lerFio(binario) {
  const { getCurrentFuseWire } = await import('@electron/fuses');
  return getCurrentFuseWire(binario);
}

async function arquivoDosFusiveis(binario) {
  const { pathToFuseFile } = await import('@electron/fuses');
  return pathToFuseFile(binario);
}

// Devolve [{ rotulo, binario }]; no macOS, uma cópia fina por arquitetura (lipo -thin) em `tmp`.
async function alvos(binario, tmp) {
  if (process.platform !== 'darwin') return [{ rotulo: path.basename(binario), binario }];
  const rotuloBase = path.basename(binario);
  binario = await arquivoDosFusiveis(binario);
  const archs = execFileSync('lipo', ['-archs', binario], { encoding: 'utf8' }).trim().split(/\s+/);
  if (archs.length < 2) return [{ rotulo: `${rotuloBase} (${archs[0]})`, binario }];
  return archs.map((arch) => {
    const fino = path.join(tmp, arch);
    execFileSync('lipo', [binario, '-thin', arch, '-output', fino]);
    return { rotulo: `${rotuloBase} (${arch})`, binario: fino };
  });
}

export async function main(binario) {
  if (!binario || !fs.existsSync(binario)) throw new Error(`binário não encontrado: ${binario}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidlc-fuses-'));
  try {
    for (const { rotulo, binario: b } of await alvos(binario, tmp)) {
      const wire = await lerFio(b);
      assertFuses(wire);
      console.log(`OK ${rotulo}: ${OBRIGATORIOS.map(([i, n]) => `${n}=${wire[i]}`).join(' ')}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Verdadeiro se este arquivo é o programa principal. Compara caminhos reais (link simbólico, /tmp -> /private/tmp, maiúsculas no Windows)
// e, se ainda assim não bater, o nome do arquivo: o guarda não pode falhar aberto e sair 0 sem conferir nada.
export function ehEntrada(argv1, moduleUrl) {
  if (!argv1) return false;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const eu = fileURLToPath(moduleUrl);
  if (real(argv1) === real(eu)) return true;
  return path.basename(argv1).toLowerCase() === path.basename(eu).toLowerCase();
}

if (ehEntrada(process.argv[1], import.meta.url)) {
  main(process.argv[2]).catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
}
