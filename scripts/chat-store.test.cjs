const fs = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');

const source = ts.transpileModule(fs.readFileSync('src/store/useChatStore.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
const row = (chatId, id, content = id, sender = 'friend') => ({
  id, chat_id: chatId, sender_id: sender, content, is_system: false, is_read: false,
  created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(),
});
const chat = id => ({ id, type: 'direct', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });

function harness() {
  let user = { id: 'me' };
  let online = true;
  let visible = true;
  let focused = true;
  const calls = [];
  const handlers = {};
  const listeners = [];
  const storage = new Map();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; } } });
  globalThis.window = { innerWidth: 400, addEventListener() {}, removeEventListener() {} };
  globalThis.document = {
    get visibilityState() { return visible ? 'visible' : 'hidden'; },
    hasFocus: () => focused, addEventListener() {}, removeEventListener() {},
  };
  globalThis.sessionStorage = {
    getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const ok = { data: [], error: null };
  function request(table) {
    const query = { table, action: 'select', filters: {}, columns: '', value: null };
    let promise;
    const execute = () => {
      if (!promise) {
        calls.push({ ...query, filters: { ...query.filters } });
        promise = Promise.resolve(handlers[table]?.(query) ?? ok);
      }
      return promise;
    };
    return {
      select(columns) { query.columns = columns; return this; },
      eq(k, v) { query.filters[k] = v; return this; },
      neq(k, v) { query.filters['not_' + k] = v; return this; },
      gt() { return this; },
      or(value) { query.cursor = value; return this; },
      order() { return this; },
      limit() { return this; },
      range(from, to) { query.range = [from, to]; return this; },
      upsert(value) { query.action = 'upsert'; query.value = value; return this; },
      insert(value) { query.action = 'insert'; query.value = value; return this; },
      update(value) { query.action = 'update'; query.value = value; return this; },
      delete() { query.action = 'delete'; return this; },
      in(k, v) { query.filters[k] = v; return this; },
      single: execute, maybeSingle: execute, then(resolve, reject) { return execute().then(resolve, reject); },
    };
  }
  const supabase = {
    from: request,
    rpc(name, args) {
      calls.push({ rpc: name, args });
      return Promise.resolve(handlers[name]?.(args) ?? ok);
    },
    channel(name) {
      const channel = {
        name, on(_type, filter, callback) { listeners.push({ channel, filter, callback }); return this; },
        subscribe() { return this; },
      };
      return channel;
    },
    removeChannel: async () => 'ok',
  };
  const imports = {
    zustand: require('zustand'),
    '@/lib/messagePreview': { messagePreview: text => text || '' },
    '@/lib/supabase': { supabase, isSupabaseConfigured: () => true },
    './useAuthStore': { useAuthStore: { getState: () => ({ user, profile: null }) } },
    './useSettingsStore': { useSettingsStore: { getState: () => ({ soundEnabled: false }) } },
    '@/lib/soundUtils': { soundEffects: { playIncoming() {} } },
  };
  const exports = {};
  new Function('exports', 'require', source)(exports, name => imports[name]);
  const store = exports.useChatStore;
  store.setState({ accountId: 'me', chats: [chat('A'), chat('B')] });
  return {
    store, handlers, calls, listeners, storage,
    setUser: value => { user = value; },
    setOnline: value => { online = value; },
    setVisible: value => { visible = value; },
    setFocused: value => { focused = value; },
  };
}

test('a delayed history response stays in its own chat', async () => {
  const { store, handlers } = harness();
  const a = deferred(), b = deferred();
  handlers.messages = q => q.filters.chat_id === 'A' ? a.promise : b.promise;
  store.getState().setActiveChatId('A');
  store.getState().setActiveChatId('B');
  b.resolve({ data: [row('B', 'b')], error: null });
  await flush();
  a.resolve({ data: [row('A', 'a')], error: null });
  await flush();
  assert.equal(store.getState().activeChatId, 'B');
  assert.deepEqual(store.getState().messages.map(m => m.id), ['b']);
  assert.deepEqual(store.getState().history.A.map(m => m.id), ['a']);
  store.getState().stopSession();
});

