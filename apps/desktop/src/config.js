'use strict';
// Configurações e pasta de trabalho por squad, em userData/config.json: { settings, folders }.
const fs = require('node:fs');
const path = require('node:path');
const { normalizeSettings, validateSetting } = require('@aidlc/engine/src/host');

function squadKey(workspace) {
  const w = workspace || {};
  if (w.repo) return String(w.repo).toLowerCase().replace(/\.git$/, '');
  return 'squad:' + w.name;
}

const simples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function createConfig(store, { onError } = {}) {
  let lido;
  let ilegivel = false;
  let guardada = false;
  try {
    lido = store.read();
    ilegivel = typeof store.wasCorrupt === 'function' && store.wasCorrupt();
    guardada = ilegivel && typeof store.wasQuarantined === 'function' && store.wasQuarantined();
  } catch (e) { lido = undefined; ilegivel = true; }
  const data = simples(lido) ? lido : {};
  const brutas = simples(data.settings) ? { ...data.settings } : {};
  const folders = simples(data.folders) ? { ...data.folders } : {};
  const normal = normalizeSettings(brutas);
  let values = normal.values;
  const problems = normal.problems;
  if (ilegivel) {
    problems.unshift('config.json ilegível — usando os padrões' + (guardada ? ' (cópia guardada como config.json.corrompido).' : '.'));
  }

  // store.write é assíncrono: uma falha de gravação não pode virar rejeição sem dono.
  const gravar = () => {
    const falha = (e) => { if (onError) onError(e); };
    try {
      Promise.resolve(store.write({ settings: brutas, folders })).catch(falha);
    } catch (e) { falha(e); }
  };

  function setSetting(key, value) {
    const erro = validateSetting(key, value);
    if (erro) return erro;
    brutas[key] = value;
    values = { ...values, [key]: value };
    gravar();
    return null;
  }

  function folderFor(key) {
    const p = folders[key];
    if (typeof p !== 'string' || !p) return null;
    let exists = false;
    try { exists = fs.statSync(p).isDirectory(); } catch (e) { exists = false; }
    return { path: p, exists };
  }

  function setFolder(key, dir) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return 'Escolha uma pasta com caminho completo.';
    let ok = false;
    try { ok = fs.statSync(dir).isDirectory(); } catch (e) { ok = false; }
    if (!ok) return 'A pasta escolhida não existe.';
    folders[key] = dir;
    gravar();
    return null;
  }

  return { settings: () => ({ ...values }), problems: () => problems.slice(), setSetting, folderFor, setFolder };
}

module.exports = { createConfig, squadKey };
