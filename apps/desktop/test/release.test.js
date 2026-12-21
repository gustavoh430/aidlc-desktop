'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let R;
test.before(async () => {
  R = await import('../scripts/release.mjs');
});

const SHA_EXE = 'a'.repeat(86) + '==';
const SHA_DMG = 'b'.repeat(86) + '==';
const SHA_ZIP = 'c'.repeat(86) + '==';

const winOk = () => ({
  platform: 'win32',
  version: '1.2.0',
  publisher: 'Gustavo Teste Ltda',
  signatures: [
    { label: 'app', file: 'AI-DLC Workbench.exe', status: 'Valid', subject: 'CN=Gustavo Teste Ltda, O=Gustavo Teste Ltda, C=BR' },
    { label: 'instalador', file: 'AI-DLC-Workbench-1.2.0-x64.exe', status: 'Valid', subject: 'CN=Gustavo Teste Ltda, O=Gustavo Teste Ltda, C=BR' },
  ],
  update: {
    manifestName: 'latest.yml',
    manifest: { version: '1.2.0', path: 'AI-DLC-Workbench-1.2.0-x64.exe', sha512: SHA_EXE, files: [{ url: 'AI-DLC-Workbench-1.2.0-x64.exe', sha512: SHA_EXE, size: 100 }] },
    files: [{ name: 'AI-DLC-Workbench-1.2.0-x64.exe', sha512: SHA_EXE, size: 100, blockmap: true }],
  },
});

const APP_OK = [
  'Executable=/x/AI-DLC Workbench.app/Contents/MacOS/AI-DLC Workbench',
  'Identifier=com.aidlc.workbench',
  'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded',
  'Authority=Developer ID Application: Gustavo Teste (ABCDE12345)',
  'Authority=Developer ID Certification Authority',
  'TeamIdentifier=ABCDE12345',
].join('\n');
const DMG_OK = [
  'Identifier=AI-DLC-Workbench-1.2.0-universal',
  'CodeDirectory v=20400 size=1 flags=0x0(none) hashes=1+0 location=embedded',
  'Authority=Developer ID Application: Gustavo Teste (ABCDE12345)',
  'TeamIdentifier=ABCDE12345',
].join('\n');

const macOk = () => ({
  platform: 'darwin',
  version: '1.2.0',
  signatures: [
    { label: 'app', file: 'AI-DLC Workbench.app', codesign: APP_OK, stapler: { ok: true }, spctl: { ok: true, output: 'accepted\nsource=Notarized Developer ID' } },
    { label: 'dmg', file: 'AI-DLC-Workbench-1.2.0-universal.dmg', codesign: DMG_OK, stapler: { ok: true }, spctl: { ok: true, output: 'accepted\nsource=Notarized Developer ID' } },
  ],
  update: {
    manifestName: 'latest-mac.yml',
    manifest: {
      version: '1.2.0',
      files: [
        { url: 'AI-DLC-Workbench-1.2.0-universal.zip', sha512: SHA_ZIP, size: 300 },
        { url: 'AI-DLC-Workbench-1.2.0-universal.dmg', sha512: SHA_DMG, size: 200 },
      ],
    },
    files: [
      { name: 'AI-DLC-Workbench-1.2.0-universal.zip', sha512: SHA_ZIP, size: 300, blockmap: true },
      { name: 'AI-DLC-Workbench-1.2.0-universal.dmg', sha512: SHA_DMG, size: 200, blockmap: false },
    ],
  },
});

const comMac = (i, mudanca) => { const r = macOk(); mudanca(r.signatures[i]); return r; };

test('assinatura incompleta impede distribuição', () => {
  const adHoc = comMac(0, (s) => { s.codesign = s.codesign.replace(/Authority=.*\n/g, '').replace('TeamIdentifier=ABCDE12345', 'TeamIdentifier=not set') + '\nSignature=adhoc'; });
  const noNotary = comMac(0, (s) => { s.stapler = { ok: false }; });
  const noCertificate = { platform: 'win32', version: '1.2.0', signingReady: false, publisher: 'X', currentVersion: '1.1.0' };
  assert.throws(() => R.verifyCandidate(adHoc), /ad hoc/i);
  assert.throws(() => R.verifyCandidate(noNotary), /notariza/i);
  assert.throws(() => R.candidateConfig(noCertificate), /certificado/i);
});

test('relatórios completos passam', () => {
  assert.doesNotThrow(() => R.verifyCandidate(winOk()));
  assert.doesNotThrow(() => R.verifyCandidate(macOk()));
});

