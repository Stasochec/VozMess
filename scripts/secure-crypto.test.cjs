const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../src/lib/secureCrypto.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const cryptoModule = new Module(filename, module);
cryptoModule.filename = filename;
cryptoModule.paths = Module._nodeModulePaths(path.dirname(filename));
cryptoModule._compile(compiled, filename);
const crypto = cryptoModule.exports;

test('signed group messages and encrypted attachments open only with recipient keys and correct identity', async () => {
  const password = 'a separate strong test password';
  const identities = await Promise.all(
    ['alice', 'bob', 'carol', 'outsider'].map((id) => crypto.createSecureIdentity(id, password)),
  );
  const [alice, bob, carol, outsider] = await Promise.all(
    identities.map((identity) =>
      crypto.unlockSecureIdentity(identity.privateKey, password, identity.fingerprint),
    ),
  );
  const roster = ['alice', 'bob', 'carol'].map((id, i) => ({
    user_id: id,
    display_name: id,
    fingerprint: identities[i].fingerprint,
    public_key: identities[i].publicKey,
  }));
  const trusted = { bob: identities[1].fingerprint, carol: identities[2].fingerprint };
  await assert.rejects(() => crypto.verifiedRecipientKeys(roster, 'alice', alice, {}));
  await assert.rejects(() =>
    crypto.unlockSecureIdentity(identities[0].privateKey, 'wrong password', identities[0].fingerprint),
  );
  const recipients = await crypto.verifiedRecipientKeys(roster, 'alice', alice, trusted);
  const file = new File(['private file contents'], 'private.txt');
  const attachment = await crypto.encryptSecureFile(file, recipients, alice);
  assert.ok(!Buffer.from(attachment.encrypted).includes(Buffer.from('private file contents')));
  const payload = {
    version: 1,
    id: 'test-id',
    chatId: 'test-chat',
    senderId: 'alice',
    recipients: ['alice', 'bob', 'carol'],
    text: 'личное сообщение 😎',
    album: '667229a4-08c3-4bdc-820a-448b597f4dd2',
    topic: 'Закрытая тема',
    attachment: attachment.metadata,
  };
  const ciphertext = await crypto.encryptSecureContent(payload, recipients, alice);
  assert.ok(!ciphertext.includes(payload.text));
  assert.ok(!ciphertext.includes(payload.topic));
  assert.ok(!ciphertext.includes(payload.album));
  const row = {
    id: payload.id,
    chat_id: payload.chatId,
    sender_id: payload.senderId,
    sender_key: identities[0].publicKey,
    ciphertext,
    media_url: 'test.pgp',
    recipients: payload.recipients,
  };
  for (const key of [alice, bob, carol])
    assert.deepEqual(await crypto.decryptSecureContent(row, key, identities[0].fingerprint), payload);
  await assert.rejects(() => crypto.decryptSecureContent(row, outsider, identities[0].fingerprint));
  await assert.rejects(() =>
    crypto.decryptSecureContent({ ...row, id: 'other' }, bob, identities[0].fingerprint),
  );
  await assert.rejects(() =>
    crypto.decryptSecureContent(
      { ...row, sender_key: identities[3].publicKey },
      bob,
      identities[0].fingerprint,
    ),
  );
  const decrypted = await crypto.decryptSecureFile(
    attachment.encrypted,
    row,
    payload,
    bob,
    identities[0].fingerprint,
  );
  assert.equal(await decrypted.text(), 'private file contents');
  const corrupt = new Uint8Array(attachment.encrypted);
  corrupt[10] ^= 1;
  await assert.rejects(() => crypto.decryptSecureFile(corrupt, row, payload, bob, identities[0].fingerprint));
  const next = await crypto.verifiedRecipientKeys(roster.slice(0, 2), 'alice', alice, trusted);
  const nextPayload = { ...payload, recipients: ['alice', 'bob'] };
  const nextCipher = await crypto.encryptSecureContent(nextPayload, next, alice);
  await assert.rejects(() =>
    crypto.decryptSecureContent(
      { ...row, recipients: nextPayload.recipients, ciphertext: nextCipher },
      carol,
      identities[0].fingerprint,
    ),
  );
});
