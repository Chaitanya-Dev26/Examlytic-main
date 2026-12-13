import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  LuArrowRight, LuCheck, LuCircleAlert, LuIdCard, LuLock, LuRotateCcw, LuScanFace, LuTrash2, LuUserCheck,
} from 'react-icons/lu';
import { useAuth } from '../../hooks/useAuth';
import { faceClient, faceQuickClient, captureBurst, grabFrame, openCamera } from '../../services/identityService';
import { BURST, identityErrorMessage, isUnavailable } from '../../services/proctoring/identity';
import { Banner, Button, Spinner } from '../ui';
import { PanelBrand, PanelRings } from './BrandPanel';
import { STEPS, enrollOutcome, photoOkKey } from './firstPhotoRules.js';
import { pathOf, safeReturnPath } from './returnPath.js';
import '../theme/index.css';
import './first-photo.css';

/**
 * "Add your photo" (approved mockup ui-mockups/first-photo.html, design A).
 * A student with no reference photo takes their own, once: the front photo,
 * a head turn the face service picks (a printed photo can't do it), and an
 * optional ID card photo. The face service saves it as their reference
 * (POST /v1/identity/enroll) and refuses a second one; an admin's "Ask again"
 * (delete face data) lets them take a new one. If the service can't be
 * reached, the student carries on and is asked at the next sign-in.
 */

const LABEL = { why: 'Why', photo: 'Your photo', turn: 'Head turn', card: 'ID card', review: 'Review', done: 'Done' };
const CAMERA_STEPS = new Set(['photo', 'turn', 'card']);
const dataUrl = (b64) => (b64 ? `data:image/jpeg;base64,${b64}` : '');

