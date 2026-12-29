import { readPrivateKey } from 'openpgp';
type DeviceRecord = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; sealed: ArrayBuffer };
export async function record<T = DeviceRecord>(id: string, value?: T): Promise<T | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vozduxan-devices', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('identities');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction('identities', value ? 'readwrite' : 'readonly');
      const store = tx.objectStore('identities');
      const read = value ? undefined : store.get(id);
      if (value) store.put(value, id);
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function localIdentity(user: string, fingerprint: string) {
  const id = user + ':' + fingerprint;
  const saved = await record(id);
  if (!saved) throw Error('Ключ недоступен. Повторите вход с паролем или откройте «Сквозное шифрование» для восстановления.');
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: saved.iv, additionalData: new TextEncoder().encode(id) },
    saved.key,
    saved.sealed,
  );
  const key = await readPrivateKey({ armoredKey: new TextDecoder().decode(bytes) });
  if (!key.isDecrypted() || key.getFingerprint() !== fingerprint) throw Error('Не удалось открыть ключ.');
  return key;
}