test('chat previews for 60 dialogs load in four requests without per-chat lookups', async () => {
  const { store, handlers, calls } = harness();
  const chats = Array.from({ length: 60 }, (_, index) => chat('chat-' + index));
  handlers.chat_members = () => ({ data: chats.map(item => ({ chat_id: item.id, role: 'member', chats: item })), error: null });
  handlers.get_chat_list_details = ({ p_chat_ids }) => ({ data: p_chat_ids.map(id => ({ chat_id: id, last_message: row(id, 'last-' + id), other_user: { id: 'friend', display_name: 'Friend' } })), error: null });
  await store.getState().fetchChats();
  assert.equal(store.getState().chats.length, 60);
  assert.ok(store.getState().chats.every(item => item.last_message && item.other_user));
  assert.equal(calls.filter(call => call.table === 'messages').length, 0);
  assert.equal(calls.length, 4);
  store.getState().stopSession();
});

test('late responses from a logged-out account cannot populate another session', async () => {
  const { store, handlers, setUser } = harness();
  const pending = deferred();
  handlers.messages = () => pending.promise;
  store.getState().setActiveChatId('A');
  setUser({ id: 'other' });
  store.getState().stopSession();
  store.setState({ accountId: 'other', activeChatId: 'A' });
  pending.resolve({ data: [row('A', 'private')], error: null });
  await flush();
  assert.deepEqual(store.getState().messages, []);
  assert.deepEqual(store.getState().history, {});
  store.getState().stopSession();
});

test('failed sends remain retryable and retries reuse the same UUID', async () => {
  const { store, handlers, calls } = harness();
  const fail = { data: null, error: { message: 'permission denied' } };
  handlers.messages = q => q.action === 'insert' ? fail : { data: null, error: null };
  store.setState({ activeChatId: 'A' });
  assert.equal(store.getState().sendMessage('A', 'hello'), true);
  await flush();
  const queued = store.getState().messages[0];
  assert.equal(queued.delivery_status, 'failed');
  assert.equal(store.getState().chats[0].last_message, undefined);
  store.setState({ activeChatId: 'B', messages: [] });
  handlers.messages = q => q.action === 'insert' ? {
    data: { ...row('A', q.value.id, 'hello', 'me'), ...q.value }, error: null,
  } : { data: null, error: null };
  await store.getState().retryMessage(queued.id);
  assert.deepEqual(store.getState().messages, []);
  assert.equal(store.getState().history.A[0].id, queued.id);
  assert.equal(store.getState().outbox.length, 0);
  assert.deepEqual(calls.filter(c => c.action === 'insert').map(c => c.value.id), [queued.id, queued.id]);
  store.getState().stopSession();
});

test('duplicate response after a committed insert reconciles with the saved message', async () => {
  const { store, handlers, setOnline } = harness();
  store.setState({ activeChatId: 'A' });
  setOnline(false);
  store.getState().sendMessage('A', 'offline');
  const pending = store.getState().outbox[0];
  assert.equal(pending.delivery_status, 'queued');
  setOnline(true);
  handlers.messages = q => q.action === 'insert'
    ? { data: null, error: { message: 'duplicate key' } }
    : { data: { ...row('A', pending.id, 'offline', 'me') }, error: null };
  await store.getState().retryMessage(pending.id);
  assert.equal(store.getState().messages.length, 1);
  assert.equal(store.getState().messages[0].delivery_status, undefined);
  assert.equal(store.getState().outbox.length, 0);
  store.getState().stopSession();
});

test('failed edit, delete and read do not report success or change confirmed state', async () => {
  const { store, handlers, setVisible, setFocused, calls } = harness();
  const original = row('A', 'm', 'original', 'me');
  store.setState({ activeChatId: 'A', messages: [original], history: { A: [original] }, chats: [{ ...chat('A'), unread_count: 3 }] });
  handlers.messages = () => ({ error: { message: 'denied' }, data: null });
  handlers.mark_chat_read = () => ({ error: { message: 'denied' } });
  assert.equal(await store.getState().editMessage('m', 'modified'), false);
  assert.equal(await store.getState().deleteMessage('m'), false);
  assert.equal(store.getState().messages[0].content, 'original');
  setVisible(false);
  assert.equal(await store.getState().markChatRead('A'), false);
  setVisible(true);
  setFocused(false);
  assert.equal(await store.getState().markChatRead('A'), false);
  assert.equal(calls.filter(c => c.rpc === 'mark_chat_read').length, 0);
  setFocused(true);
  assert.equal(await store.getState().markChatRead('A'), false);
  assert.equal(store.getState().chats[0].unread_count, 3);
  store.getState().stopSession();
});

