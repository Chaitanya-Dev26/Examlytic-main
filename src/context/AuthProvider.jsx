import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import supabase from '../SupabaseClient';
import { AuthContext } from './AuthContext';
import { isMissingFunctionError } from '../services/grading';
import { DENIED_KEY, deniedFromUrl, notRegisteredMessage } from '../student/pages/signInAccess.js';

// Google sends errors back in the URL (e.g. the server refused an account that
// isn't on the roster). Keep them before the router redirects to /login.
if (typeof window !== 'undefined') {
  const denied = deniedFromUrl(window.location.search, window.location.hash);
  if (denied) {
    try { sessionStorage.setItem(DENIED_KEY, JSON.stringify(denied)); } catch { /* storage off */ }
  }
}

/**
 * Sign-in is roster only (migration 20261215000100). The server already refuses
 * unlisted accounts; this asks again so an account that still has a session
 * (hooks not enabled yet, or added before the rule) is signed out with a clear
 * message. An older database without the function, or a network error, lets the
 * person through: the server-side checks still apply.
 */
async function signInAllowed() {
  try {
    const { data, error } = await supabase.rpc('examlytic_my_sign_in_access_v1');
    if (error) {
      if (!isMissingFunctionError(error)) console.warn('[AuthContext] Sign-in access check failed:', error.message);
      return { allowed: true };
    }
    return { allowed: data?.allowed !== false, email: data?.email || '' };
  } catch (err) {
    console.warn('[AuthContext] Sign-in access check failed:', err);
    return { allowed: true };
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [role, setRole] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  // The last profile we know, per user: a network failure while looking it up
  // again (e.g. on a token refresh) must never turn an admin into a student.
  const knownRef = useRef(null);

  // Helper to fetch or create user profile in public.users
  const fetchUserProfile = useCallback(async (authUser) => {
    if (!authUser) {
      setRole(null);
      setProfile(null);
      return null;
    }

    const known = knownRef.current?.id === authUser.id ? knownRef.current : null;
    const keepKnown = () => {
      if (!known) return null;
      setRole(known.role || 'student');
      setProfile(known);
      return known;
    };
    const lookUp = () => supabase
      .from('users')
      .select('id, email, role, user_name, user_avatar')
      .eq('id', authUser.id)
      .maybeSingle();

    try {
      // 1. Try finding by auth user ID (once more after a moment if the
      //    lookup itself failed, e.g. a network blip)
      let { data: userById, error: idError } = await lookUp();
      if (idError) {
        await new Promise((r) => setTimeout(r, 1500));
        ({ data: userById, error: idError } = await lookUp());
      }

      if (!idError && userById) {
        const resolvedRole = userById.role || 'student';
        knownRef.current = userById;
        setRole(resolvedRole);
        setProfile(userById);
        return userById;
      }
      // The lookup failed (not "no such user"): keep what we knew. Never
      // create a student record because of a network error.
      if (idError) {
        console.warn('[AuthContext] Profile lookup failed; keeping the known role:', idError.message);
        const kept = keepKnown();
        if (kept) return kept;
        setRole('student');
        return null;
      }

      // 2. Fallback: try finding by email
      if (authUser.email) {
        const { data: userByEmail } = await supabase
          .from('users')
          .select('id, email, role, user_name, user_avatar')
          .eq('email', authUser.email)
          .maybeSingle();

        if (userByEmail) {
          const resolvedRole = userByEmail.role || 'student';
          knownRef.current = { ...userByEmail, id: authUser.id };
          setRole(resolvedRole);
          setProfile(userByEmail);
          return userByEmail;
        }
      }

      // 3. New user registration: insert default student record
      const defaultName = authUser.user_metadata?.full_name || 
                          authUser.user_metadata?.name || 
                          (authUser.email ? authUser.email.split('@')[0] : 'Student');
      const defaultAvatar = authUser.user_metadata?.avatar_url || null;

      const newRecord = {
        id: authUser.id,
        email: authUser.email,
        role: 'student',
        user_name: defaultName,
        user_avatar: defaultAvatar,
      };

      const { data: inserted, error: insertError } = await supabase
        .from('users')
        .upsert(newRecord, { onConflict: 'email' })
        .select('id, email, role, user_name, user_avatar')
        .maybeSingle();

      if (insertError) {
        console.warn('[AuthContext] User auto-provision notice (non-fatal):', insertError.message);
      }

      const finalProfile = inserted || newRecord;
      setRole(finalProfile.role || 'student');
      setProfile(finalProfile);
      return finalProfile;
    } catch (err) {
      console.error('[AuthContext] Error in fetchUserProfile:', err);
      // Transient error: keep the role we knew; first time only, a student.
      const kept = keepKnown();
      if (kept) return kept;
      setRole('student');
      return null;
    }
  }, []);

  // Not on the roster: remember why, sign out, and let /login explain it.
  const refuseIfNotAllowed = useCallback(async (authUser) => {
    const access = await signInAllowed();
    if (access.allowed) return false;
    try {
      sessionStorage.setItem(DENIED_KEY, JSON.stringify(notRegisteredMessage(access.email || authUser?.email || '')));
    } catch { /* storage off */ }
    // Deferred: auth methods must not run inside onAuthStateChange (supabase-js lock).
    setTimeout(() => { supabase.auth.signOut().catch(() => {}); }, 0);
    setUser(null);
    setSession(null);
    setRole(null);
    setProfile(null);
    return true;
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      setSession(currentSession);
      setUser(currentSession?.user || null);

      if (currentSession?.user) {
        if (await refuseIfNotAllowed(currentSession.user)) return;
        await fetchUserProfile(currentSession.user);
      } else {
        setRole(null);
        setProfile(null);
      }
    } catch (err) {
      console.error('[AuthContext] Error in refreshSession:', err);
    }
  }, [fetchUserProfile, refuseIfNotAllowed]);

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('[AuthContext] SignOut notice:', err);
    } finally {
      setUser(null);
      setSession(null);
      setRole(null);
      setProfile(null);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    const initializeAuth = async () => {
      try {
        // Fast-path: read cached session from localStorage immediately
        const { data: { session: initialSession }, error: sessionError } = await supabase.auth.getSession();
        
        if (sessionError) {
          console.warn('[AuthContext] Error reading initial session:', sessionError);
        }

        if (isMounted) {
          if (initialSession?.user) {
            if (await refuseIfNotAllowed(initialSession.user)) return;
            setSession(initialSession);
            setUser(initialSession.user);
            await fetchUserProfile(initialSession.user);
          } else {
            setSession(null);
            setUser(null);
            setRole(null);
            setProfile(null);
          }
        }
      } catch (err) {
        console.error('[AuthContext] Error during auth initialization:', err);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    initializeAuth();

    // Listen for all auth state changes (sign-in, token refresh, sign-out)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, currentSession) => {
        if (!isMounted) return;

        if (event === 'SIGNED_OUT') {
          setUser(null);
          setSession(null);
          setRole(null);
          setProfile(null);
          setLoading(false);
          return;
        }

        if (currentSession?.user) {
          if (await refuseIfNotAllowed(currentSession.user)) {
            setLoading(false);
            return;
          }
          setSession(currentSession);
          setUser(currentSession.user);
          await fetchUserProfile(currentSession.user);
        } else {
          setUser(null);
          setSession(null);
          setRole(null);
          setProfile(null);
        }

        setLoading(false);
      }
    );

    return () => {
      isMounted = false;
      subscription?.unsubscribe();
    };
  }, [fetchUserProfile, refuseIfNotAllowed]);

  const value = useMemo(() => ({
    user,
    session,
    role,
    profile,
    loading,
    signOut,
    refreshSession,
  }), [user, session, role, profile, loading, signOut, refreshSession]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthProvider;

