import { useEffect } from 'react';

/**
 * Stops the page scrolling behind an open dialog.
 *
 * COUNTED, because dialogs stack. Each one used to remember the overflow it
 * found and put it back on closing, but a dialog opened over another finds
 * "hidden" - and if that was the value restored last, the page stayed locked
 * after every dialog had closed, on whichever screen came next.
 */
let locks = 0;

export function useBodyScrollLock(active = true) {
  useEffect(() => {
    if (!active) return undefined;
    locks += 1;
    document.body.style.overflow = 'hidden';
    return () => {
      locks -= 1;
      if (locks === 0) document.body.style.overflow = '';
    };
  }, [active]);
}

export default useBodyScrollLock;
