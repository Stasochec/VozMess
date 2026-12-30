import { Ticket } from './DeviceCheck';
import { useMobileViewport } from '@/lib/useMobileViewport';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuthStore } from '@/store/useAuthStore';
import { supabase } from '@/lib/supabase';
import { prepareDevice } from '@/lib/loginTransfer';
import { AuthScreen } from './AuthScreen';
import { ShieldCheck } from 'lucide-react';

function sessionId(token: string) {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).session_id as string;
  } catch {
    return '';
  }
}

export function SessionGate({ children }: { children: ReactNode }) {
  useMobileViewport();
  const { session, init, isInitialLoading, isSubmitting, recovery } = useAuthStore();
  useEffect(() => {
    void init();
  }, [init]);
  const id = sessionId(session?.access_token || '');
  if (isInitialLoading) return <Loading />;
  if (!session) return <AuthScreen key={recovery} />;
  if (!id) return <Exit />;
  return (
    <Check key={id} id={id} user={session.user.id} submitting={isSubmitting} recovery={recovery !== 'none'}>
      {children}
    </Check>
  );
}
function Loading() {
  return <div className="app-shell h-[100dvh] grid place-items-center text-secondary">Подключение…</div>;
}
function Exit() {
  return (
    <button className="p-3 text-accent" onClick={() => void useAuthStore.getState().signOut()}>
      Вернуться ко входу
    </button>
  );
}

function Check({
  id,
  user,
  submitting,
  recovery,
  children,
}: {
  id: string;
  user: string;
  submitting: boolean;
  recovery: boolean;
  children: ReactNode;
}) {
  const [mode, setMode] = useState<'loading' | 'ok' | 'mfa' | 'qr' | 'error'>('loading');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (submitting) return;
    let live = true,
      checking = false,
      ready = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const { data, error } = await supabase.rpc('voz_session_state');
        if (!live) return;
        if (error?.message === 'voz_session_expired' || data === 'expired') {
          setMode('error');
          await useAuthStore.getState().signOut();
          return;
        }
        if (error?.message === 'voz_mfa_required' || data === 'mfa') {
          setMode('mfa');
          ready = false;
          return;
        }
        if (error?.message === 'voz_qr_required' || data === 'qr') {
          setMode('qr');
          ready = false;
          return;
        }
        if (error || data !== 'ok') throw Error();
        if (!ready && !recovery) {
          // The profile query during sign-in is blocked until MFA and device approval succeed.
          if (!useAuthStore.getState().profile) {
            const { data: profile } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', user)
              .maybeSingle();
            if (!live || useAuthStore.getState().user?.id !== user) return;
            if (profile) useAuthStore.setState({ profile });
          }
          const warning = await prepareDevice(user, id);
          if (!live) return;
          setNotice(warning);
        }
        ready = true;
        setMode('ok');
      } catch {
        if (live && !ready) setMode('error');
      } finally {
        checking = false;
      }
    }
    void check();
    const refresh = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [attempt, submitting, recovery, user, id]);
  if (mode === 'qr') return <Ticket done={() => retry((v) => v + 1)} />;
  if (mode === 'loading') return <Loading />;
  if (mode === 'ok')
    return (
      <>
        {children}
        {notice && (
          <div
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[150] bg-surface border border-line rounded-xl p-4 w-[92%] max-w-md text-sm text-ink"
            role="alert"
          >
            {notice}
            <button className="text-accent block mt-3" onClick={() => setNotice('')}>
              Понятно
            </button>
          </div>
        )}
      </>
    );
  return (
    <div className="app-shell min-h-[100dvh] grid place-items-center p-4">
      <form
        className="bg-surface text-ink p-6 w-full max-w-sm rounded-2xl space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (mode === 'error') {
            retry((n) => n + 1);
            return;
          }
          setBusy(true);
          setError('');
          try {
            const { data } = await supabase.auth.mfa.listFactors();
            const factor = data?.totp.find((f) => f.status === 'verified');
            if (!factor) throw Error();
            const result = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
            if (result.error) throw result.error;
            setCode('');
            setMode('loading');
            retry((n) => n + 1);
          } catch {
            setError('Не удалось подтвердить вход. Проверьте код и время на телефоне.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <ShieldCheck className="text-accent" size={34} />
        {mode === 'mfa' ? (
          <>
            <h1 className="text-xl font-semibold">Подтверждение входа</h1>
            <p className="text-sm text-secondary">Введите шестизначный код из приложения-аутентификатора.</p>
            <input
              autoFocus
              aria-label="Код подтверждения"
              className="text-center text-xl tracking-widest w-full p-3 bg-field rounded-xl"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9]{6}"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </>
        ) : (
          <p>Не удалось проверить сеанс. Проверьте соединение.</p>
        )}
        {error && (
          <p role="alert" className="text-rose-500 text-sm">
            {error}
          </p>
        )}
        <button disabled={busy} className="w-full bg-brand-500 rounded-xl p-3 text-white font-semibold">
          {mode === 'mfa' ? 'Войти' : 'Повторить'}
        </button>
        <div className="text-center">
          <button
            type="button"
            className="text-accent"
            onClick={() => void useAuthStore.getState().signOut()}
          >
            Отмена
          </button>
        </div>
      </form>
    </div>
  );
}
