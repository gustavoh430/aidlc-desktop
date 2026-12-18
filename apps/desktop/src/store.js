'use strict';
const fs = require('node:fs');

let contador = 0;

function tmpName(file) {
  contador += 1;
  return `${file}.${process.pid}.${contador}.tmp`;
}

function createJsonStore(filePath) {
  let fila = Promise.resolve();

  function read() {
    let texto;
    try {
      texto = fs.readFileSync(filePath, 'utf8');
    } catch {
      return undefined;
    }
    try {
      return JSON.parse(texto);
    } catch {
      try {
        fs.renameSync(filePath, filePath + '.corrompido');
      } catch {
        /* melhor esforço */
      }
      return undefined;
    }
  }

  function writeSync(value) {
    const tmp = tmpName(filePath);
    try {
      fs.mkdirSync(require('node:path').dirname(filePath), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(value));
      fs.renameSync(tmp, filePath);
    } catch (e) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignora */
      }
      throw e;
    }
  }

  function write(value) {
    const dados = JSON.stringify(value);
    const tarefa = fila.then(async () => {
      const tmp = tmpName(filePath);
      try {
        await fs.promises.mkdir(require('node:path').dirname(filePath), { recursive: true });
        await fs.promises.writeFile(tmp, dados);
        await fs.promises.rename(tmp, filePath);
      } catch (e) {
        await fs.promises.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    });
    fila = tarefa.catch(() => {});
    return tarefa;
  }

  function flush() {
    return fila;
  }

  return { read, write, writeSync, flush };
}

module.exports = { createJsonStore };
