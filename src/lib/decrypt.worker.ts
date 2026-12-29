import { localIdentity } from './deviceVault';
import { decryptSecureContent, type SecureRow } from './secureCrypto';

let active = '',
  key: ReturnType<typeof localIdentity> | undefined;
self.onmessage = async ({
  data,
}: {
  data: { id: number; user: string; own: string; expected: string; row: SecureRow };
}) => {
  const { user, id, own, row, expected } = data;
  try {
    if (active !== user + own || !key) {
      active = user + own;
      key = localIdentity(user, own);
    }
    const content = await decryptSecureContent(row, await key, expected);
    self.postMessage({ id, content });
  } catch {
    self.postMessage({ id, failed: true });
  }
};