test('mac: recusa Signature=adhoc, TeamIdentifier ausente e sem runtime endurecido', () => {
  assert.throws(() => R.verifyCandidate(comMac(0, (s) => { s.codesign += '\nSignature=adhoc'; })), /ad hoc/i);
  assert.throws(() => R.verifyCandidate(comMac(0, (s) => { s.codesign = s.codesign.replace('TeamIdentifier=ABCDE12345', 'TeamIdentifier=not set'); })), /TeamIdentifier/);
  assert.throws(() => R.verifyCandidate(comMac(0, (s) => { s.codesign = s.codesign.replace(/^TeamIdentifier=.*$/m, ''); })), /TeamIdentifier/);
  assert.throws(() => R.verifyCandidate(comMac(0, (s) => { s.codesign = s.codesign.replace('flags=0x10000(runtime)', 'flags=0x0(none)'); })), /runtime/i);
  assert.throws(() => R.verifyCandidate(comMac(0, (s) => { s.codesign = s.codesign.replace('Developer ID Application', 'Apple Development'); })), /Developer ID/);
  assert.throws(() => R.verifyCandidate(comMac(1, (s) => { s.codesign += '\nSignature=adhoc'; })), /ad hoc/i);
});

test('mac: DMG não exige runtime endurecido, mas exige stapler e spctl', () => {
  assert.throws(() => R.verifyCandidate(comMac(1, (s) => { s.stapler = { ok: false }; })), /notariza/i);
  assert.throws(() => R.verifyCandidate(comMac(1, (s) => { s.spctl = { ok: false, output: 'rejected' }; })), /Gatekeeper|spctl/i);
  assert.throws(() => R.verifyCandidate(comMac(0, (s) => { s.spctl = { ok: true, output: 'accepted\nsource=Developer ID' }; })), /Notarized/);
});

test('mac: exige app e dmg verificados', () => {
  const r = macOk(); r.signatures = r.signatures.filter((s) => s.label !== 'dmg');
  assert.throws(() => R.verifyCandidate(r), /dmg/);
});

test('windows: recusa assinatura inválida, ausente ou de outro publicador', () => {
  const a = winOk(); a.signatures[1].status = 'NotSigned';
  assert.throws(() => R.verifyCandidate(a), /Authenticode|assinatura/i);
  const b = winOk(); b.signatures[0].status = 'HashMismatch';
  assert.throws(() => R.verifyCandidate(b), /Authenticode|assinatura/i);
  const c = winOk(); c.signatures[0].subject = 'CN=Outra Empresa';
  assert.throws(() => R.verifyCandidate(c), /publicador/i);
  const d = winOk(); d.signatures = d.signatures.slice(0, 1);
  assert.throws(() => R.verifyCandidate(d), /instalador/);
  const e = winOk(); e.publisher = '';
  assert.throws(() => R.verifyCandidate(e), /publicador/i);
});

test('atualização: manifesto, hashes, tamanhos e blockmaps', () => {
  const w1 = winOk(); w1.update.manifest.version = '1.1.9';
  assert.throws(() => R.verifyCandidate(w1), /versão/i);
  const w2 = winOk(); w2.update.files[0].sha512 = 'd'.repeat(86) + '==';
  assert.throws(() => R.verifyCandidate(w2), /sha512/);
  const w3 = winOk(); w3.update.files[0].size = 5;
  assert.throws(() => R.verifyCandidate(w3), /tamanho/i);
  const w4 = winOk(); w4.update.files[0].blockmap = false;
  assert.throws(() => R.verifyCandidate(w4), /blockmap/);
  const w5 = winOk(); w5.update.files = [];
  assert.throws(() => R.verifyCandidate(w5), /referenciado|ausente/i);
  const w6 = winOk(); w6.update.manifest.path = 'outro.exe';
  assert.throws(() => R.verifyCandidate(w6), /path|caminho/i);
  const m1 = macOk(); m1.update.manifest.files = m1.update.manifest.files.filter((f) => !f.url.endsWith('.zip'));
  assert.throws(() => R.verifyCandidate(m1), /zip/i);
  const m2 = macOk(); m2.update.files[0].blockmap = false;
  assert.throws(() => R.verifyCandidate(m2), /blockmap/);
  const m3 = macOk(); m3.update.manifest.files[0].url = 'AI-DLC-Workbench-1.2.0-arm64.zip';
  assert.throws(() => R.verifyCandidate(m3), /universal/);
});

test('verifyCandidate recusa relatório inválido', () => {
  assert.throws(() => R.verifyCandidate(null), /relatório/i);
  assert.throws(() => R.verifyCandidate({ platform: 'linux' }), /plataforma/i);
});

