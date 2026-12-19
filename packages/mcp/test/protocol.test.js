'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encode, createLineDecoder, controlFilePath, MAX_LINE_BYTES, METHODS } = require('../src/protocol');

test('protocol: decoder junta linhas partidas e recusa linha acima de 2 MiB', () => {
  const got = [];
  const errs = [];
  const dec = createLineDecoder((m) => got.push(m), { maxBytes: 64, onError: (e) => errs.push(e) });
  const line = encode({ v: 1, id: 'a', method: 'ping' });
  assert.ok(line.endsWith('\n'));
  dec.push(line.slice(0, 7));
  assert.equal(got.length, 0);
  dec.push(line.slice(7) + encode({ v: 1, id: 'b' }));
  assert.deepEqual(got.map((m) => m.id), ['a', 'b']);
  // linha grande demais: erro uma vez, descarta até o \n e segue funcionando
  dec.push('x'.repeat(100));
  dec.push('y'.repeat(100) + '\n' + encode({ v: 1, id: 'c' }));
  assert.equal(errs.length, 1);
  assert.equal(errs[0].code, 'LINE_TOO_LONG');
  assert.equal(got[got.length - 1].id, 'c');
  assert.equal(MAX_LINE_BYTES, 2 * 1024 * 1024);
  assert.deepEqual(METHODS, ['status', 'nextStep', 'readArtifact', 'deliver', 'open', 'ping']);
  // JSON inválido vira erro, sem derrubar
  dec.push('{nao json\n');
  assert.equal(errs[errs.length - 1].code, 'BAD_JSON');
  // sem onError, estouro lança
  const strict = createLineDecoder(() => {}, { maxBytes: 4 });
  assert.throws(() => strict.push('abcdefgh'), { code: 'LINE_TOO_LONG' });
});

test('protocol: controlFilePath por plataforma e AIDLC_CONTROL_FILE', () => {
  assert.equal(controlFilePath({ platform: 'darwin', env: {}, homedir: '/Users/a' }),
    '/Users/a/Library/Application Support/AI-DLC Workbench/control.json');
  assert.equal(controlFilePath({ platform: 'win32', env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, homedir: 'C:\\Users\\a' }),
    'C:\\Users\\a\\AppData\\Roaming\\AI-DLC Workbench\\control.json');
  assert.equal(controlFilePath({ platform: 'darwin', env: { AIDLC_CONTROL_FILE: '/tmp/x.json' }, homedir: '/h' }), '/tmp/x.json');
  assert.equal(controlFilePath({ platform: 'win32', env: { AIDLC_CONTROL_FILE: 'D:\\x.json' }, homedir: 'C:\\h' }), 'D:\\x.json');
});
