const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const pgp = require('openpgp');
const fs = require('node:fs');
const api = {};
new Function(
  'exports',
  'require',
  ts.transpileModule(fs.readFileSync('src/lib/keyBackup.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText,
)(api, require);
test('A password restores the original private key on another device without exposing it in the backup', async () => {
  const { privateKey: key } = await pgp.generateKey({
    type: 'curve25519',
    userIDs: [{ name: 'test' }],
    format: 'object',
  });
  const pass = 'local-password-🔑';
  const copy = await api.sealKey('alice', pass, key);
  const second = await api.sealKey('alice', pass, key);
  assert.notEqual(copy.salt, second.salt);
  assert.notEqual(copy.nonce, second.nonce);
  assert.equal(JSON.stringify(copy).includes('PRIVATE KEY'), false);
  assert.equal(JSON.stringify(copy).includes(pass), false);
  const fp = key.getFingerprint();
  const restored = await api.openKey('alice', pass, JSON.parse(JSON.stringify(copy)), fp);
  assert.equal(restored.getFingerprint(), fp);
  assert.equal(restored.isDecrypted(), true);
  await assert.rejects(api.openKey('bob', pass, copy, fp));
  await assert.rejects(api.openKey('alice', 'wrong', copy, fp));
  await assert.rejects(api.openKey('alice', pass, copy, 'other'));
  await assert.rejects(api.openKey('alice', pass, { ...copy, nonce: second.nonce }, fp));
});
