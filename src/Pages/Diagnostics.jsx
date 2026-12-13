import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
    LuArrowRight,
    LuCheck,
    LuChevronDown,
    LuCircleAlert,
    LuLightbulb,
    LuMonitor,
    LuRotateCw,
    LuVideo,
    LuVideoOff,
    LuX,
} from 'react-icons/lu';
import supabase from "../SupabaseClient";
import { parseExamConfig, resolveExamConfigFlag } from "../utils/examConfig";
import { markStep, passKey } from "../student/pages/checkInPass.js";
import { CHECK_KEYS, resolveDeviceChecks, runEnvironmentChecks, wholeScreenShared } from "../services/proctoring/checks";
import { faceClient } from "../services/identityService";
import { SCREEN_VIDEO, keepScreenShare, releaseScreenShare } from "../services/proctoring/screenShare.js";
import { doneRoute, findTakenAttempt } from "../services/attemptAccess";
import Loader from "../Components/common/Loader";
import { Button, Spinner, StatusPill, StudentShell } from "../student/ui";
import { PanelRings } from "../student/pages/BrandPanel";
import CheckInSteps from "../student/pages/CheckInSteps";
import { SLOW_MS, buildDeviceRows, lightingFrom } from "../student/pages/deviceCheckRows.js";
import "../student/pages/devicecheck.css";

const BARS = 7;
const PREFERRED_CAMERA_KEY = 'examlytic_preferred_camera_id';

/** Round trip to the Supabase auth health endpoint: { status: 'ok'|'slow'|'offline', ms }. */
async function measureConnection() {
    const base = import.meta.env.VITE_SUPABASE_URL;
    if (!base || (typeof navigator !== 'undefined' && navigator.onLine === false)) return { status: 'offline' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const started = performance.now();
    try {
        await fetch(`${base}/auth/v1/health`, {
            cache: 'no-store',
            headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY || '' },
            signal: controller.signal,
        });
        const ms = Math.round(performance.now() - started);
        return { status: ms > SLOW_MS ? 'slow' : 'ok', ms };
    } catch {
        return { status: 'offline' };
    } finally {
        clearTimeout(timer);
    }
}

function RowIcon({ status, idleIcon }) {
    if (status === 'checking') return <Spinner />;
    if (status === 'pass') return <LuCheck aria-hidden="true" />;
    if (status === 'fail') return <LuX aria-hidden="true" />;
    if (status === 'warn') return <LuCircleAlert aria-hidden="true" />;
    return idleIcon;
}

const TIPS = [
    'Sit facing a window or lamp, not with the light behind you.',
    'Close other apps and browser tabs before you start.',
    'Keep your phone out of reach. Having it nearby is against the rules.',
];
const TIP_MS = 4500;
const RING = 138; // circumference of the overall ring (r = 22)

/** One check as a tile; its live reading appears in the corner once it passes. */
function CheckTile({ row, action, reading }) {
    return (
        <div className={`st-dc__tile is-${row.status}${row.wide ? ' is-wide' : ''}`}>
            <div className="st-dc__tile-top">
                <span className="st-dc__icon"><RowIcon status={row.status} idleIcon={<LuMonitor aria-hidden="true" />} /></span>
                {!row.wide && (reading || row.metric) && <span className="st-dc__metric">{reading}{row.metric}</span>}
            </div>
            <div className="st-dc__tile-text">
                <b>{row.title}</b>
                <p>{row.detail}</p>
            </div>
            {action}
        </div>
    );
}

/** A tip that changes every few seconds while the checks run. */
function Tips() {
    const [n, setN] = useState(0);
    useEffect(() => {
        const t = setInterval(() => setN((i) => (i + 1) % TIPS.length), TIP_MS);
        return () => clearInterval(t);
    }, []);
    return (
        <div className="st-dc__tips">
            <span className="st-dc__bulb" aria-hidden="true"><LuLightbulb /></span>
            <div className="st-dc__tip" key={n}>
                <small>Tip {n + 1} of {TIPS.length}</small>
                {TIPS[n]}
            </div>
            <div className="st-dc__dots" aria-hidden="true">
                {TIPS.map((tip, i) => <i key={tip} className={i === n ? 'is-on' : undefined} />)}
            </div>
        </div>
    );
}

