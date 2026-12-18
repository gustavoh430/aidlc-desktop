'use strict';
// 0.14.4: compilar e corrigir. A skill declara "compilar: <comando> | <comando>"; depois de gravar os arquivos
// (ao-concluir: aplicar-no-workspace), a pipeline compila e, se falhar, manda o log ao modelo para corrigir.
// Funções puras, sem vscode.

/** Arquivo que indica que o comando serve para este projeto. Sem regra: o comando vale para qualquer projeto. */
const NEEDS = {
  mvnw: ['mvnw', 'mvnw.cmd'],
  'mvnw.cmd': ['mvnw.cmd'],
  mvn: ['pom.xml'],
  gradlew: ['gradlew', 'gradlew.bat'],
  'gradlew.bat': ['gradlew.bat'],
  gradle: ['build.gradle', 'build.gradle.kts'],
  npm: ['package.json'],
  npx: ['package.json'],
  yarn: ['package.json'],
  pnpm: ['package.json'],
  go: ['go.mod'],
  cargo: ['Cargo.toml'],
};

const binOf = (cmd) => String(cmd || '').trim().split(/\s+/)[0].replace(/^\.[\\/]/, '').toLowerCase();

/** Primeiro comando da lista que serve para o projeto (pelo arquivo de build na raiz). */
function pickBuild(commands, exists) {
  const list = (commands || []).filter(Boolean);
  for (const c of list) {
    const need = NEEDS[binOf(c)];
    if (!need || need.some((f) => exists(f))) return c;
  }
  return null;
}

/** No Windows o cmd.exe não roda "./mvnw": usa o mvnw.cmd (e o gradlew.bat) da raiz do projeto. */
function shellCommand(cmd, platform) {
  if (platform !== 'win32') return cmd;
  return String(cmd).replace(/^\.[\\/](mvnw|gradlew)(?=\s|$)/, (m, w) => (w === 'mvnw' ? 'mvnw.cmd' : 'gradlew.bat'));
}

const ERROR_LINE = /\[ERROR\]|\berror\b\s*[:[]|\berror TS\d+|^e: |cannot find symbol|cannot override|incompatible types|does not override|is not abstract|BUILD FAILURE|FAILURE: Build failed|Compilation failure|SyntaxError|TypeError|Module not found/i;

/** Linhas de erro do log, sem repetir, na ordem (no máximo `max`). */
function buildErrors(output, max) {
  const out = [];
  const seen = new Set();
  const lines = String(output || '').replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/\s+$/, '');
    if (!ERROR_LINE.test(l)) continue;
    // Maven/javac: a linha seguinte costuma trazer "symbol:" / "location:" / "required:" / "found:"
    let full = l;
    for (let k = 1; k <= 3 && i + k < lines.length; k++) {
      const n = lines[i + k];
      if (/^\s*(\[ERROR\]\s*)?(symbol|location|required|found|reason)\s*:/i.test(n)) full += ` | ${n.replace(/^\s*(\[ERROR\]\s*)?/, '').trim()}`;
      else break;
    }
    const key = full.replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key) || /^\[ERROR\]\s*(-> \[Help|To see the full|Re-run Maven|For more information|$)/.test(key)) continue;
    seen.add(key);
    out.push(key.length > 600 ? `${key.slice(0, 600)}…` : key);
    if (out.length >= (max || 60)) break;
  }
  return out;
}

/** Arquivos citados nos erros (caminhos relativos à raiz, como o repositório mostra). */
function citedFiles(errors, root) {
  const files = [];
  const r = String(root || '').replace(/\\/g, '/').replace(/\/+$/, '');
  for (const e of errors || []) {
    const m = /((?:[A-Za-z]:)?[\w./\\-]+\.(?:java|kt|kts|scala|groovy|ts|tsx|js|jsx|mjs|cs|go|rs|py|xml|gradle))(?::\[?\d+|:\d+|\(\d+)/.exec(e) || /((?:[A-Za-z]:)?[\w./\\-]+\.(?:java|kt|ts|tsx|js|cs|go|rs|py))\b/.exec(e);
    if (!m) continue;
    let p = m[1].replace(/\\/g, '/');
    if (r && p.toLowerCase().startsWith(`${r.toLowerCase()}/`)) p = p.slice(r.length + 1);
    p = p.replace(/^\/+/, '');
    const i = p.search(/(^|\/)(src|app|lib|test|tests|main)\//);
    if (/^[A-Za-z]:|^\//.test(m[1]) && i > 0) p = p.slice(p[i] === '/' ? i + 1 : i);
    if (!files.includes(p)) files.push(p);
    if (files.length >= 15) break;
  }
  return files;
}

const ENV = /is not recognized as an internal or external command|não é reconhecido como um comando|command not found|No such file or directory.*(mvnw|gradlew|mvn|gradle|npm)|JAVA_HOME|No compiler is provided in this environment|Could not (resolve|transfer) (dependencies|artifact)|Unknown host|UnknownHostException|Connection (timed out|refused)|Permission denied|ENOENT|EACCES/i;

/** O build falhou por causa do ambiente (sem JDK, sem Maven, sem rede…), e não do código? */
function looksEnvironment(output) {
  const errors = buildErrors(output, 200);
  const javaErr = errors.some((e) => /\.(java|kt|ts|tsx|js|cs|go|rs|py)\b.*(:\[?\d+|\(\d+)/.test(e));
  return !javaErr && ENV.test(String(output || ''));
}

/** Fim do log, para o relatório e para o modelo. */
function tail(output, n) {
  const t = String(output || '').replace(/\r\n/g, '\n').trimEnd();
  const max = n || 6000;
  return t.length > max ? `…${t.slice(-max)}` : t;
}

module.exports = { pickBuild, shellCommand, buildErrors, citedFiles, looksEnvironment, tail, NEEDS };
