import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { LuArrowRight, LuCheck, LuChrome, LuCircleAlert, LuIdCard, LuMic, LuVideo } from 'react-icons/lu';
import supabase from "../SupabaseClient";
import { isMissingFunctionError } from "../services/grading";
import { fetchMyExamResult } from "../services/examService";
import { doneRoute, findTakenAttempt } from "../services/attemptAccess";
import { useAuth } from "../hooks/useAuth";
import { AccountMenu, Banner, Button, displayName, initials } from "../student/ui";
import { PanelBrand, PanelRings } from "../student/pages/BrandPanel";
import { CODE_LENGTH, codeToSubmit, formatCode, looksLikeLink } from "../student/pages/examCodeInput.js";
import { takenCard } from "../student/pages/takenCard.js";
import "../student/theme/index.css";
import "../student/pages/examcode.css";

const isValidUUID = (uuid) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid || '');

// The check-in steps, shown on the teal panel.
const JOURNEY = [
    { title: 'Exam code', note: "You're here" },
    { title: 'Device check', note: 'Camera, microphone, screen · about 1 min' },
    { title: 'Rules & consent', note: "See what's monitored and agree" },
    { title: 'Identity check', note: 'Face check, then your ID card · if your teacher turned it on' },
    { title: 'Start', note: 'Fullscreen on, timer starts' },
];

const NEEDS = [
    { label: 'Webcam', Icon: LuVideo },
    { label: 'Microphone', Icon: LuMic },
    { label: 'College ID card', Icon: LuIdCard },
    { label: 'Chrome or Edge', Icon: LuChrome },
];

