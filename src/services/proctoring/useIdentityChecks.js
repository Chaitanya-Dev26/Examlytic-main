import { useEffect } from 'react';
import { faceClient, grabFrame } from '../identityService';
import {
  FIRST_CHECK_MS,
  NO_FRAME_RETRY_MS,
  RETRY_CHECK_MS,
  nextCheckDelayMs,
  shouldStopDuring,
} from './identity';

/**
 * Phase 8a: a quiet face check every 4-6 minutes during the exam (the face
 * service picks the next time). One frame from the exam's own webcam video goes
 * to the face service, which compares it and records the result for the
 * reviewer. The student sees nothing. It never throws and never blocks:
 * failures just wait for the next round.
 */
export function useIdentityChecks({ enabled, examId, attemptId, videoRef }) {
  useEffect(() => {
    if (!enabled || !examId || !attemptId || !faceClient.configured) return undefined;
    let stopped = false;
    let timer = null;
    const later = (ms) => {
      if (!stopped) timer = setTimeout(run, ms);
    };

    async function run() {
      if (stopped) return;
      const frame = grabFrame(videoRef?.current);
      if (!frame) {
        later(NO_FRAME_RETRY_MS);
        return;
      }
      try {
        const res = await faceClient.during({ examId, attemptId, frame });
        later(nextCheckDelayMs(res?.next_in_seconds));
      } catch (err) {
        if (shouldStopDuring(err)) return;
        later(err?.code === 'TOO_SOON' ? 60_000 : RETRY_CHECK_MS);
      }
    }

    later(FIRST_CHECK_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, examId, attemptId, videoRef]);
}
