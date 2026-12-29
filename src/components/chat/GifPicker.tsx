import { useEffect, useState, useRef } from 'react';
import { Search, X, Bookmark } from 'lucide-react';
import type { GifMedia } from '@/types';
import { gifProviderName, localGifs, searchGifCatalog, type GifResult } from '@/lib/gifSearch';
import { gifDisplayUrl, validGif } from '@/lib/gifMedia';
import { useAuthStore } from '@/store/useAuthStore';

const suggestions = ['Смех', 'Любовь', 'Котики', 'Собаки', 'Танцы', 'Праздник'];

export default function GifPicker({ onSelect }: { onSelect: (gif: GifMedia) => void }) {
  const userId = useAuthStore(state => state.user?.id || 'guest');
  const favoritesKey = `vozduxan_gifs_${userId}`;
  const [favorites, setFavorites] = useState<GifResult[]>(() => {
    try { return (JSON.parse(localStorage.getItem(favoritesKey) || '[]') as GifResult[]).filter(item => validGif(item)).slice(0, 60); } catch { return []; }
  });
  const [query, setQuery] = useState('');
  const [remote, setRemote] = useState<GifResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [next, setNext] = useState<number | null>(null);
  const [selected, setSelected] = useState<GifResult | null>(null);
  const request = useRef<AbortController | null>(null);
  const activeQuery = query.trim();
  const local = localGifs.filter(item => !activeQuery || `${item.title} ${item.keywords}`.toLocaleLowerCase().includes(activeQuery.toLocaleLowerCase()));
  const saved = Boolean(selected && favorites.some(item => item.url === selected.url));
  const toggleFavorite = () => {
    if (!selected) return;
    const updated = saved ? favorites.filter(item => item.url !== selected.url) : [selected, ...favorites].slice(0, 60);
    try { localStorage.setItem(favoritesKey, JSON.stringify(updated)); setFavorites(updated); } catch { setError('Не удалось сохранить GIF.'); }
  };

  const load = async (offset: number, signal: AbortSignal) => {
    setBusy(true); setError('');
    try {
      const page = await searchGifCatalog(activeQuery, offset, signal);
      if (signal.aborted) return;
      setRemote(previous => offset ? [...previous, ...page.results.filter(item => !previous.some(old => old.id === item.id))] : page.results);
      setNext(page.nextOffset);
    } catch (error) {
      if (!signal.aborted) setError(error instanceof Error ? error.message : 'Не удалось загрузить GIF.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  };

  useEffect(() => {
    request.current?.abort(); setRemote([]); setNext(null); setError(''); setBusy(false); setSelected(null);
    if (activeQuery.length < 2) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const timer = window.setTimeout(() => void load(0, controller.signal), 400);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [activeQuery]);

  return <div className="gif-picker-content">
    <div className="flex items-center gap-2 rounded-lg bg-field p-2 m-2"><Search size={18} className="text-secondary shrink-0" /><input aria-label="Поиск GIF" placeholder="Поиск GIF" maxLength={100} className="bg-transparent outline-none min-w-0 flex-1 text-sm" value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" aria-label="Очистить поиск GIF" onClick={() => setQuery('')}><X size={16} /></button>}</div>
    {!activeQuery && <div className="flex gap-1.5 overflow-x-auto px-2 pb-2">{suggestions.map(item => <button className="shrink-0 rounded-lg bg-field px-2 py-1 text-xs" type="button" key={item} onClick={() => setQuery(item)}>{item}</button>)}</div>}
    {selected ? <div className="flex flex-col items-center gap-2 p-3">
      <img src={gifDisplayUrl(selected) || ''} className="max-w-full max-h-[170px] object-contain rounded-xl" alt={selected.title} referrerPolicy="no-referrer" />
      <p className="text-xs text-center text-secondary line-clamp-2">{selected.title}</p>
      {selected.sourceUrl && <a href={selected.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-accent text-center line-clamp-2" title={selected.attribution}>{selected.attribution}</a>}
      <div className="flex gap-2 items-center"><button className="text-sm px-2 py-2" onClick={() => setSelected(null)} type="button">Назад</button><button type="button" className="p-2 rounded-lg bg-field text-accent" title={saved ? 'Удалить из избранного' : 'Сохранить GIF'} aria-pressed={saved} aria-label={saved ? 'Удалить GIF из избранного' : 'Сохранить GIF'} onClick={toggleFavorite}><Bookmark size={19} fill={saved ? 'currentColor' : 'none'} /></button><button className="bg-orange-500 text-black rounded-xl px-3 py-2 font-semibold text-sm" type="button" onClick={() => {
        const { provider, url, title, sourceUrl, attribution } = selected;
        onSelect({ provider, url, title, sourceUrl, attribution });
      }}>Отправить GIF</button></div>
    </div> : <div className="gif-results overflow-y-auto overscroll-contain px-2 pb-2">
      {!activeQuery && favorites.length > 0 && <><h4 className="text-xs font-medium text-secondary px-1 my-1.5">Избранные GIF</h4><div className="grid grid-cols-3 gap-1.5">{favorites.map(item => <GifTile key={item.url} item={item} onSelect={setSelected} />)}</div></>}
      {local.length > 0 && <><h4 className="text-xs font-medium text-secondary px-1 my-1.5">Vozduxan</h4><div className="grid grid-cols-3 gap-1.5">{local.map(item => <GifTile key={item.id} item={item} onSelect={setSelected} />)}</div></>}
      {activeQuery.length >= 2 && <><h4 className="text-xs font-medium text-secondary px-1 my-2">{gifProviderName}</h4>
        <div className="grid grid-cols-2 gap-1.5">{remote.map(item => <GifTile key={item.id} item={item} onSelect={setSelected} />)}</div>
        {busy && <p className="text-xs text-secondary p-3 text-center" role="status">Ищем GIF…</p>}
        {error && <p className="text-xs text-secondary p-2" role="alert">{error}</p>}
        {!busy && !remote.length && !error && <p className="text-xs text-secondary p-2">По этому запросу пока нет подходящих GIF.</p>}
        {next !== null && !busy && <button type="button" className="w-full text-sm text-accent p-2" onClick={() => { request.current?.abort(); const controller = new AbortController(); request.current = controller; void load(next, controller.signal); }}>Ещё GIF</button>}
      </>}
    </div>}
    <footer className="px-3 py-1.5 text-[10px] text-secondary border-t border-line"><a href={gifProviderName === 'GIPHY' ? 'https://giphy.com/' : 'https://commons.wikimedia.org/'} target="_blank" rel="noopener noreferrer">{gifProviderName === 'GIPHY' ? 'Powered by GIPHY' : 'Поиск по Wikimedia Commons'}</a></footer>
  </div>;
}

function GifTile({ item, onSelect }: { item: GifResult; onSelect: (item: GifResult) => void }) {
  return <button type="button" className="relative overflow-hidden rounded-lg bg-field group aspect-[4/3]" aria-label={item.title} title={item.title} onClick={() => onSelect(item)}><img src={item.previewUrl} alt={item.title} loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-contain" draggable={false} /></button>;
}
