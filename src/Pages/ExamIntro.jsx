import { useParams, useNavigate, useOutletContext } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import {
  LuArrowRight,
  LuCheck,
  LuClipboardCopy,
  LuClock,
  LuListChecks,
  LuMaximize,
  LuMonitor,
  LuRotateCw,
  LuScanFace,
  LuUndo2,
  LuVideo,
} from "react-icons/lu";
import supabase from "../SupabaseClient";
import { enterFullscreen, exitFullscreen } from "../utils/fullscreen.js";
import { releaseScreenShare } from "../services/proctoring/screenShare.js";
import Loader from "../Components/common/Loader";
import { getDisplayInstructions, resolveExamConfigFlag } from "../utils/examConfig";
import { consentFor } from "../services/proctoring/identity";
import { faceClient, faceQuickClient } from "../services/identityService";
import { idCardRegistered } from "../student/pages/firstPhotoRules.js";
import { useAuth } from "../hooks/useAuth";
import { findTakenAttempt } from "../services/attemptAccess";
import { Banner, Button, Modal, StatusPill, StudentShell, displayName } from "../student/ui";
import CheckInSteps from "../student/pages/CheckInSteps";
import IdentityCheck from "../student/pages/IdentityCheck";
import { closingInfo, examFacts, formatCountdown } from "../student/pages/examDetails.js";
import "../student/pages/examdetails.css";
import { markStep, passKey } from "../student/pages/checkInPass.js";

const RING = 302; // circumference of the closing ring (r = 48)
const DONUT_R = 62;
const DONUT_C = 2 * Math.PI * DONUT_R;

