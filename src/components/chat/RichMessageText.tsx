import React, { useState } from 'react';
import { InlineEmojiText, EmojiGlyph } from './CustomEmoji';
import { customEmojiPattern, getCustomEmoji } from '@/lib/customEmoji';

function Spoiler({ children }: { children: string }) {
  const [revealed, setRevealed] = useState(false);
  return <button type="button" className="message-spoiler" data-revealed={revealed}
    aria-label={revealed ? 'Скрыть спойлер' : 'Показать спойлер'} aria-expanded={revealed}
    onClick={e => { e.stopPropagation(); setRevealed(value => !value); }}>
    <span aria-hidden={!revealed}><InlineEmojiText text={children} /></span>
  </button>;
}

interface Props {
  text: string;
  onMention?: (username: string) => void;
  ownUsername?: string;
  onSelect?: () => void;
}

export function RichMessageText({ text, onMention, ownUsername, onSelect }: Props) {
  const tokens = /(?:https?:\/\/[^\s<>"']+|\*\*[^*\n]+\*\*|__[^\n]+?__|~~[^~\n]+~~|\|\|[^|\n]+\|\||`[^`\n]+`|:vx_[a-z]+:|(?<![\w@])@[a-zA-Z0-9_]{3,24}(?![a-zA-Z0-9_]))/gi;
  const emojiOnly = text.trim().replace(customEmojiPattern, '').trim().length === 0 && Array.from(text.matchAll(customEmojiPattern)).every(match => getCustomEmoji(match[0]));
  const result: React.ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const index = match.index!;
    const token = match[0];
    result.push(text.slice(end, index));
    end = index + token.length;
    const stop = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (onSelect) { e.preventDefault(); onSelect(); }
    };
    if (/^https?:\/\//i.test(token)) {
      const url = token.replace(/[.,!?;:)\]}]+$/, '');
      try {
        const href = new URL(url).href;
        result.push(<React.Fragment key={index}><a href={href} target="_blank" rel="noopener noreferrer"
          onClick={stop} className="underline break-all">{url}</a>{token.slice(url.length)}</React.Fragment>);
      } catch { result.push(token); }
    } else if (token.startsWith('**')) result.push(<strong key={index}><InlineEmojiText text={token.slice(2, -2)} /></strong>);
    else if (token.startsWith('__')) result.push(<em key={index}><InlineEmojiText text={token.slice(2, -2)} /></em>);
    else if (token.startsWith('~~')) result.push(<s key={index}><InlineEmojiText text={token.slice(2, -2)} /></s>);
    else if (token.startsWith('||')) result.push(onSelect ? '••••••' : <Spoiler key={index + ':' + token}>{token.slice(2, -2)}</Spoiler>);
    else if (token.startsWith('`')) result.push(<code className="message-code" key={index}>{token.slice(1, -1)}</code>);
    else if (token.startsWith(':vx_')) result.push(<EmojiGlyph key={index} token={token} large={emojiOnly && text.length <= 52} />);
    else {
      const username = token.slice(1).toLowerCase();
      result.push(<button type="button" key={index} className="message-mention"
        data-own={username === ownUsername?.toLowerCase()}
        onClick={e => { stop(e); if (!onSelect) onMention?.(username); }}>{token}</button>);
    }
  }
  result.push(text.slice(end));
  return <>{result}</>;
}
