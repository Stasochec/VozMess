import { useAuthStore } from '@/store/useAuthStore';
import { canUseCustomEmoji } from './customEmoji';
import { openContent } from './secureRuntime';
import type { PrivateKey } from 'openpgp';
import type { Message } from '@/types';
import { dispatch, uploadCipher } from './dispatch';
import { supabase } from './supabase';
import { assertAccount, roster, identity } from './deviceIdentity';
import { CHAT_MEDIA_BUCKET, buildMediaPath, MAX_ATTACHMENT_BYTES, registerMedia } from './storage';
import { validGif } from './gifMedia';
import {
  verifiedRecipientKeys,
  encryptSecureContent,
  encryptSecureFile,
  decryptSecureContent,
  decryptSecureFile,
  type SecureContent,
  type SecureRow,
} from './secureCrypto';

export type Draft = Pick<
  SecureContent,
  | 'album'
  | 'topic'
  | 'text'
  | 'reply'
  | 'quote'
  | 'edit'
  | 'gif'
  | 'reaction'
  | 'forwarded'
  | 'vote'
  | 'comment'
  | 'options'
> & {
  transfer?: { signal: AbortSignal; progress: (percent: number) => void };
  file?: File;
  silent?: boolean;
  deliver?: string;
  id?: string;
};
export async function sendEncrypted(chat: string, user: string, draft: Draft, own?: PrivateKey) {
  const key = own ?? (await identity(user));
  const { members, trusted } = await roster(chat, user, key);
  const waiting = members.filter((m) => !m.fingerprint);
  if (waiting.length)
    throw Error(
      'Нужно открыть Vozduxan 3.6 ещё участникам — ' + waiting.map((m) => m.display_name).join(', '),
    );
  const keys = await verifiedRecipientKeys(members, user, key, trusted);
  const { transfer, file, silent, deliver, id = crypto.randomUUID(), ...body } = draft;
  const content: SecureContent = {
    ...body,
    version: 1,
    id,
    chatId: chat,
    senderId: user,
    recipients: members.map((m) => m.user_id).sort(),
  };
  const profile = useAuthStore.getState().profile;
  const plus = canUseCustomEmoji(profile);
  if (plus && !body.edit && !body.reaction && !body.vote && !body.comment)
    content.effect = profile?.plus_style?.effect;
  let path = null;
  if (file) {
    if (file.size > (plus ? 45 * 1048576 : MAX_ATTACHMENT_BYTES))
      throw Error('Файл превышает лимит вложений.');
    const { encrypted, metadata } = await encryptSecureFile(file, keys, key);
    content.attachment = metadata;
    content.mime = file.type;
    path = buildMediaPath(chat, user, id + '.pgp');
    assertAccount(user);
    if (transfer) await uploadCipher(user, path, new Blob([encrypted]), transfer.signal, transfer.progress);
    else {
      const { error } = await supabase.storage
        .from(CHAT_MEDIA_BUCKET)
        .upload(path, encrypted, { contentType: 'application/octet-stream', upsert: false });
      if (error) throw Error('Не удалось загрузить зашифрованный файл.');
    }
  }
  const ciphertext = await encryptSecureContent(content, keys, key);
  assertAccount(user);
  const target = content.comment || content.vote?.target || content.reaction?.target || content.edit;
  if (target) {
    const result = await supabase.rpc(content.comment ? 'add_channel_comment' : 'add_encrypted_activity', {
      p_chat_id: chat,
      p_target: target,
      p_id: id,
      p_ciphertext: ciphertext,
      p_recipients: content.recipients,
      p_fingerprint: key.getFingerprint(),
    });
    if (result.error || result.data !== id) throw Error('Не удалось обновить сообщение.');
    return;
  }
  transfer?.signal.throwIfAborted();
  return dispatch(user, {
    p_chat_id: chat,
    p_message_id: id,
    p_ciphertext: ciphertext,
    p_recipients: content.recipients,
    p_fingerprint: key.getFingerprint(),
    p_media_path: path,
    p_silent: Boolean(silent || body.reaction || body.edit),
    p_deliver_at: deliver ?? null,
  });
}

