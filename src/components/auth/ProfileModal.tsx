import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { X, User, FileText, Image as ImageIcon, LogOut, Check } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { Avatar } from '@/components/ui/Avatar';
import { UserBadges } from '@/components/ui/Badges';
import { UsernameInput } from '@/components/ui/UsernameInput';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({ isOpen, onClose }) => {
  const { profile, updateProfile, signOut } = useAuthStore();

  const [username, setUsername] = useState(profile?.username || '');
  const [isUsernameValid, setIsUsernameValid] = useState(true);
  const [displayName, setDisplayName] = useState(profile?.display_name || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatar_url || '');
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (!isOpen || !profile) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isUsernameValid) {
      setSaveError('Пожалуйста, выберите доступный никнейм');
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      const cleanNick = username.trim().toLowerCase();
      const res = await updateProfile({
        username: cleanNick,
        display_name: displayName.trim() || cleanNick,
        bio: bio.trim(),
        avatar_url: avatarUrl.trim() || null,
      });

      if (res.error) {
        setSaveError(res.error);
      } else {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-md max-h-[92vh] flex flex-col bg-surface border border-line rounded-2xl shadow-2xl overflow-hidden text-ink"
      >
        <div className="px-6 py-4 bg-surface border-b border-line flex items-center justify-between">
          <h3 className="font-semibold text-sm text-ink">Мой профиль</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Profile Card Header Preview */}
          <div className="flex items-center gap-4 p-4 rounded-xl bg-field border border-line">
            <Avatar name={displayName || profile.display_name} src={avatarUrl || profile.avatar_url} size="xl" />
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-ink text-base truncate">
                  {displayName || profile.display_name}
                </span>
                <UserBadges
                  role={profile.role}
                  username={username || profile.username}
                  isVerified={profile.is_verified}
                  hasVozduxPlus={profile.has_vozdux_plus}
                  customTitle={profile.custom_title}
                  showRoleText
                />
              </div>
              <span className="text-sm text-accent font-mono">
                @{username || profile.username}
              </span>
              <p className="text-sm text-secondary mt-1 line-clamp-2">
                {bio || 'Пользуюсь мессенджером Vozduxan ⚡'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSave} className="space-y-3.5">
            {/* Interactive Username field with availability check */}
            <UsernameInput
              value={username}
              onChange={setUsername}
              currentUsername={profile.username}
              currentUserId={profile.id}
              onValidationChange={setIsUsernameValid}
              label="Уникальный никнейм (@username):"
            />

            <div>
              <label className="block text-sm font-semibold text-secondary mb-1">
                Отображаемое имя:
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-secondary absolute left-3 top-3 pointer-events-none" />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full pl-9 pr-3.5 py-2.5 bg-field border border-line rounded-xl text-sm text-ink placeholder-secondary focus:outline-none focus:border-[#FF7A00]"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-secondary mb-1">
                Ссылка на аватарку (URL):
              </label>
              <div className="relative">
                <ImageIcon className="w-4 h-4 text-secondary absolute left-3 top-3 pointer-events-none" />
                <input
                  type="url"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder="https://images.unsplash.com/..."
                  className="w-full pl-9 pr-3.5 py-2.5 bg-field border border-line rounded-xl text-sm text-ink placeholder-secondary focus:outline-none focus:border-[#FF7A00]"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-secondary mb-1">
                О себе (Bio):
              </label>
              <div className="relative">
                <FileText className="w-4 h-4 text-secondary absolute left-3 top-3 pointer-events-none" />
                <textarea
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full pl-9 pr-3.5 py-2 bg-field border border-line rounded-xl text-sm text-ink placeholder-secondary focus:outline-none focus:border-[#FF7A00] resize-none"
                />
              </div>
            </div>

            {saveError && (
              <p className="text-sm text-rose-700 dark:text-rose-400 font-semibold">{saveError}</p>
            )}

            <div className="pt-2">
              <button
                type="submit"
                disabled={isSaving || !isUsernameValid}
                className="w-full py-2.5 bg-brand-500 hover:bg-[#E66E00] disabled:opacity-40 disabled:pointer-events-none text-[#281705] font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-1.5"
              >
                {saved && <Check className="w-4 h-4" />}
                <span>
                  {isSaving
                    ? 'Сохранение...'
                    : saved
                    ? 'Сохранено!'
                    : 'Сохранить изменения'}
                </span>
              </button>
            </div>
          </form>

          <div className="pt-3 border-t border-line flex justify-between items-center">
            <span className="text-sm text-secondary">Завершить сеанс</span>
            <button
              onClick={() => {
                signOut();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 text-sm text-rose-700 dark:text-rose-400 hover:text-rose-700 dark:text-rose-400 font-semibold transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Выйти из аккаунта</span>
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
