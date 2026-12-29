import { useEffect } from 'react';
import { canUseCustomEmoji } from '@/lib/customEmoji';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';

export function useVozduxPlus() {
  const premium = useAuthStore(state => canUseCustomEmoji(state.profile));
  const userId = useAuthStore(state => state.user?.id);

  useEffect(() => {
    if (!userId || !isSupabaseConfigured()) return;
    let current = true;
    void supabase.from('profiles').select('has_vozdux_plus,role').eq('id', userId).maybeSingle().then(({ data, error }) => {
      if (!current || error || !data) return;
      useAuthStore.setState(state => state.user?.id === userId && state.profile ? { profile: { ...state.profile, ...data } } : state);
    });
    return () => { current = false; };
  }, [userId]);

  return premium;
}
