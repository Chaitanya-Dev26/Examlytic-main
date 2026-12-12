import { useEffect, useRef } from 'react';
import { FOCUSABLE_SELECTOR, nextTrapIndex } from './cx.js';

/**
 * Keeps keyboard focus inside `ref` while `active`, closes on Escape, and puts
 * focus back where it was when the dialog closes.
 */
export function useFocusTrap(ref, active, onEscape) {
  const escapeRef = useRef(onEscape);
  useEffect(() => {
    escapeRef.current = onEscape;
  });

  useEffect(() => {
    if (!active) return undefined;
    const node = ref.current;
    const previous = document.activeElement;

    const focusables = () => Array.from(node?.querySelectorAll(FOCUSABLE_SELECTOR) ?? []);
    const first = node?.querySelector('[data-autofocus]') || focusables()[0] || node;
    first?.focus?.();

    const onKey = (e) => {
      if (e.key === 'Escape' && escapeRef.current) {
        e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !node) return;
      const list = focusables();
      const target = nextTrapIndex(list.indexOf(document.activeElement), list.length, e.shiftKey);
      if (target === null) return;
      e.preventDefault();
      list[target].focus();
    };

    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
    };
  }, [ref, active]);
}
