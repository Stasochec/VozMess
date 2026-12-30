import {
  generateKey,
  readKey,
  readPrivateKey,
  decryptKey,
  createMessage,
  encrypt,
  readMessage,
  decrypt,
} from 'openpgp';
import type { PrivateKey, PublicKey } from 'openpgp';

export interface SecureRecipient {
  user_id: string;
  display_name: string;
  fingerprint: string | null;
  public_key: string | null;
}

export interface SecureRow {
  id: string;
  chat_id: string;
  sender_id: string;
  created_at: string;
  expires_at: string;
  media_url: string | null;
  ciphertext: string;
  sender_key: string;
  recipients: string[];
}

export interface SecureContent {
  version: 1;
  id: string;
  chatId: string;
  senderId: string;
  recipients: string[];
  text: string;
  gif?: import('@/types').GifMedia;
  reply?: string;
  quote?: string;
  edit?: string;
  effect?: string;
  topic?: string;
  album?: string;
  options?: string[];
  vote?: { target: string; choice: number };
  comment?: string;
  mime?: string;
  forwarded?: string;
  attachment?: { name: string; size: number; hash: string };
  reaction?: { target: string; emoji: string; active: boolean };
}

export async function createSecureIdentity(userId: string, passphrase: string) {
  const { privateKey, publicKey } = await generateKey({
    type: 'curve25519',
    userIDs: [{ name: `Vozduxan ${userId}` }],
    passphrase,
  });
  const key = await readKey({ armoredKey: publicKey });
  return { privateKey, publicKey, fingerprint: key.getFingerprint() };
}

export async function unlockSecureIdentity(armoredKey: string, passphrase: string, fingerprint: string) {
  const key = await readPrivateKey({ armoredKey });
  if (key.getFingerprint() !== fingerprint || key.isDecrypted())
    throw new Error('Резервный ключ не соответствует аккаунту или не защищён паролем.');
  return decryptKey({ privateKey: key, passphrase });
}

// Cache parsing only. Check the pinned fingerprint and signature on every message.
const senders = new Map<string, ReturnType<typeof readKey>>();
function senderKey(armoredKey: string) {
  const cached = senders.get(armoredKey);
  if (cached) return cached;
  const parsed = readKey({ armoredKey });
  if (armoredKey.length <= 16000 && armoredKey.startsWith('-----BEGIN PGP PUBLIC KEY BLOCK-----')) {
    if (senders.size >= 64) senders.delete(senders.keys().next().value!);
    senders.set(armoredKey, parsed);
    void parsed.catch(() => senders.delete(armoredKey));
  }
  return parsed;
}

export async function verifiedRecipientKeys(
  roster: SecureRecipient[],
  ownId: string,
  own: PrivateKey,
  trusted: Record<string, string>,
): Promise<PublicKey[]> {
  if (!roster.length || roster.length > 100 || !roster.some((member) => member.user_id === ownId))
    throw new Error('Не удалось проверить состав чата.');
  const keys: PublicKey[] = [];
  const fingerprints = new Set<string>();
  for (const recipient of roster) {
    if (!recipient.public_key || !recipient.fingerprint)
      throw new Error('У каждого участника должен быть открыт доступ к защищённой переписке.');
    const key = await senderKey(recipient.public_key);
    if (key.isPrivate() || fingerprints.has(key.getFingerprint()))
      throw new Error('Проверьте уникальность ключей участников.');
    fingerprints.add(key.getFingerprint());
    const expected = recipient.user_id === ownId ? own.getFingerprint() : trusted[recipient.user_id];
    if (!expected || key.getFingerprint() !== expected || recipient.fingerprint !== expected)
      throw new Error('Сверьте отпечатки ключей всех участников.');
    keys.push(key);
  }
  return keys;
}

export async function encryptSecureContent(content: SecureContent, keys: PublicKey[], own: PrivateKey) {
  return encrypt({
    message: await createMessage({ text: JSON.stringify(content) }),
    encryptionKeys: keys,
    signingKeys: own,
    format: 'armored',
  });
}

