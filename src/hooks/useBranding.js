import { useEffect, useState } from 'react';
import supabase from '../SupabaseClient';

/**
 * Institution name + logo from Settings (get_workspace_branding_v1, readable
 * before sign-in so the login page can show it). Loaded once per page load.
 * Resolves { institution, logo_url }; empty values when not set or offline.
 *
 * Only a real answer is cached. A failed call (offline, or made while
 * sign-in was still finishing) is not remembered, so the next page that asks
 * tries again instead of showing "Examlytic" for the rest of the session.
 */
const EMPTY = { institution: '', logo_url: null };
let cached = null;
let pending = null;

/** fresh: ask the server again even when an answer is cached. */
export function loadBranding({ fresh = false } = {}) {
  if (cached && !fresh) return Promise.resolve(cached);
  if (!pending) {
    pending = supabase
      .rpc('get_workspace_branding_v1')
      .then(({ data, error }) => {
        if (error) throw error;
        cached = { institution: data?.institution || '', logo_url: data?.logo_url || null };
        return cached;
      })
      .catch(() => cached || EMPTY)
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

export function useBranding() {
  const [branding, setBranding] = useState(cached || EMPTY);
  useEffect(() => {
    let alive = true;
    loadBranding().then((b) => alive && setBranding(b));
    return () => {
      alive = false;
    };
  }, []);
  return branding;
}
