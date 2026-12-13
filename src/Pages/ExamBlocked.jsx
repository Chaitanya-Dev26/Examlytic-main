import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { LuBan, LuCalendarX, LuClock, LuLock, LuUserX } from 'react-icons/lu';
import { useAuth } from '../hooks/useAuth';
import { Button, StatusPill, StudentShell } from '../student/ui';
import { countdownParts } from '../student/pages/examDetails.js';
import { releaseScreenShare } from '../services/proctoring/screenShare.js';
import '../student/pages/blocked.css';

const formatWhen = (iso) => {
  const d = new Date(iso);
  return d.toLocaleString([], { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

/** What the student sees for each reason the exam can't be entered. */
function messageFor(reason, exam, email) {
  switch (reason) {
    case 'not_assigned':
      return {
        Icon: LuUserX,
        tone: 'warning',
        title: "This exam isn't assigned to you",
        body: (
          <>You&rsquo;re signed in as <b>{email || 'a different account'}</b>. If your teacher added you with a different email, switch accounts. Otherwise, ask your teacher to add you.</>
        ),
      };
    case 'scheduled':
      return {
        Icon: LuClock,
        tone: 'primary',
        title: "This exam hasn't opened yet",
        body: exam?.start_at
          ? <>It opens on <b>{formatWhen(exam.start_at)}</b>. Come back then with the same code.</>
          : 'It opens later. Come back at the scheduled time with the same code.',
      };
    case 'ended':
      return {
        Icon: LuCalendarX,
        tone: 'muted',
        title: 'This exam has ended',
        body: exam?.end_at
          ? <>It closed on <b>{formatWhen(exam.end_at)}</b>. If you missed it for a good reason, talk to your teacher.</>
          : 'It has closed. If you missed it for a good reason, talk to your teacher.',
      };
    case 'closed':
    case 'draft':
    case 'archived':
    case 'missing':
      return {
        Icon: LuBan,
        tone: 'muted',
        title: "This exam isn't available",
        body: reason === 'draft'
          ? 'Your teacher is still preparing it. Check the code with your teacher.'
          : 'Your teacher closed or removed it. Check the code with your teacher.',
      };
    default:
      return {
        Icon: LuLock,
        tone: 'primary',
        title: 'Your teacher has paused this exam',
        body: 'Nobody can start it right now. Wait for your teacher to unlock it, then enter the code again.',
      };
  }
}

/** Live "opens in" countdown; calls onOpen when it reaches zero. */
function OpensIn({ startAt, onOpen }) {
  const target = new Date(startAt).getTime();
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.floor((target - now) / 1000));
  useEffect(() => {
    if (left <= 0) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [left]);
  if (!Number.isFinite(target)) return null;
  if (left <= 0) {
    return <Button onClick={onOpen}>It&rsquo;s open now: continue</Button>;
  }
  const p = countdownParts(left);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    <div className="st-bl__count" role="timer" aria-label="Time until the exam opens">
      <div><b>{pad(p.days)}</b><span>days</span></div>
      <div><b>{pad(p.hours)}</b><span>hours</span></div>
      <div><b>{pad(p.minutes)}</b><span>min</span></div>
      <div><b>{pad(p.seconds)}</b><span>sec</span></div>
    </div>
  );
}

function ExamBlocked() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams();
  const { exam, availability } = useOutletContext() || {};
  const { user, signOut } = useAuth();
  const reason = location.state?.reason || availability || 'locked';
  const msg = messageFor(reason, exam, user?.email);
  const Icon = msg.Icon;

  // Nothing can start from here: stop a screen share kept from a device
  // check (Chrome's "sharing your screen" bar would stay up while waiting).
  useEffect(() => { releaseScreenShare(); }, []);

  // ExamStatusCheck loads the exam's availability once, so ask the server again with a reload.
  const recheck = () => window.location.replace(`/exam/${id}`);
  // The exam just opened: go through the device check (it shares the screen
  // for the exam), not straight to the exam page without a share.
  const opened = () => window.location.replace(`/diagnostics/${id}`);

  // Sign out, then come back to the code page with the account the student picks.
  const switchAccount = async () => {
    await signOut();
    navigate('/login', { replace: true, state: { from: { pathname: '/examcode' } } });
  };

  return (
    <StudentShell>
      <div className="st-bl">
        <div className="st-bl__card">
          <span className={`st-bl__emblem is-${msg.tone}`} aria-hidden="true"><Icon /></span>
          <h1>{msg.title}</h1>
          <p>{msg.body}</p>

          {reason === 'scheduled' && exam?.start_at && (
            <OpensIn startAt={exam.start_at} onOpen={opened} />
          )}

          {exam?.title && (
            <div className="st-bl__exam">
              {exam.subject && <StatusPill tone="primary">{exam.subject}</StatusPill>}
              <span>{exam.title}{exam.code ? ` · ${exam.code}` : ''}</span>
            </div>
          )}

          <div className="st-bl__actions">
            {reason === 'not_assigned' && <Button onClick={switchAccount}>Switch account</Button>}
            {reason === 'scheduled' && <Button onClick={() => navigate(`/diagnostics/${id}`, { state: { practice: true } })}>Check my device now</Button>}
            {reason === 'locked' && <Button onClick={recheck}>Try again</Button>}
            <Button variant="outline" onClick={() => navigate('/examcode')}>Enter a different code</Button>
          </div>

          {reason === 'scheduled' && <p className="st-bl__hint">You can close this page; nothing has started.</p>}
        </div>
      </div>
    </StudentShell>
  );
}

export default ExamBlocked;
