import { readPrivateKey, type PrivateKey } from 'openpgp';
export type Backup = { fingerprint: string; salt: string; nonce: string; sealed: string };
const utf8 = new TextEncoder();
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function wrappingKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
const context = (user: string, fingerprint: string) =>
  utf8.encode('vozduxan:backup:v1:' + user + ':' + fingerprint);
export async function sealKey(user: string, password: string, key: PrivateKey): Promise<Backup> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const fingerprint = key.getFingerprint();
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: context(user, fingerprint) },
    await wrappingKey(password, salt),
    utf8.encode(key.armor()),
  );
  return { fingerprint, salt: encode(salt), nonce: encode(nonce), sealed: encode(new Uint8Array(encrypted)) };
}
export async function openKey(user: string, password: string, backup: Backup, expected: string) {
  if (backup.fingerprint !== expected) throw Error('Копия не соответствует аккаунту.');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(backup.nonce), additionalData: context(user, expected) },
    await wrappingKey(password, decode(backup.salt)),
    decode(backup.sealed),
  );
  const key = await readPrivateKey({ armoredKey: new TextDecoder().decode(plain) });
  if (!key.isDecrypted() || key.getFingerprint() !== expected) throw Error('Не удалось проверить копию.');
  return key;
}
