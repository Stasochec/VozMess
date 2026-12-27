import { create } from 'zustand';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Profile } from '@/types';
import { RealtimeChannel } from '@supabase/supabase-js';

let presenceInterval: ReturnType<typeof setInterval> | undefined;
let presenceCleanup: Promise<unknown> | undefined;
let presenceGeneration = 0;

interface PresenceState {
  onlineUserIds: Set<string>;
  presenceChannel: RealtimeChannel | null;
  initPresence: (userId: string) => void;
  cleanupPresence: () => void;
  isUserOnline: (user?: Profile | null, viewerProfile?: Profile | null) => boolean;
}

export const usePresenceStore = create<PresenceState>((set, get) => ({
  onlineUserIds: new Set<string>(),
  presenceChannel: null,

  initPresence: (userId) => {
    if (!isSupabaseConfigured() || !userId) return;
    get().cleanupPresence();
    const generation = presenceGeneration;

    const connect = async () => {
      await presenceCleanup;
      if (generation !== presenceGeneration) return;
      const channel = supabase.channel('vozduxan_presence_global', {
        config: { presence: { key: userId } },
      });
      const current = () => generation === presenceGeneration;
      const updateLastSeen = () => {
        if (current() && document.visibilityState === 'visible') {
          void supabase.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', userId).then();
        }
      };
      channel.on('presence', { event: 'sync' }, () => {
        if (current()) set({ onlineUserIds: new Set(Object.keys(channel.presenceState())) });
      });
      channel.subscribe(async status => {
        if (!current()) return;
        if (status === 'SUBSCRIBED') {
          await channel.track({ user_id: userId, online_at: new Date().toISOString() });
          updateLastSeen();
        } else {
          set({ onlineUserIds: new Set<string>() });
        }
      });
      set({ presenceChannel: channel });
      presenceInterval = setInterval(updateLastSeen, 3 * 60 * 1000);
    };
    void connect().catch(error => console.warn('Presence initialization error:', error));
  },

  cleanupPresence: () => {
    presenceGeneration++;
    clearInterval(presenceInterval);
    presenceInterval = undefined;
    const channel = get().presenceChannel;
    if (channel) {
      presenceCleanup = supabase.removeChannel(channel).catch(error => console.warn('Presence cleanup failed:', error));
    }
    set({ presenceChannel: null, onlineUserIds: new Set<string>() });
  },

  isUserOnline: (user, viewerProfile) => {
    if (!user) return false;
    if (viewerProfile?.id === user.id) return true;

    if (user.is_hidden) {
      const isViewerGod =
        viewerProfile?.username?.toLowerCase() === 'stasochec' ||
        viewerProfile?.role === 'owner' ||
        viewerProfile?.role === 'moderator';
      if (!isViewerGod) return false;
    }

    if (get().onlineUserIds.has(user.id)) return true;
    // Last seen is a fallback only while live presence is unavailable.
    if (get().presenceChannel?.state === 'joined') return false;
    if (user.last_seen) {
      const diff = Date.now() - new Date(user.last_seen).getTime();
      return diff >= 0 && diff < 3 * 60 * 1000;
    }
    return false;
  },
}));