test('realtime updates an inactive chat without adding its messages to the open chat', async () => {
  const { store, listeners } = harness();
  const original = row('A', 'a');
  store.setState({ activeChatId: 'A', messages: [original], history: { A: [original] } });
  store.getState().subscribeToRealtime();
  const handler = listeners.find(x => x.filter.table === 'messages' && x.filter.event === 'INSERT' && x.filter.filter === 'chat_id=eq.B');
  assert.ok(handler);
  const incoming = row('B', 'b');
  incoming.created_at = new Date(Date.now() + 500).toISOString();
  handler.callback({ new: incoming });
  handler.callback({ new: incoming });
  assert.deepEqual(store.getState().messages.map(m => m.id), ['a']);
  assert.deepEqual(store.getState().history.B.map(m => m.id), ['b']);
  assert.equal(store.getState().chats[0].id, 'B');
  store.getState().stopSession();
});

test('read access is bounded to the message shown to the user', async () => {
  const { store, handlers, calls } = harness();
  store.setState({ activeChatId: 'A' });
  handlers.mark_chat_read_through = () => ({ error: null, data: true });
  assert.equal(await store.getState().markChatRead('A', 'visible-id'), true);
  assert.deepEqual(calls.find(c => c.rpc === 'mark_chat_read_through').args, {
    p_chat_id: 'A', p_message_id: 'visible-id',
  });
  assert.equal(calls.some(c => c.rpc === 'mark_chat_read'), false);
  store.getState().stopSession();
});

test('legacy offline outbox is restored on reload and cleared when switching accounts', async () => {
  const { store, storage, setUser, setOnline } = harness();
  setOnline(false);
  store.setState({ activeChatId: 'A' });
  store.getState().sendMessage('A', 'queued');
  const id = store.getState().outbox[0].id;
  store.getState().stopSession();
  assert.ok(storage.has('vozduxan_outbox_me'));
  store.getState().startSession('me', false);
  assert.equal(store.getState().outbox[0].id, id);
  assert.equal(store.getState().outbox[0].delivery_status, 'queued');
  setUser({ id: 'other' });
  store.getState().stopSession();
  assert.equal(store.getState().outbox.length, 0);
  assert.equal(storage.has('vozduxan_outbox_me'), false);
});

test('history opens with the latest page and loads older messages using a stable cursor', async () => {
  const { store, handlers, calls } = harness();
  const records = Array.from({ length: 145 }, (_, i) => ({
    ...row('A', String(i)), created_at: new Date(Date.now() - i * 1000).toISOString(),
  }));
  handlers.messages = q => {
    const cursor = q.cursor?.match(/id\.lt\.([^),]+)/)?.[1];
    const offset = cursor === undefined ? 0 : Number(cursor) + 1;
    return { data: records.slice(offset, offset + 60), error: null };
  };
  store.setState({ activeChatId: 'A' });
  await store.getState().fetchMessages('A');
  assert.equal(store.getState().messages.length, 60);
  assert.equal(store.getState().hasOlder.A, true);
  assert.equal(calls.filter(c => c.table === 'messages').length, 1);
  await store.getState().fetchMessages('A', true);
  assert.equal(store.getState().messages.length, 120);
  await store.getState().fetchMessages('A', true);
  assert.equal(store.getState().messages.length, 145);
  assert.equal(store.getState().messages.at(-1).id, '0');
  assert.equal(store.getState().hasOlder.A, false);
  store.getState().stopSession();
});

test('opening an old search result loads the required history pages', async () => {
  const { store, handlers } = harness();
  const records = Array.from({ length: 130 }, (_, i) => ({
    ...row('A', String(i)), created_at: new Date(Date.now() - i * 1000).toISOString(),
  }));
  handlers.messages = q => {
    const cursor = q.cursor?.match(/id\.lt\.([^),]+)/)?.[1];
    const offset = cursor === undefined ? 0 : Number(cursor) + 1;
    return { data: records.slice(offset, offset + 60), error: null };
  };
  store.getState().openMessage('A','128');
  await flush();
  assert.ok(store.getState().messages.find(m => m.id === '128'));
  assert.equal(store.getState().messageTarget.messageId, '128');
  store.getState().stopSession();
});

