import Picker, { EmojiStyle, Theme, SuggestionMode } from 'emoji-picker-react';
import russianData from 'emoji-picker-react/data/emojis-ru';
import { useThemeStore } from '@/store/useThemeStore';

export default function EmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  const theme = useThemeStore(state => state.theme);
  return <Picker
    emojiData={russianData}
    emojiStyle={EmojiStyle.NATIVE}
    theme={theme === 'dark' ? Theme.DARK : Theme.LIGHT}
    suggestedEmojisMode={SuggestionMode.RECENT}
    autoFocusSearch={false}
    lazyLoadEmojis
    width="100%"
    height="min(365px, 58dvh)"
    previewConfig={{ showPreview: false }}
    className="vozdux-emoji-picker"
    onEmojiClick={data => onSelect(data.emoji)}
  />;
}
