import type { GifMedia } from '@/types';
import { customEmojiPack, customEmojiUrl } from './customEmoji';
import { isTrustedGifSource, isTrustedGifUrl, localGifIds, validGif } from './gifMedia';

export interface GifResult extends GifMedia { id: string; previewUrl: string; keywords?: string }
interface GifPage { results: GifResult[]; nextOffset: number | null }

export const localGifs: GifResult[] = localGifIds.map(id => {
  const emoji = customEmojiPack.find(item => item.id === id)!;
  return { id, provider: 'vozdux', url: `vozdux:${id}`, title: emoji.name, previewUrl: customEmojiUrl(id), keywords: emoji.keywords };
});

const translations: Record<string, string> = {
  кот: 'cat', котик: 'cat', котики: 'cats', кошка: 'cat', кошки: 'cats', собака: 'dog', собаки: 'dogs', собачка: 'dog',
  танец: 'dance', танцы: 'dance', смешно: 'funny', смех: 'laugh', смешной: 'funny', радость: 'happy',
  привет: 'hello', любовь: 'love', сердце: 'heart', огонь: 'fire', праздник: 'party', удивление: 'surprise',
  мем: 'meme', мемы: 'meme', природа: 'nature', милый: 'cute', грусть: 'sad', аниме: 'anime',
};

function plainText(value?: string) {
  if (!value) return '';
  const document = new DOMParser().parseFromString(value, 'text/html');
  return (document.body.textContent || '').replace(/\s+/g, ' ').trim();
}

const giphyKey = (import.meta.env.VITE_GIPHY_API_KEY || '').trim();
export const gifProviderName = giphyKey ? 'GIPHY' : 'Wikimedia Commons';

async function searchCommons(query: string, offset: number, signal: AbortSignal): Promise<GifPage> {
  const normalized = query.toLocaleLowerCase().split(/\s+/).map(word => translations[word] || word).join(' ');
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrnamespace: '6', gsrlimit: '24', gsroffset: String(offset),
    gsrsearch: `${normalized} animated gif`, prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata',
    iiurlwidth: '240', format: 'json', origin: '*',
  });
  const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Каталог Wikimedia временно недоступен.');
  const data = await response.json();
  if (data.error) throw new Error('Каталог Wikimedia временно перегружен.');
  type Metadata = Record<string, { value?: string }>;
  interface Page { pageid: number; title: string; index?: number; imageinfo?: { url: string; thumburl?: string; descriptionurl: string; mime: string; size: number; extmetadata?: Metadata }[] }
  const pages = Object.values((data.query?.pages || {}) as Record<string, Page>).sort((a, b) => (a.index || 0) - (b.index || 0));
  const results: GifResult[] = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info || info.mime !== 'image/gif' || info.size > 15 * 1024 * 1024 || !isTrustedGifUrl(info.url, 'commons')) continue;
    const metadata = info.extmetadata || {};
    const license = plainText(metadata.LicenseShortName?.value);
    if (!/^(CC BY(?:-SA)?\s+\d(?:\.\d)?|CC0(?:\s+1\.0)?|Public domain|PD|PDM)$/i.test(license)) continue;
    const author = plainText(metadata.Artist?.value).slice(0, 240) || 'Автор указан на странице источника';
    const title = plainText(metadata.ObjectName?.value || page.title.replace(/^File:/i, '').replace(/\.gif$/i, '')).slice(0, 200) || 'GIF';
    const sourceUrl = info.descriptionurl;
    if (!isTrustedGifSource(sourceUrl, 'commons')) continue;
    const previewUrl = info.thumburl && /^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//i.test(info.thumburl) ? info.thumburl : info.url;
    const url = new URL(info.url);
    url.search = '';
    const result: GifResult = { id: String(page.pageid), provider: 'commons', url: url.href, title, sourceUrl, attribution: `${author} · ${license}`.slice(0, 500), previewUrl };
    if (validGif(result)) results.push(result);
  }
  return { results, nextOffset: typeof data.continue?.gsroffset === 'number' ? data.continue.gsroffset : null };
}

async function searchGiphy(query: string, offset: number, signal: AbortSignal): Promise<GifPage> {
  const params = new URLSearchParams({ api_key: giphyKey, q: query, offset: String(offset), limit: '20', rating: 'pg-13', lang: /[а-яё]/i.test(query) ? 'ru' : 'en' });
  const response = await fetch(`https://api.giphy.com/v1/gifs/search?${params}`, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('GIPHY временно недоступен.');
  const data = await response.json();
  const results: GifResult[] = [];
  for (const item of data.data || []) {
    const url = item.images?.downsized?.url || item.images?.original?.url;
    const previewUrl = item.images?.fixed_width_small?.url || url;
    const result: GifResult = { id: String(item.id), provider: 'giphy', url, previewUrl, title: (item.title || 'GIF').slice(0, 200), sourceUrl: item.url, attribution: 'Powered by GIPHY' };
    if (validGif(result) && isTrustedGifUrl(previewUrl, 'giphy')) results.push(result);
  }
  const next = offset + (data.pagination?.count || results.length);
  return { results, nextOffset: next > offset && next < (data.pagination?.total_count || 0) ? next : null };
}

export function searchGifCatalog(query: string, offset: number, signal: AbortSignal) {
  return giphyKey ? searchGiphy(query, offset, signal) : searchCommons(query, offset, signal);
}