test('pin updates retain the other server-confirmed pins', async () => {
  const { store, handlers } = harness();
  handlers.set_chat_message_pin = args => ({
    data: {success: true, pinned_message_id: 'other', pinned_message_ids: ['other']}, error: null,
  });
  store.setState({activeChatId: 'A', chats: [{...chat('A'), pinned_message_ids: ['first','other']}]});
  assert.equal(await store.getState().setPinnedMessage('A','first',false), true);
  assert.deepEqual(store.getState().chats[0].pinned_message_ids, ['other']);
  store.getState().stopSession();
});

test('chat list, replies, sends and edits use unambiguous PostgREST relationships', async () => {
  const { store, handlers, calls } = harness();
  const friend = { id: 'friend', display_name: 'Friend' };
  const original = { ...row('A', 'original'), sender: friend };
  const sender = 'sender:profiles!messages_sender_id_fkey(*)';
  const reply = 'reply_to:reply_to_id(id, content, media_type, ' + sender + ')';
  handlers.chat_members = q => {
    if (q.columns.includes('chat_members_chat_id_fkey')) {
      return { data: [{ chats: chat('A') }], error: null };
    }
    if (q.columns.includes('chat_members_user_id_fkey')) {
      return { data: { profiles: friend }, error: null };
    }
    return { data: [], error: null };
  };
  handlers.messages = q => {
    if (!q.columns.includes(sender)) {
      return { data: null, error: { code: 'PGRST201', message: 'Ambiguous relationship' } };
    }
    if (q.columns.includes('reply_to:') && !q.columns.includes(reply)) {
      return { data: null, error: { code: 'PGRST200', message: 'Unknown reply relationship' } };
    }
    if (q.action === 'insert') return { data: { ...row('A', q.value.id, q.value.content, 'me'), ...q.value }, error: null };
    if (q.action === 'update') return { data: { ...row('A', q.filters.id, q.value.content, 'me'), reply_to_id: original.id }, error: null };
    return { data: [original], error: null };
  };
  store.setState({ error: 'Не удалось обновить чаты. Ambiguous relationship' });
  await store.getState().fetchChats();
  assert.equal(store.getState().error, null);
  assert.equal(store.getState().chats[0].other_user.id, 'friend');
  assert.equal(store.getState().chats[0].last_message.id, original.id);

  store.setState({ activeChatId: 'A' });
  await store.getState().fetchMessages('A');
  assert.equal(store.getState().messages[0].id, original.id);
  assert.equal(store.getState().sendMessage('A', 'Hello'), true);
  await flush();
  assert.equal(store.getState().sendMessage('A', 'Reply', undefined, undefined, original.id), true);
  await flush();
  const sentReply = store.getState().messages.find(message => message.reply_to_id === original.id);
  assert.ok(sentReply);
  assert.equal(await store.getState().editMessage(sentReply.id, 'Edited reply'), true);
  assert.equal(store.getState().outbox.length, 0);
  assert.ok(calls.some(q => q.action === 'insert' && q.columns.includes(reply)));
  assert.ok(calls.some(q => q.action === 'update' && q.columns.includes(reply)));
  store.getState().stopSession();
});

test('fallback for databases without replies still uses the explicit sender relationship', async () => {
  const { store, handlers, calls } = harness();
  handlers.messages = q => q.columns.includes('reply_to:')
    ? { data: null, error: { code: 'PGRST200' } }
    : { data: [row('A', 'message')], error: null };
  store.setState({ activeChatId: 'A' });
  await store.getState().fetchMessages('A');
  assert.equal(store.getState().messages[0].id, 'message');
  assert.equal(calls.filter(q => q.table === 'messages').at(-1).columns, '*, sender:profiles!messages_sender_id_fkey(*)');
  store.getState().stopSession();
});

test('chat preferences are scoped to the current account and survive list refreshes', async () => {
  const { store, handlers, calls } = harness();
  const preference = { chat_id: 'A', pinned_at: '2026-12-27T00:00:00Z', archived_at: null, muted: true };
  handlers.chat_preferences = q => ({ data: q.action === 'upsert' ? preference : [preference], error: null });
  handlers.chat_members = q => ({ data: q.columns.includes('chat_members_chat_id_fkey') ? [{ chats: chat('A'), role: 'member' }] : null, error: null });
  assert.equal(await store.getState().setChatPreference('A', { muted: true }), true);
  assert.equal(calls.find(q => q.table === 'chat_preferences').value.user_id, 'me');
  await store.getState().fetchChats();
  assert.deepEqual(store.getState().chatPreferences.A, preference);
  store.getState().stopSession();
  assert.deepEqual(store.getState().chatPreferences, {});
});

