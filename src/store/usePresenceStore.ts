import { create } from 'zustand';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Profile } from '@/types';

type Presence = Pick<Profile, 'id' | 'is_hidden' | 'last_seen_visibility' | 'last_seen'>;

let timer: ReturnType<typeof setInterval> | undefined;
let generation = 0;
let refreshOnFocus: (() => void) | undefined;

interface PresenceState {
  users: Record<string, Presence>;
  initPresence: (userId: string) => void;
  cleanupPresence: () => void;
  isUserOnline: (user?: Profile | null, viewerProfile?: Profile | null) => boolean;
  getLastSeen: (user?: Profile | null) => string | null;
}

export const usePresenceStore = create<PresenceState>((set, get) => ({
  users: {},
  initPresence: (userId) => {
    if (!isSupabaseConfigured() || !userId) return;
    get().cleanupPresence();
    const session = generation;
    let fetching = false;
    const refresh = async () => {
      if (session !== generation || fetching || document.visibilityState !== 'visible') return;
      fetching = true;
      try {
        await supabase.rpc('touch_presence');
        const { data, error } = await supabase.from('profiles').select('id,is_hidden,last_seen_visibility,last_seen');
        if (session === generation && !error && data) {
          set({ users: Object.fromEntries(data.map(p => [p.id, p])) });
        }
      } finally {
        fetching = false;
      }
    };
    refreshOnFocus = () => { void refresh(); };
    document.addEventListener('visibilitychange', refreshOnFocus);
    void refresh();
    timer = setInterval(refresh, 30_000);
  },
  cleanupPresence: () => {
    generation++;
    clearInterval(timer);
    if (refreshOnFocus) document.removeEventListener('visibilitychange', refreshOnFocus);
    refreshOnFocus = undefined;
    set({ users: {} });
  },
  getLastSeen: user => {
    if (!user) return null;
    const current = get().users[user.id];
    if (!current || current.is_hidden || current.last_seen_visibility === 'nobody') return null;
    return current.last_seen;
  },
  isUserOnline: (user, viewerProfile) => {
    if (!user) return false;
    if (viewerProfile?.id === user.id) return true;
    const lastSeen = get().getLastSeen(user);
    if (!lastSeen) return false;
    const age = Date.now() - Date.parse(lastSeen);
    return age >= 0 && age < 90_000;
  },
}));
