import { keepPackets, getPackets, openContent, warmContent, prepareWorker } from '@/lib/secureRuntime';
import { useEffect, useState, useMemo, useRef } from 'react';
import type { PrivateKey } from 'openpgp';
import { supabase } from '@/lib/supabase';
import { useChatStore } from '@/store/useChatStore';
import { identity, roster } from '@/lib/deviceIdentity';
import {
  decode,
  materialize,
  sendEncrypted,
  type Decoded,
  type Draft,
  type Activity,
} from '@/lib/encryptedMessages';
import type { Message } from '@/types';
import { decryptSecureContent } from '@/lib/secureCrypto';
import type { SecureRecipient } from '@/lib/secureCrypto';

async function fetchPayloads(chunk: Message[], user: string) {
  const ready = chunk.flatMap((m) => getPackets(user, m.id));
  const have = new Set(ready.map((r) => r.message_id));
  const missing = chunk.filter((m) => !have.has(m.id));
  if (!missing.length || !navigator.onLine) return { data: ready, error: null };
  const { data, error } = await supabase
    .from('secure_message_payloads')
    .select('message_id,ciphertext,sender_key,recipients')
    .in(
      'message_id',
      missing.map((m) => m.id),
    );
  if (!error)
    for (const row of data || []) {
      const m = missing.find((m) => m.id === row.message_id);
      if (m) keepPackets(user, m.id, [row], m.expires_at);
    }
  return { data: ready.concat(data || []), error };
}

