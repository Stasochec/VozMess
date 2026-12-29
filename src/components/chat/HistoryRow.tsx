import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// Keep the anchor for jumps and browser scroll anchoring, unmount expensive offscreen trees.
const listeners = new WeakMap<Element, (near: boolean) => void>();
let observer: IntersectionObserver | undefined;
export function HistoryRow({
  id,
  className,
  children,
  windowed,
}: {
  id: string;
  className: string;
  children: ReactNode;
  windowed: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!windowed || !node || typeof IntersectionObserver === 'undefined') return;
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const item of entries) listeners.get(item.target)?.(item.isIntersecting);
      },
      { rootMargin: '900px 0px' },
    );
    listeners.set(node, (near) => setHeight(near ? 0 : node.getBoundingClientRect().height));
    observer.observe(node);
    return () => {
      observer?.unobserve(node);
      listeners.delete(node);
    };
  }, [windowed]);
  const hidden = windowed && height > 0;
  return (
    <div id={id} className={className} ref={ref} style={hidden ? { height, flexShrink: 0 } : undefined}>
      {hidden ? null : children}
    </div>
  );
}
