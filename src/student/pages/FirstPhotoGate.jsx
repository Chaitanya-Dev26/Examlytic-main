import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import Loader from '../../Components/common/Loader';
import { faceQuickClient } from '../../services/identityService';
import { gateDecision, photoOkKey } from './firstPhotoRules.js';

/**
 * In front of the student check-in pages: a student with no reference photo
 * goes to "Add your photo" (/welcome/photo) first, once. Not on the exam page
 * itself (a running exam is never interrupted). If the face service can't
 * answer, the page opens and the student is asked next time.
 */
export default function FirstPhotoGate({ children }) {
  const { user, role } = useAuth();
  const location = useLocation();
  const [status, setStatus] = useState(null); // null | 'needed' | 'not_needed' | 'error'
  let cachedOk = false;
  try { cachedOk = Boolean(user?.id && sessionStorage.getItem(photoOkKey(user.id))); } catch { /* storage off */ }
  const onExamPage = /\/attempt\/?$/.test(location.pathname);
  const decision = onExamPage ? 'pass' : gateDecision({ role, configured: faceQuickClient.configured, cachedOk, status });

  useEffect(() => {
    if (decision !== 'check') return undefined;
    let cancelled = false;
    faceQuickClient.enrollment()
      .then((res) => {
        if (cancelled) return;
        if (res?.needed === false) {
          try { sessionStorage.setItem(photoOkKey(user.id), '1'); } catch { /* storage off */ }
          setStatus('not_needed');
        } else {
          setStatus(res?.needed === true ? 'needed' : 'error');
        }
      })
      .catch(() => { if (!cancelled) setStatus('error'); });
    return () => { cancelled = true; };
  }, [decision, user?.id]);

  if (decision === 'check') return <Loader fullPage message="Getting things ready" />;
  if (decision === 'ask') return <Navigate to="/welcome/photo" replace state={{ from: location }} />;
  return children;
}
