import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  KeyRound,
  Lock,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smile,
  X,
} from 'lucide-react';
import type { PrivateKey } from 'openpgp';
import { readKey } from 'openpgp';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';
import type { Chat } from '@/types';
import {
  createSecureIdentity,
  unlockSecureIdentity,
  verifiedRecipientKeys,
  encryptSecureContent,
  decryptSecureContent,
  encryptSecureFile,
  decryptSecureFile,
  type SecureRecipient,
  type SecureRow,
  type SecureContent,
} from '@/lib/secureCrypto';
import { CHAT_MEDIA_BUCKET, buildMediaPath, formatFileSize, resolveMediaUrl } from '@/lib/storage';
import { canUseCustomEmoji, customEmojiPattern } from '@/lib/customEmoji';
import { InlineEmojiText } from './CustomEmoji';
import { RichMessageText } from './RichMessageText';
import { lazy, Suspense } from 'react';

const EmojiPicker = lazy(() => import('./EmojiPicker'));
const MAX_SECURE_FILE = 24 * 1024 * 1024;
const keyName = (userId: string, fingerprint: string) => `vozduxan_secure_key_${userId}_${fingerprint}`;
const trustName = (userId: string) => `vozduxan_secure_trust_${userId}`;
const loadTrust = (userId: string): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(trustName(userId)) || '{}');
  } catch {
    return {};
  }
};

function saveDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 255);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function errorMessage(error: unknown) {
  return typeof error === 'object' && error && 'message' in error
    ? String(error.message)
    : 'Операция не выполнена.';
}