const base = { platform: 'win32', version: '1.2.0', currentVersion: '1.1.0', signingReady: true, publisher: 'Gustavo Teste Ltda' };

test('candidateConfig: perfil do candidato sobre a base interna', () => {
  const w = R.candidateConfig(base);
  assert.equal(w.extends, 'electron-builder.yml');
  assert.deepEqual(w.extraMetadata, { version: '1.2.0', updatesEnabled: true });
  assert.equal(w.forceCodeSigning, true);
  assert.equal(w.win.forceCodeSigning, true);
  assert.equal(w.win.signtoolOptions.publisherName, 'Gustavo Teste Ltda');
  assert.deepEqual(w.publish, { provider: 'github', owner: 'gustavoh430', repo: 'aidlc-desktop', private: true, releaseType: 'release' });
  const m = R.candidateConfig({ ...base, platform: 'darwin', publisher: 'Gustavo Teste (ABCDE12345)' });
  assert.equal(m.mac.identity, 'Gustavo Teste (ABCDE12345)');
  assert.equal(m.mac.hardenedRuntime, true);
  assert.equal(m.mac.notarize, true);
  assert.equal(m.mac.forceCodeSigning, true);
  assert.deepEqual(m.mac.target, [{ target: 'zip', arch: ['universal'] }]);
  assert.equal(m.dmg.sign, true);
  assert.equal(w.mac, undefined);
});

test('candidateConfig: versão X.Y.Z crescente e dados obrigatórios', () => {
  for (const v of ['1.2', '1.2.0-beta.1', 'v1.2.0', '01.2.0', '', undefined, '1.2.0+1']) {
    assert.throws(() => R.candidateConfig({ ...base, version: v }), /versão/i, String(v));
  }
  assert.throws(() => R.candidateConfig({ ...base, version: '1.1.0' }), /maior/i);
  assert.throws(() => R.candidateConfig({ ...base, version: '1.0.9' }), /maior/i);
  assert.doesNotThrow(() => R.candidateConfig({ ...base, version: '1.10.0', currentVersion: '1.9.9' }));
  assert.throws(() => R.candidateConfig({ ...base, currentVersion: undefined }), /versão atual/i);
  assert.throws(() => R.candidateConfig({ ...base, publisher: '' }), /publicador/i);
  assert.throws(() => R.candidateConfig({ ...base, platform: 'linux' }), /plataforma/i);
  assert.throws(() => R.candidateConfig({ ...base, signingReady: 'true' }), /certificado/i);
});

test('signingStatus: lista o que falta, só por nome', () => {
  const vazio = R.signingStatus('win32', {});
  assert.equal(vazio.ready, false);
  assert.deepEqual(vazio.missing, ['CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_PUBLISHER_NAME']);
  assert.equal(R.signingStatus('win32', { CSC_LINK: 'x', CSC_KEY_PASSWORD: 'y', WIN_PUBLISHER_NAME: 'z' }).ready, true);
  assert.equal(R.signingStatus('darwin', { CSC_LINK: 'x' }).ready, false);
  const mac = { CSC_LINK: 'x', CSC_KEY_PASSWORD: 'y', CSC_NAME: 'n', APPLE_API_KEY: 'k', APPLE_API_KEY_ID: 'i', APPLE_API_ISSUER: 'u' };
  assert.equal(R.signingStatus('darwin', mac).ready, true);
  assert.equal(R.signingStatus('darwin', { ...mac, APPLE_API_KEY_ID: '  ' }).ready, false);
  assert.ok(!JSON.stringify(R.signingStatus('darwin', mac)).includes('"x"'));
});

test('manifesto: lê latest.yml e latest-mac.yml', () => {
  const yml = `version: 1.2.0\nfiles:\n  - url: AI-DLC-Workbench-1.2.0-x64.exe\n    sha512: ${SHA_EXE}\n    size: 100\n    blockMapSize: 9\npath: AI-DLC-Workbench-1.2.0-x64.exe\nsha512: ${SHA_EXE}\nreleaseDate: '2026-12-19T00:00:00.000Z'\n`;
  const m = R.parseManifest(yml);
  assert.equal(m.version, '1.2.0');
  assert.equal(m.path, 'AI-DLC-Workbench-1.2.0-x64.exe');
  assert.deepEqual(m.files, [{ url: 'AI-DLC-Workbench-1.2.0-x64.exe', sha512: SHA_EXE, size: 100 }]);
});

