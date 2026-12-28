import { useSettingsStore } from '@/store/useSettingsStore';

export function AppearanceOptions() {
  const { wallpaper, accent, density, setWallpaper, setAccent, setDensity } = useSettingsStore();
  return <div className="p-4 rounded-2xl bg-field border border-line space-y-4">
    <div><h3 className="font-semibold text-sm mb-2">Фон переписки</h3><div className="grid grid-cols-2 gap-2">
      {(['default', 'plain', 'warm', 'dots'] as const).map((value, index) => <button type="button" key={value} className="rounded-xl overflow-hidden border border-line text-sm text-left" aria-pressed={wallpaper === value} onClick={() => setWallpaper(value)}><span className={'wallpaper-sample wallpaper-' + value} /><span className="block py-2 px-3">{['Стандартный', 'Однотонный', 'Тёплый', 'Точки'][index]} {wallpaper === value && '✓'}</span></button>)}
    </div></div>
    <div><h3 className="font-semibold text-sm mb-2">Оттенок оранжевого</h3><div className="flex gap-3">
      {(['orange','amber','coral'] as const).map((value, index) => <button key={value} type="button" aria-pressed={accent === value} aria-label={['Оранжевый','Янтарный','Коралловый'][index]} onClick={() => setAccent(value)} className="w-10 h-10 rounded-full text-black font-bold" style={{ background: ['#ff7a00', '#ffa420', '#ff633c'][index] }}>{accent === value && '✓'}</button>)}
    </div></div>
    <div><h3 className="font-semibold text-sm mb-2">Плотность интерфейса</h3><div className="flex flex-wrap gap-2">
      {(['compact', 'normal', 'comfortable'] as const).map((value,index) => <button type="button" key={value} aria-pressed={density === value} onClick={() => setDensity(value)} className={'p-2 rounded-xl text-xs ' + (density === value ? 'bg-orange-500 text-black' : 'bg-surface')}>{['Компактная','Обычная','Свободная'][index]}</button>)}
    </div></div>
  </div>;
}