export default function SecureChat({
  chat,
  title,
  canPost,
  onClose,
}: {
  chat: Chat;
  title: string;
  canPost: boolean;
  onClose: () => void;
}) {
  const userId = useAuthStore((state) => state.user?.id || '');
  const premium = useAuthStore((state) => canUseCustomEmoji(state.profile));
  const [ownRecord, setOwnRecord] = useState<{ fingerprint: string; public_key: string } | null>();
  const [own, setOwn] = useState<PrivateKey | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [backup, setBackup] = useState('');
  const [trust, setTrust] = useState(() => loadTrust(userId));
  const [roster, setRoster] = useState<SecureRecipient[]>([]);
  const [verification, setVerification] = useState<Record<string, string>>({});
  const [rows, setRows] = useState<SecureRow[]>([]);
  const [decoded, setDecoded] = useState<Record<string, SecureContent | null>>({});
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [query, setQuery] = useState('');
  const [showKeys, setShowKeys] = useState(true);
  const [showEmoji, setShowEmoji] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hasOlder, setHasOlder] = useState(false);
  const [readBusy, setReadBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<{
    id: string;
    cipher: string;
    recipients: string[];
    mediaPath: string | null;
    reaction: boolean;
  } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const current = useRef(true);
  const latestRequest = useRef(0);
  const shouldScroll = useRef(false);
  const sending = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const decryptionCache = useRef(
    new Map<string, { fingerprint: string; row: SecureRow; content: SecureContent }>(),
  );
  const activeUser = () => current.current && useAuthStore.getState().user?.id === userId;

  const getRoster = useCallback(async () => {
    const result = await supabase.rpc('secure_chat_roster', { p_chat_id: chat.id });
    if (result.error) throw result.error;
    return (result.data || []) as SecureRecipient[];
  }, [chat.id]);

  const refreshKeys = useCallback(async () => {
    try {
      const [key, members] = await Promise.all([
        supabase
          .from('secure_user_keys')
          .select('fingerprint,public_key')
          .eq('user_id', userId)
          .maybeSingle(),
        getRoster(),
      ]);
      if (key.error) throw key.error;
      if (current.current) {
        setOwnRecord(key.data);
        setRoster(members);
      }
    } catch (failure) {
      if (current.current) setError(errorMessage(failure));
    }
  }, [userId, getRoster]);

  const loadRows = useCallback(
    async (before?: SecureRow) => {
      const sequence = before ? undefined : ++latestRequest.current;
      setReadBusy(true);
      try {
        const result = await supabase.rpc('get_secure_messages', {
          p_chat_id: chat.id,
          p_before: before?.created_at || null,
          p_before_id: before?.id || null,
        });
        if (result.error) throw result.error;
        if (!current.current || (sequence && sequence !== latestRequest.current)) return;
        const page = (result.data || []) as SecureRow[];
        setRows((previous) => {
          const merged = new Map(previous.map((row) => [row.id, row]));
          if (!before && page.length)
            for (const row of previous) {
              const oldest = page[page.length - 1];
              if (
                row.created_at > oldest.created_at ||
                (row.created_at === oldest.created_at && row.id >= oldest.id)
              )
                merged.delete(row.id);
            }
          if (!before && page.length < 30) merged.clear();
          for (const row of page) merged.set(row.id, row);
          const next = [...merged.values()]
            .filter((row) => Date.parse(row.expires_at) > Date.now())
            .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
          return next.length === previous.length &&
            next.every((row, index) => JSON.stringify(row) === JSON.stringify(previous[index]))
            ? previous
            : next;
        });
        if (before || page.length < 30) setHasOlder(page.length === 30);
        else setHasOlder(true);
      } catch (failure) {
        if (current.current) setError(errorMessage(failure));
      } finally {
        if (current.current) setReadBusy(false);
      }
    },
    [chat.id],
  );

  useEffect(() => {
    current.current = true;
    void refreshKeys();
    return () => {
      current.current = false;
    };
  }, [refreshKeys]);

  useEffect(() => {
    if (!own) return;
    shouldScroll.current = true;
    void loadRows();
    const channel = supabase
      .channel(`protected-chat:${chat.id}:${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `chat_id=eq.${chat.id}` },
        () => {
          void loadRows();
        },
      )
      .subscribe();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRows();
        void refreshKeys();
      }
    }, 30000);
    return () => {
      clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [own, chat.id, loadRows, refreshKeys]);

  useEffect(() => {
    if (!own) return;
    let cancelled = false;
    void verifiedRecipientKeys(roster, userId, own, trust).then(
      () => {
        if (!cancelled) setReady(true);
      },
      () => {
        if (!cancelled) setReady(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [own, roster, trust, userId]);

  useEffect(() => {
    if (!own) return;
    let cancelled = false;
    void Promise.all(
      rows.map(async (row) => {
        const expected = row.sender_id === userId ? own.getFingerprint() : trust[row.sender_id];
        const cached = decryptionCache.current.get(row.id);
        if (cached && cached.fingerprint === expected && JSON.stringify(cached.row) === JSON.stringify(row))
          return [row.id, cached.content] as const;
        try {
          const content = await decryptSecureContent(row, own, expected);
          if (!cancelled) decryptionCache.current.set(row.id, { fingerprint: expected, row, content });
          return [row.id, content] as const;
        } catch {
          return [row.id, null] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) {
        const liveIds = new Set(rows.map((row) => row.id));
        for (const id of decryptionCache.current.keys())
          if (!liveIds.has(id)) decryptionCache.current.delete(id);
        setDecoded(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rows, own, trust, userId]);

  useEffect(() => {
    if (shouldScroll.current && Object.keys(decoded).length) {
      end.current?.scrollIntoView({ block: 'end' });
      shouldScroll.current = false;
    }
  }, [decoded]);

  async function setupKey() {
    if (busy || ownRecord === undefined || !password) return;
    setBusy(true);
    setError('');
    try {
      if (!ownRecord) {
        if (password.length < 16)
          throw new Error('Придумайте отдельный пароль ключа длиной не менее 16 символов.');
        if (password !== confirmPassword) throw new Error('Пароли ключа не совпадают.');
        const identity = await createSecureIdentity(userId, password);
        if (!activeUser()) return;
        localStorage.setItem(keyName(userId, identity.fingerprint), identity.privateKey);
        const result = await supabase
          .from('secure_user_keys')
          .insert({ user_id: userId, fingerprint: identity.fingerprint, public_key: identity.publicKey });
        if (result.error) throw result.error;
        setOwnRecord({ fingerprint: identity.fingerprint, public_key: identity.publicKey });
        setOwn(await unlockSecureIdentity(identity.privateKey, password, identity.fingerprint));
        setBackup(identity.privateKey);
        await refreshKeys();
      } else {
        const protectedKey = backup || localStorage.getItem(keyName(userId, ownRecord.fingerprint));
        if (!protectedKey) throw new Error('Выберите файл резервного ключа с другого устройства.');
        const key = await unlockSecureIdentity(protectedKey, password, ownRecord.fingerprint).catch(() => {
          throw new Error('Проверьте пароль и резервный файл этого аккаунта.');
        });
        if (!activeUser()) return;
        localStorage.setItem(keyName(userId, ownRecord.fingerprint), protectedKey);
        setBackup(protectedKey);
        setOwn(key);
      }
    } catch (failure) {
      if (current.current) setError(errorMessage(failure));
    } finally {
      if (current.current) {
        setPassword('');
        setConfirmPassword('');
        setBusy(false);
      }
    }
  }

  async function verify(member: SecureRecipient) {
    try {
      const entered = (verification[member.user_id] || '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();
      if (
        !member.public_key ||
        !member.fingerprint ||
        entered !== member.fingerprint ||
        (await readKey({ armoredKey: member.public_key })).getFingerprint() !== entered
      )
        throw new Error('Отпечаток не совпадает. Сверьте его с участником в другом доверенном канале.');
      const next = { ...trust, [member.user_id]: entered };
      localStorage.setItem(trustName(userId), JSON.stringify(next));
      setTrust(next);
      setError('');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  async function send(reaction?: SecureContent['reaction']) {
    if (!own || !canPost || sending.current || (!pending && !reaction && !draft.trim() && !file)) return;
    if (!premium && [...(reaction?.emoji || draft).matchAll(customEmojiPattern)].length) {
      setError('Кастомные эмодзи доступны подписчикам V++.');
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    const id = crypto.randomUUID();
    let uploaded: string | null = null;
    let insertAttempted = false;
    try {
      if (pending) {
        const result = await supabase.rpc('send_secure_message', {
          p_chat_id: chat.id,
          p_message_id: pending.id,
          p_ciphertext: pending.cipher,
          p_recipients: pending.recipients,
          p_fingerprint: own.getFingerprint(),
          p_media_path: pending.mediaPath,
        });
        if (result.error) throw result.error;
        if (!activeUser()) return;
        if (!pending.reaction) {
          setDraft('');
          setFile(null);
          setShowEmoji(false);
        }
        setPending(null);
        await loadRows();
        return;
      }
      const members = await getRoster();
      setRoster(members);
      const keys = await verifiedRecipientKeys(members, userId, own, trust);
      const recipients = members.map((member) => member.user_id).sort();
      const content: SecureContent = {
        version: 1,
        id,
        chatId: chat.id,
        senderId: userId,
        recipients,
        text: reaction ? '' : draft.trim(),
        reaction,
      };
      if (file && !reaction) {
        if (file.size > MAX_SECURE_FILE) throw new Error('Максимальный размер защищённого вложения — 24 МБ.');
        const result = await encryptSecureFile(file, keys, own);
        if (!activeUser()) return;
        const path = buildMediaPath(chat.id, userId, `${id}.pgp`);
        const upload = await supabase.storage
          .from(CHAT_MEDIA_BUCKET)
          .upload(path, new Blob([result.encrypted], { type: 'application/octet-stream' }), {
            contentType: 'application/octet-stream',
          });
        if (upload.error) throw upload.error;
        uploaded = path;
        content.attachment = result.metadata;
      }
      const cipher = await encryptSecureContent(content, keys, own);
      if (!activeUser()) return;
      insertAttempted = true;
      setPending({ id, cipher, recipients, mediaPath: uploaded, reaction: Boolean(reaction) });
      const result = await supabase.rpc('send_secure_message', {
        p_chat_id: chat.id,
        p_message_id: id,
        p_ciphertext: cipher,
        p_recipients: recipients,
        p_fingerprint: own.getFingerprint(),
        p_media_path: uploaded,
      });
      if (result.error) throw result.error;
      if (!activeUser()) return;
      shouldScroll.current = true;
      setPending(null);
      if (!reaction) {
        setDraft('');
        setFile(null);
        setShowEmoji(false);
      }
      await loadRows();
    } catch (failure) {
      // An ambiguous network failure may already have committed the message. Never remove its file on that path.
      if (activeUser()) setError(errorMessage(failure));
    } finally {
      if (uploaded && !insertAttempted && useAuthStore.getState().user?.id === userId)
        await supabase.storage.from(CHAT_MEDIA_BUCKET).remove([uploaded]);
      sending.current = false;
      if (current.current) setBusy(false);
    }
  }

  async function download(row: SecureRow, content: SecureContent) {
    if (!own || !content.attachment || !row.media_url || busy) return;
    if (row.media_url !== buildMediaPath(chat.id, row.sender_id, `${row.id}.pgp`)) {
      setError('Некорректный путь к вложению.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const url = await resolveMediaUrl(row.media_url, row.expires_at);
      if (!url) throw new Error('Вложение недоступно.');
      const response = await fetch(url);
      if (!response.ok || Number(response.headers.get('content-length')) > 25 * 1024 * 1024)
        throw new Error('Вложение недоступно.');
      const expected = row.sender_id === userId ? own.getFingerprint() : trust[row.sender_id];
      const blob = await decryptSecureFile(
        new Uint8Array(await response.arrayBuffer()),
        row,
        content,
        own,
        expected,
      );
      if (activeUser()) saveDownload(blob, content.attachment.name);
    } catch (failure) {
      if (current.current) setError(errorMessage(failure));
    } finally {
      if (current.current) setBusy(false);
    }
  }

  const reactions = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const reaction = decoded[row.id]?.reaction;
    if (!reaction) continue;
    const users = reactions.get(reaction.target) || new Map<string, string>();
    if (reaction.active) users.set(row.sender_id, reaction.emoji);
    else users.delete(row.sender_id);
    reactions.set(reaction.target, users);
  }

  return (
    <main className="conversation flex flex-col min-w-0 flex-1 h-full overflow-hidden bg-surface">
      <header className="conversation-header flex items-center gap-2">
        <button
          className="tool"
          type="button"
          aria-label="Назад к обычному чату"
          disabled={busy}
          onClick={onClose}
        >
          <ArrowLeft />
        </button>
        <Lock size={20} className="text-accent shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold truncate">Защищённая переписка</h2>
          <p className="truncate text-xs text-secondary">{title} · OpenPGP</p>
        </div>
        <button
          type="button"
          className="tool"
          title="Ключи участников"
          aria-label="Ключи участников"
          onClick={() => setShowKeys((value) => !value)}
        >
          <KeyRound />
        </button>
      </header>
      {error && (
        <div
          role="alert"
          className="px-3 py-2 bg-rose-500/10 text-rose-600 dark:text-rose-300 text-sm flex gap-2 items-center"
        >
          <span className="flex-1 break-words">{error}</span>
          <button aria-label="Закрыть ошибку" onClick={() => setError('')}>
            <X size={18} />
          </button>
        </div>
      )}
      {!own ? (
        <div className="flex-1 overflow-auto p-4">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void setupKey();
            }}
            className="max-w-md mx-auto space-y-4"
          >
            <ShieldCheck size={48} className="text-accent mx-auto mt-6" />
            <h2 className="text-xl font-semibold text-center">
              {ownRecord ? 'Разблокируйте ключ' : 'Создайте ключ шифрования'}
            </h2>
            <p className="text-sm text-secondary">
              Ключ хранится на ваших устройствах. Для отправки сообщения сверяйте отпечатки ключей участников.
              Сохраните резервный файл и отдельный пароль ключа — они понадобятся на другом устройстве.
            </p>
            <label className="block text-sm">
              Пароль ключа
              <input
                type="password"
                autoComplete={ownRecord ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full mt-1 p-3 rounded-xl bg-field border border-line"
                placeholder={ownRecord ? 'Пароль ключа' : 'Не менее 16 символов'}
              />
            </label>
            {ownRecord === null && (
              <label className="block text-sm">
                Повторите пароль
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="w-full mt-1 p-3 rounded-xl bg-field border border-line"
                />
              </label>
            )}
            {ownRecord && (
              <label className="block text-sm">
                Резервный ключ (.asc)
                <input
                  type="file"
                  accept=".asc,.pgp"
                  className="block w-full mt-1 p-2 rounded-lg bg-field text-sm"
                  onChange={async (event) => {
                    const selected = event.target.files?.[0];
                    if (selected && selected.size <= 64000) setBackup(await selected.text());
                  }}
                />
              </label>
            )}
            <button
              className="w-full px-4 py-3 bg-brand-500 text-black rounded-xl font-semibold disabled:opacity-50"
              type="submit"
              disabled={busy || ownRecord === undefined || !password}
            >
              {busy ? 'Подождите…' : ownRecord ? 'Разблокировать' : 'Создать ключ'}
            </button>
            <p className="text-xs text-secondary">
              В браузере защищённая переписка зависит от безопасности самого устройства и загружаемого
              приложения. При утрате ключа восстановить старые сообщения невозможно.
            </p>
          </form>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto overscroll-contain min-h-0 p-3 space-y-3">
            {showKeys && (
              <section className="max-w-xl mx-auto rounded-2xl bg-field border border-line p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">Ключи участников</h3>
                  <button className="tool" aria-label="Обновить ключи" onClick={() => void refreshKeys()}>
                    <RefreshCw size={18} />
                  </button>
                </div>
                <div className="text-sm text-secondary">Ваш отпечаток</div>
                <code className="block break-all text-sm text-ink">{own.getFingerprint()}</code>
                <div className="flex flex-wrap gap-2">
                  <button
                    className="px-3 py-2 bg-surface rounded-lg text-sm flex gap-2 items-center"
                    onClick={() => void navigator.clipboard.writeText(own.getFingerprint())}
                  >
                    <Copy size={16} />
                    Копировать
                  </button>
                  <button
                    className="px-3 py-2 bg-surface rounded-lg text-sm flex gap-2 items-center"
                    onClick={() =>
                      saveDownload(
                        new Blob([backup], { type: 'application/pgp-keys' }),
                        `vozduxan-${own.getFingerprint().slice(-8)}.asc`,
                      )
                    }
                  >
                    <Download size={16} />
                    Резервная копия
                  </button>
                  <button
                    disabled={busy}
                    className="px-3 py-2 bg-surface rounded-lg text-sm"
                    onClick={() => {
                      setOwn(null);
                      setReady(false);
                      setQuery('');
                      setShowEmoji(false);
                      setDecoded({});
                      decryptionCache.current.clear();
                      setDraft('');
                      setFile(null);
                      setBackup('');
                    }}
                  >
                    Заблокировать
                  </button>
                </div>
                <p className="text-xs text-secondary">
                  Попросите каждого участника передать свой отпечаток лично или по другому доверенному каналу.
                  Вставьте его ниже.
                </p>
                {roster
                  .filter((member) => member.user_id !== userId)
                  .map((member) => (
                    <div key={member.user_id} className="border-t border-line pt-2">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <span>{member.display_name || 'Участник'}</span>
                        {member.fingerprint && trust[member.user_id] === member.fingerprint && (
                          <Check size={16} className="text-emerald-500" />
                        )}
                      </div>
                      {!member.fingerprint ? (
                        <p className="text-xs text-secondary">Пока не создал ключ.</p>
                      ) : trust[member.user_id] === member.fingerprint ? (
                        <p className="text-xs text-emerald-600 dark:text-emerald-400">
                          Отпечаток подтверждён
                        </p>
                      ) : (
                        <div className="flex gap-1 mt-2">
                          <input
                            className="min-w-0 flex-1 text-sm bg-surface border border-line rounded-lg px-2"
                            value={verification[member.user_id] || ''}
                            onChange={(event) =>
                              setVerification((previous) => ({
                                ...previous,
                                [member.user_id]: event.target.value,
                              }))
                            }
                            placeholder="Отпечаток от участника"
                            aria-label={`Отпечаток ${member.display_name}`}
                          />
                          <button
                            type="button"
                            className="p-2 rounded-lg bg-surface text-accent"
                            onClick={() => void verify(member)}
                          >
                            Сверить
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                {ready && (
                  <p className="text-sm flex gap-1.5 items-center text-emerald-600 dark:text-emerald-400">
                    <ShieldCheck size={18} />
                    Ключи готовы
                  </p>
                )}
                <button className="text-sm text-accent" type="button" onClick={() => setShowKeys(false)}>
                  Свернуть
                </button>
              </section>
            )}
            <div className="max-w-xl mx-auto flex items-center gap-2 bg-field rounded-xl px-3 py-2">
              <Search size={18} className="text-secondary" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Поиск в загруженной переписке"
                aria-label="Поиск защищённых сообщений"
                className="bg-transparent flex-1 min-w-0 outline-none text-sm"
              />
            </div>
            {hasOlder && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => void loadRows(rows[0])}
                  disabled={readBusy}
                  className="text-sm text-accent p-2"
                >
                  Загрузить ранние сообщения
                </button>
              </div>
            )}
            {!rows.length && (
              <p className="text-center text-sm text-secondary py-8">
                Здесь появятся зашифрованные сообщения. Они хранятся 14 дней.
              </p>
            )}
            {rows
              .filter(
                (row) =>
                  !decoded[row.id]?.reaction &&
                  (!query ||
                    decoded[row.id]?.text.toLowerCase().includes(query.toLowerCase()) ||
                    decoded[row.id]?.attachment?.name.toLowerCase().includes(query.toLowerCase())),
              )
              .map((row) => {
                const content = decoded[row.id];
                const ownMessage = row.sender_id === userId;
                const people = reactions.get(row.id);
                return (
                  <div
                    key={row.id}
                    className={`flex max-w-3xl mx-auto ${ownMessage ? 'justify-end' : 'justify-start'}`}
                  >
                    <article
                      className={`rounded-2xl px-3 py-2 max-w-[90%] min-w-24 break-words ${ownMessage ? 'bg-[var(--sent)]' : 'bg-field border border-line'}`}
                    >
                      <p className="text-xs font-semibold text-accent mb-1">
                        {ownMessage
                          ? 'Вы'
                          : roster.find((member) => member.user_id === row.sender_id)?.display_name ||
                            'Участник'}
                      </p>
                      {content ? (
                        <>
                          <div className="whitespace-pre-wrap text-sm">
                            <RichMessageText text={content.text} />
                          </div>
                          {content.attachment && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void download(row, content)}
                              className="flex items-center gap-2 my-2 bg-surface rounded-xl p-3 text-sm text-left"
                            >
                              <Download size={20} className="shrink-0 text-accent" />
                              <span className="break-all">
                                {content.attachment.name}
                                <small className="block text-secondary">
                                  {formatFileSize(content.attachment.size)}
                                </small>
                              </span>
                            </button>
                          )}
                          <div className="flex flex-wrap gap-1 mt-1">
                            {['❤️', '👍', '😂'].map((emoji) => (
                              <button
                                type="button"
                                key={emoji}
                                disabled={!ready || busy || Boolean(pending) || !canPost}
                                className={`rounded-md px-1.5 py-0.5 text-xs ${people?.get(userId) === emoji ? 'bg-orange-500/25' : 'bg-black/10'}`}
                                onClick={() =>
                                  void send({ target: row.id, emoji, active: people?.get(userId) !== emoji })
                                }
                              >
                                {emoji}{' '}
                                {[...(people?.values() || [])].filter((value) => value === emoji).length ||
                                  ''}
                              </button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="text-sm text-secondary">
                          {content === null
                            ? 'Не удалось проверить или расшифровать сообщение'
                            : 'Расшифровка…'}
                        </p>
                      )}
                      <p className="flex justify-end items-center gap-1 text-[11px] text-secondary mt-1">
                        <Lock size={11} />
                        {new Date(row.created_at).toLocaleTimeString('ru-RU', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </article>
                  </div>
                );
              })}
            <div ref={end} />
          </div>
          {canPost && (
            <footer className="p-2 max-h-[60dvh] overflow-y-auto border-t border-line bg-surface space-y-1">
              {pending && !busy && (
                <div className="flex items-center gap-2 px-2 py-1 text-xs text-secondary">
                  <span className="flex-1">Отправка не подтверждена</span>
                  <button type="button" className="text-accent font-semibold" onClick={() => void send()}>
                    Повторить
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPending(null);
                      void loadRows();
                    }}
                  >
                    Закрыть
                  </button>
                </div>
              )}
              {!ready && (
                <p className="text-xs text-secondary text-center">
                  Сверьте ключи всех участников для отправки.
                </p>
              )}
              {file && (
                <div className="flex items-center gap-2 px-2 text-sm">
                  <Paperclip size={16} />
                  <span className="flex-1 truncate">{file.name}</span>
                  <button onClick={() => setFile(null)} aria-label="Убрать файл">
                    <X size={16} />
                  </button>
                </div>
              )}
              {showEmoji && (
                <div className="max-w-[330px] ml-auto">
                  <Suspense fallback={<p className="text-sm">Загрузка…</p>}>
                    <EmojiPicker
                      onSelect={(emoji) => {
                        setDraft((text) => text + emoji);
                        setShowEmoji(false);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {draft.match(customEmojiPattern) && (
                <p className="px-2 text-sm">
                  <InlineEmojiText text={draft} />
                </p>
              )}
              <form
                className="flex items-end gap-1 max-w-3xl mx-auto"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <input
                  ref={picker}
                  type="file"
                  hidden
                  onChange={(event) => {
                    const next = event.target.files?.[0];
                    if (next && next.size <= MAX_SECURE_FILE) setFile(next);
                    else if (next) setError('Максимальный размер — 24 МБ.');
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="tool shrink-0"
                  disabled={!ready || busy || Boolean(pending)}
                  onClick={() => picker.current?.click()}
                  aria-label="Защищённое вложение"
                >
                  <Paperclip />
                </button>
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  maxLength={12000}
                  disabled={!ready || busy || Boolean(pending)}
                  placeholder="Защищённое сообщение"
                  aria-label="Защищённое сообщение"
                  rows={2}
                  className="min-w-0 flex-1 resize-none rounded-xl bg-field p-2.5 text-sm"
                />
                <button
                  type="button"
                  className="tool shrink-0"
                  disabled={!ready || busy || Boolean(pending)}
                  onClick={() => setShowEmoji((value) => !value)}
                  aria-label="Эмодзи"
                >
                  <Smile />
                </button>
                <button
                  type="submit"
                  className="shrink-0 bg-brand-500 text-black rounded-full p-3 disabled:opacity-50"
                  disabled={!ready || busy || Boolean(pending) || (!draft.trim() && !file)}
                  aria-label="Зашифровать и отправить"
                >
                  <Send size={20} />
                </button>
              </form>
            </footer>
          )}
        </>
      )}
    </main>
  );
}
