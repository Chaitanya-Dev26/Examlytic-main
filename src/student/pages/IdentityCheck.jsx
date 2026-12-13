import { useCallback, useEffect, useRef, useState } from 'react';
import { LuArrowLeft, LuArrowRight, LuCamera, LuCheck, LuRotateCw } from 'react-icons/lu';
import { faceClient, captureBurst, grabFrame, openCamera } from '../../services/identityService';
import {
  BURST,
  afterStart,
  canRetryAfter,
  identityErrorMessage,
  isUnavailable,
} from '../../services/proctoring/identity';
import { Button, Modal, Spinner } from '../ui';
import './examdetails.css';

const FACE_STEPS = ['camera', 'turn', 'capturing', 'sending', 'face-done', 'result'];
const CARD_STEPS = ['id', 'id-review', 'id-sending'];
const BUSY_STEPS = ['capturing', 'sending', 'id-sending'];

/**
 * Identity check before the exam (Phase 8a, order agreed 11 Dec 2026):
 * 1. face check: a head turn the face service chooses; the service compares the
 *    face with the student's reference photo;
 * 2. ID card: a photo of the student holding the card; the service compares the
 *    card's face with the reference photo (POST /v1/identity/id-card).
 * Never a lockout: the student hears only "done" or "try again", can continue
 * after 3 failed tries or when the check can't run, and can skip the card.
 * The teacher sees the photos and every try in the attempt review.
 */
