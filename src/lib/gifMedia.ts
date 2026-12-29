import type { GifMedia } from '@/types';

export const localGifIds = ['laugh', 'love', 'cry', 'party', 'yes', 'salute'] as const;

export function localGifUrl(value: string): string | null {
  const id = value.startsWith('vozdux:') ? value.slice(7) : '';
  return localGifIds.some(item => item === id) ? `${import.meta.env.BASE_URL}gifs/${id}.gif` : null;
}

export function isTrustedGifUrl(value: string, provider: GifMedia['provider']): boolean {
  if (provider === 'vozdux') return Boolean(localGifUrl(value));
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || value.length > 2048 || !/\.gif$/i.test(url.pathname)) return false;
    if (provider === 'commons') return url.hostname === 'upload.wikimedia.org' && url.pathname.startsWith('/wikipedia/commons/');
    return /^media\d*\.giphy\.com$/.test(url.hostname) && url.pathname.startsWith('/media/');
  } catch { return false; }
}

export function isTrustedGifSource(value: string, provider: GifMedia['provider']): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || value.length > 2048) return false;
    return provider === 'commons' ? url.hostname === 'commons.wikimedia.org' && url.pathname.startsWith('/wiki/File:') : provider === 'giphy' && url.hostname === 'giphy.com' && url.pathname.startsWith('/gifs/');
  } catch { return false; }
}

export function validGif(gif: GifMedia): boolean {
  return Boolean(gif && ['vozdux', 'commons', 'giphy'].includes(gif.provider) && typeof gif.title === 'string' && gif.title.trim().length > 0 && gif.title.length <= 200 &&
    typeof gif.url === 'string' && isTrustedGifUrl(gif.url, gif.provider) &&
    (gif.provider === 'vozdux' ? !gif.sourceUrl && !gif.attribution : (typeof gif.sourceUrl === 'string' && isTrustedGifSource(gif.sourceUrl, gif.provider) && typeof gif.attribution === 'string' && gif.attribution.trim().length > 0 && gif.attribution.length <= 500)));
}

export function gifDisplayUrl(gif?: GifMedia | null): string | null {
  if (!gif || !validGif(gif)) return null;
  return gif.provider === 'vozdux' ? localGifUrl(gif.url) : gif.url;
}
