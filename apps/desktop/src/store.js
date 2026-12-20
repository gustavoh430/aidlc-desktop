'use strict';
const fs = require('node:fs');

let contador = 0;

function tmpName(file) {
  contador += 1;
  return `${file}.${process.pid}.${contador}.tmp`;
}

const TENTATIVAS = 10;
const ERROS_TRANSITORIOS = new Set(['EPERM', 'EACCES', 'EBUSY']);
const espera = (n) => Math.min(100, 20 + (n - 1) * 10); // 20 → 100 ms

function dormirSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function createJsonStore(filePath, opts = {}) {
  const platform = opts.platform || process.platform;
  const renameSync = opts.renameSync || fs.renameSync;
  const renameAsync = opts.rename || fs.promises.rename;
  // No Windows, antivírus e indexador seguram o arquivo por instantes: o rename tenta de novo.
  const tenta = platform === 'win32';
  const transitorio = (e) => tenta && e && ERROS_TRANSITORIOS.has(e.code);

  function renameComRetrySync(de, para) {
    for (let n = 1; ; n += 1) {
      try {
        return renameSync(de, para);
      } catch (e) {
        if (!transitorio(e) || n >= TENTATIVAS) throw e;
        dormirSync(espera(n));
      }
    }
  }

  async function renameComRetry(de, para) {
    for (let n = 1; ; n += 1) {
      try {
        return await renameAsync(de, para);
      } catch (e) {
        if (!transitorio(e) || n >= TENTATIVAS) throw e;
        await new Promise((r) => setTimeout(r, espera(n)));
      }
    }
  }

  let fila = Promise.resolve();
  let ultimaFalha = null; // erro da última gravação; some quando uma gravação seguinte dá certo (flushChecked)
  let ultimosDados; // JSON do último valor pedido (o valor atual deste store), para regravar depois de uma falha

  let corrompido = false; // a última leitura achou JSON ilegível
  let guardado = false; // ...e conseguiu movê-lo para `.corrompido`

  function read() {
    corrompido = false;
    guardado = false;
    let texto;
    try {
      texto = fs.readFileSync(filePath, 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') return undefined;
      throw e; // EACCES, EISDIR...: não é primeiro uso; o chamador não pode sobrescrever o estado
    }
    try {
      return JSON.parse(texto);
    } catch {
      corrompido = true;
      try {
        fs.renameSync(filePath, filePath + '.corrompido');
        guardado = true;
      } catch {
        /* melhor esforço */
      }
      return undefined;
    }
  }

  function writeSync(value) {
    ultimosDados = JSON.stringify(value);
    const tmp = tmpName(filePath);
    try {
      fs.mkdirSync(require('node:path').dirname(filePath), { recursive: true });
      fs.writeFileSync(tmp, ultimosDados);
      renameComRetrySync(tmp, filePath);
      ultimaFalha = null;
    } catch (e) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignora */
      }
      ultimaFalha = e;
      throw e;
    }
  }

  function write(value) {
    const dados = JSON.stringify(value);
    ultimosDados = dados;
    return enfileirar(dados);
  }

  function enfileirar(dados) {
    const tarefa = fila.then(async () => {
      const tmp = tmpName(filePath);
      try {
        await fs.promises.mkdir(require('node:path').dirname(filePath), { recursive: true });
        await fs.promises.writeFile(tmp, dados);
        await renameComRetry(tmp, filePath);
        ultimaFalha = null;
      } catch (e) {
        await fs.promises.rm(tmp, { force: true }).catch(() => {});
        ultimaFalha = e;
        throw e;
      }
    });
    fila = tarefa.catch(() => {});
    return tarefa;
  }

  /** Move o arquivo para `<arquivo><sufixo>`, sobrescrevendo um anterior. Devolve false se não havia arquivo. */
  function quarantine(sufixo) {
    const destino = filePath + sufixo;
    try {
      fs.rmSync(destino, { force: true });
      renameComRetrySync(filePath, destino);
      return true;
    } catch (e) {
      if (e && e.code === 'ENOENT') return false;
      throw e;
    }
  }

  /** Copia o arquivo para `<nome>` na mesma pasta, sem sobrescrever uma cópia anterior. Devolve true se copiou. */
  function copyTo(nome) {
    try {
      fs.copyFileSync(filePath, require('node:path').join(require('node:path').dirname(filePath), nome), fs.constants.COPYFILE_EXCL);
      return true;
    } catch (e) {
      if (e && (e.code === 'ENOENT' || e.code === 'EEXIST')) return false;
      throw e;
    }
  }

  function flush() {
    return fila;
  }

  /**
   * Depois de uma falha, grava de novo o valor atual (o último pedido): uma falha passageira (disco cheio que liberou)
   * some na próxima tentativa; uma falha que continua volta a aparecer em flushChecked. Sem falha, não grava nada.
   */
  async function retryFailed() {
    await fila;
    if (!ultimaFalha || ultimosDados === undefined) return;
    await enfileirar(ultimosDados).catch(() => {});
  }

  /** Como flush(), mas rejeita com o erro da última gravação enquanto nenhuma gravação seguinte der certo. */
  async function flushChecked() {
    await fila;
    if (ultimaFalha) throw ultimaFalha;
  }

  /** Verdadeiro se a última `read()` achou JSON ilegível e guardou o arquivo como `.corrompido`. */
  const wasCorrupt = () => corrompido;
  const wasQuarantined = () => guardado;

  return { read, write, writeSync, quarantine, copyTo, flush, flushChecked, retryFailed, wasCorrupt, wasQuarantined };
}

module.exports = { createJsonStore };
