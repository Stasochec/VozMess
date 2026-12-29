import { create } from 'zustand';
import { User, Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured, recoveryRedirect } from '@/lib/supabase';
import { Profile } from '@/types';

let initialization: Promise<void> | null = null;
let recoveryUserId: string | null = null;

interface AuthState {
  user: User | null;
  profile: Profile | null;
  session: Session | null;
  isInitialLoading: boolean;
  isSubmitting: boolean;
  error: string | null;
  recovery: 'none' | 'ready' | 'invalid' | 'complete';
  resetPassword: (email: string) => Promise<{ error?: string }>;
  updatePassword: (password: string) => Promise<{ error?: string }>;
  closeRecovery: () => Promise<void>;

  init: () => Promise<void>;
  signIn: (identifier: string, pass: string) => Promise<{ success?: boolean; error?: string }>;
  signUp: (email: string, pass: string, username: string, displayName: string, inviteCode?: string) => Promise<{ success?: boolean; error?: string }>;
  signOut: () => Promise<void>;
  updateProfile: (data: Partial<Profile>) => Promise<{ error?: string }>;
  clearError: () => void;
}

// Never persist the login password or put it into reactive state.
let pendingLogin: { user:string; password:string; until:number } | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
function stageLogin(user:string,password:string){
  clearTimeout(expiry);
  pendingLogin={user,password,until:Date.now()+300000};
  expiry=setTimeout(()=>{pendingLogin=undefined},300000);
}
export function takeLoginPassword(user:string){
  const pending=pendingLogin;
  pendingLogin=undefined;
  clearTimeout(expiry);
  return pending?.user===user && pending.until>Date.now()?pending.password:undefined;
}
export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  profile: null,
  session: null,
  isInitialLoading: true,
  isSubmitting: false,
  error: null,
  recovery: recoveryRedirect.requested ? 'invalid' : 'none',

  init: () => {
    if (initialization) return initialization;
    initialization = (async () => {
      set({ isInitialLoading: true, error: null });
      if (!isSupabaseConfigured()) {
        set({ isInitialLoading: false });
        return;
      }

      let profileRequest = 0;
      const syncSession = (session: Session | null) => {
        const user = session?.user || null;
        const sameUser = get().user?.id === user?.id;
        set({ user, session, profile: sameUser && user ? get().profile : null });
        const request = ++profileRequest;
        if (!user) {pendingLogin=undefined;clearTimeout(expiry);return;}
        // Supabase auth callbacks must return before making another authenticated request.
        setTimeout(async () => {
          const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
          if (!error && data && request === profileRequest && get().user?.id === user.id) set({ profile: data });
        }, 0);
      };

      try {
        supabase.auth.onAuthStateChange((event, nextSession) => {
          if (event === 'PASSWORD_RECOVERY' && nextSession) {
            recoveryUserId = nextSession.user.id;
            set({ recovery: 'ready' });
          }
          if (get().recovery === 'ready' && nextSession?.user.id !== recoveryUserId) {
            recoveryUserId = null;
            set({ recovery: 'invalid' });
          }
          if (event === 'SIGNED_OUT' && get().recovery === 'ready') set({ recovery: 'invalid' });
          syncSession(nextSession);
        });
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) console.warn('Session check warning:', error.message);
        syncSession(session);
        if (!error && recoveryRedirect.accessToken && session?.access_token === recoveryRedirect.accessToken) {
          recoveryUserId = session.user.id;
          set({ recovery: 'ready' });
        }
        recoveryRedirect.accessToken = null;
        if (recoveryRedirect.requested) {
          // Remove consumed/expired links without retaining credentials in navigation history.
          window.history.replaceState(null, '', window.location.pathname + window.location.search + '#/');
        }
      } catch (error) {
        console.error('Auth initialization error:', error);
      } finally {
        set({ isInitialLoading: false });
      }
    })();
    return initialization;
  },

  resetPassword: async email => {
    set({ isSubmitting: true, error: null });
    try {
      const redirectTo = new URL('./', window.location.href).href;
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      return error ? { error: 'Не удалось отправить письмо. Попробуйте чуть позже.' } : {};
    } catch {
      return { error: 'Нет подключения. Повторите попытку.' };
    } finally {
      set({ isSubmitting: false });
    }
  },

  updatePassword: async password => {
    if (get().recovery !== 'ready' || !get().session || get().session?.user.id !== recoveryUserId) return { error: 'Ссылка восстановления недействительна.' };
    set({ isSubmitting: true });
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) return { error: error.message };
      recoveryUserId = null;
      set({ recovery: 'complete' });
      await supabase.auth.signOut({ scope: 'local' });
      return {};
    } catch {
      return { error: 'Не удалось изменить пароль. Повторите попытку.' };
    } finally {
      set({ isSubmitting: false });
    }
  },

  closeRecovery: async () => {
    if (get().recovery === 'ready') await get().signOut();
    recoveryUserId = null;
    set({ recovery: 'none', error: null });
  },

  signIn: async (identifier, password) => {
    set({ isSubmitting: true, error: null });

    if (!isSupabaseConfigured()) {
      set({ isSubmitting: false });
      return { error: 'Конфигурация Supabase отсутствует.' };
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: identifier.trim(),
        password,
      });

      if (error) {
        set({ isSubmitting: false, error: error.message });
        return { error: error.message };
      }

      if (data.user) {
        if(data.session)stageLogin(data.user.id,password);
        const { data: profileData } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', data.user.id)
          .maybeSingle();

        set({
          user: data.user,
          session: data.session,
          profile: profileData,
          isSubmitting: false,
          error: null,
        });
        return { success: true };
      }

      set({ isSubmitting: false });
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Непредвиденная ошибка входа';
      set({ isSubmitting: false, error: msg });
      return { error: msg };
    }
  },

  signUp: async (email, password, username, displayName, inviteCode) => {
    set({ isSubmitting: true, error: null });

    if (!isSupabaseConfigured()) {
      set({ isSubmitting: false });
      return { error: 'Конфигурация Supabase отсутствует.' };
    }

    const cleanUsername = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (cleanUsername.length < 3) {
      set({ isSubmitting: false, error: 'Никнейм должен содержать минимум 3 символа' });
      return { error: 'Никнейм должен содержать минимум 3 символа' };
    }

    try {
      // 1. Check availability via RPC
      const { data: isAvailable } = await supabase.rpc('check_username_available', {
        check_username: cleanUsername,
      });

      if (isAvailable === false) {
        set({ isSubmitting: false, error: `Никнейм @${cleanUsername} уже занят другим пользователем` });
        return { error: `Никнейм @${cleanUsername} уже занят другим пользователем` };
      }

      let targetUserId: string | null = null;
      let activeSession: Session | null = null;

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            username: cleanUsername,
            display_name: displayName.trim() || cleanUsername,
            ...(inviteCode?.trim() ? { invite_code: inviteCode.trim() } : {}),
          },
        },
      });

      if (error) {
        const message = /database error saving new user|invalid registration invite/i.test(error.message)
          ? 'Не удалось зарегистрироваться. Проверьте код приглашения.'
          : error.message;
        set({ isSubmitting: false, error: message });
        return { error: message };
      }

      targetUserId = data.user?.id || null;
      activeSession = data.session;

      // 3. Если сессия не вернулась сразу, выполняем вход
      if (!activeSession) {
        const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (signInData?.session) {
          activeSession = signInData.session;
          targetUserId = signInData.user?.id || targetUserId;
        } else if (signInErr) {
          set({ isSubmitting: false, error: signInErr.message });
          return { error: signInErr.message };
        }
      }

      // 4. Подтягиваем профиль
      if (targetUserId) {
        if(activeSession)stageLogin(targetUserId,password);
        let loadedProfile: Profile | null = null;
        for (let attempt = 0; attempt < 6; attempt++) {
          const { data: p } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', targetUserId)
            .maybeSingle();

          if (p) {
            loadedProfile = p;
            break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }

        set({
          user: activeSession?.user || (data?.user ?? null),
          session: activeSession,
          profile: loadedProfile,
          isSubmitting: false,
          error: null,
        });

        return { success: true };
      }

      set({ isSubmitting: false });
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Ошибка регистрации';
      set({ isSubmitting: false, error: msg });
      return { error: msg };
    }
  },

  signOut: async () => {
    try {
      await import('@/lib/push').then(module => module.disablePush()).catch(() => {});
      await supabase.auth.signOut({scope:'local'});
    } finally {
      set({ user: null, profile: null, session: null });
    }
  },

  updateProfile: async (data: Partial<Profile>) => {
    const { profile } = get();
    if (!profile) return { error: 'Профиль не найден' };

    try {
      const { data: updated, error } = await supabase
        .from('profiles')
        .update(data)
        .eq('id', profile.id)
        .select()
        .single();

      if (error) return { error: error.message };
      set({ profile: updated });
      return {};
    } catch (err: unknown) {
      return { error: err instanceof Error ? err.message : 'Ошибка сохранения данных' };
    }
  },

  clearError: () => set({ error: null }),
}));