// withCard: the student registered an ID card with their first photo
// (FirstPhoto.jsx). Without one, there's no card step: face check only.
export default function IdentityCheck({ examId, name, withCard = true, onFinish, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const finishedRef = useRef(false);
  const flashRef = useRef(null);
  const [step, setStep] = useState('camera');
  const [challenge, setChallenge] = useState(null);
  const [checkId, setCheckId] = useState(null);
  const [tries, setTries] = useState(0);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState(null); // { message, canRetry, canContinue }
  const [idCard, setIdCard] = useState(null);
  const [cardNote, setCardNote] = useState('');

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

  const cancel = () => {
    stopCamera();
    onCancel();
  };

  const fail = (err) => {
    setNotice(identityErrorMessage(err));
    setStep('error');
  };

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
      await loadChallenge();
    } catch (err) {
      fail(err);
    }
  };

  useEffect(() => {
    startCamera();
    return stopCamera;
    // Opens the camera once, when the check opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const goToCard = () => {
    setNotice('');
    setStep('id');
  };

  // After the face check: the ID card step, or done when no card was registered.
  const afterFace = () => {
    if (withCard) { goToCard(); return; }
    setNotice('');
    setCardNote('');
    setStep('done');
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
      const res = await faceClient.start({ examId, token: challenge.token, frames });
      if (res?.check_id) setCheckId(res.check_id);
      const failed = res?.status === 'done' ? tries : tries + 1;
      setTries(failed);
      const next = afterStart(res, failed);
      if (next.done) {
        setStep('face-done');
        setTimeout(afterFace, withCard ? 1300 : 900);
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

  const takeCardPhoto = () => {
    const frame = grabFrame(videoRef.current, { maxWidth: 1280, quality: 0.9 });
    if (!frame) {
      setNotice("The camera isn't ready yet. Wait a second and try again.");
      return;
    }
    const flash = flashRef.current;
    if (flash) {
      flash.classList.remove('is-on');
      void flash.offsetWidth; // restart the flash
      flash.classList.add('is-on');
    }
    setNotice('');
    setIdCard(frame);
    setTimeout(() => setStep('id-review'), 250);
  };

  const sendCard = async () => {
    if (!checkId) {
      // The face check never recorded (it couldn't run): nothing to attach the card to.
      setCardNote('');
      setStep('done');
      return;
    }
    setStep('id-sending');
    try {
      await faceClient.idCard({ examId, checkId, idCard });
      setCardNote('');
      setStep('done');
    } catch (err) {
      if (err?.code === 'ID_CARD_ALREADY_SAVED') {
        setStep('done');
      } else if (err?.code === 'CHECK_EXPIRED' || err?.code === 'CHECK_NOT_FOUND') {
        setCheckId(null);
        if (await loadChallenge()) setNotice(identityErrorMessage(err));
      } else if (isUnavailable(err) || err?.code === 'TOO_MANY_TRIES' || err?.code === 'HTTP_404') {
        // HTTP_404: a face service from before 11 Dec 2026, without /v1/identity/id-card.
        setCardNote("Your ID card photo couldn't be saved. Your teacher will see that.");
        setStep('done');
      } else {
        setNotice(identityErrorMessage(err));
        setStep('id-review');
      }
    }
  };

  const skipCard = () => {
    setCardNote('You skipped the ID card photo. Your teacher will see that.');
    setStep('done');
  };

  const inFace = FACE_STEPS.includes(step);
  const inCard = CARD_STEPS.includes(step);
  const label = inFace ? (withCard ? 'Step 1 of 2 · Face check' : 'Face check') : inCard ? 'Step 2 of 2 · ID card' : step === 'done' ? 'All done' : 'Identity check';
  const showVideo = ['camera', 'turn', 'capturing', 'id'].includes(step);
  const turnLeft = /left/i.test(challenge?.challenge || challenge?.prompt || '');
  const ringFill = BURST.frames ? progress / BURST.frames : 0;

  const footer = (() => {
    switch (step) {
      case 'turn':
        return (
          <Button size="lg" onClick={runTurn} disabled={!challenge} loading={!challenge} data-autofocus>
            {challenge ? "I'm ready" : 'Getting ready…'}
          </Button>
        );
      case 'result':
        return (
          <>
            {result?.canContinue && (
              <Button variant={result.canRetry ? 'outline' : 'primary'} onClick={checkId ? afterFace : finish}>
                Continue
              </Button>
            )}
            {result?.canRetry && (
              <Button onClick={loadChallenge} data-autofocus>
                <LuRotateCw aria-hidden="true" /> Try again
              </Button>
            )}
          </>
        );
      case 'id':
        return (
          <>
            <Button variant="ghost" onClick={skipCard}>I don&rsquo;t have my ID card</Button>
            <Button size="lg" onClick={takeCardPhoto} data-autofocus>
              <LuCamera aria-hidden="true" /> Take photo
            </Button>
          </>
        );
      case 'id-review':
        return (
          <>
            <Button variant="outline" onClick={() => setStep('id')}>Retake</Button>
            <Button onClick={sendCard} data-autofocus>Use this photo</Button>
          </>
        );
      case 'done':
        return (
          <Button size="lg" onClick={finish} data-autofocus>
            Start exam <LuArrowRight aria-hidden="true" />
          </Button>
        );
      case 'error':
        return (
          <>
            <Button variant="outline" onClick={startCamera}>
              <LuRotateCw aria-hidden="true" /> Try again
            </Button>
            <Button onClick={finish} data-autofocus>
              Start the exam <LuArrowRight aria-hidden="true" />
            </Button>
          </>
        );
      default:
        return null;
    }
  })();

  return (
    <Modal
      open
      onClose={cancel}
      title="Identity check"
      description={label}
      width={560}
      dismissible={!BUSY_STEPS.includes(step) && step !== 'done'}
      footer={footer}
    >
      <div className="st-idc">
        <div className="st-idc__bars" aria-hidden="true">
          <i className={inFace ? (step === 'face-done' ? 'is-done' : 'is-active') : 'is-done'} />
          {withCard && <i className={step === 'done' ? 'is-done' : inCard ? 'is-active' : ''} />}
        </div>

        <div className={`st-idc__view${showVideo ? '' : ' is-hidden'}`}>
          <video ref={videoRef} muted playsInline />
          {(step === 'turn' || step === 'capturing') && <div className="st-idc__oval" aria-hidden="true" />}
          {step === 'id' && <div className="st-idc__card" aria-hidden="true" />}
          {step === 'turn' && challenge && (
            <div className={`st-idc__arrow${turnLeft ? '' : ' is-right'}`} aria-hidden="true">
              {turnLeft ? <LuArrowLeft /> : <LuArrowRight />}
            </div>
          )}
          {step === 'capturing' && (
            <svg className="st-idc__ring" viewBox="0 0 100 100" aria-hidden="true">
              <circle cx="50" cy="50" r="44" className="track" />
              <circle cx="50" cy="50" r="44" className="bar" style={{ strokeDashoffset: 276 * (1 - ringFill) }} />
            </svg>
          )}
          <div className="st-idc__caption" aria-live="polite">
            {step === 'camera' && 'Opening your camera…'}
            {step === 'turn' && (challenge ? challenge.prompt : 'Getting ready…')}
            {step === 'capturing' && 'Keep turning… then look back at the screen'}
            {step === 'id' && 'Hold your college ID card next to your face, photo side facing the camera'}
          </div>
          <div ref={flashRef} className="st-idc__flash" aria-hidden="true" />
        </div>

        {step === 'turn' && (
          <p className="st-idc__text">
            We compare your face with the photo your college has on file, and the turn shows it&rsquo;s really you, not a photo.
            It takes about 3 seconds.
          </p>
        )}

        {step === 'sending' && (
          <div className="st-idc__center" role="status"><Spinner /><h3>Checking…</h3></div>
        )}

        {step === 'face-done' && (
          <div className="st-idc__center" role="status">
            <span className="st-idc__ok"><LuCheck aria-hidden="true" /></span>
            <h3>Face check done</h3>
            <p>{withCard ? 'Next: your college ID card.' : 'That\u2019s all.'}</p>
          </div>
        )}

        {step === 'result' && result && <p className="st-idc__message" role="status">{result.message}</p>}

        {step === 'id-review' && idCard && (
          <>
            <img className="st-idc__still" src={`data:image/jpeg;base64,${idCard}`} alt="Your photo with your ID card" />
            <p className="st-idc__text">Can your face and the photo on your card both be seen clearly?</p>
          </>
        )}

        {step === 'id-sending' && (
          <div className="st-idc__center" role="status"><Spinner /><h3>Saving your ID card photo…</h3></div>
        )}

        {step === 'done' && (
          <div className="st-idc__center" role="status">
            <span className="st-idc__tick"><LuCheck aria-hidden="true" /></span>
            <h3>{name ? `Done, thanks ${name}` : 'Done, thanks'}</h3>
            <p>{cardNote || "You're ready to start."}</p>
          </div>
        )}

        {step === 'error' && <p className="st-idc__message" role="status">{notice}</p>}
        {notice && step !== 'error' && <p className="st-idc__notice" role="status">{notice}</p>}

        <p className="st-idc__small">
          Only your teachers see these photos; they&rsquo;re deleted after 90 days. A check that fails never stops your exam.
        </p>
      </div>
    </Modal>
  );
}