const formatTime = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const formatDay = (d) => {
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? `today at ${formatTime(d)}` : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} at ${formatTime(d)}`;
};

/** Ring of one segment per question; the first `pass` segments are dark (needed to pass). */
function QuestionDonut({ count, pass }) {
  const n = Math.min(count, 60);
  const passN = pass === null ? n : Math.round((pass * n) / Math.max(count, 1));
  const step = DONUT_C / Math.max(n, 1);
  const gap = n > 40 ? 1.5 : n > 1 ? 3 : 0;
  return (
    <div className="st-ed__donut" role="img" aria-label={pass === null ? `${count} questions` : `${count} questions, ${pass} correct needed to pass`}>
      <svg viewBox="0 0 156 156">
        {Array.from({ length: n }, (_, i) => (
          <circle
            key={i}
            className={`seg ${i < passN ? 'is-pass' : 'is-rest'}`}
            cx="78"
            cy="78"
            r={DONUT_R}
            strokeDasharray={`${Math.max(step - gap, 1)} ${DONUT_C}`}
            strokeDashoffset={-i * step}
            style={{ animationDelay: `${Math.min(i * 25, 900)}ms` }}
          />
        ))}
      </svg>
      <div className="st-ed__donut-mid"><b>{count}</b><span>{count === 1 ? 'question' : 'questions'}</span></div>
    </div>
  );
}

/** "Closes in" ring, ticking every second. */
function ClosingRing({ exam }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const info = closingInfo({ endAt: exam.end_at, startAt: exam.start_at, durationMinutes: exam.duration_minutes, now });
  if (!info) return null;
  return (
    <div className={`st-ed__closes${info.urgent ? ' is-urgent' : ''}`} role="timer" aria-label={`Time left to start: ${formatCountdown(info.secondsLeft)}`}>
      <div className="st-ed__ring">
        <svg viewBox="0 0 110 110" aria-hidden="true">
          <circle className="track" cx="55" cy="55" r="48" />
          <circle className="left" cx="55" cy="55" r="48" style={{ strokeDashoffset: RING * (1 - info.fraction) }} />
        </svg>
        <div className="st-ed__ring-val"><b>{formatCountdown(info.secondsLeft)}</b><span>left to start</span></div>
      </div>
      <div>
        <div className="st-ed__muted" style={{ margin: 0 }}>{info.closed ? 'Closed' : 'Closes'}</div>
        <div className="st-ed__closes-at">{formatDay(info.closesAt)}</div>
        <div className="st-ed__closes-note">
          {info.closed
            ? 'This exam can no longer be started.'
            : info.urgent
              ? 'Start soon. Once you start, you get the full time.'
              : exam.duration_minutes
                ? `Once you start, you get the full ${exam.duration_minutes} min`
                : 'Once you start, you get the full time'}
        </div>
      </div>
    </div>
  );
}

export default function ExamIntro() {
  const { id } = useParams();
  const navigate = useNavigate();
  // The device check's screen share is kept for the exam page. Leaving this
  // page any other way stops it (deferred for React's dev double-mount).
  const startingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      setTimeout(() => {
        if (!mountedRef.current && !startingRef.current) releaseScreenShare();
      }, 0);
    };
  }, []);
  const { exam } = useOutletContext() || {};
  const { user, profile } = useAuth();
  const [passPercentage, setPassPercentage] = useState(null);
  const [showTechModal, setShowTechModal] = useState(false);
  // Consent (Phase 6): shown before entering; saved with its version and time.
  const [showConsent, setShowConsent] = useState(false);
  const consentCancelledRef = useRef(false); // consent closed while it was saving
  // Past the closing time: no Start (the server would refuse it anyway).
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!exam?.end_at) return undefined;
    const check = () => {
      const info = closingInfo({ endAt: exam.end_at, startAt: exam.start_at, durationMinutes: exam.duration_minutes, now: Date.now() });
      setClosed(Boolean(info?.closed));
    };
    check();
    const t = setInterval(check, 1000);
    return () => clearInterval(t);
  }, [exam?.end_at, exam?.start_at, exam?.duration_minutes]);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentError, setConsentError] = useState('');
  const [savingConsent, setSavingConsent] = useState(false);
  // Identity check (Phase 8a): after consent, before entering. Only when the
  // exam has the setting on and this site has a face service.
  const [showIdentity, setShowIdentity] = useState(false);
  // Did the student register an ID card with their first photo? Only then does
  // the identity check ask for the card (null = not known yet: no card step).
  const [cardRegistered, setCardRegistered] = useState(null);
  const [countdown, setCountdown] = useState(null); // 3, 2, 1 before the exam screen
  // Each student gets one attempt. If it's already taken, say so here
  // instead of letting "Start exam" silently bounce to the done page.
  const [taken, setTaken] = useState(null); // { at, status }

  useEffect(() => {
    let cancelled = false;
    // One attempt per exam: the shared check asks the server first and falls back
    // to the old browser check (src/services/attemptAccess.js).
    findTakenAttempt(id)
      .then((past) => {
        if (!cancelled && past) setTaken({ at: past.at || new Date().toISOString(), status: past.status });
      })
      .catch((err) => console.error("Error checking the attempt:", err));
    return () => { cancelled = true; };
  }, [id]);

  useEffect(() => {
    if (!id) return;
    // pass_percentage is a readable exams column (migration 20261130000100).
    supabase.from('exams').select('pass_percentage').eq('id', id).maybeSingle()
      .then(({ data }) => setPassPercentage(data?.pass_percentage ?? null));
  }, [id]);

  // 3, 2, 1, then the exam screen.
  useEffect(() => {
    if (countdown === null) return undefined;
    if (countdown <= 0) {
      startingRef.current = true;
      // Check-in pass, step 2: agreed and started (src/student/pages/checkInPass.js).
      try { sessionStorage.setItem(passKey(id), markStep(sessionStorage.getItem(passKey(id)), 'agreed')); } catch { /* storage off */ }
      navigate(`/exam/${id}/attempt`);
      return undefined;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 700);
    return () => clearTimeout(t);
  }, [countdown, id, navigate]);

  const wantsIdentity = Boolean(exam) && faceClient.configured && resolveExamConfigFlag(exam, 'identity_check', false);
  useEffect(() => {
    if (!wantsIdentity) return undefined;
    let cancelled = false;
    faceQuickClient.enrollment()
      .then((res) => { if (!cancelled) setCardRegistered(idCardRegistered(res)); })
      .catch(() => { if (!cancelled) setCardRegistered(false); });
    return () => { cancelled = true; };
  }, [wantsIdentity]);

  if (!exam) {
    return <Loader fullPage message="Opening the exam" detail="Getting the exam details and rules." />;
  }

  const identityOn = faceClient.configured && resolveExamConfigFlag(exam, 'identity_check', false);
  const webcamOn = resolveExamConfigFlag(exam, 'webcam_proctoring');
  const consent = consentFor(identityOn);
  const facts = examFacts({ questionCount: exam.question_count, durationMinutes: exam.duration_minutes, passPercentage });
  const displayInstructions = getDisplayInstructions(exam.instructions); // never the ---CONFIG--- payload
  const firstName = displayName(profile, user).split(' ')[0];

  const handleStart = () => {
    setConsentChecked(false);
    setConsentError('');
    setShowConsent(true);
  };

  // Called from a click (identity check's last button, or acceptAndStart):
  // fullscreen must be asked inside the click, so the countdown and the exam open in it.
  const enterRoom = () => {
    void enterFullscreen();
    setShowIdentity(false);
    setCountdown(3);
  };

  // "Not yet" or Escape, also while the agreement is being saved: then the
  // exam must not start when the save finishes.
  const closeConsent = () => {
    consentCancelledRef.current = true;
    setShowConsent(false);
    if (savingConsent) void exitFullscreen();
  };

  const acceptAndStart = async () => {
    // First thing in the click, before any await: browsers only allow fullscreen here.
    void enterFullscreen();
    consentCancelledRef.current = false;
    setConsentError('');
    setSavingConsent(true);
    const { error } = await supabase.rpc('record_exam_consent_v1', { p_exam_id: id, p_version: consent.version });
    setSavingConsent(false);
    if (consentCancelledRef.current) {
      void exitFullscreen();
      return;
    }
    // A database without migration 20261208000100 has no such function:
    // let the student in rather than blocking the exam.
    if (error && error.code !== 'PGRST202' && error.code !== '42883') {
      setConsentError('We couldn\'t save your agreement. Check your connection and try again.');
      return;
    }
    setShowConsent(false);
    if (identityOn) setShowIdentity(true);
    else enterRoom();
  };

  const takenText = taken && (taken.status === 'expired'
    ? { tone: 'warning', title: 'Your time ran out', body: `You started this exam on ${new Date(taken.at).toLocaleString()}, and the time ran out before it was submitted. If something went wrong (a power cut, a crash), ask your teacher: they can allow a retake.` }
    : taken.status === 'terminated'
      ? { tone: 'warning', title: 'Your proctor ended this exam', body: `It was ended on ${new Date(taken.at).toLocaleString()}. Ask your teacher if you think this was a mistake.` }
      : { tone: 'success', title: 'You already submitted this exam', body: `on ${new Date(taken.at).toLocaleString()}.` });

  const statusPill = !taken
    ? (closed ? <StatusPill tone="neutral">Closed</StatusPill> : <StatusPill tone="success" dot>Open now</StatusPill>)
    : taken.status === 'completed'
      ? <StatusPill tone="neutral">Submitted</StatusPill>
      : <StatusPill tone="warning">{taken.status === 'expired' ? 'Time ran out' : 'Ended'}</StatusPill>;

  const rules = [
    { Icon: LuVideo, title: 'Camera and microphone', text: webcamOn ? 'Recorded for the whole exam. The camera also notes things like a phone or another person in view.' : 'Recorded for the whole exam.' },
    { Icon: LuMonitor, title: 'Your entire screen', text: 'Shared and recorded.' },
    { Icon: LuMaximize, title: 'Fullscreen and tabs', text: 'Leaving fullscreen or switching to other tabs and apps is recorded.' },
    { Icon: LuClipboardCopy, title: 'Copy and paste', text: 'Text you copy or paste is recorded.' },
    identityOn && { Icon: LuScanFace, title: 'Identity check', text: cardRegistered
      ? 'Before you start: a short face check, then a photo of your college ID card. Both are compared with the photo your college has on file. Quiet face checks continue during the exam.'
      : 'Before you start: a short face check, compared with the photo your college has on file. Quiet face checks continue during the exam.' },
    { Icon: LuUndo2, title: 'Back button', text: 'Pressing Back submits your exam, so don\'t.' },
  ].filter(Boolean);

  return (
    <StudentShell nav={<CheckInSteps current="rules" identity={identityOn} />}>
      <section className="st-ed__hero st-ed__in">
        <div className="st-ed__title">
          <div className="st-ed__pills">
            {exam.subject && <StatusPill tone="primary">{exam.subject}</StatusPill>}
            {exam.code && <StatusPill tone="neutral">{exam.code}</StatusPill>}
            {statusPill}
          </div>
          <h1>{exam.title || 'Untitled exam'}</h1>
          <div className="st-ed__meta">
            <div className="st-ed__meta-item">
              <LuClock aria-hidden="true" />
              <div><b>{exam.duration_minutes ? `${exam.duration_minutes} min` : 'No time limit set'}</b><span>Your time once you start</span></div>
            </div>
            {facts.count > 0 && (
              <div className="st-ed__meta-item">
                <LuListChecks aria-hidden="true" />
                <div><b>{facts.count} {facts.count === 1 ? 'question' : 'questions'}</b><span>Marks shown on each</span></div>
              </div>
            )}
            <div className="st-ed__meta-item">
              <LuRotateCw aria-hidden="true" />
              <div><b>One attempt</b><span>Can&rsquo;t be restarted</span></div>
            </div>
          </div>
        </div>
        {!taken && exam.end_at && <ClosingRing exam={exam} />}
      </section>

      <div className="st-ed__cols">
        <div className="st-ed__stack">
          {facts.count > 0 && (
            <section className="st-ed__card st-ed__in d1" aria-labelledby="ed-q">
              <div className="st-ed__card-head">
                <h2 id="ed-q">What&rsquo;s in the exam</h2>
              </div>
              <div className="st-ed__chart">
                <QuestionDonut count={facts.count} pass={facts.passCount} />
                <div className="st-ed__legend">
                  {facts.passCount !== null && (
                    <div className="st-ed__legend-row">
                      <i style={{ background: 'var(--color-primary)' }} />
                      <div><b>Pass mark</b><span>{facts.passCount} of {facts.count} correct</span></div>
                      <strong>{facts.passPercent}%</strong>
                    </div>
                  )}
                  <div className="st-ed__legend-row">
                    <i style={{ background: facts.passCount !== null ? 'var(--color-primary-20)' : 'var(--color-primary)' }} />
                    <div><b>Every question counts the same</b><span>Answer all of them; there&rsquo;s no penalty for a wrong answer</span></div>
                    <strong>{facts.count}</strong>
                  </div>
                  {facts.perQuestion && (
                    <div className="st-ed__legend-row">
                      <i style={{ background: 'transparent' }} />
                      <div><b>Time per question</b><span>{exam.duration_minutes} min for {facts.count} questions</span></div>
                      <strong>{facts.perQuestion}</strong>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          <section className="st-ed__card st-ed__in d2" aria-labelledby="ed-i">
            <h2 id="ed-i" style={{ marginBottom: 14 }}>Instructions from your teacher</h2>
            <div className="st-ed__prose">
              {displayInstructions
                ? displayInstructions.split('\n').filter((p) => p.trim()).map((para, i) => <p key={i}>{para}</p>)
                : <p>Your teacher hasn&rsquo;t added instructions for this exam.</p>}
            </div>
            <div className="st-ed__divider">
              <h3>Before you start</h3>
              <div className="st-ed__prose">
                <ul>
                  <li>Sit somewhere quiet and well lit, facing the camera.</li>
                  <li>Close other apps and tabs. Keep your phone out of reach.</li>
                  <li>Your answers save as you go. If your connection drops, open the exam again: the timer keeps running.</li>
                </ul>
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setShowTechModal(true)} style={{ marginTop: 14, paddingLeft: 0 }}>
              Technical requirements <LuArrowRight aria-hidden="true" />
            </Button>
          </section>
        </div>

        <aside className="st-ed__side">
          <section className="st-ed__card st-ed__in d2" aria-labelledby="ed-m">
            <h2 id="ed-m">What&rsquo;s monitored in this exam</h2>
            <p className="st-ed__muted">Set by your teacher. Nothing is decided automatically: your teacher reviews anything noted.</p>
            <ul className="st-ed__rules">
              {rules.map((rule) => {
                const Icon = rule.Icon;
                return (
                  <li key={rule.title}>
                    <span className="st-ed__rule-icon"><Icon aria-hidden="true" /></span>
                    <div><b>{rule.title}</b><p>{rule.text}</p></div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="st-ed__card st-ed__in d3 st-ed__start">
            {taken ? (
              <>
                <Banner tone={takenText.tone} title={takenText.title}>{takenText.body}</Banner>
                <Button
                  variant="outline"
                  block
                  onClick={() => navigate(`/exam/${id}/done`, { state: { examId: id, alreadySubmitted: true, attemptStatus: taken.status } })}
                >
                  {taken.status === 'completed' ? 'View submission' : 'View details'}
                </Button>
              </>
            ) : (
              <>
                <div>
                  <h2>{closed ? 'This exam has closed' : 'Ready when you are'}</h2>
                  <p>{closed ? 'It can no longer be started. Ask your teacher if you think this is a mistake.' : 'You agree to the rules, then a 3-2-1 countdown starts the exam.'}</p>
                </div>
                <Button size="lg" block onClick={handleStart} loading={countdown !== null} disabled={closed || countdown !== null}>
                  Start exam <LuArrowRight aria-hidden="true" />
                </Button>
              </>
            )}
          </section>
        </aside>
      </div>

      <Modal
        open={showConsent}
        onClose={closeConsent}
        title="Before you begin"
        description="Please read what happens during this exam."
        width={560}
        footer={(
          <>
            <Button variant="outline" onClick={closeConsent}>Not yet</Button>
            <Button onClick={acceptAndStart} disabled={!consentChecked} loading={savingConsent}>
              I agree, continue
            </Button>
          </>
        )}
      >
        <ul className="st-ed__consent">
          {consent.items.map((item) => (
            <li key={item}><LuCheck aria-hidden="true" />{item}</li>
          ))}
        </ul>
        <label className="st-ed__agree">
          <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} data-autofocus />
          <span><b>I understand and agree.</b> I&rsquo;ll take this exam on my own, without notes, other people or other devices.</span>
        </label>
        {consentError && <div style={{ marginTop: 12 }}><Banner tone="danger">{consentError}</Banner></div>}
      </Modal>

      {showIdentity && (
        <IdentityCheck examId={id} name={firstName} withCard={cardRegistered === true} onFinish={enterRoom} onCancel={() => { setShowIdentity(false); void exitFullscreen(); }} />
      )}

      <Modal open={countdown !== null} onClose={() => {}} dismissible={false} title="Starting your exam" description="The timer starts when the first question appears." width={420}>
        <div className="st-ed__count" aria-live="assertive">
          <b key={countdown}>{countdown > 0 ? countdown : 'Go'}</b>
        </div>
      </Modal>

      <Modal
        open={showTechModal}
        onClose={() => setShowTechModal(false)}
        title="Technical requirements"
        description="What this exam needs from your computer."
        footer={<Button onClick={() => setShowTechModal(false)} data-autofocus>Got it</Button>}
      >
        <div className="st-ed__prose">
          <ul>
            <li>A laptop or desktop computer: phones and tablets aren&rsquo;t supported.</li>
            <li>Google Chrome or Microsoft Edge, up to date.</li>
            <li>A working webcam and microphone, allowed for this site.</li>
            <li>Permission to share your entire screen.</li>
            <li>A steady internet connection for the whole exam.</li>
          </ul>
        </div>
      </Modal>
    </StudentShell>
  );
}
