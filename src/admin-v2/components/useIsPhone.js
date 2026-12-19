import { useSyncExternalStore } from 'react';

const query = window.matchMedia('(max-width: 760px)'); // same width as the phone rules in the CSS

const subscribe = (onChange) => {
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** True on phone widths, for layouts CSS alone can't switch. */
export const useIsPhone = () => useSyncExternalStore(subscribe, () => query.matches);
