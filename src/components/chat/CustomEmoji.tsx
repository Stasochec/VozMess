import React from 'react';
import { customEmojiPattern, customEmojiUrl, getCustomEmoji } from '@/lib/customEmoji';

const animatedEmojis = new Set(['cry', 'laugh', 'love', 'party', 'salute', 'yes']);

export function EmojiGlyph({ token, large = false }: { token: string; large?: boolean }) {
  const emoji = getCustomEmoji(token);
  if (!emoji) return <>{token}</>;
  const image = <img className={large ? 'custom-emoji custom-emoji-large' : 'custom-emoji'} src={customEmojiUrl(emoji.id)} alt={emoji.fallback} title={emoji.name + ' · V++'} width={large ? 44 : 24} height={large ? 44 : 24} loading="lazy" draggable={false} />;
  return animatedEmojis.has(emoji.id) ? <picture className="contents"><source media="(prefers-reduced-motion: no-preference)" srcSet={`${import.meta.env.BASE_URL}gifs/${emoji.id}.gif`} />{image}</picture> : image;
}

export function InlineEmojiText({ text, large = false }: { text: string; large?: boolean }) {
  const parts: React.ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(customEmojiPattern)) {
    const index = match.index!;
    parts.push(text.slice(end, index), <EmojiGlyph key={index} token={match[0]} large={large} />);
    end = index + match[0].length;
  }
  parts.push(text.slice(end));
  return <>{parts}</>;
}
