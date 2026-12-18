'use strict';
const crypto = require('crypto');

class ActionError extends Error {
  constructor(code, message, fields, extra) {
    super(message);
    this.code = code;
    this.fields = fields || null;
    this.extra = extra || null;
  }
}

const uid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

const KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// Repositório de artefatos: owner/repo (GitHub) ou URL de clone (https, ssh, git@, file://) ou caminho absoluto
// (teste local): /caminho, C:\caminho, C:/caminho ou \\servidor\pasta no Windows.
const REPO_URL_RE = /^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|https?:\/\/[^\s]+|ssh:\/\/[^\s]+|git@[^\s:]+:[^\s]+|file:\/\/[^\s]+|\/[^\0\n]+|[A-Za-z]:[\\/][^\0\n]+|\\\\[^\0\n]+)$/;
const GIT_RE = /^[A-Za-z0-9-]{1,39}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,100}$/;

function isStr(v) { return typeof v === 'string'; }
function s(v) { return isStr(v) ? v.trim() : ''; }

/** Adiciona erro de tamanho em `errs` e devolve o texto aparado. */
function len(errs, field, value, min, max, label) {
  const v = s(value);
  if (v.length < min || v.length > max) {
    errs[field] = min > 0 && v.length === 0
      ? `${label} é obrigatório.`
      : `${label} deve ter de ${min} a ${max} caracteres.`;
  }
  return v;
}

function throwIf(errs, message) {
  if (Object.keys(errs).length) {
    throw new ActionError('VALIDATION', message || Object.values(errs)[0], errs);
  }
}

function requireText(value, min, max, label, field) {
  const errs = {};
  const v = len(errs, field || 'text', value, min, max, label);
  throwIf(errs);
  return v;
}

function semverCmp(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

function bumpPatch(v) {
  const p = String(v || '0.1.0').split('.').map((n) => parseInt(n, 10) || 0);
  return `${p[0] || 0}.${p[1] || 0}.${(p[2] || 0) + 1}`;
}

function slugify(text) {
  return s(text)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function addEvent(state, ctx, { type, demandId, text, teams }) {
  const ev = {
    id: uid(), at: ctx.now(), type, text: String(text).slice(0, 500),
    simulatedTeams: !!teams,
  };
  if (demandId) ev.demandId = demandId;
  state.events.unshift(ev);
  if (state.events.length > 500) state.events.length = 500; // RN-63
  if (teams && ctx.notices) ctx.notices.push(ev);
  return ev;
}

function makeCtx(overrides) {
  return Object.assign({ now: nowIso, notices: [], effects: [], listings: [], rand: Math.random }, overrides || {});
}

module.exports = {
  ActionError, uid, nowIso, clone, KEY_RE, REPO_RE, REPO_URL_RE, GIT_RE, EMAIL_RE, BRANCH_RE,
  isStr, s, len, throwIf, requireText, semverCmp, bumpPatch, slugify, addEvent, makeCtx,
};