export async function decryptSecureContent(
  row: SecureRow,
  own: PrivateKey,
  expectedFingerprint: string,
): Promise<SecureContent> {
  const sender = await senderKey(row.sender_key);
  if (!expectedFingerprint || sender.getFingerprint() !== expectedFingerprint)
    throw new Error('Отпечаток ключа отправителя не подтверждён.');
  const result = await decrypt({
    message: await readMessage({ armoredMessage: row.ciphertext }),
    decryptionKeys: own,
    verificationKeys: sender,
    expectSigned: true,
    format: 'utf8',
    config: { maxDecompressedMessageSize: 262144 },
  });
  if (result.signatures.length !== 1) throw new Error('Некорректная подпись.');
  await result.signatures[0].verified;
  const content: SecureContent = JSON.parse(result.data);
  if (
    content.version !== 1 ||
    content.id !== row.id ||
    content.chatId !== row.chat_id ||
    content.senderId !== row.sender_id ||
    typeof content.text !== 'string' ||
    !Array.isArray(content.recipients) ||
    JSON.stringify([...content.recipients].sort()) !== JSON.stringify([...row.recipients].sort())
  )
    throw new Error('Сообщение повреждено.');
  if (
    (content.topic !== undefined && (typeof content.topic !== 'string' || content.topic.length > 48)) ||
    (content.album !== undefined &&
      (typeof content.album !== 'string' || !/^[\da-f-]{36}$/i.test(content.album)))
  )
    throw Error('Некорректная тема или альбом.');
  if (
    content.options &&
    (!Array.isArray(content.options) ||
      content.options.length < 2 ||
      content.options.length > 10 ||
      content.options.some((o) => typeof o !== 'string' || o.length > 100))
  )
    throw Error('Некорректные варианты опроса.');
  if (content.vote && (typeof content.vote.target !== 'string' || !Number.isInteger(content.vote.choice)))
    throw Error('Некорректный голос.');
  if (
    [content.comment, content.reply, content.quote, content.edit, content.mime, content.forwarded].some(
      (value) => value !== undefined && typeof value !== 'string',
    )
  )
    throw Error('Повреждены данные сообщения.');
  if (
    content.attachment &&
    (!row.media_url ||
      !/^[0-9a-f]{64}$/.test(content.attachment.hash) ||
      typeof content.attachment.name !== 'string' ||
      !Number.isSafeInteger(content.attachment.size))
  )
    throw new Error('Некорректное вложение.');
  if (
    content.reaction &&
    (typeof content.reaction.target !== 'string' ||
      typeof content.reaction.emoji !== 'string' ||
      typeof content.reaction.active !== 'boolean')
  )
    throw new Error('Некорректная реакция.');
  return content;
}

async function sha256(data: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export async function encryptSecureFile(file: File, keys: PublicKey[], own: PrivateKey) {
  const bytes = await encrypt({
    message: await createMessage({ binary: new Uint8Array(await file.arrayBuffer()) }),
    encryptionKeys: keys,
    signingKeys: own,
    format: 'binary',
  });
  const encrypted = new Uint8Array(bytes);
  return {
    encrypted,
    metadata: { name: file.name.slice(0, 255), size: file.size, hash: await sha256(encrypted) },
  };
}

export async function decryptSecureFile(
  bytes: Uint8Array<ArrayBuffer>,
  row: SecureRow,
  content: SecureContent,
  own: PrivateKey,
  expectedFingerprint: string,
) {
  if (!content.attachment || (await sha256(bytes)) !== content.attachment.hash)
    throw new Error('Вложение повреждено.');
  const sender = await senderKey(row.sender_key);
  if (sender.getFingerprint() !== expectedFingerprint) throw new Error('Ключ отправителя изменён.');
  const result = await decrypt({
    message: await readMessage({ binaryMessage: bytes }),
    decryptionKeys: own,
    verificationKeys: sender,
    expectSigned: true,
    format: 'binary',
    config: { maxDecompressedMessageSize: 45 * 1024 * 1024 },
  });
  if (result.signatures.length !== 1) throw new Error('Некорректная подпись вложения.');
  await result.signatures[0].verified;
  if (result.data.length !== content.attachment.size) throw new Error('Размер вложения не совпадает.');
  return new Blob([new Uint8Array(result.data)], { type: 'application/octet-stream' });
}
