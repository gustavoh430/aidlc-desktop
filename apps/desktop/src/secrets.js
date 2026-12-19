'use strict';
// Cofre do token do GitHub (Ruling Q4): cifrado pelo safeStorage em um arquivo, com cache em memória.
// Sem safeStorage, o token vale só até fechar o app e nada vai para o disco.
const nodeFs = require('node:fs');
const path = require('node:path');

function createSecretStore({ safeStorage, file, fs = nodeFs }) {
  const persistent = !!(safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable());
  let cache = null;
  let loaded = false;
  let lost = false;

  const remove = () => { try { fs.rmSync(file, { force: true }); } catch (e) { /* melhor esforço */ } };

  function get() {
    if (loaded) return cache;
    loaded = true;
    if (!persistent) return cache;
    let bin;
    try { bin = fs.readFileSync(file); } catch (e) { return cache; } // sem arquivo: sem sessão
    try {
      const token = safeStorage.decryptString(bin);
      if (!token) throw new Error('vazio');
      cache = token;
    } catch (e) {
      remove();
      lost = true;
    }
    return cache;
  }

  function set(token) {
    loaded = true;
    const novo = String(token);
    if (!persistent) { cache = novo; return; }
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, safeStorage.encryptString(novo), { mode: 0o600 });
      fs.renameSync(tmp, file);
      cache = novo; // só depois de gravar: se falhar, a interface diz que o login falhou e o token não pode valer escondido
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* ok */ }
      throw new Error('Não foi possível guardar o login no cofre do sistema.');
    }
  }

  function clear() {
    loaded = true;
    cache = null;
    remove();
  }

  /** Verdadeiro uma vez depois que o cofre não pôde ser decifrado (Q4). */
  function takeLost() {
    const v = lost;
    lost = false;
    return v;
  }

  return { persistent, get, set, clear, takeLost };
}

module.exports = { createSecretStore };