test('document metadata is retained in the outbox and sent with the original name', async () => {
  const { store, calls, handlers } = harness();
  handlers.messages = q => ({ data: { ...row('A', q.value?.id, q.value?.content, 'me'), ...q.value }, error: null });
  assert.equal(store.getState().sendMessage('A', '', 'A/me/file.pdf', 'file', null, { name: 'Документ.pdf', size: 1234 }), true);
  await flush();
  const inserted = calls.find(q => q.table === 'messages' && q.action === 'insert');
  assert.equal(inserted.value.media_name, 'Документ.pdf');
  assert.equal(inserted.value.media_size, 1234);
  assert.equal(store.getState().outbox.length, 0);
  store.getState().stopSession();
});

test('GIF messages without text or private attachments preserve their provider metadata offline and on send', async () => {
  const { store, calls, handlers, setOnline } = harness();
  const gif = { provider: 'commons', url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Example.gif', title: 'Example', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Example.gif', attribution: 'Author · CC BY-SA 4.0' };
  setOnline(false);
  assert.equal(store.getState().sendMessage('A', '', undefined, 'image', null, undefined, gif), true);
  const queued = store.getState().outbox[0];
  assert.deepEqual(queued.gif, gif);
  assert.equal(queued.media_url, null);
  assert.equal(queued.delivery_status, 'queued');
  setOnline(true);
  handlers.messages = q => ({ data: { ...row('A', q.value?.id, q.value?.content, 'me'), ...q.value }, error: null });
  await store.getState().retryMessage(queued.id);
  const inserted = calls.find(q => q.table === 'messages' && q.action === 'insert');
  assert.deepEqual(inserted.value.gif, gif);
  assert.equal(inserted.value.id, queued.id);
  assert.equal(inserted.value.media_url, null);
  assert.equal(store.getState().outbox.length, 0);
  store.getState().stopSession();
});

test('channel members can read but only owners and admins queue posts', async () => {
  const { store, handlers, calls } = harness();
  store.setState({ chats: [{ ...chat('A'), type: 'channel', my_role: 'member' }] });
  assert.equal(store.getState().sendMessage('A', 'blocked'), false);
  assert.equal(store.getState().outbox.length, 0);
  store.setState({ chats: [{ ...chat('A'), type: 'channel', my_role: 'admin' }] });
  handlers.messages = q => ({ data: { ...row('A', q.value?.id, q.value?.content, 'me'), ...q.value }, error: null });
  assert.equal(store.getState().sendMessage('A', 'allowed'), true);
  await flush();
  assert.equal(calls.filter(q => q.action === 'insert').length, 1);
  store.getState().stopSession();
});

test('channel creation sends one atomic RPC with chosen members and request id', async () => {
  const { store, handlers, calls } = harness();
  handlers.create_group_or_channel = args => ({ data: args.p_chat_id, error: null });
  assert.equal(await store.getState().createGroupChat(' News ', ['friend'], 'channel', 'new-id'), 'new-id');
  const created = store.getState().chats.find(c => c.id === 'new-id');
  assert.equal(created.type, 'channel');
  assert.equal(created.my_role, 'owner');
  assert.deepEqual(calls.find(q => q.rpc === 'create_group_or_channel').args,
    { p_chat_id: 'new-id', p_title: 'News', p_kind: 'channel', p_member_ids: ['friend'] });
  assert.equal(calls.filter(q => q.table === 'chat_members' && q.action === 'insert').length, 0);
  store.getState().stopSession();
});

test('a search result opens the correct archived chat and keeps its message destination', async () => {
  const { store, handlers } = harness();
  handlers.messages = q => ({ data: [row(q.filters.chat_id, 'target')], error: null });
  store.setState({ chatPreferences: { B: { chat_id: 'B', archived_at: '2026-12-27T00:00:00Z' } } });
  store.getState().openMessage('B', 'target');
  await flush();
  assert.equal(store.getState().activeChatId, 'B');
  assert.equal(store.getState().activeFilter, 'archived');
  assert.deepEqual(store.getState().messageTarget, { chatId: 'B', messageId: 'target' });
  assert.equal(store.getState().messages[0].id, 'target');
  store.getState().setActiveChatId('A');
  assert.equal(store.getState().messageTarget, null);
  store.getState().stopSession();
});