test('o ponto de entrada recusa uso sem comando em vez de sair 0', async () => {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'release.mjs')], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /comando/i);
  const s = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'release.mjs'), 'preflight', '--platform', 'win32'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.notEqual(s.status, 0);
  assert.match(s.stderr, /CSC_LINK/);
});

test('perfil interno: updatesEnabled=false e fusíveis mantidos', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8');
  assert.match(yml, /^extraMetadata:\n[ \t]+updatesEnabled: false\s*$/m);
  assert.match(yml, /^electronFuses:/m);
  assert.match(yml, /^\s+identity: "-"/m);
  assert.doesNotMatch(yml, /forceCodeSigning|^publish:/m);
});

test('candidate.yml: só manual, só main, sem segredos em PR, sem publicar', () => {
  const wf = fs.readFileSync(path.join(__dirname, '..', '..', '..', '.github', 'workflows', 'candidate.yml'), 'utf8');
  assert.match(wf, /^on:\n\s+workflow_dispatch:/m);
  assert.doesNotMatch(wf, /pull_request|^\s+push:/m);
  assert.match(wf, /refs\/heads\/main/);
  assert.match(wf, /^permissions:\n\s+contents: read\s*$/m);
  assert.match(wf, /--publish never/);
  assert.doesNotMatch(wf, /--publish (always|onTag|onTagOrDraft)/);
  assert.match(wf, /secrets\.CSC_LINK/);
  const antes = wf.indexOf('preflight');
  assert.ok(antes > 0 && antes < wf.indexOf('npx electron-builder'), 'preflight antes do build');
});

test('falha de comando filho não vaza segredo na mensagem de erro', () => {
  const segredo = 'senha-falsa-9f3a7c';
  assert.throws(
    () => R.runChecked('Comando de teste', process.execPath, ['-e', 'process.exit(3)', segredo], { stdio: 'ignore' }),
    (e) => /Comando de teste falhou \(código de saída 3\)\./.test(e.message) && !e.message.includes(segredo) && !e.message.includes('process.exit') && !String(e.stack).includes(segredo),
  );
  assert.throws(
    () => R.runChecked('Inexistente', path.join(__dirname, 'nao-existe-xyz'), [segredo]),
    (e) => /Inexistente falhou/.test(e.message) && !e.message.includes(segredo),
  );
});

test('notarytool: só o caminho do .p8 em argv; arquivo 0600 apagado sempre', () => {
  const segredo = '-----BEGIN PRIVATE KEY-----falso9f3a';
  const env = { APPLE_API_KEY: segredo, APPLE_API_KEY_ID: 'KID', APPLE_API_ISSUER: 'ISS', RUNNER_TEMP: fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'aidlc-t-')) };
  let caminho;
  R.withApiKey(env, (p) => {
    caminho = p;
    assert.equal(fs.readFileSync(p, 'utf8'), segredo);
    if (process.platform !== 'win32') assert.equal(fs.statSync(p).mode & 0o777, 0o600);
    const args = R.notarytoolArgs('/x/a.dmg', p, env);
    assert.ok(!args.join(' ').includes(segredo));
    assert.ok(!args.join(' ').includes('@env'));
    assert.deepEqual(args.slice(3, 5), ['--key', p]);
  });
  assert.ok(!fs.existsSync(caminho));
  assert.throws(() => R.withApiKey(env, (p) => { caminho = p; throw new Error('boom'); }), /boom/);
  assert.ok(!fs.existsSync(caminho));
  assert.throws(() => R.withApiKey({ ...env, APPLE_API_KEY: ' ' }, () => {}), /APPLE_API_KEY/);
  fs.rmSync(env.RUNNER_TEMP, { recursive: true, force: true });
});

test('candidate.yml: segredos só nos passos que usam, Environment candidato, npm ci sem segredos', () => {
  const wf = fs.readFileSync(path.join(__dirname, '..', '..', '..', '.github', 'workflows', 'candidate.yml'), 'utf8');
  assert.match(wf, /^    environment: candidato\s*$/m);
  const [cabecalho, passos] = wf.split(/^    steps:\n/m);
  assert.doesNotMatch(cabecalho, /secrets\./, 'nenhum segredo no env do job');
  const blocos = passos.split(/^      - /m).slice(1);
  for (const b of blocos) {
    if (/run: npm ci/.test(b)) assert.doesNotMatch(b, /secrets\./, 'npm ci sem segredos');
    if (/^(uses: actions\/(checkout|setup-node|upload-artifact)|name: Fusíveis|name: Conferir o app\.asar)/.test(b)) assert.doesNotMatch(b, /secrets\./);
  }
  assert.match(wf, /Environment `?candidato`?/);
});
