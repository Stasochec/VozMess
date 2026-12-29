import type { Profile } from '@/types';

export const customEmojiPack = [
  { id: 'smile', name: 'Улыбка', keywords: 'улыбка привет радость happy smile', fallback: '😊' },
  { id: 'laugh', name: 'Смех', keywords: 'смех смешно ржать laugh lol', fallback: '😂' },
  { id: 'love', name: 'Любовь', keywords: 'любовь сердце обожаю love heart', fallback: '😍' },
  { id: 'cry', name: 'Грусть', keywords: 'грустно плачу слезы печаль cry sad', fallback: '😢' },
  { id: 'angry', name: 'Злость', keywords: 'злость гнев злой angry rage', fallback: '😡' },
  { id: 'wow', name: 'Удивление', keywords: 'вау шок удивление wow surprise', fallback: '😮' },
  { id: 'wink', name: 'Подмигивание', keywords: 'подмигивание хитро wink', fallback: '😉' },
  { id: 'cool', name: 'Круто', keywords: 'круто очки топ cool swag', fallback: '😎' },
  { id: 'think', name: 'Размышление', keywords: 'думать хм подумать think', fallback: '🤔' },
  { id: 'sleep', name: 'Сплю', keywords: 'сон спать ночь устал sleep tired', fallback: '😴' },
  { id: 'party', name: 'Праздник', keywords: 'праздник день рождения поздравляю party birthday', fallback: '🥳' },
  { id: 'fire', name: 'Огонь', keywords: 'огонь жарко класс fire hot', fallback: '🔥' },
  { id: 'yes', name: 'Да', keywords: 'да согласен лайк okay yes like', fallback: '✅' },
  { id: 'no', name: 'Нет', keywords: 'нет против не согласен no dislike', fallback: '❌' },
  { id: 'hug', name: 'Обнимаю', keywords: 'обнять поддержка объятие hug', fallback: '🫂' },
  { id: 'salute', name: 'Есть!', keywords: 'салют привет уважение принято salute respect', fallback: '🫡' },
] as const;

export type CustomEmoji = typeof customEmojiPack[number];
export const customEmojiPattern = /:vx_[a-z]+:/g;
export const emojiToken = (id: CustomEmoji['id']) => `:vx_${id}:`;
export const getCustomEmoji = (token: string) => customEmojiPack.find(emoji => emojiToken(emoji.id) === token);
export const customEmojiUrl = (id: CustomEmoji['id']) => `${import.meta.env.BASE_URL}emoji/${id}.png`;
export const canUseCustomEmoji = (profile?: Pick<Profile, 'has_vozdux_plus' | 'role'> | null) => Boolean(profile?.has_vozdux_plus || profile?.role === 'owner');
export const customEmojiFallback = (text: string) => text.replace(customEmojiPattern, token => getCustomEmoji(token)?.fallback || token);
