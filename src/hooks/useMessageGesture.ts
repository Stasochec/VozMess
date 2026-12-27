import { useEffect, useRef, useState } from 'react';
import type { PointerEvent, MouseEvent } from 'react';

const interactive = (target: EventTarget) => target instanceof Element &&
  Boolean(target.closest('button, a, input, textarea, [role="button"]'));

export function useMessageGesture(enabled: boolean, onReply: (() => void) | undefined,
  onHold: (position: { x: number; y: number }) => void) {
  const [offset, setOffset] = useState(0);
  const touch = useRef<{ id: number; x: number; y: number; horizontal: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const suppress = useRef(false);
  const reset = () => {
    clearTimeout(timer.current);
    touch.current = null;
    setOffset(0);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const bind = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      suppress.current = false;
      if (!enabled || e.pointerType !== 'touch' || e.clientX < 22 || interactive(e.target)) return;
      touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false };
      const position = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        suppress.current = true;
        try { navigator.vibrate?.(12); } catch { /* Haptics are optional. */ }
        reset();
        onHold(position);
      }, 450);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const start = touch.current;
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 9) clearTimeout(timer.current);
      if (!start.horizontal && Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { reset(); return; }
      if (onReply && dx > 10 && dx > Math.abs(dy) * 1.4) {
        start.horizontal = true;
        setOffset(Math.min(76, dx * .72));
      }
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const start = touch.current;
      if (start?.id !== e.pointerId) return;
      if (start.horizontal) {
        suppress.current = true;
        if (e.clientX - start.x >= 65) {
          try { navigator.vibrate?.(12); } catch { /* Haptics are optional. */ }
          onReply?.();
        }
      }
      reset();
    },
    onPointerCancel: reset,
    onClickCapture(e: MouseEvent<HTMLElement>) {
      if (!suppress.current) return;
      e.stopPropagation();
      e.preventDefault();
      suppress.current = false;
    },
  };
  return { offset, bind };
}
