import { useLayoutEffect } from 'react';

// Safari can pan the visual viewport instead of resizing the page above the keyboard.
export function useMobileViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (viewport.scale !== 1) return; // Leave pinch zoom to the browser.
      root.style.setProperty('--screen-height', viewport.height + 'px');
      root.style.setProperty('--screen-top', viewport.offsetTop + 'px');
      root.classList.toggle('short-screen', viewport.height < 480);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      root.style.removeProperty('--screen-height');
      root.style.removeProperty('--screen-top');
      root.classList.remove('short-screen');
    };
  }, []);
}
