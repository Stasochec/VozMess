import {useArt} from '@/lib/plus'
import type {Profile} from '@/types'
import React from 'react';

interface AvatarProps {
  profile?: Profile|null;
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  isOnline?: boolean;
  className?: string;
  showBadge?: boolean;
}

const sizeClasses = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-lg',
  xl: 'w-20 h-20 text-2xl',
  '2xl': 'w-28 h-28 text-4xl',
};

const onlineBadgeSizes = {
  xs: 'w-2 h-2',
  sm: 'w-2.5 h-2.5',
  md: 'w-3 h-3',
  lg: 'w-3.5 h-3.5',
  xl: 'w-4 h-4',
  '2xl': 'w-5 h-5',
};

const avatarColor = (name: string) => {
  const colors = ['#af5834', '#577192', '#88719d', '#547c74', '#bd625d', '#82654a', '#577d9e'];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % colors.length;
  return colors[index];
};

export const Avatar: React.FC<AvatarProps> = ({
  src:original,profile,
  name,
  size = 'md',
  isOnline = false,
  className = '',
  showBadge = true,
}) => {
  const gif=useArt(profile,'avatar')
  const src=gif||original
  const initials = (name || '?')
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const [broken, setBroken] = React.useState<string | null>(null);

  return (
    <div className={`relative inline-block flex-shrink-0 select-none ${className}`}>
      <div
        className={`${sizeClasses[size]} rounded-full overflow-hidden flex items-center justify-center font-medium text-white`} style={{ backgroundColor: avatarColor(name || "V") }}
      >
        {src && src !== broken ? (
          <img
            src={src} decoding="async" loading="lazy"
            alt={name}
            className="w-full h-full object-cover"
            onError={() => setBroken(src)}
          />
        ) : (
          <span>{initials}</span>
        )}
      </div>

      {showBadge && isOnline && (
        <span
          className={`absolute bottom-0 right-0 ${onlineBadgeSizes[size]} bg-emerald-500 border-2 border-white dark:border-[#191a1d] rounded-full`}
          title="В сети"
        />
      )}
    </div>
  );
};