export type Decoded = { body: SecureContent; source?: string; release?: () => void };
const imageType = (mime?: string) => /^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(mime || '');
export async function decode(
  row: SecureRow,
  key: PrivateKey,
  trusted: Record<string, string>,
  user: string,
): Promise<Decoded> {
  const fp = trusted[row.sender_id];
  const body = await openContent(row, key, fp, user);
  if (body.gif && !validGif(body.gif)) throw Error('Некорректная GIF');
  if (!body.attachment) return { body };
  const path = buildMediaPath(row.chat_id, row.sender_id, row.id + '.pgp');
  if (row.media_url !== path) throw Error('Неверный адрес файла');
  const source = 'encrypted:' + crypto.randomUUID();
  const release = registerMedia(source, async () => {
    assertAccount(user);
    const { data, error } = await supabase.storage.from(CHAT_MEDIA_BUCKET).download(path);
    if (error || !data || data.size > 46 * 1024 * 1024) throw Error('Файл недоступен');
    const blob = await decryptSecureFile(new Uint8Array(await data.arrayBuffer()), row, body, key, fp);
    assertAccount(user);
    return imageType(body.mime) ? blob.slice(0, blob.size, body.mime) : blob;
  });
  return { body, source, release };
}

export type Activity = {
  id: string;
  sender_id: string;
  created_at: string;
  body: SecureContent;
  name: string;
};
export function materialize(
  raw: Message[],
  cache: Map<string, Decoded>,
  user: string,
  events: Activity[] = [],
) {
  const votes = new Map<string, Map<string, number>>();
  const byId = new Map<string, Message>();
  const reactions = new Map<string, Map<string, Set<string>>>();
  for (const m of raw) {
    const item = cache.get(m.id);
    if (!item) {
      byId.set(m.id, m);
      continue;
    }
    const c = item.body;
    if (c.edit || c.reaction || c.vote || c.comment) continue;
    byId.set(m.id, {
      ...m,
      decrypted: true,
      effect: canUseCustomEmoji(m.sender) ? c.effect : undefined,
      is_poll: !!c.options,
      poll: c.options ? { options: c.options, counts: c.options.map(() => 0), mine: null } : undefined,
      topic: c.topic,
      album_id: c.album ?? m.album_id,
      content: c.text,
      media_url: item.source,
      media_type: c.gif || imageType(c.mime) ? 'image' : item.source ? 'file' : null,
      media_name: c.attachment?.name,
      media_size: c.attachment?.size,
      gif: c.gif,
      reply_to_id: c.reply,
      reply_quote: c.quote,
      forwarded_from_name: c.forwarded,
    });
  }
  for (const m of [...raw, ...events]) {
    const c = 'body' in m ? m.body : cache.get(m.id)?.body;
    if (!c) continue;
    if (c.reply) {
      const current = byId.get(m.id),
        target = byId.get(c.reply);
      if (current && target)
        current.reply_to = {
          id: target.id,
          content: target.content,
          media_type: target.media_type,
          sender: target.sender,
        };
    }
    if (c.comment && 'body' in m) {
      const parent = byId.get(c.comment);
      if (parent)
        byId.set(c.comment, {
          ...parent,
          comments: [
            ...(parent.comments || []),
            {
              id: m.id,
              user_id: m.sender_id,
              content: c.text,
              created_at: m.created_at,
              author: { display_name: m.name },
            },
          ],
        });
    }
    if (c.vote) {
      const { target, choice } = c.vote;
      const poll = byId.get(target)?.poll;
      if (poll && choice >= 1 && choice <= poll.options.length) {
        const choices = votes.get(target) ?? new Map<string, number>();
        const prev = choices.get(m.sender_id);
        if (prev) poll.counts[prev - 1]--;
        poll.counts[choice - 1]++;
        if (m.sender_id === user) poll.mine = choice;
        choices.set(m.sender_id, choice);
        votes.set(target, choices);
      }
    }
    if (c.edit) {
      const target = byId.get(c.edit);
      if (target?.decrypted && target.sender_id === m.sender_id) {
        target.content = c.text;
        target.edited_at = m.created_at;
      }
    }
    if (c.reaction) {
      const { target, emoji, active } = c.reaction;
      if (!byId.has(target)) continue;
      const group = reactions.get(target) ?? new Map<string, Set<string>>();
      const people = group.get(emoji) ?? new Set<string>();
      if (active) people.add(m.sender_id);
      else people.delete(m.sender_id);
      group.set(emoji, people);
      reactions.set(target, group);
    }
  }
  for (const [id, group] of reactions) {
    const m = byId.get(id)!;
    byId.set(id, {
      ...m,
      reactions: [...group]
        .filter(([, people]) => people.size)
        .map(([emoji, people]) => ({ emoji, count: people.size, reacted_by_me: people.has(user) })),
    });
  }
  return [...byId.values()];
}
