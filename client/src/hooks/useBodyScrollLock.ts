import { useEffect } from 'react';

let locks = 0;
let saved = '';

/** Stops the page behind a full-screen overlay from scrolling (Radix dialogs already do this themselves). */
export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (locks++ === 0) {
      saved = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      if (--locks === 0) document.body.style.overflow = saved;
    };
  }, [active]);
}
