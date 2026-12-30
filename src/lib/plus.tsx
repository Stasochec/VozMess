import { useState, useEffect } from 'react';
import { create } from 'zustand';
import type { Profile, PlusLook } from '@/types';
import { supabase } from './supabase';
import { canUseCustomEmoji as plus } from './customEmoji';
import { record } from './deviceVault';

export const baseLook: PlusLook = {
  tone: 'default',
  badge: 'classic',
  banner: 'plain',
  avatar: '',
  status: '',
  until: 0,
  effect: 'off',
};
export function look(p?: Profile | null) {
  return plus(p) && p?.plus_style ? p.plus_style : baseLook;
}
export function PlusStatus({ profile }: { profile?: Profile | null }) {
  const { status, until, starts = 0 } = look(profile);
  const [rev, tick] = useState(0);
  useEffect(() => {
    if (!status || until <= Date.now()) return;
    const id = setTimeout(() => tick((n) => n + 1), (starts > Date.now() ? starts : until) - Date.now() + 50);
    return () => clearTimeout(id);
  }, [until, status, starts, rev]);
  return status && starts <= Date.now() && until > Date.now() ? (
    <span className="status-emoji" title={'До ' + new Date(until).toLocaleString('ru-RU')}>
      {status}
    </span>
  ) : null;
}
const urls = new Map<string, { time: number; url: Promise<string> }>();
export function useArt(profile: Profile | null | undefined, kind: 'avatar' | 'banner') {
  const l = look(profile);
  const path =
    profile && (kind === 'avatar' ? l.avatar === 'gif' : l.banner === 'custom')
      ? profile.id + '/' + kind
      : '';
  const token = path + ':' + l.revision;
  const [value, set] = useState({ key: '', url: '' });
  useEffect(() => {
    if (!path) return;
    let live = true,
      entry = urls.get(token);
    if (!entry || entry.time < Date.now()) {
      const url = supabase.storage
        .from('plus-art')
        .createSignedUrl(path, 3600)
        .then((r) => r.data?.signedUrl || '');
      if (urls.size > 128) urls.clear();
      entry = { time: Date.now() + 3300000, url };
      urls.set(token, entry);
    }
    void entry.url
      .then((url) => {
        if (live) set({ key: token, url });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [token, path]);
  return path && value.key === token ? value.url : '';
}
export function Banner({ profile }: { profile: Profile }) {
  const art = useArt(profile, 'banner');
  return (
    <div
      className="vx-banner"
      data-cover={look(profile).banner}
      style={art ? { backgroundImage: 'url("' + art + '")' } : undefined}
    />
  );
}
export const useExtras = create(() => ({ owner: '', bubble: 'round', lab: false, wall: '', sound: '' }));
export async function refreshExtras(user: string) {
  const { useAuthStore } = await import('@/store/useAuthStore');
  const prev = useExtras.getState();
  const prefs = JSON.parse(localStorage.getItem('vx-look:' + user) || '{}');
  const [wall, sound] = await Promise.all(
    ['wall', 'sound'].map((k) => record<Blob | null>('vx:' + user + ':' + k).catch(() => null)),
  );
  const profile = useAuthStore.getState().profile;
  if (!plus(profile) || profile?.id !== user) return;
  useExtras.setState({
    owner: user,
    bubble: prefs.bubble || 'round',
    lab: !!prefs.lab,
    wall: wall ? URL.createObjectURL(wall) : '',
    sound: sound ? URL.createObjectURL(sound) : '',
  });
  for (const url of [prev.wall, prev.sound]) if (url) URL.revokeObjectURL(url);
}
export function clearExtras() {
  const { wall, sound } = useExtras.getState();
  if (wall) URL.revokeObjectURL(wall);
  if (sound) URL.revokeObjectURL(sound);
  useExtras.setState({ owner: '', bubble: 'round', lab: false, wall: '', sound: '' });
}
export function burst(target: HTMLElement | null, effect: string) {
  if (
    !target ||
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    !['party', 'fire', 'heart'].includes(effect)
  )
    return;
  const { x, y, width } = target.getBoundingClientRect();
  for (let i = 0; i < 10; i++) {
    const node = document.createElement('span');
    node.textContent = effect === 'party' ? ['●', '◆', '✦'][i % 3] : effect === 'heart' ? '❤️' : '🔥';
    node.setAttribute('aria-hidden', 'true');
    node.style.cssText =
      'position:fixed;z-index:140;pointer-events:none;left:' +
      (x + width / 2) +
      'px;top:' +
      y +
      'px;font-size:' +
      (11 + (i % 4) * 3) +
      'px;color:' +
      ['#ff8434', '#e3af49', '#39b89c'][i % 3];
    document.body.appendChild(node);
    const dx = 12 * (i - 5);
    node
      .animate(
        [
          { transform: 'scale(.4)' },
          {
            transform: 'translate(' + dx + 'px,-' + (45 + (i % 4) * 15) + 'px) rotate(' + dx + 'deg)',
            offset: 0.6,
          },
          { transform: 'translate(' + dx * 1.4 + 'px,-35px)', opacity: 0 },
        ],
        { duration: 670 + i * 20, easing: 'ease-out' },
      )
      .finished.finally(() => node.remove());
  }
}