export default function FirstPhoto() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const next = safeReturnPath(pathOf(location.state?.from)) || '/examcode';
  const firstName = String(user?.user_metadata?.full_name || user?.user_metadata?.name || '').split(/\s+/)[0];

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [step, setStep] = useState('checking'); // checking | why | photo | turn | card | review | sending | done | down | error
  const [agreed, setAgreed] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [frames, setFrames] = useState(null);
  const [idCard, setIdCard] = useState(null);
  const [challenge, setChallenge] = useState(null);
  const [capturing, setCapturing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState('');
  const [errorText, setErrorText] = useState('');

  const markOk = useCallback(() => {
    try { if (user?.id) sessionStorage.setItem(photoOkKey(user.id), '1'); } catch { /* storage off */ }
  }, [user?.id]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  // Opened directly, or the photo was saved meanwhile: only ask when it's really needed.
  useEffect(() => {
    let cancelled = false;
    if (!faceQuickClient.configured) { navigate(next, { replace: true }); return undefined; }
    faceQuickClient.enrollment()
      .then((res) => {
        if (cancelled) return;
        if (res?.needed === false) { markOk(); navigate(next, { replace: true }); return; }
        setStep('why');
      })
      .catch((err) => { if (!cancelled) setStep(isUnavailable(err) ? 'down' : 'why'); });
    return () => { cancelled = true; };
  }, [navigate, next, markOk]);

  // ---- the camera: open for the photo, head turn and ID card; one stream throughout ----
  const startCamera = useCallback(async () => {
    if (streamRef.current) {
      if (videoRef.current && videoRef.current.srcObject !== streamRef.current) videoRef.current.srcObject = streamRef.current;
      return;
    }
    try {
      const stream = await openCamera();
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err) {
      setNotice(identityErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (CAMERA_STEPS.has(step)) void startCamera();
  }, [step, startCamera]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  // ---- the head turn: a fresh challenge from the service each time ----
  const loadChallenge = useCallback(async () => {
    setChallenge(null);
    try {
      setChallenge(await faceClient.enrollChallenge());
    } catch (err) {
      const out = enrollOutcome(null, err);
      if (out.next === 'done') { markOk(); stopCamera(); setStep('done'); return; }
      if (out.next === 'down') { stopCamera(); setStep('down'); return; }
      setNotice(out.message || identityErrorMessage(err));
    }
  }, [markOk, stopCamera]);

  useEffect(() => {
    if (step === 'turn' && !challenge && !capturing) void loadChallenge();
  }, [step, challenge, capturing, loadChallenge]);

  const takePhoto = () => {
    const shot = grabFrame(videoRef.current, { maxWidth: 1280, quality: 0.92 });
    if (!shot) { setNotice('The camera isn’t ready yet. Try again in a moment.'); return; }
    setPhoto(shot);
    setNotice('');
    setStep('turn');
  };

  const runTurn = async () => {
    if (!challenge || capturing) return;
    setNotice('');
    setProgress(0);
    setCapturing(true);
    const shots = await captureBurst(videoRef.current, BURST, setProgress);
    setCapturing(false);
    if (shots.length < 3) { setNotice('The camera stopped sending pictures. Try again.'); return; }
    setFrames(shots);
    setStep('card');
  };

  const takeCard = () => {
    const shot = grabFrame(videoRef.current, { maxWidth: 1280, quality: 0.9 });
    if (!shot) { setNotice('The camera isn’t ready yet. Try again in a moment.'); return; }
    setIdCard(shot);
    setNotice('');
    setStep('review');
  };

  const send = async () => {
    setStep('sending');
    setNotice('');
    let out;
    try {
      const res = await faceClient.enroll({ token: challenge?.token, photo, frames, idCard });
      out = enrollOutcome(res);
    } catch (err) {
      out = enrollOutcome(null, err);
    }
    if (out.next === 'done') { markOk(); stopCamera(); setStep('done'); return; }
    if (out.next === 'down') { stopCamera(); setStep('down'); return; }
    if (out.next === 'error') { setErrorText(out.message); setStep('error'); return; }
    // Take the photo or the head turn again (a used challenge can't be sent twice).
    setNotice(out.message);
    setChallenge(null);
    setFrames(null);
    if (out.next === 'photo') setPhoto(null);
    setStep(out.next);
  };

  const retake = () => {
    setPhoto(null); setFrames(null); setIdCard(null); setChallenge(null); setNotice('');
    setStep('photo');
  };

  const goOn = () => navigate(next, { replace: true });

  // ---- the page ----
  const at = STEPS.indexOf(step === 'sending' || step === 'error' ? 'review' : step);
  const showCamera = CAMERA_STEPS.has(step);

  return (
    <div className="student st-fp">
      <aside className="st-panel st-fp__side">
        <PanelRings />
        <PanelBrand />
        <div className="st-fp__hello">
          <h1>{firstName ? `Welcome, ${firstName}` : 'Welcome'}</h1>
          <p>One quick setup before your first exam.</p>
        </div>
        <ol className="st-fp__steps" aria-label="Steps">
          {STEPS.map((key, i) => {
            const done = at > i || step === 'done';
            const on = at === i && step !== 'done';
            return (
              <li key={key} className={on ? 'is-on' : done ? 'is-done' : undefined} aria-current={on ? 'step' : undefined}>
                <b>{done ? <LuCheck aria-hidden="true" /> : i + 1}</b>
                {LABEL[key]}
                {key === 'card' && <small>optional</small>}
              </li>
            );
          })}
        </ol>
        <div className="st-fp__foot">Exams powered by Examlytic</div>
      </aside>

      <main className="st-fp__main">
        {step === 'checking' && (
          <div className="st-fp__center" role="status"><Spinner /> Checking…</div>
        )}

        {step === 'why' && (
          <section className="st-fp__text st-in">
            <div className="st-fp__kick">One-time setup</div>
            <h2>Add your photo</h2>
            <p className="st-fp__lead">Your college uses it to confirm it&rsquo;s really you when you take an exam. It takes about a minute, and you only do it once.</p>
            <ul className="st-fp__list">
              <li><span><LuUserCheck aria-hidden="true" /></span><div>Used only to confirm it&rsquo;s you in exams<small>Compared with your camera during exams. A mismatch is checked by a teacher; it never stops your exam.</small></div></li>
              <li><span><LuLock aria-hidden="true" /></span><div>Stored privately<small>Only your college&rsquo;s exam team can see it.</small></div></li>
              <li><span className="st-fp__once">1×</span><div>Asked once<small>You won&rsquo;t be asked again. If it needs changing, your teacher can ask you for a new one.</small></div></li>
              <li><span><LuTrash2 aria-hidden="true" /></span><div>Deleted when you leave<small>Your college removes it when your account is closed.</small></div></li>
            </ul>
            <label className="st-fp__agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              I agree to my photo being stored and used to confirm my identity in my college&rsquo;s exams.
            </label>
            <div className="st-fp__row">
              <Button size="lg" disabled={!agreed} onClick={() => setStep('photo')}>Continue <LuArrowRight aria-hidden="true" /></Button>
            </div>
          </section>
        )}

        {showCamera && (
          <section className="st-fp__two">
            <div className={`st-fp__cam${step === 'turn' && capturing ? ' is-turning' : ''}`}>
              <video ref={videoRef} autoPlay muted playsInline />
              <span className={`st-fp__oval${step !== 'photo' ? ' is-ok' : ''}`} aria-hidden="true" />
              {step === 'card' && <span className="st-fp__cardbox" aria-hidden="true">ID card</span>}
              {step === 'turn' && challenge && (
                <span className="st-fp__tip" aria-hidden="true">{capturing ? 'Turning… keep going' : challenge.prompt}</span>
              )}
            </div>
            <div className="st-fp__text st-in" key={step}>
              {step === 'photo' && (
                <>
                  <div className="st-fp__kick">Step 1 of 3</div>
                  <h2>Look at the camera</h2>
                  <p className="st-fp__lead">Fit your face in the oval, with light in front of you. Glasses are fine; take off caps and masks.</p>
                  <ul className="st-fp__tips">
                    <li>Only you in the picture</li>
                    <li>Face inside the oval, looking straight ahead</li>
                    <li>Light in front of you, not behind</li>
                  </ul>
                </>
              )}
              {step === 'turn' && (
                <>
                  <div className="st-fp__kick">Step 2 of 3</div>
                  <h2>{challenge ? challenge.prompt : 'Getting ready…'}</h2>
                  <p className="st-fp__lead">Then back to the middle. This shows it&rsquo;s really you in front of the camera, not a photo. The direction is picked at random.</p>
                  {capturing && (
                    <div className="st-fp__bar" aria-hidden="true"><i style={{ transform: `scaleX(${progress / BURST.frames})` }} /></div>
                  )}
                </>
              )}
              {step === 'card' && (
                <>
                  <div className="st-fp__kick">Step 3 of 3 · optional</div>
                  <h2>Hold up your college ID card</h2>
                  <p className="st-fp__lead">Next to your face, photo side to the camera. Your teacher uses it to check the photo is yours.</p>
                  <p className="st-fp__fine">Don&rsquo;t have it with you? You can skip this; your teacher will see that it was skipped.</p>
                </>
              )}

              {notice && <Banner tone="warning" title={notice} />}

              <div className="st-fp__row">
                {step === 'photo' && <Button size="lg" onClick={takePhoto}>Take photo</Button>}
                {step === 'turn' && (
                  <Button size="lg" onClick={runTurn} disabled={!challenge || capturing}>
                    {capturing ? 'Turning…' : 'Start the head turn'}
                  </Button>
                )}
                {step === 'card' && (
                  <>
                    <Button size="lg" onClick={takeCard}><LuIdCard aria-hidden="true" /> Take photo</Button>
                    <Button variant="ghost" onClick={() => { setIdCard(null); setNotice(''); setStep('review'); }}>Skip</Button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {(step === 'review' || step === 'sending' || step === 'error') && (
          <section className="st-fp__two">
            <div className="st-fp__pics">
              <figure><img className="is-mirror" src={dataUrl(photo)} alt="Your photo" /><figcaption>Your photo</figcaption></figure>
              <figure>
                {idCard ? <img src={dataUrl(idCard)} alt="Your ID card photo" /> : <span className="st-fp__none">No ID card</span>}
                <figcaption>ID card</figcaption>
              </figure>
            </div>
            <div className="st-fp__text st-in">
              <div className="st-fp__kick">Almost done</div>
              <h2>Use this photo?</h2>
              <p className="st-fp__lead">Check your face is clear and not cut off. After this, only your teacher can ask you for a new one.</p>
              {step === 'error' && <Banner tone="danger" title={errorText} />}
              <div className="st-fp__row">
                <Button size="lg" onClick={send} loading={step === 'sending'} disabled={step === 'sending'}>
                  {step === 'sending' ? 'Saving…' : 'Use this photo'}
                </Button>
                <Button variant="outline" onClick={retake} disabled={step === 'sending'}><LuRotateCcw aria-hidden="true" /> Retake</Button>
              </div>
            </div>
          </section>
        )}

        {step === 'done' && (
          <section className="st-fp__center st-in">
            <span className="st-fp__big is-ok"><LuCheck aria-hidden="true" /></span>
            <h2>Your photo is saved</h2>
            <p className="st-fp__lead">You won&rsquo;t be asked again. Next, enter the exam code from your teacher.</p>
            <Button size="lg" onClick={goOn}>Continue <LuArrowRight aria-hidden="true" /></Button>
          </section>
        )}

        {step === 'down' && (
          <section className="st-fp__center st-in">
            <span className="st-fp__big is-warn"><LuCircleAlert aria-hidden="true" /></span>
            <h2>We couldn&rsquo;t reach the photo check</h2>
            <p className="st-fp__lead">It&rsquo;s not your fault. Carry on to your exam; we&rsquo;ll ask for your photo the next time you sign in.</p>
            <div className="st-fp__row st-fp__row--center">
              <Button size="lg" onClick={goOn}>Continue <LuArrowRight aria-hidden="true" /></Button>
              <Button variant="outline" onClick={() => { setStep('checking'); window.location.reload(); }}>
                <LuScanFace aria-hidden="true" /> Try again
              </Button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