function Examcode() {
    const location = useLocation();
    const navigate = useNavigate();
    const { user, profile, signOut } = useAuth();
    const inputRef = useRef(null);
    const formRef = useRef(null);

    const [value, setValue] = useState('');       // typed code, e.g. "PHY-7K"
    const [link, setLink] = useState('');         // a pasted link or exam id, instead of a code
    const [focused, setFocused] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [limited, setLimited] = useState('');
    const [found, setFound] = useState(null);     // { title } while moving on
    // Already used their one attempt: { examId, taken, card }. No device check, straight to the result.
    const [taken, setTaken] = useState(null);
    // ExamRedirect sends { error, message } here when a link is invalid.
    const [linkProblem] = useState(() => location.state?.message || location.state?.error || '');

    useEffect(() => {
        if (!found) return undefined;
        const t = setTimeout(() => navigate(found.to), 900);
        return () => clearTimeout(t);
    }, [found, navigate]);

    const shake = () => {
        const el = formRef.current;
        if (!el) return;
        el.classList.remove('st-code__shake');
        void el.offsetWidth; // restart the animation
        el.classList.add('st-code__shake');
    };

    const fail = (message) => {
        setError(message);
        setIsLoading(false);
        shake();
    };

    const handleChange = (e) => {
        const text = e.target.value;
        setError('');
        setTaken(null);
        if (looksLikeLink(text)) {
            setLink(text.trim());
            setValue('');
            return;
        }
        setLink('');
        setValue(formatCode(text).value);
    };

    const clearLink = () => {
        setLink('');
        setError('');
        inputRef.current?.focus();
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (isLoading || found || taken) return;
        setError('');
        const { code: compact, error: inputError } = codeToSubmit({ value, link });
        if (inputError) {
            fail(inputError);
            return;
        }

        setIsLoading(true);
        try {
            const { data: hit, error: rpcError } = await supabase.rpc('resolve_exam_code_v1', { p_code: compact });

            let examId = null;
            let availability = null;
            let title = '';
            if (!rpcError) {
                // 10 wrong codes in 10 minutes (migration 20261207000100).
                if (hit?.availability === 'rate_limited') {
                    const minutes = Math.max(1, Math.ceil((Number(hit.retry_after_seconds) || 60) / 60));
                    setIsLoading(false);
                    setLimited(`Please wait ${minutes} minute${minutes === 1 ? '' : 's'} and try again.`);
                    return;
                }
                if (!hit?.found) {
                    fail("We couldn't find an exam with that code. Check it with your teacher and try again.");
                    return;
                }
                examId = hit.id;
                availability = hit.availability;
                title = hit.title || '';
            } else if (isMissingFunctionError(rpcError) && isValidUUID(compact)) {
                // Older database without short codes: look the exam up by ID.
                const { data, error: fetchError } = await supabase
                    .from('exams')
                    .select('id, is_active')
                    .eq('id', compact)
                    .maybeSingle();
                if (fetchError || !data) {
                    fail("We couldn't find an exam with that code. Check it with your teacher and try again.");
                    return;
                }
                examId = data.id;
                availability = data.is_active ? 'open' : 'locked';
            } else {
                throw rpcError;
            }

            // Taken first: someone who took an exam that has since closed should see their
            // result, not "This exam has ended". A failed check just carries on as before.
            let past = null;
            try {
                past = await findTakenAttempt(examId);
            } catch (checkError) {
                console.warn('Attempt check failed:', checkError);
            }
            if (past) {
                const result = await fetchMyExamResult(examId).catch(() => null);
                setIsLoading(false);
                setTaken({ examId, taken: past, card: takenCard(past, { title: title || result?.exam_title || '', result }) });
                return;
            }

            setIsLoading(false);
            if (availability === 'open') {
                // Show what was found for a moment, then go to the device check.
                setFound({ title, to: `/diagnostics/${examId}` });
            } else {
                // The blocked page explains why (not started yet, closed, locked...).
                navigate(`/exam/${examId}/blocked`, { state: { reason: availability } });
            }
        } catch (err) {
            console.error('Exam code lookup failed:', err);
            fail('Something went wrong on our side. Please try again in a moment.');
        }
    };

    const handleSwitch = async () => {
        await signOut();
        navigate('/login', { replace: true });
    };

    const { chars } = formatCode(value);
    const otpClass = [
        'st-otp',
        focused && 'is-focused',
        error && 'is-invalid',
        (found || taken) && 'is-ok',
    ].filter(Boolean).join(' ');
    const name = displayName(profile, user);

    return (
        <div className="student st-code">
            <aside className="st-panel st-code__art">
                <PanelRings />
                <PanelBrand className="st-in" />

                <div>
                    <div className="st-code__label st-in d1">Your exam check-in</div>
                    <ol className="st-code__journey">
                        {JOURNEY.map((step, i) => (
                            <li key={step.title} className={`st-in d${Math.min(i + 1, 6)}`} aria-current={i === 0 ? 'step' : undefined}>
                                <span className="st-code__dot">{i + 1}</span>
                                <span>
                                    <b>{step.title}</b>
                                    <small>{step.note}</small>
                                </span>
                            </li>
                        ))}
                    </ol>
                </div>

                <div className="st-in d6">
                    <div className="st-code__label">Have these ready</div>
                    <div className="st-code__needs">
                        {NEEDS.map((need) => {
                            const Icon = need.Icon;
                            return (
                                <span key={need.label}>
                                    <Icon aria-hidden="true" />
                                    {need.label}
                                </span>
                            );
                        })}
                    </div>
                </div>

                {user && (
                    <div className="st-code__who st-in d6">
                        <span className="st-avatar" aria-hidden="true">{initials(name)}</span>
                        <span className="st-code__who-text">
                            <b>{name}</b>
                            <span>{user.email}</span>
                        </span>
                        <button type="button" className="st-code__switch" onClick={handleSwitch}>Switch account</button>
                    </div>
                )}
            </aside>

            <main className="st-code__side">
                <div className="st-code__top">
                    <AccountMenu />
                </div>

                <div className="st-code__main">
                    <div className="st-code__entry">
                        <div className="st-code__head st-in d1">
                            <span className="st-code__step">Step 1 of 5</span>
                            <h1>Enter your exam code</h1>
                            <p>Your teacher shares it before the exam. It looks like <b>PHY-7K2Q</b>.</p>
                        </div>

                        {linkProblem && (
                            <Banner tone="warning" title="That exam link didn't work.">
                                {linkProblem} Enter the code instead.
                            </Banner>
                        )}
                        {limited && (
                            <Banner tone="danger" title="Too many wrong codes.">
                                {limited}
                            </Banner>
                        )}

                        <form ref={formRef} className="st-code__form st-in d2" onSubmit={handleSubmit} noValidate>
                            <div className={otpClass}>
                                <label className="st-sr-only" htmlFor="examCode">
                                    Exam code: 3 letters, then 4 letters or numbers
                                </label>
                                <input
                                    ref={inputRef}
                                    id="examCode"
                                    value={link || value}
                                    onChange={handleChange}
                                    onFocus={() => setFocused(true)}
                                    onBlur={() => setFocused(false)}
                                    autoComplete="off"
                                    autoCapitalize="characters"
                                    spellCheck={false}
                                    autoFocus
                                    aria-invalid={error ? 'true' : undefined}
                                    aria-describedby={error ? 'examCode-error' : 'examCode-hint'}
                                    readOnly={Boolean(taken)}
                                    disabled={Boolean(found)}
                                />
                                <div className="st-otp__boxes" aria-hidden="true">
                                    {Array.from({ length: CODE_LENGTH }, (_, i) => {
                                        const ch = link ? '•' : chars[i] || '';
                                        const active = !link && i === Math.min(chars.length, CODE_LENGTH - 1);
                                        return (
                                            <FragmentBox key={i} dash={i === 3} filled={Boolean(ch)} active={active}>
                                                {ch}
                                            </FragmentBox>
                                        );
                                    })}
                                </div>
                            </div>

                            {link && (
                                <div className="st-code__link" role="status">
                                    <LuCheck aria-hidden="true" /> Using the exam link you pasted.
                                    <button type="button" onClick={clearLink}>Type a code instead</button>
                                </div>
                            )}

                            {error && (
                                <div id="examCode-error">
                                    <Banner tone="danger">{error}</Banner>
                                </div>
                            )}

                            {found && (
                                <div className="st-code__found" role="status">
                                    <span className="st-code__found-tick"><LuCheck size={18} aria-hidden="true" /></span>
                                    <span>
                                        <b>{found.title || 'Exam found'}</b>
                                        <small>Taking you to the device check…</small>
                                    </span>
                                </div>
                            )}

                            {taken && (
                                <div className={`st-code__taken${taken.card.tone === 'warning' ? ' is-warning' : ''}`} role="status">
                                    <div className="st-code__taken-top">
                                        <span className="st-code__taken-seal" aria-hidden="true">
                                            {taken.card.tone === 'warning' ? <LuCircleAlert /> : <LuCheck />}
                                        </span>
                                        <div>
                                            <b>{taken.card.title}</b>
                                            <p>{taken.card.body}</p>
                                        </div>
                                    </div>
                                    <div className="st-code__taken-facts">
                                        <span>{taken.card.fact}</span>
                                        {taken.card.fact !== 'One attempt per student' && <span>One attempt per student</span>}
                                    </div>
                                    <div className="st-code__taken-actions">
                                        <Button
                                            data-autofocus
                                            onClick={() => {
                                                const { to, state } = doneRoute(taken.examId, taken.taken);
                                                navigate(to, { state });
                                            }}
                                        >
                                            {taken.card.cta} <LuArrowRight aria-hidden="true" />
                                        </Button>
                                        <Button
                                            variant="outline"
                                            onClick={() => {
                                                setTaken(null);
                                                setValue('');
                                                setLink('');
                                                inputRef.current?.focus();
                                            }}
                                        >
                                            Enter a different code
                                        </Button>
                                    </div>
                                </div>
                            )}

                            {!taken && (
                                <Button type="submit" size="lg" block loading={isLoading} disabled={Boolean(found)} className="st-code__submit">
                                    {isLoading ? 'Checking code…' : 'Continue'}
                                    {!isLoading && <LuArrowRight aria-hidden="true" />}
                                </Button>
                            )}
                            <p id="examCode-hint" className="st-code__hint">Got an exam link instead? Paste it into the boxes; that works too.</p>
                        </form>

                        <div className="st-code__help st-in d3">
                            <div>
                                <b>Where do I find my code?</b>
                                <p>Your teacher shares it in class, by email or in your course group. Each exam has its own code.</p>
                            </div>
                            <div>
                                <b>Code not working?</b>
                                <p>Check it with your teacher. The exam may not be open yet, or it may be for another class.</p>
                            </div>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}

/** One drawn box (and the dash before box 4). */
function FragmentBox({ dash, filled, active, children }) {
    const cls = ['st-otp__box', filled && 'is-filled', active && 'is-active'].filter(Boolean).join(' ');
    return (
        <>
            {dash && <span className="st-otp__dash" />}
            <span className={cls}>{children ? <span key={children}>{children}</span> : null}</span>
        </>
    );
}

export default Examcode;
