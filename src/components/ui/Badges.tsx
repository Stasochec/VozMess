import React, { createContext, useContext } from 'react';
import { Crown, Shield, EyeOff } from 'lucide-react';
import { UserRole } from '@/types';


// 1. VERIFIED ORANGE BADGE (Оранжевая галочка подтверждения)
export const VerifiedBadge: React.FC<{ size?: number; className?: string }> = ({
  size = 16,
  className = '',
}) => {
  return (
    <span
      title="Подтвержденный профиль Vozduxan"
      className={`inline-flex items-center justify-center flex-shrink-0 align-middle ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        className="text-[#FF7A00]"
        fill="currentColor"
      >
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1.8 14.2l-3.5-3.5 1.4-1.4 2.1 2.1 5.6-5.6 1.4 1.4-7 7z" />
      </svg>
    </span>
  );
};

// 2. VOZDUX++ BADGE
export const VozduxPlusInfoContext = createContext<(() => void) | null>(null);

export const VozduxPlusBadge: React.FC<{ variant?:string; size?: number; className?: string; interactive?: boolean }> = ({
  variant='classic',size = 18,
  className = '',
  interactive = false,
}) => {
  const openInfo = useContext(VozduxPlusInfoContext);
  const icon = variant==='orbit'||variant==='gem'?(
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    {variant==='orbit'?<><circle cx="12" cy="12" r="9" fill="#ef750b"/><ellipse cx="12" cy="12" rx="12" ry="4" transform="rotate(-35 12 12)" fill="none" stroke="#ffbd65" strokeWidth="1.6"/></>:<path d="M2 9 7 3h10l5 6-10 13Z" fill="#8664e7" stroke="#c1adff" strokeWidth="1.6"/>}
    <path d="M6 12h5m-2.5-2.5v5M13 10h5m-2.5-2.5v5" stroke="white" strokeWidth="2" strokeLinecap="round"/></svg>
  ):(
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path d="M9 1.5h8.5L23 7l-2 10-6 5.5H6.5L1 17 3 7Z" fill="#B8490B" />
        <path d="M9 1.5h8.5L23 7l-2.2 8.5-6 5H6.5L1 15l2-8Z" fill="#FF7A00" />
        <path d="m9 2.8-4.8 4.4-1.5 6.3L12 3.6h5.2l-1.5-.8Z" fill="#FFC36E" />
        <path d="M8.7 8.2v8.3m-4.1-4.15h8.2M16.4 5.2v7.4m-3.7-3.7h7.4" stroke="#FFF9EE" strokeWidth="2.25" strokeLinecap="round" />
      </svg>
  );
  if (interactive && openInfo) return (
    <button type="button" aria-label="О подписке V++" title="О подписке V++"
      className={`vplus-badge inline-flex items-center justify-center shrink-0 align-middle rounded-md transition-transform hover:scale-110 active:scale-95 relative z-20 ${className}`}
      style={{ width: size + 8, height: size + 8, margin: -4 }}
      onClick={event => { event.stopPropagation(); openInfo(); }}>
      {icon}
    </button>
  );
  return <span aria-hidden="true" className={`inline-flex items-center justify-center shrink-0 align-middle ${className}`} style={{ width: size, height: size }}>{icon}</span>;
};

// 3. GOD / OWNER / MODERATOR BADGE
export const RoleBadge: React.FC<{
  role: UserRole;
  username?: string | null;
  showText?: boolean;
  className?: string;
}> = ({ role, username, showText = false, className = '' }) => {
  const isGod = role === 'owner';

  if (isGod) {
    return (
      <span
        title="Создатель Vozduxan"
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-500 flex-shrink-0 ${className}`}
      >
        <Crown className="w-3.5 h-3.5" />
        <span>{showText ? 'Создатель' : ''}</span>
      </span>
    );
  }

  if (role === 'moderator') {
    return (
      <span
        title="Модератор"
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold bg-sky-500/15 text-sky-500 flex-shrink-0 ${className}`}
      >
        <Shield className="w-3.5 h-3.5" />
        {showText && <span>Модератор</span>}
      </span>
    );
  }

  return null;
};

// 4. CUSTOM TITLE BADGE
export const CustomTitleBadge: React.FC<{ title: string; className?: string }> = ({
  title,
  className = '',
}) => {
  if (!title) return null;
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-medium bg-orange-500/15 text-[#FF7A00] border border-orange-500/30 ${className}`}
    >
      {title}
    </span>
  );
};

// 5. GHOST / HIDDEN ACCOUNT BADGE (Только для создателя и модераторов)
export const HiddenBadge: React.FC<{ className?: string }> = ({ className = '' }) => {
  return (
    <span
      title="Скрытый профиль"
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-zinc-500/15 text-zinc-400 ${className}`}
    >
      <EyeOff className="w-3 h-3" />
      <span>Скрыт</span>
    </span>
  );
};

// 6. COMBINED USER BADGES ROW
interface UserBadgesProps { variant?:string;
  role?: UserRole;
  username?: string | null;
  isVerified?: boolean;
  hasVozduxPlus?: boolean;
  isHidden?: boolean;
  customTitle?: string | null;
  showRoleText?: boolean;
  className?: string;
  interactive?: boolean;
}

export const UserBadges: React.FC<UserBadgesProps> = ({
  variant,role = 'user',
  username,
  isVerified = false,
  hasVozduxPlus = false,
  isHidden = false,
  customTitle = null,
  showRoleText = false,
  className = '',
  interactive = true,
}) => {
  const isGod = role === 'owner';

  return (
    <div className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
      {(isGod || role !== 'user') && (
        <RoleBadge role={isGod ? 'owner' : role} username={username} showText={showRoleText} />
      )}
      {(isVerified || isGod) && <VerifiedBadge size={16} />}
      {(hasVozduxPlus || isGod) && <VozduxPlusBadge variant={variant} size={16} interactive={interactive} />}
      {isHidden && <HiddenBadge />}
      {customTitle && <CustomTitleBadge title={customTitle} />}
    </div>
  );
};
