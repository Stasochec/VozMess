import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { customEmojiPattern, customEmojiUrl, getCustomEmoji } from '@/lib/customEmoji';

export interface EmojiInputHandle {
  selectionStart: number;
  selectionEnd: number;
  focus(): void;
  setSelectionRange(start: number, end: number): void;
}

function serialize(root: Node): string {
  return Array.from(root.childNodes, (node) => {
    if (node instanceof HTMLImageElement) return node.dataset.token || '';
    if (node instanceof HTMLBRElement) return '\n';
    return node.textContent || '';
  }).join('');
}

interface Props {
  value: string;
  disabled: boolean;
  onChange(value: string, cursor: number): void;
  onPaste(event: ClipboardEvent): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}

export const EmojiInput = forwardRef<EmojiInputHandle, Props>(
  ({ value, disabled, onChange, onPaste, onKeyDown }, ref) => {
    const root = useRef<HTMLDivElement>(null);
    const last = useRef([value.length, value.length]);
    function selection() {
      const selected = window.getSelection();
      const element = root.current;
      if (!element || !selected?.rangeCount) return last.current;
      const range = selected.getRangeAt(0);
      if (!element.contains(range.commonAncestorContainer)) return last.current;
      const before = document.createRange();
      before.selectNodeContents(element);
      before.setEnd(range.startContainer, range.startOffset);
      const start = serialize(before.cloneContents()).length;
      last.current = [start, start + serialize(range.cloneContents()).length];
      return last.current;
    }
    function restore(start: number, end: number) {
      const element = root.current;
      if (!element) return;
      function point(offset: number): [Node, number] {
        for (const [index, node] of Array.from(element!.childNodes).entries()) {
          const size =
            node instanceof HTMLImageElement ? node.dataset.token!.length : node.textContent!.length;
          if (offset <= size)
            return node instanceof HTMLImageElement ? [element!, index + Number(offset > 0)] : [node, offset];
          offset -= size;
        }
        return [element!, element!.childNodes.length];
      }
      const range = document.createRange();
      range.setStart(...point(start));
      range.setEnd(...point(end));
      const selected = window.getSelection();
      selected?.removeAllRanges();
      selected?.addRange(range);
      last.current = [start, end];
    }
    useImperativeHandle(ref, () => ({
      get selectionStart() {
        return selection()[0];
      },
      get selectionEnd() {
        return selection()[1];
      },
      focus: () => root.current?.focus(),
      setSelectionRange: restore,
    }));
    useLayoutEffect(() => {
      const element = root.current!;
      if (serialize(element) === value && element.querySelector('img') && !element.querySelector('br,div'))
        return;
      const focused = document.activeElement === element;
      const cursor = last.current;
      element.replaceChildren();
      let end = 0;
      for (const match of value.matchAll(customEmojiPattern)) {
        const emoji = getCustomEmoji(match[0]);
        if (!emoji) continue;
        const image = new Image(22, 22);
        image.src = customEmojiUrl(emoji.id);
        image.dataset.token = match[0];
        image.alt = emoji.fallback;
        image.draggable = false;
        image.className = 'inline-block align-middle';
        element.append(value.slice(end, match.index), image);
        end = match.index! + match[0].length;
      }
      element.append(value.slice(end));
      if (focused) restore(cursor[0], cursor[1]);
    }, [value]);
    function insert(text: string) {
      const [start, end] = selection();
      const next = value.slice(0, start) + text + value.slice(end);
      if (next.length > 100000) return;
      last.current = [start + text.length, start + text.length];
      onChange(next, start + text.length);
    }
    return (
      <div
        ref={root}
        contentEditable={!disabled}
        role="textbox"
        aria-label="Сообщение"
        aria-multiline
        className="flex-1 min-w-0 max-h-28 overflow-y-auto whitespace-pre-wrap break-words py-2.5 leading-[22px] outline-none text-base"
        onInput={(event) => {
          const next = serialize(event.currentTarget).slice(0, 100000);
          onChange(next, selection()[0]);
        }}
        onBlur={selection}
        onDrop={(event) => event.preventDefault()}
        onPaste={(event) => {
          onPaste(event);
          if (!event.defaultPrevented) {
            event.preventDefault();
            insert(event.clipboardData.getData('text/plain'));
          }
        }}
        onKeyDown={(event) => {
          onKeyDown(event);
          if (!event.defaultPrevented && event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            insert('\n');
          }
        }}
      />
    );
  },
);
