import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';

interface Props {
  initialEmail: string;
  onBack: () => void;
}

export function PasswordRecoveryForm({ initialEmail, onBack }: Props) {
  const { recovery, resetPassword, updatePassword, closeRecovery, isSubmitting } = useAuthStore();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const changing = recovery === 'ready';

  const back = async () => {
    if (recovery !== 'none') await closeRecovery();
    onBack();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (changing) {
      if (password.length < 6) { setError('Введите не менее 6 символов.'); return; }
      if (password !== confirm) { setError('Пароли не совпадают.'); return; }
      const result = await updatePassword(password);
      if (result.error) setError(result.error);
    } else {
      const result = await resetPassword(email);
      if (result.error) setError(result.error);
      else setSent(true);
    }
  };

  const title = recovery === 'complete' ? 'Пароль изменён' :
    recovery === 'invalid' ? 'Ссылка недействительна' :
    changing ? 'Новый пароль' : sent ? 'Проверьте почту' : 'Восстановление пароля';

  return <div className="access-content recovery-content slide-in">
    <h1>{title}</h1>
    {recovery === 'complete' ? <p>Теперь можно войти с новым паролем.</p> :
      recovery === 'invalid' ? <p>Срок действия ссылки истёк или она уже использована. Запросите новое письмо.</p> :
      sent ? <p>Если для {email} есть аккаунт, на этот адрес придёт письмо со ссылкой для сброса пароля. Проверьте также папку «Спам».</p> :
      <form className="access-form" onSubmit={submit}>
        {changing ? <>
          <label>Новый пароль
            <span className="field">
              <Lock />
              <input type={visible ? 'text' : 'password'} autoComplete="new-password" required minLength={6}
                value={password} onChange={e => setPassword(e.target.value)} placeholder="Не менее 6 символов" />
              <button type="button" aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setVisible(v => !v)}>
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </span>
          </label>
          <label>Повторите пароль
            <span className="field"><Lock /><input type={visible ? 'text' : 'password'} autoComplete="new-password" required
              value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="Повторите новый пароль" /></span>
          </label>
        </> : <>
          <p>Укажите почту, привязанную к аккаунту. Мы отправим ссылку для восстановления.</p>
          <label>Электронная почта
            <span className="field"><Mail /><input type="email" autoComplete="email" required value={email}
              onChange={e => setEmail(e.target.value)} placeholder="name@example.com" /></span>
          </label>
        </>}
        {error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
        <button type="submit" className="access-submit" disabled={isSubmitting}>
          {isSubmitting ? 'Подождите…' : changing ? 'Сохранить пароль' : 'Отправить ссылку'} <ArrowRight size={20} />
        </button>
      </form>}
    <div className="recovery-actions">
      {sent && <button type="button" onClick={() => setSent(false)}>Указать другой адрес</button>}
      <button type="button" disabled={isSubmitting} onClick={() => void back()}><ArrowLeft size={17} />
        {recovery === 'complete' ? 'Продолжить' : 'Вернуться ко входу'}</button>
    </div>
  </div>;
}