test('a remote draft conflict preserves local text until the user selects a version', async () => {
  const { store, handlers, calls } = harness();
  const remote = { chat_id: 'A', content: 'older', revision: 1, updated_at: new Date().toISOString() };
  handlers.chat_drafts = () => ({ data: [remote], error: null });
  await store.getState().loadDrafts();
  assert.equal(store.getState().drafts.A, 'older');
  store.getState().setDraft('A', 'local text');
  handlers.save_chat_draft = () => ({ data: { ...remote, saved: false, content: 'remote text', revision: 2 }, error: null });
  await store.getState().syncDrafts();
  assert.equal(calls.find(q => q.rpc === 'save_chat_draft').args.p_expected_revision, 1);
  assert.equal(store.getState().drafts.A, 'local text');
  assert.equal(store.getState().draftConflicts.A.content, 'remote text');
  store.getState().resolveDraftConflict('A', false);
  assert.equal(store.getState().drafts.A, 'remote text');
  assert.equal(store.getState().draftConflicts.A, undefined);
  store.getState().stopSession();
});

test('typing during a draft upload sends the newer text with the confirmed revision', async () => {
  const { store, handlers, calls } = harness();
  const first = deferred();
  handlers.save_chat_draft = () => first.promise;
  store.getState().setDraft('A', 'first');
  const sending = store.getState().syncDrafts();
  store.getState().setDraft('A', 'second');
  first.resolve({ data: { saved: true, chat_id: 'A', content: 'first', revision: 1, updated_at: new Date().toISOString() }, error: null });
  await sending;
  assert.equal(store.getState().drafts.A, 'second');
  handlers.save_chat_draft = args => ({ data: { saved: true, chat_id: 'A', content: args.p_content, revision: 2, updated_at: new Date().toISOString() }, error: null });
  await store.getState().syncDrafts();
  assert.deepEqual(calls.filter(q => q.rpc === 'save_chat_draft').map(q => [q.args.p_content, q.args.p_expected_revision]), [['first', 0], ['second', 1]]);
  assert.equal(store.getState().drafts.A, 'second');
  store.getState().stopSession();
});

test('an offline draft is restored in the same account and removed on account change', async () => {
  const { store, handlers, storage, setOnline, setUser } = harness();
  setOnline(false);
  store.getState().setDraft('A', 'offline draft');
  assert.ok(storage.has('vozduxan_drafts_me'));
  store.getState().stopSession();
  handlers.chat_members = q => ({ data: q.columns.includes('chat_members_chat_id_fkey') ? [{ chats: chat('A'), role: 'member' }] : null, error: null });
  store.getState().startSession('me', false);
  await flush();
  assert.equal(store.getState().drafts.A, 'offline draft');
  setUser({ id: 'other' });
  store.getState().stopSession();
  assert.deepEqual(store.getState().drafts, {});
  assert.equal(storage.has('vozduxan_drafts_me'), false);
});

test('opening a manually marked chat clears only its personal unread marker', async () => {
  const { store, handlers, calls } = harness();
  store.setState({ chatPreferences: { A: { chat_id: 'A', marked_unread: true } } });
  handlers.chat_preferences = q => ({ data: { chat_id: 'A', marked_unread: q.value.marked_unread }, error: null });
  store.getState().setActiveChatId('A');
  await flush();
  assert.equal(store.getState().chatPreferences.A.marked_unread, false);
  assert.equal(calls.find(q => q.action === 'upsert').value.user_id, 'me');
  assert.equal(calls.some(q => q.rpc === 'mark_chat_read_through'), false);
  store.getState().stopSession();
});

test('3.6 cannot upload plain drafts, edits, reactions or legacy sends', async () => {
  const { store, calls } = harness();
  store.getState().startSession('me', true);
  store.getState().setDraft('A', 'private draft');
  await store.getState().syncDrafts();
  assert.equal(store.getState().drafts.A,'private draft');
  assert.equal(store.getState().sendMessage('A','plain'),false);
  assert.equal(await store.getState().editMessage('m','plain'),false);
  await store.getState().toggleReaction('m','👍');
  assert.equal(calls.length,0);
});
