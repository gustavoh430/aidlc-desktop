'use strict';
// Configuração do serviço da squad (servico.json). Os tokens nunca ficam no arquivo: só o SHA-256 de cada um.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULTS = Object.freeze({ host: '127.0.0.1', porta: 7420, aceitarEntregas: false, tls: null, membros: [] });
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

const sha256 = (t) => crypto.createHash('sha256').update(String(t), 'utf8').digest('hex');
const isLoopback = (host) => LOOPBACK.has(String(host).toLowerCase());

class ConfigError extends Error {}

/** Lê e valida. Devolve { host, porta, aceitarEntregas, tls: { cert, key } | null, membros: [{ membro, tokenSha256 }] }. */
function parseConfig(raw, baseDir) {
  const c = Object.assign({}, DEFAULTS, raw && typeof raw === 'object' ? raw : {});
  if (typeof c.host !== 'string' || !c.host.trim()) throw new ConfigError('host: informe o endereço de escuta (ex.: 127.0.0.1).');
  if (!Number.isInteger(c.porta) || c.porta < 1 || c.porta > 65535) throw new ConfigError('porta: use um número de 1 a 65535.');
  if (typeof c.aceitarEntregas !== 'boolean') throw new ConfigError('aceitarEntregas: use true ou false.');
  let tls = null;
  if (c.tls != null) {
    if (typeof c.tls !== 'object' || typeof c.tls.cert !== 'string' || typeof c.tls.key !== 'string') throw new ConfigError('tls: informe { "cert": "<arquivo .pem>", "key": "<arquivo .pem>" }.');
    tls = { cert: path.resolve(baseDir || '.', c.tls.cert), key: path.resolve(baseDir || '.', c.tls.key) };
  }
  // Fora da própria máquina, só com TLS: o token iria em texto aberto pela rede.
  if (!isLoopback(c.host) && !tls) throw new ConfigError(`host ${c.host} não é local: configure "tls" (cert e key) para escutar na rede.`);
  if (!Array.isArray(c.membros)) throw new ConfigError('membros: use uma lista.');
  const membros = c.membros.map((m, i) => {
    if (!m || typeof m.membro !== 'string' || !m.membro.trim()) throw new ConfigError(`membros[${i}].membro: informe o id ou o nome do membro da squad.`);
    if (typeof m.tokenSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.tokenSha256)) throw new ConfigError(`membros[${i}].tokenSha256: gere com "aidlc-servico token".`);
    return { membro: m.membro.trim(), tokenSha256: m.tokenSha256 };
  });
  return { host: c.host, porta: c.porta, aceitarEntregas: c.aceitarEntregas, tls, membros };
}

function readConfig(file) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e && e.code === 'ENOENT') raw = {};
    else throw new ConfigError(`não foi possível ler ${file}: ${e.message}`);
  }
  return { raw, config: parseConfig(raw, path.dirname(path.resolve(file))) };
}

/** Grava de forma atômica, com modo 600 (o arquivo lista quem tem acesso). */
function writeJsonPrivate(file, obj) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows */ }
  fs.renameSync(tmp, file);
}

/** Gera um token novo para o membro: grava só o hash e devolve o token (mostrado uma vez a quem rodou o comando). */
function issueToken(file, membro, { randomBytes = crypto.randomBytes } = {}) {
  if (typeof membro !== 'string' || !membro.trim()) throw new ConfigError('informe --membro <id ou nome>.');
  const { raw } = readConfig(file);
  const token = `aidlc_${randomBytes(32).toString('base64url')}`;
  const next = Object.assign({}, DEFAULTS, raw);
  next.membros = (Array.isArray(raw.membros) ? raw.membros : []).filter((m) => m && m.membro !== membro.trim());
  next.membros.push({ membro: membro.trim(), tokenSha256: sha256(token) });
  parseConfig(next, path.dirname(path.resolve(file))); // não grava configuração inválida
  writeJsonPrivate(file, next);
  return token;
}

/** Procura o membro pelo token, em tempo constante por entrada. */
function memberOfToken(config, token) {
  if (typeof token !== 'string' || token.length < 10 || token.length > 200) return null;
  const h = Buffer.from(sha256(token), 'hex');
  let found = null;
  for (const m of config.membros) {
    if (crypto.timingSafeEqual(h, Buffer.from(m.tokenSha256, 'hex')) && !found) found = m.membro;
  }
  return found;
}

module.exports = { parseConfig, readConfig, issueToken, memberOfToken, writeJsonPrivate, sha256, isLoopback, ConfigError, DEFAULTS };
