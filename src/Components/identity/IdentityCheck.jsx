import { useCallback, useEffect, useRef, useState } from 'react';
import { FaArrowRight, FaIdCard, FaRedo, FaUserCheck } from 'react-icons/fa';
import { faceClient, captureBurst, grabFrame, openCamera } from '../../services/identityService';
import {
  BURST,
  afterStart,
  canRetryAfter,
  identityErrorMessage,
  isUnavailable,
} from '../../services/proctoring/identity';
import './IdentityCheck.css';

/**
 * Phase 8a identity check before the exam (docs/proctoring/ANTI-CHEATING-PLAN.md):
 * 1. a photo of the student holding their college ID card;
 * 2. a head turn the face service chooses.
 * Never a lockout: the student is told only "done" or "try again", and can
 * always continue (after 3 failed tries, or when the check can't run). The
 * teacher sees the photos and every try in the attempt review.
 *
 * Uses the intro page's modal styles (ExamIntro.css) plus IdentityCheck.css.
 */
export default function IdentityCheck({ examId, onFinish, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const finishedRef = useRef(false);
  const [step, setStep] = useState('camera'); // camera | id | id-review | turn | capturing | sending | result | done | error
  const [idCard, setIdCard] = useState(null);
  const [idCardSaved, setIdCardSaved] = useState(false);
  const [challenge, setChallenge] = useState(null);
  const [tries, setTries] = useState(0);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState(null); // { message, canRetry, canContinue }

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    stopCamera();
    onFinish();
  }, [onFinish]);

  const fail = (err) => {
    setNotice(identityErrorMessage(err));
    setStep('error');
  };

  const startCamera = async () => {
    setNotice('');
    setStep('camera');
    try {
      const stream = await openCamera();
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setStep('id');
    } catch (err) {
      fail(err);
    }
  };

  useEffect(() => {
    startCamera();
    return stopCamera;
    // startCamera only once, on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A new head turn from the server; false when the check can't run. */
  const loadChallenge = async () => {
    setChallenge(null);
    setStep('turn');
    try {
      setChallenge(await faceClient.challenge(examId));
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  };

  const takeIdPhoto = () => {
    const frame = grabFrame(videoRef.current, { maxWidth: 1280, quality: 0.9 });
    if (!frame) {
      setNotice('The camera isn\'t ready yet. Wait a second and try again.');
      return;
    }
    setNotice('');
    setIdCard(frame);
    setStep('id-review');
  };

  const skipIdCard = () => {
    setIdCard(null);
    loadChallenge();
  };

  const runTurn = async () => {
    if (!challenge) return;
    setNotice('');
    setProgress(0);
    setStep('capturing');
    const frames = await captureBurst(videoRef.current, BURST, setProgress);
    if (frames.length < 3) {
      setNotice('The camera stopped sending pictures. Try again.');
      loadChallenge();
      return;
    }
    setStep('sending');
    try {
      const res = await faceClient.start({
        examId,
        token: challenge.token,
        frames,
        idCard: idCardSaved ? null : idCard,
      });
      if (res?.id_card_saved) setIdCardSaved(true);
      const failed = res?.status === 'done' ? tries : tries + 1;
      setTries(failed);
      const next = afterStart(res, failed);
      if (next.done) {
        setStep('done');
        setTimeout(finish, 1200);
        return;
      }
      setResult(next);
      setStep('result');
    } catch (err) {
      if (canRetryAfter(err)) {
        if (await loadChallenge()) setNotice(identityErrorMessage(err));
        return;
      }
      if (err?.code === 'TOO_MANY_TRIES' || isUnavailable(err)) {
        fail(err);
        return;
      }
      setResult({ message: identityErrorMessage(err), canRetry: true, canContinue: false });
      setStep('result');
    }
  };

  const showVideo = ['camera', 'id', 'turn', 'capturing'].includes(step);
  const stepNumber = ['id', 'id-review'].includes(step) ? 1 : 2;

  return (
    <div className="tech-modal-overlay">
      <div className="tech-modal-content idc" role="dialog" aria-modal="true" aria-labelledby="idc-title">
        <div className="tech-modal-header">
          <h3 id="idc-title">Identity check</h3>
          {!['capturing', 'sending', 'done'].includes(step) && (
            <button className="close-modal-btn" onClick={() => { stopCamera(); onCancel(); }} aria-label="Close">&times;</button>
          )}
        </div>

        <div className="tech-modal-body">
          {!['error', 'done'].includes(step) && (
            <ol className="idc-steps" aria-label="Steps">
              <li className={stepNumber === 1 ? 'is-current' : 'is-done'}><FaIdCard /> ID card photo</li>
              <li className={stepNumber === 2 ? 'is-current' : ''}><FaUserCheck /> Head turn</li>
            </ol>
          )}

          <div className={`idc-camera ${showVideo ? '' : 'is-hidden'}`}>
            <video ref={videoRef} muted playsInline className="idc-video" />
            {step === 'capturing' && (
              <div className="idc-progress" aria-hidden="true">
                <span style={{ transform: `scaleX(${progress / BURST.frames})` }} />
              </div>
            )}
          </div>

          {step === 'camera' && <p className="idc-text">Opening your camera…</p>}

          {step === 'id' && (
            <p className="idc-text">
              Hold your <strong>college ID card</strong> next to your face, with its photo facing the camera, then take the photo.
            </p>
          )}

          {step === 'id-review' && (
            <>
              <img className="idc-still" src={`data:image/jpeg;base64,${idCard}`} alt="Your photo with your ID card" />
              <p className="idc-text">Can your face and the card&apos;s photo both be seen?</p>
            </>
          )}

          {(step === 'turn' || step === 'capturing') && (
            <p className="idc-prompt" aria-live="polite">
              {!challenge ? 'Getting ready…' : step === 'capturing' ? 'Turn slowly… and back.' : challenge.prompt}
            </p>
          )}

          {step === 'sending' && <p className="idc-text" aria-live="polite">Checking…</p>}

          {step === 'result' && result && (
            <p className="idc-message" role="status">{result.message}</p>
          )}

          {step === 'done' && (
            <p className="idc-done" role="status"><FaUserCheck /> Done. Starting the exam…</p>
          )}

          {step === 'error' && <p className="idc-message" role="status">{notice}</p>}

          {notice && step !== 'error' && <p className="idc-notice" role="status">{notice}</p>}

          <p className="idc-small">
            Only your teachers see these photos; they are deleted after 90 days. A check that fails never stops your exam.
          </p>
        </div>

        <div className="tech-modal-footer">
          {step === 'id' && (
            <>
              <button className="btn-close-modal-footer" onClick={skipIdCard}>I don&apos;t have my ID card</button>
              <button className="btn-enter-room active" onClick={takeIdPhoto}>Take photo</button>
            </>
          )}
          {step === 'id-review' && (
            <>
              <button className="btn-close-modal-footer" onClick={() => setStep('id')}><FaRedo className="idc-icon" /> Retake</button>
              <button className="btn-enter-room active" onClick={loadChallenge}>Use this photo <FaArrowRight className="arrow-icon" /></button>
            </>
          )}
          {step === 'turn' && (
            <button className="btn-enter-room active" disabled={!challenge} style={{ opacity: challenge ? 1 : 0.5 }} onClick={runTurn}>
              Start
            </button>
          )}
          {step === 'result' && result && (
            <>
              {result.canContinue && (
                <button className={result.canRetry ? 'btn-close-modal-footer' : 'btn-enter-room active'} onClick={finish}>
                  Start the exam
                </button>
              )}
              {result.canRetry && (
                <button className="btn-enter-room active" onClick={loadChallenge}><FaRedo className="idc-icon" /> Try again</button>
              )}
            </>
          )}
          {step === 'error' && (
            <>
              <button className="btn-close-modal-footer" onClick={startCamera}><FaRedo className="idc-icon" /> Try again</button>
              <button className="btn-enter-room active" onClick={finish}>Start the exam <FaArrowRight className="arrow-icon" /></button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