/** Every teacher check set to Block: used when the exam's own choices can't be loaded. */
function strictDeviceChecks() {
    return Object.fromEntries(CHECK_KEYS.map((key) => [key, 'block']));
}

function DeviceCheck() {
    const { examCode: examId } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    // Opened from the "exam opens soon" page to practise: the exam can't start
    // yet, so Continue goes back there and the screen share isn't kept.
    const practice = Boolean(location.state?.practice);
    const continuingRef = useRef(false); // going on to the exam: keep the screen share
    const mountedRef = useRef(true);
    const mediaTurnRef = useRef(0); // the newest camera request; older ones are stopped

    const videoRef = useRef(null);
    const streamRef = useRef(null);
    const audioRef = useRef({ ctx: null, raf: 0 });
    const barsRef = useRef([]);

    const [exam, setExam] = useState(null);
    const [policy, setPolicy] = useState(() => resolveDeviceChecks(null));
    // The teacher's Block / Flag choices: Continue waits for them. If they
    // can't be loaded (after retries), every check blocks, so none is skipped.
    const [policyState, setPolicyState] = useState('loading'); // loading | ready | strict
    const [identityOn, setIdentityOn] = useState(true);
    const [camera, setCamera] = useState({ status: 'checking' });
    const [mic, setMic] = useState({ status: 'checking', heard: false });
    const [cameras, setCameras] = useState([]);
    const [cameraId, setCameraId] = useState('');
    const [screen, setScreen] = useState({ status: 'idle', whole: null });
    const [connection, setConnection] = useState({ status: 'checking' });
    const [env, setEnv] = useState(null);
    const [lighting, setLighting] = useState(null);

    // ---- the exam: name, Block/Flag choices, identity step ----
    useEffect(() => {
        let cancelled = false;
        let timer = 0;
        const load = async (tries) => {
            let data = null;
            try {
                const res = await supabase
                    .from('exams')
                    .select('title, code, instructions')
                    .eq('id', examId)
                    .maybeSingle();
                data = res.error ? null : res.data;
            } catch { data = null; }
            if (cancelled) return;
            if (data) {
                setExam(data);
                setPolicy(resolveDeviceChecks(parseExamConfig(data.instructions)));
                setIdentityOn(faceClient.configured && resolveExamConfigFlag(data, 'identity_check', false));
                setPolicyState('ready');
                return;
            }
            if (tries > 1) { timer = setTimeout(() => load(tries - 1), 1500); return; }
            setPolicy(strictDeviceChecks());
            setPolicyState('strict');
        };
        load(3);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [examId]);

    // ---- microphone level ----
    const stopAudio = useCallback(() => {
        cancelAnimationFrame(audioRef.current.raf);
        audioRef.current.ctx?.close?.().catch(() => {});
        audioRef.current = { ctx: null, raf: 0 };
    }, []);

    const startAudio = useCallback((stream) => {
        stopAudio();
        if (!stream.getAudioTracks().length) return;
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            ctx.createMediaStreamSource(stream).connect(analyser);
            const data = new Uint8Array(analyser.frequencyBinCount);
            let heard = false;
            const loop = () => {
                analyser.getByteFrequencyData(data);
                const step = Math.floor(data.length / BARS) || 1;
                let total = 0;
                for (let i = 0; i < BARS; i += 1) {
                    const v = data[i * step] / 255;
                    total += v;
                    const bar = barsRef.current[i];
                    if (bar) bar.style.transform = `scaleY(${Math.max(0.12, Math.min(1, v * 1.4))})`;
                }
                if (!heard && total / BARS > 0.25) {
                    heard = true;
                    setMic((m) => ({ ...m, heard: true }));
                }
                audioRef.current.raf = requestAnimationFrame(loop);
            };
            audioRef.current = { ctx, raf: requestAnimationFrame(loop) };
        } catch (err) {
            console.warn('[Diagnostics] microphone meter failed:', err);
        }
    }, [stopAudio]);

    // ---- camera and microphone ----
    const stopStream = useCallback(() => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
    }, []);

    const attachStream = useCallback((stream) => {
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        const video = stream.getVideoTracks()[0];
        const audio = stream.getAudioTracks()[0];
        const s = video?.getSettings?.() || {};
        setCamera({ status: 'pass', label: video?.label, width: s.width, height: s.height, fps: s.frameRate ? Math.round(s.frameRate) : null });
        setCameraId(s.deviceId || '');
        setMic(audio ? { status: 'pass', label: audio.label, heard: false } : { status: 'fail' });
        startAudio(stream);
        // Unplugged or taken by another app after the check: show it again.
        if (video) {
            video.onended = () => {
                if (streamRef.current === stream) setCamera({ status: 'fail' });
            };
        }
    }, [startAudio]);

    const listCameras = useCallback(async () => {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            setCameras(devices.filter((d) => d.kind === 'videoinput'));
        } catch {
            setCameras([]);
        }
    }, []);

    const openMedia = useCallback(async (deviceId) => {
        // Only the newest request counts. A camera that arrives after a newer
        // request, or after the page closed (Back while the permission prompt
        // was open), is stopped at once so the camera light goes off.
        const turn = ++mediaTurnRef.current;
        const stale = (stream) => {
            if (turn === mediaTurnRef.current && mountedRef.current) return false;
            stream?.getTracks().forEach((t) => t.stop());
            return true;
        };
        stopStream();
        stopAudio();
        setCamera({ status: 'checking' });
        setMic({ status: 'checking', heard: false });
        const video = deviceId ? { deviceId: { exact: deviceId } } : true;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video, audio: true });
            if (stale(stream)) return;
            attachStream(stream);
        } catch (err) {
            if (stale(null)) return;
            console.warn('[Diagnostics] camera + microphone failed:', err);
            try {
                // Camera only, so we can say which one is blocked.
                const stream = await navigator.mediaDevices.getUserMedia({ video });
                if (stale(stream)) return;
                attachStream(stream);
                setMic({ status: 'fail' });
            } catch {
                if (stale(null)) return;
                setCamera({ status: 'fail' });
                setMic({ status: 'fail' });
            }
        }
        listCameras();
    }, [listCameras, stopAudio, stopStream, attachStream]);

    const runChecks = useCallback(async () => {
        setEnv(null);
        setConnection({ status: 'checking' });
        measureConnection().then(setConnection);
        try {
            setEnv(await runEnvironmentChecks());
        } catch (err) {
            console.warn('[Diagnostics] device checks failed:', err);
            setEnv({});
        }
    }, []);

    useEffect(() => {
        mountedRef.current = true;
        (async () => {
            await openMedia();
            // After the permission, so device names are visible.
            runChecks();
        })();
        const onDevices = () => { listCameras(); runChecks(); };
        const onScreen = () => runChecks();
        navigator.mediaDevices?.addEventListener?.('devicechange', onDevices);
        window.screen?.addEventListener?.('change', onScreen);
        return () => {
            navigator.mediaDevices?.removeEventListener?.('devicechange', onDevices);
            window.screen?.removeEventListener?.('change', onScreen);
            mediaTurnRef.current += 1; // a camera still being asked for is stopped when it arrives
            stopStream();
            stopAudio();
            // Left without continuing to the exam: stop the kept screen share.
            // Deferred, so React's dev double-mount doesn't drop it.
            mountedRef.current = false;
            setTimeout(() => {
                if (!mountedRef.current && !continuingRef.current) releaseScreenShare();
            }, 0);
        };
        // Runs once on mount; the callbacks are stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Re-attach the stream if the <video> re-mounts.
    useEffect(() => {
        if (videoRef.current && streamRef.current && camera.status === 'pass') videoRef.current.srcObject = streamRef.current;
    }, [camera.status]);

    // ---- lighting: average brightness of a tiny copy of the picture, once a second.
    // A hint for the student only; nothing is saved or sent.
    useEffect(() => {
        if (camera.status !== 'pass') {
            setLighting(null);
            return undefined;
        }
        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 24;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const sample = () => {
            const video = videoRef.current;
            if (!ctx || !video || video.readyState < 2) return;
            try {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
                let total = 0;
                for (let i = 0; i < data.length; i += 4) total += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                setLighting(lightingFrom(total / (data.length / 4)));
            } catch {
                setLighting(null);
            }
        };
        const t = setInterval(sample, 1000);
        sample();
        return () => clearInterval(t);
    }, [camera.status]);

    const handleCamera = (e) => {
        const id = e.target.value;
        localStorage.setItem(PREFERRED_CAMERA_KEY, id);
        openMedia(id);
    };

    const handleRecheck = () => {
        if (camera.status === 'fail' || mic.status === 'fail') openMedia(cameraId || undefined);
        runChecks();
    };

    const handleShare = async () => {
        setScreen({ status: 'checking', whole: null });
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({
                video: { displaySurface: 'monitor', ...SCREEN_VIDEO },
                monitorTypeSurfaces: 'include',
                selfBrowserSurface: 'exclude',
            });
            const whole = wholeScreenShared(stream.getVideoTracks()[0]?.getSettings?.());
            // Keep the share for the exam page, so it never opens a second
            // picker (a picker throws Chrome out of fullscreen). Nothing is
            // recorded or sent until the exam starts. A window or tab share
            // isn't kept: the exam needs the entire screen.
            if (whole === false) {
                stream.getTracks().forEach((t) => t.stop());
                releaseScreenShare();
            } else if (practice) {
                // Practice only: the exam isn't open yet, nothing to keep it for.
                stream.getTracks().forEach((t) => t.stop());
            } else {
                keepScreenShare(stream);
                // "Stop sharing" pressed after the check: ask for it again.
                const track = stream.getVideoTracks()[0];
                if (track) {
                    track.onended = () => {
                        if (mountedRef.current) setScreen({ status: 'idle', whole: null });
                    };
                }
            }
            setScreen({ status: 'shared', whole });
        } catch (err) {
            console.warn('[Diagnostics] screen share cancelled:', err);
            setScreen({ status: 'cancelled', whole: null });
        }
    };

    const rowsView = buildDeviceRows({ camera, mic, screen, connection, env, policy, ua: navigator.userAgent });
    const view = policyState === 'loading' && rowsView.canContinue
        ? { ...rowsView, canContinue: false, reason: 'Loading the exam settings…' }
        : rowsView;
    const screenRow = view.rows.find((r) => r.key === 'screen');
    const allPassed = view.total > 0 && view.passed === view.total;
    const shareButton = (
        <Button
            variant={screenRow.status === 'pass' ? 'outline' : 'primary'}
            size="sm"
            onClick={handleShare}
            disabled={screen.status === 'checking'}
        >
            {screen.status === 'idle' ? 'Share screen' : 'Share again'}
        </Button>
    );
    const readings = {
        connection: <span className="st-dc__signal" aria-hidden="true"><i /><i /><i /><i /></span>,
        mic: mic.heard ? <span className="st-dc__mini" aria-hidden="true"><i /><i /><i /><i /></span> : null,
    };

    return (
        <StudentShell nav={<CheckInSteps current="device" identity={identityOn} />}>
            <div className="st-dc">
                <section className="st-panel st-dc__hero st-dc__in" aria-labelledby="dc-title">
                    <PanelRings className="st-dc__rings" />
                    <div>
                        {exam?.title && (
                            <span className="st-dc__tag">{exam.title}{exam.code ? ` · ${exam.code}` : ''}</span>
                        )}
                        <h1 id="dc-title">Let&rsquo;s check your device</h1>
                        <p>Under a minute. Nothing is recorded yet: recording starts only when you start the exam.</p>
                    </div>
                    <div className={`st-dc__overall${allPassed ? ' is-done' : ''}`} aria-hidden="true">
                        <div className="st-dc__ring">
                            <svg viewBox="0 0 52 52">
                                <circle className="track" cx="26" cy="26" r="22" />
                                <circle className="val" cx="26" cy="26" r="22" style={{ strokeDashoffset: RING * (1 - (view.total ? view.passed / view.total : 0)) }} />
                            </svg>
                            <span className="st-dc__ring-tick"><LuCheck /></span>
                        </div>
                        <div><b>{view.passed} of {view.total}</b><span>checks passed</span></div>
                    </div>
                </section>

                <section className="st-dc__card st-dc__cam-card st-dc__in d1" aria-labelledby="dc-cam">
                    <div className="st-dc__card-head">
                        <h2 id="dc-cam">Camera preview</h2>
                        {camera.status === 'pass' && <StatusPill tone="success" dot>Live</StatusPill>}
                        {camera.status === 'fail' && <StatusPill tone="danger">Blocked</StatusPill>}
                    </div>
                    <div className="st-dc__cam">
                        {camera.status === 'pass' && (
                            <>
                                <video ref={videoRef} autoPlay playsInline muted />
                                <div className="st-dc__frame" aria-hidden="true" />
                                <span className="st-dc__corner c1" aria-hidden="true" />
                                <span className="st-dc__corner c2" aria-hidden="true" />
                                <span className="st-dc__corner c3" aria-hidden="true" />
                                <span className="st-dc__corner c4" aria-hidden="true" />
                                <div className="st-dc__scan" aria-hidden="true" />
                                <span className="st-dc__chip st-dc__chip--tl"><span className="st-dc__rec" />Not recording</span>
                                <span className="st-dc__chip st-dc__chip--bl">Keep your face inside the oval</span>
                            </>
                        )}
                        {camera.status === 'checking' && (
                            <div className="st-dc__cam-msg"><Spinner /><small>Starting your camera…</small></div>
                        )}
                        {camera.status === 'fail' && (
                            <div className="st-dc__cam-msg">
                                <LuVideoOff aria-hidden="true" />
                                <b>We can&rsquo;t see your camera</b>
                                <small>Click the camera icon in your browser&rsquo;s address bar, choose &ldquo;Allow&rdquo;, then press Check again.</small>
                            </div>
                        )}
                    </div>

                    {camera.status === 'pass' && (
                        <div className="st-dc__stats">
                            <div className="st-dc__stat">
                                <small>Lighting</small>
                                <b>{lighting?.label || '…'}</b>
                                <div className={`st-dc__light is-${lighting?.tone || 'success'}`} title={lighting?.tip || undefined}>
                                    <i style={{ transform: `scaleX(${lighting?.level ?? 0.05})` }} />
                                </div>
                            </div>
                            <div className="st-dc__stat">
                                <small>Picture</small>
                                <b>{camera.width && camera.height ? `${camera.width} × ${camera.height}` : '—'}</b>
                            </div>
                            <div className="st-dc__stat">
                                <small>Smoothness</small>
                                <b>{camera.fps ? `${camera.fps} fps` : '—'}</b>
                            </div>
                        </div>
                    )}
                    {lighting?.tip && <p className="st-dc__light-tip" role="status">{lighting.tip}</p>}

                    <div className="st-dc__mic">
                        <span className="st-dc__mic-l">
                            <b>Microphone</b>
                            <small>{mic.status === 'fail' ? 'Not available' : mic.heard ? 'We can hear you' : 'Say something. The bars should move.'}</small>
                        </span>
                        <div className="st-dc__meter" role="img" aria-label={mic.heard ? 'Microphone is picking up sound' : 'Microphone level'}>
                            {Array.from({ length: BARS }, (_, i) => (
                                <span key={i} ref={(el) => { barsRef.current[i] = el; }} />
                            ))}
                        </div>
                    </div>

                    {cameras.length > 0 && (
                        <div className="st-dc__picker">
                            <label className="st-sr-only" htmlFor="dc-camera">Camera</label>
                            <LuVideo className="st-dc__picker-lead" aria-hidden="true" />
                            <select id="dc-camera" value={cameraId} onChange={handleCamera} disabled={cameras.length < 2}>
                                {cameras.map((c, i) => (
                                    <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>
                                ))}
                            </select>
                            <LuChevronDown className="st-dc__picker-chev" aria-hidden="true" />
                        </div>
                    )}
                </section>

                <section className="st-dc__card st-dc__checks st-dc__in d2" aria-labelledby="dc-checks">
                    <div className="st-dc__card-head">
                        <h2 id="dc-checks">System check</h2>
                        <Button variant="ghost" size="sm" onClick={handleRecheck}>
                            <LuRotateCw aria-hidden="true" /> Check again
                        </Button>
                    </div>
                    <div className="st-dc__tiles">
                        {view.rows.map((row) => (
                            <CheckTile
                                key={row.key}
                                row={row}
                                reading={readings[row.key]}
                                action={row.key === 'screen' ? shareButton : null}
                            />
                        ))}
                    </div>
                    <Tips />
                </section>

                <section className="st-dc__card st-dc__bar st-dc__in d3" aria-label="Progress">
                    <div>
                        <div className="st-dc__bar-text">
                            <span aria-live="polite">{view.reason}</span>
                            <span className="st-dc__count">{view.done} of {view.total} done</span>
                        </div>
                        <div className="st-dc__progress" aria-hidden="true">
                            <i style={{ transform: `scaleX(${view.total ? view.done / view.total : 0})` }} />
                        </div>
                    </div>
                    <Button
                        size="lg"
                        className={view.canContinue ? 'st-dc__go is-ready' : 'st-dc__go'}
                        disabled={!view.canContinue}
                        onClick={() => {
                            if (practice) { navigate(`/exam/${examId}`, { replace: true }); return; }
                            continuingRef.current = true;
                            // Check-in pass, step 1 (src/student/pages/checkInPass.js).
                            try { sessionStorage.setItem(passKey(examId), markStep(sessionStorage.getItem(passKey(examId)), 'checked')); } catch { /* storage off */ }
                            navigate(`/exam/${examId}`);
                        }}
                    >
                        {practice ? 'Done, back to waiting' : 'Continue to exam details'} <LuArrowRight aria-hidden="true" />
                    </Button>
                </section>
            </div>
        </StudentShell>
    );
}

/**
 * A student who already used their one attempt (for example, opening an exam
 * link again) goes straight to their submission: no camera prompt, no checks.
 */
function Diagnostics() {
    const { examCode: examId } = useParams();
    const [state, setState] = useState({ checked: false, taken: null });

    useEffect(() => {
        let cancelled = false;
        findTakenAttempt(examId)
            .catch((err) => {
                console.warn('[Diagnostics] attempt check failed:', err);
                return null;
            })
            .then((taken) => { if (!cancelled) setState({ checked: true, taken }); });
        return () => { cancelled = true; };
    }, [examId]);

    if (!state.checked) return <Loader fullPage message="Getting ready" detail="Checking your exam." />;
    if (state.taken) {
        const { to, state: navState } = doneRoute(examId, state.taken);
        return <Navigate to={to} replace state={navState} />;
    }
    return <DeviceCheck />;
}

export default Diagnostics;