export function useEncryptedChat(user: string, chat: string | null, raw: Message[]) {
  const refreshAfter = useRef(0);
  const access = useRef<ReturnType<typeof roster>>();
  const [key, setKey] = useState<PrivateKey>();
  const [members, setMembers] = useState<SecureRecipient[]>([]);
  const [issue, setIssue] = useState('');
  const [attempt, retry] = useState(0);
  const [events, setEvents] = useState<Activity[]>([]);
  const activity = useRef(new Map<string, Activity>());
  const [finished, setFinished] = useState<string>('');
  const [revision, bump] = useState(0);
  const cache = useRef(new Map<string, Decoded>());
  useEffect(() => {
    if (!user) return;
    let live = true;
    const idle = setTimeout(prepareWorker, chat ? 0 : 80);
    const refresh = () => retry((n) => n + 1);
    setIssue('');
    const own = identity(user);
    refreshAfter.current = Date.now() + 15000;
    access.current = chat ? roster(chat, user, own, attempt === 0) : undefined;
    void access.current?.catch(() => {}); // read() reports the error for the active chat
    own
      .then((k) => {
        if (live) setKey(k);
      })
      .catch((e) => {
        if (live) setIssue(e.message || 'Не удалось открыть ключ устройства.');
      });
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      clearTimeout(idle);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [user, chat, attempt]);
  useEffect(
    () => () => {
      cache.current.forEach((i) => i.release?.());
      cache.current.clear();
    },
    [],
  );
  const ids = raw
    .filter((m) => m.is_secure)
    .map((m) => m.id)
    .join(',');
  useEffect(() => {
    if (!chat || !user || !access.current) return;
    let live = true;
    const map = cache.current;
    const current = new Set(ids.split(','));
    for (const [id, item] of map)
      if (!current.has(id)) {
        item.release?.();
        map.delete(id);
      }
    const initialAccess = access.current;
    async function read(chatId: string) {
      const ownTask = identity(user);
      const infoTask =
        Date.now() < refreshAfter.current ? initialAccess : roster(chatId, user, ownTask, true);
      const known = JSON.parse(localStorage.getItem('vozduxan_secure_trust_' + user) || '{}');
      const pending = raw.filter((m) => m.is_secure && m.chat_id === chatId && !map.has(m.id)).reverse();
      const first = pending.filter((m) => !warmContent(m, user, known)).slice(0, 60);
      const [own, info, preload] = await Promise.all([
        ownTask,
        infoTask,
        first.length ? fetchPayloads(first, user) : null,
      ]);
      if (!live) return;
      setMembers(info.members);
      const missing: Message[] = [];
      for (const m of pending) {
        const body = warmContent(m, user, info.trusted);
        if (body) map.set(m.id, { body });
        else missing.push(m);
      }
      if (missing.length !== pending.length) bump((n) => n + 1);
      const prefetched = new Set(first.map((m) => m.id));
      const rest = missing.filter((m) => !prefetched.has(m.id));
      for (let i = -60; i < rest.length && live; i += 60) {
        if (i < 0 && !preload) continue;
        const chunk = i < 0 ? missing.filter((m) => prefetched.has(m.id)) : rest.slice(i, i + 60);
        const { data, error } = i < 0 ? preload! : await fetchPayloads(chunk, user);
        if (error) throw Error('Не удалось загрузить сообщения. Откройте «Сквозное шифрование».');
        const indexed = new Map(data?.map((p) => [p.message_id, p]));
        for (let j = 0; j < chunk.length; j += 8) {
          await Promise.all(
            chunk.slice(j, j + 8).map(async (m) => {
              if (!live) return;
              const payload = indexed.get(m.id);
              if (!payload) {
                if (!navigator.onLine) setIssue('Часть переписки загрузится при подключении.');
                return;
              }
              try {
                const item = await decode(
                  { ...m, ...payload, media_url: m.media_url ?? null },
                  own,
                  info.trusted,
                  user,
                );
                if (live) map.set(m.id, item);
                else item.release?.();
              } catch {
                if (live) setIssue('Часть сообщений не прошла проверку подписи или ключа.');
              }
            }),
          );
          if (live && j === 0 && !map.size) continue;
          if (live && j === 0 && i === -60) bump((n) => n + 1);
        }
        if (live) bump((n) => n + 1);
      }
    }
    void read(chat)
      .then(() => {
        if (live) setFinished(ids);
      })
      .catch((e) => {
        if (live) setIssue(e.message);
      });
    return () => {
      live = false;
    };
  }, [chat, ids, user, attempt]);
  const refreshActivity = useRef<{ ids: Set<string>; update: () => void }>();
  useEffect(() => {
    if (!chat) return;
    const channel = supabase
      .channel('activity:' + chat)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'encrypted_activity' },
        (change) => {
          const current = refreshActivity.current;
          if (current?.ids.has(change.new.target)) current.update();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [chat]);
  const targets = raw
    .filter((m) => !m.is_system && !m.delivery_status && m.chat_id === chat)
    .map((m) => m.id)
    .join(',');
  useEffect(() => {
    if (!key || !chat || !targets || !members.length) return;
    const ids = targets.split(',');
    const trusted: Record<string, string> = JSON.parse(
      localStorage.getItem('vozduxan_secure_trust_' + user) || '{}',
    );
    const names = new Map(members.map((m) => [m.user_id, m.display_name]));
    let live = true,
      request = 0;
    const refresh = async () => {
      const seq = ++request;
      const next = new Map<string, Activity>();
      const online = navigator.onLine;
      const expiry = new Map(raw.map((m) => [m.id, m.expires_at]));
      for (let i = 0; i < ids.length; i += 60) {
        const batch = ids.slice(i, i + 60);
        const local = online ? [] : batch.flatMap((id) => getPackets(user, 'event:' + id));
        const downloaded = new Map<string, typeof local>();
        for (let offset = 0; live && seq === request; offset += 100) {
          const { data, error } = online
            ? await supabase
                .from('encrypted_activity')
                .select('*')
                .in('target', batch)
                .order('created_at')
                .order('id')
                .range(offset, offset + 99)
            : { data: local.slice(offset, offset + 100), error: null };
          if (error || !live || seq !== request) return;
          for (const row of data) {
            if (!live || seq !== request) return;
            if (online) {
              const group = downloaded.get(row.target) || [];
              group.push(row);
              downloaded.set(row.target, group);
            }
            const existing = activity.current.get(row.id);
            if (existing) {
              next.set(row.id, existing);
              continue;
            }
            try {
              const body = await openContent(
                { ...row, chat_id: chat, media_url: null },
                key,
                trusted[row.sender_id],
                user,
                false,
              );
              if (body.comment && row.is_comment === false) continue;
              if ((body.comment || body.vote?.target || body.reaction?.target || body.edit) !== row.target)
                continue;
              next.set(row.id, {
                id: row.id,
                sender_id: row.sender_id,
                created_at: row.created_at,
                body,
                name: names.get(row.sender_id) || 'Участник',
              });
            } catch {
              continue;
            }
          }
          if (data.length < 100) break;
        }
        if (online)
          for (const id of batch)
            keepPackets(user, 'event:' + id, downloaded.get(id) || [], expiry.get(id) || '');
      }
      if (live && seq === request) {
        activity.current = next;
        setEvents((prev) =>
          prev.length === next.size && prev.every((e) => next.get(e.id) === e) ? prev : [...next.values()],
        );
      }
    };
    const update = () =>
      void refresh().catch(() => {
        if (live) setIssue('Не удалось обновить реакции и ответы.');
      });
    update();
    refreshActivity.current = { ids: new Set(ids), update };
    const timer = setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') update();
    }, 60000);
    return () => {
      live = false;
      clearInterval(timer);
      refreshActivity.current = undefined;
    };
  }, [chat, key, targets, members, user]);
  const messages = useMemo(
    () =>
      materialize(raw, cache.current, user, events).filter(
        (m) => !m.is_secure || m.decrypted || issue || finished === ids,
      ),
    [raw, revision, user, events, issue, finished, ids],
  );
  async function send(draft: Draft) {
    if (!chat || !key) throw Error(issue || 'Подготовка шифрования. Повторите отправку.');
    if ((await sendEncrypted(chat, user, draft, key)) === false) return;
    if (draft.edit || draft.reaction || draft.vote || draft.comment) {
      refreshActivity.current?.update();
      return;
    }
    const state = useChatStore.getState();
    if (state.activeChatId === chat && state.accountId === user) void state.fetchMessages(chat);
  }
  return {
    messages,
    decrypting: !!ids && ids !== finished && !issue,
    key,
    members,
    issue,
    send,
    refresh: () => retry((n) => n + 1),
  };
}
