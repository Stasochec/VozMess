import React, { useEffect, useState } from 'react';
import { Mail, Lock, User, ArrowRight, Eye, EyeOff, Timer, Sun, Moon } from 'lucide-react';
import { useThemeStore } from '@/store/useThemeStore';
import { useAuthStore } from '@/store/useAuthStore';
import { Logo } from '@/components/ui/Logo';
import { supabase } from '@/lib/supabase';
import { PasswordRecoveryForm } from './PasswordRecoveryForm';
import { UsernameInput } from '@/components/ui/UsernameInput';

export const AuthScreen: React.FC = () => {
  const { signIn, signUp, isSubmitting, error, clearError, recovery } = useAuthStore();
  const [mode, setMode] = useState<'signin' | 'signup' | 'forgot'>('signin');

  const { theme, toggleTheme } = useThemeStore();
  const [showPassword, setShowPassword] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [isUsernameValid, setIsUsernameValid] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteRequired, setInviteRequired] = useState(false);
  useEffect(() => {
    if (mode !== 'signup') return;
    let current = true;
    void supabase.rpc('registration_requires_invite').then(({ data }) => {
      if (current && typeof data === 'boolean') setInviteRequired(data);
    });
    return () => { current = false; };
  }, [mode]);
  const [formErr, setFormErr] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setFormErr(null);

    if (mode === 'signin') {
      if (!identifier.trim() || !password.trim()) {
        setFormErr('Введите почту и пароль');
        return;
      }
      await signIn(identifier.trim(), password);
    } else {
      if (!isUsernameValid) {
        setFormErr('Пожалуйста, укажите корректный и свободный никнейм (@username)');
        return;
      }
      if (!email.trim() || !password.trim() || !username.trim()) {
        setFormErr('Заполните все обязательные поля');
        return;
      }
      await signUp(email.trim(), password, username.trim().toLowerCase(), displayName.trim() || username.trim(), inviteCode);
    }
  };

  const isSubmitDisabled = isSubmitting || (mode === 'signup' && !isUsernameValid);

  const signingIn = mode === 'signin';
  const recovering = mode === 'forgot' || recovery !== 'none';
  const themeLabel = theme === 'dark' ? 'Светлая тема' : 'Тёмная тема';
  const switchMode = () => {
    setMode(signingIn ? 'signup' : 'signin');
    setShowPassword(false);
    clearError();
    setFormErr(null);
  };

  return (
    <main className="access" data-register={mode === 'signup'}>
      <div className="access-art">
        <Logo size={40} onDarkBackground />
      </div>
      <section className="access-panel">
        <button className="theme-action" type="button" onClick={toggleTheme} title={themeLabel} aria-label={themeLabel}>
          {theme === 'dark' ? <Sun /> : <Moon />}
        </button>
        {recovering ? <PasswordRecoveryForm initialEmail={identifier} onBack={() => { setMode('signin'); setPassword(''); clearError(); }} /> :
        <div key={mode} className="access-content slide-in">
          <h1>{signingIn ? 'Вход в Vozduxan' : 'Создать аккаунт'}</h1>
          <form className="access-form" onSubmit={handleSubmit}>
            {!signingIn && <>
              <UsernameInput value={username} onChange={setUsername} onValidationChange={setIsUsernameValid} label="Имя пользователя" />
              <label>Как вас зовут
                <span className="field"><User /><input autoComplete="name" value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="Имя" /></span>
              </label>
            </>}
            <label>Электронная почта
              <span className="field">
                <Mail />
                <input type="email" autoComplete={signingIn ? 'username' : 'email'} required
                  value={signingIn ? identifier : email}
                  onChange={e => signingIn ? setIdentifier(e.target.value) : setEmail(e.target.value)}
                  placeholder="name@example.com" />
              </span>
            </label>
            <label htmlFor="auth-password">Пароль
              <span className="field">
                <Lock />
                <input id="auth-password" type={showPassword ? 'text' : 'password'} required autoComplete={signingIn ? 'current-password' : 'new-password'}
                  value={password} onChange={e => setPassword(e.target.value)} placeholder={signingIn ? 'Введите пароль' : 'Придумайте пароль'} />
                <button type="button" aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShowPassword(v => !v)}>
                  {showPassword ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </label>
            {signingIn && <button type="button" disabled={isSubmitting} className="forgot-password"
              onClick={() => { clearError(); setFormErr(null); setMode('forgot'); }}>Забыли пароль?</button>}
            {!signingIn && <label>Код приглашения {inviteRequired ? '' : <span className="optional">· если есть</span>}
              <span className="field"><input id="invite-code" value={inviteCode} required={inviteRequired} onChange={e => setInviteCode(e.target.value)} autoComplete="off" placeholder="Введите код" /></span>
            </label>}
            {(error || formErr) && <p className="text-sm text-red-600 dark:text-red-400" role="alert">
              {error === 'Invalid login credentials' ? 'Проверьте почту и пароль' : error || formErr}
            </p>}
            <button className="access-submit" disabled={isSubmitDisabled} type="submit">
              {isSubmitting ? 'Подождите…' : signingIn ? 'Войти' : 'Зарегистрироваться'} <ArrowRight size={20} />
            </button>
          </form>
          <div className="access-switch">
            {signingIn ? 'Нет аккаунта?' : 'Уже есть аккаунт?'}{' '}
            <button disabled={isSubmitting} onClick={switchMode}>{signingIn ? 'Создать аккаунт' : 'Войти'}</button>
          </div>
        </div>}
        <p className="access-retention"><Timer size={17} /> Сообщения удаляются через 14 дней</p>
      </section>
    </main>
  );
};
