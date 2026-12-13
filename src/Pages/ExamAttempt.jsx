import { useEffect, useState, useRef, useCallback } from "react";
import { Box, TextField } from '@mui/material';
import { useParams, useNavigate } from "react-router-dom"
import supabase from "../SupabaseClient"
import Navbar from "../Components/common/Navbar"
import { Room, Track } from 'livekit-client';
import { FaVideo, FaVideoSlash, FaDesktop, FaExclamationTriangle, FaUser, FaFlag, FaRegFlag, FaLock, FaChevronLeft, FaChevronRight, FaCalculator, FaCheckCircle, FaInfoCircle, FaPencilAlt, FaEraser, FaTrash, FaShieldAlt } from 'react-icons/fa';
import { useReactMediaRecorder } from 'react-media-recorder';
import { LuArrowLeft, LuArrowRight, LuCheck, LuCircleAlert, LuClock, LuCornerUpLeft, LuFlag, LuMaximize, LuMessageSquare, LuRotateCcw, LuTriangleAlert, LuWifiOff } from 'react-icons/lu';
import { uploadToCloudinary } from "../utils/cloudinary";
import Loader from "../Components/common/Loader";
import { toast } from 'react-toastify';
import { fetchLiveKitToken, sendStudentHeartbeat, autoSaveAnswers, submitExamAttempt, fetchExamDetails, saveAnswersOnce, saveAnswersKeepalive } from "../services/examService";
import { RECORDING_BITS, SCREEN_VIDEO, isLiveShare, limitScreenShare, takeScreenShareWithReason } from "../services/proctoring/screenShare.js";
import { createSwitchableTrack } from "../services/proctoring/recordingTracks.js";
import { serverNow } from "../services/serverClock.js";
import { createAnswerSync, readLocal, restoreAnswers, roughKey, saveStatusText, storageKey } from "../services/answerSync.js";
import { enterFullscreen } from "../utils/fullscreen.js";
import {
  logExamEvent,
  logExamFlag,
  flushPendingAttemptEvents,
  flushQueuedExamEvents,
} from "../services/examActivity";
import { useWebcamProctoring } from "../services/proctoring/useWebcamProctoring";
import { useIdentityChecks } from "../services/proctoring/useIdentityChecks";
import { useExamLockdown } from "../services/proctoring/useExamLockdown";
import { DEVICE_CHECKS, resolveDeviceChecks, wholeScreenShared } from "../services/proctoring/checks";
import LockOverlay from "../Components/exam/LockOverlay";
import { Button, ExamlyticMark, Modal, StatusPill, ErrorState } from "../student/ui";
import { brandMarkKind, cameraPauseText, cameraProblemOf, clock, collegeInitials, examCounts, isAnswered, isLiveCamera, nudgeText, optionIndexForKey, paceMinutes, shownByFilter, timeWords, timerTone, wordCount } from "../student/pages/examScreen.js";
import "../student/pages/exam.css";
import { useBranding } from "../hooks/useBranding";
import QuestionWatermark from "../Components/exam/QuestionWatermark";
import { createAnswerTimeline, createTypingTracker, describeSelection, deviceSnapshot, tamperSignals } from "../services/proctoring/telemetry";
import { webglRenderer } from "../services/proctoring/checks";
import { parseExamConfig, resolveExamConfigFlag } from "../utils/examConfig";
import { mayOpenAttempt, passKey } from "../student/pages/checkInPass.js";
import { attemptOnOpen, autoSubmitRetryDelay, readSubmitResult, secondsUntil, shouldSendHeartbeat } from "../services/examRules.js";

// The recorder's settings, made once (see useReactMediaRecorder below).
const RECORDER_AUDIO = { echoCancellation: true, noiseSuppression: true, sampleRate: 44100 };
const RECORDER_OPTIONS = {
  // About 6.5 MB for 2 minutes (src/services/proctoring/screenShare.js).
  audioBitsPerSecond: RECORDING_BITS.audio,
  videoBitsPerSecond: RECORDING_BITS.video,
  bitsPerSecond: RECORDING_BITS.video + RECORDING_BITS.audio,
};

export default function ExamAttempt() {
  const { id: examId } = useParams()
  const navigate = useNavigate()

  const [questions, setQuestions] = useState([])
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [exam, setExam] = useState(null)
  const [timeLeft, setTimeLeft] = useState(5400)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isExamLoaded, setIsExamLoaded] = useState(false)
  const [error, setError] = useState(null)
  const videoRef = useRef()
  const canvasRef = useRef()
  const webcamStreamRef = useRef(null)
  const screenStreamRef = useRef(null)
  const isInitializingAttempt = useRef(false)
  const onStopResolver = useRef(null)
  const isDisposedRef = useRef(false)
  const [examAttemptId, setExamAttemptId] = useState(null)
  const currentAttemptIdRef = useRef(null)
  const expiresAtRef = useRef(null)
  // Raw exam questions as returned by fetchExamDetails. Only used by the
  // last-resort client grading fallback (see src/services/grading.js).
  const rawQuestionsRef = useRef([])
  const [studentId, setStudentId] = useState(null)
  const lastLogTime = useRef(Date.now())
  const logCooldown = 5000 // 5 seconds cooldown between logs for the same event
  const roomRef = useRef(null)
  const [connectionStatus, setConnectionStatus] = useState('Connecting...');
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const reconnectAttempts = useRef(0);
  const maxReconnectAttempts = 5;
  const [recordingUrl, setRecordingUrl] = useState(null);
  // Webcam checks run in useWebcamProctoring (src/services/proctoring); this
  // only mirrors the exam's webcam_proctoring setting for rendering.
  const [webcamChecksOn, setWebcamChecksOn] = useState(true);
  // Phase 8a: quiet face checks every few minutes when the exam has the
  // identity check on (useIdentityChecks; never blocks).
  const [identityChecksOn, setIdentityChecksOn] = useState(false);
  // Phase 4 lockdown: the exam's Block / Flag choice per device check, strict
  // tab mode (fullscreen + keyboard lock + DevTools block), and the share state:
  // pending (not asked yet) | whole | partial (a window / tab) | none (declined
  // or stopped) | unknown (the browser doesn't say what was shared).
  const [devicePolicy, setDevicePolicy] = useState(() => resolveDeviceChecks(null));
  const [strictTabsOn, setStrictTabsOn] = useState(true);
  const [shareState, setShareState] = useState('pending');
  // Phase 5: name (+ roll no) shown in the question watermark.
  const [watermarkWho, setWatermarkWho] = useState('');
  // Phase 6: typing statistics per question (sent with each telemetry tick).
  const typingRef = useRef(createTypingTracker());
  // A held-down key auto-repeats: not fast or machine-like typing.
  const keyRepeatRef = useRef(false);
  // Phase 7: when each answer was picked or changed (sent with each tick).
  const answerTimelineRef = useRef(createAnswerTimeline());
  const currentQuestionIdRef = useRef(null);
  const activeQuestionId = questions[currentQuestionIndex]?.id || null;
  useEffect(() => {
    // Time on each question.
    if (activeQuestionId) typingRef.current.question(activeQuestionId, Date.now());
  }, [activeQuestionId]);
  const [, setFlags] = useState([]); // recent webcam flags (camera hint uses `nudge`)
  const [flaggedQuestions, setFlaggedQuestions] = useState({});
  const [notes, setNotes] = useState('');
  // Exam screen (Phase 3, mockup ui-mockups/exam.html v2)
  const [navFilter, setNavFilter] = useState('all'); // all | left | flag
  const paletteRef = useRef(null); // the question palette's scrolling grid
  const [paletteMore, setPaletteMore] = useState(false); // more tiles below: show the fade
  const [paletteOpen, setPaletteOpen] = useState(false); // smaller screens: palette shown under the strip
  // The top bar grows with its warning strips: the side columns stick below
  // it (--st-x-bar-h), not at a fixed 94px that they'd slide under.
  const barRef = useRef(null);
  const [swapDir, setSwapDir] = useState(0); // question slide direction
  const [confirmOpen, setConfirmOpen] = useState(false); // in-page submit check
  const confirmReasonRef = useRef('finish_button');
  const [restoredCount, setRestoredCount] = useState(0); // "Welcome back" strip
  const [submitError, setSubmitError] = useState(null); // "didn't submit" strip
  // This exam was opened in another tab: this one pauses (no saves, no submit).
  const [otherTab, setOtherTab] = useState(false);
  const otherTabRef = useRef(false);
  const tabIdRef = useRef(null); // this tab's id for the one-tab check
  const [submitReasonShown, setSubmitReasonShown] = useState(null); // time's up vs submitting
  const [nudge, setNudge] = useState(null); // { episodeId, type } camera hint
  const [examDurationSec, setExamDurationSec] = useState(0);
  // Answer saving: on this computer first, then the server (src/services/answerSync.js).
  const syncRef = useRef(null);
  const accessTokenRef = useRef(null);
  const [saveStatus, setSaveStatus] = useState(null);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const diagramImageRef = useRef(null); // the drawing as an image, kept on this computer
  const [currentDateTime, setCurrentDateTime] = useState(new Date());
  const [webcamReady, setWebcamReady] = useState(false);
  // College logo + name from Settings for the top bar (same source as the other pages).
  const branding = useBranding();
  const [brandLogoFailed, setBrandLogoFailed] = useState(false);
  // Camera off (couldn't start, or stopped mid-exam): the problem key for the
  // pause card (cameraProblemOf, or 'lost'); null while it's fine or starting.
  const [cameraOff, setCameraOff] = useState(null);
  const cameraPendingRef = useRef(null); // the camera request in flight (one at a time)
  const cameraOffLoggedRef = useRef(false); // CAMERA_OFF logged, CAMERA_RESTORED not yet
  const cameraPubRef = useRef(null); // { room, track } shown on the teacher's live view
  const recordingWaitsRef = useRef(false); // recording starts once camera + screen are on
  // The recording's steady tracks, fed from the live screen share and mic
  // (recordingTracks.js), so a new share or a restarted camera is recorded too.
  const recVideoRef = useRef(null);
  const recAudioRef = useRef(null);
  const startScreenRecordingRef = useRef(null);
  const [referenceTab, setReferenceTab] = useState('notes'); // 'notes' | 'diagram'
  const [diagramColor, setDiagramColor] = useState('#000000');
  const [isEraser, setIsEraser] = useState(false);
  const diagramCanvasRef = useRef(null);
  const isDrawingRef = useRef(false);
  const hasTriggeredBackSubmitRef = useRef(false);
  const historyGuardPushedRef = useRef(false);
  // True while the "Are you sure?" dialog is open or a submit is running.
  // Native dialogs exit fullscreen in Chrome; that must not be logged as cheating.
  const isFinishingRef = useRef(false);
  // Set below; called when the proctor ends the exam (realtime or heartbeat).
  const endedByProctorRef = useRef(null);
  const [proctorNotice, setProctorNotice] = useState(null);
  const handleSubmitRef = useRef(null);
  const [isFullscreenLocked, setIsFullscreenLocked] = useState(
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  // Normally the rules page already turned fullscreen on (inside the student's
  // click). This is the fallback, and the "Back to fullscreen" button.
  const requestFullscreenLock = useCallback(async () => {
    const on = await enterFullscreen();
    if (!on) console.warn('[BrowserLock] Fullscreen needs a click, or was declined.');
    setIsFullscreenLocked(on);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setCurrentDateTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // ---- Issue #4: refs that keep async listeners/handlers on fresh values ----
  const examAttemptIdRef = useRef(null)
  const studentIdRef = useRef(null)
  const examIdRef = useRef(examId)
  const userIdRef = useRef(null)
  const strictTabsRef = useRef(true)
  const webcamProctoringRef = useRef(true)
  // Per-event-type debounce map so one physical action -> one database row.
  const lastEventTimes = useRef({})
  // Pending window-blur timer (a blur only counts if it lasts 700 ms and the
  // tab didn't go hidden instead).
  const blurTimerRef = useRef(null)
  // When the page was hidden / lost focus, so the return can report how long.
  const awaySinceRef = useRef(null)
  // The browser's own prompts (screen-share picker, camera permission, the
  // submit confirm) take focus from the page. That isn't leaving the exam, so
  // window blurs are ignored while one is open and for a moment after.
  const nativePromptsOpenRef = useRef(0)
  const blurQuietUntilRef = useRef(0)
  // Lifecycle / recording finalization guards to keep events idempotent.
  const examStartedLoggedRef = useRef(false)
  const examEndedLoggedRef = useRef(false)
  const recordingFinalizedRef = useRef(false)
  const unmountTimerRef = useRef(null)
  const statusRef = useRef('idle')
  const recordingBlobRef = useRef(null)
  const processRecordingRef = useRef(null)
  const stopRecordingRef = useRef(null)

  useEffect(() => { examIdRef.current = examId }, [examId])
  useEffect(() => { studentIdRef.current = studentId }, [studentId])

  // Keep the attempt-id ref in sync and flush any events detected before the
  // attempt row existed (they are held in memory, never written with null).
  useEffect(() => {
    examAttemptIdRef.current = examAttemptId
    if (examAttemptId && studentId) {
      flushPendingAttemptEvents({ attemptId: examAttemptId, studentId, examId })
    }
  }, [examAttemptId, studentId, examId])

  // Respect per-exam configuration (undefined => legacy behaviour = enabled).
  // The `exams` table has no strict_tabs/webcam_proctoring columns — the flags
  // live in the `---CONFIG---` payload appended to `instructions` — so resolve
  // them through the shared parser (a real column, if ever added, still wins).
  useEffect(() => {
    strictTabsRef.current = resolveExamConfigFlag(exam, 'strict_tabs')
    webcamProctoringRef.current = resolveExamConfigFlag(exam, 'webcam_proctoring')
    setWebcamChecksOn(webcamProctoringRef.current)
    setIdentityChecksOn(resolveExamConfigFlag(exam, 'identity_check', false))
    setStrictTabsOn(strictTabsRef.current)
    setDevicePolicy(resolveDeviceChecks(parseExamConfig(exam?.instructions)))
  }, [exam])

  // Replay locally queued events when connectivity returns.
  useEffect(() => {
    const handleOnline = () => { flushQueuedExamEvents() }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [])


  // Save a webcam flag (exam_flags) through the shared retry + offline queue.
  // `occurredAt` = when it really happened (the episode start), so the flag
  // time matches the recording.
  const saveFlag = useCallback(async (flagType, metadata = {}, occurredAt = null) => {
    if (!webcamProctoringRef.current) return null;
    let studentForFlag = studentIdRef.current || userIdRef.current;
    if (!studentForFlag) {
      const { data } = await supabase.auth.getSession();
      studentForFlag = data?.session?.user?.id || null;
    }
    const result = await logExamFlag(flagType, metadata, {
      attemptId: examAttemptIdRef.current || currentAttemptIdRef.current,
      studentId: studentForFlag,
      examId: examIdRef.current,
      occurredAt,
    });
    const timestamp = new Date(occurredAt || Date.now()).toISOString();
    setFlags((prev) => [
      { id: metadata.episode_id || `${flagType}-${timestamp}`, flag_type: flagType, timestamp },
      ...prev.slice(0, 9), // Keep only the 10 most recent flags
    ]);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(`Exam Alert: ${flagType}`, {
          body: `Flagged at ${new Date(timestamp).toLocaleTimeString()}`,
          icon: '/logo192.png',
        });
      } catch {
        /* notifications are optional */
      }
    }
    return result;
  }, []);

  const beginNativePrompt = useCallback(() => {
    nativePromptsOpenRef.current += 1;
  }, []);
  const endNativePrompt = useCallback(() => {
    nativePromptsOpenRef.current = Math.max(0, nativePromptsOpenRef.current - 1);
    blurQuietUntilRef.current = Date.now() + 1500;
  }, []);
  // Last recorder state written to exam_logs (one RECORDING_STARTED / STOPPED each).
  const recordingStateLoggedRef = useRef(null)

  // Webcam episodes (src/services/proctoring/useWebcamProctoring.js):
  // one flag when an episode starts, one log row when it ends (with duration).
  const activityCtx = () => ({
    attemptId: examAttemptIdRef.current,
    studentId: studentIdRef.current,
    examId: examIdRef.current,
  });
  const handleEpisodeStart = useCallback((ep) => {
    const startedAt = new Date(ep.startedAt).toISOString();
    if (ep.type === 'DETECTION_STALLED') {
      return logExamEvent('DETECTION_STALLED', {
        episode_id: ep.episodeId,
        started_at: startedAt,
        reason: ep.details?.reason,
        message: 'Webcam checks could not run',
      }, activityCtx());
    }
    if (nudgeText(ep.type)) setNudge({ episodeId: ep.episodeId, type: ep.type });
    return saveFlag(ep.type, { ...ep.details, episode_id: ep.episodeId, started_at: startedAt }, ep.startedAt);
  }, [saveFlag]);
  const handleEpisodeEnd = useCallback((ep) => {
    setNudge((n) => (n && n.episodeId === ep.episodeId ? null : n));
    return logExamEvent('PROCTOR_EPISODE_ENDED', {
    flag_type: ep.type,
    episode_id: ep.episodeId,
    started_at: new Date(ep.startedAt).toISOString(),
    ended_at: new Date(ep.endedAt).toISOString(),
    duration_ms: ep.durationMs,
    details: ep.details,
  }, activityCtx());
  }, []);

  useWebcamProctoring({
    videoRef,
    canvasRef,
    enabled: webcamChecksOn && isExamLoaded,
    onEpisodeStart: handleEpisodeStart,
    onEpisodeEnd: handleEpisodeEnd,
  });

  useIdentityChecks({
    enabled: identityChecksOn && isExamLoaded && webcamReady && !isSubmitting,
    examId,
    attemptId: examAttemptId,
    videoRef,
  });

  // Phase 4: device checks, DevTools, extensions, keyboard lock (during the exam).
  const logLockdownEvent = useCallback((type, details) => logExamEvent(type, details, activityCtx()), []);
  const lockdown = useExamLockdown({
    enabled: isExamLoaded,
    policy: devicePolicy,
    strict: strictTabsOn,
    log: logLockdownEvent,
  });
  const lockdownBlockersRef = useRef([]);
  lockdownBlockersRef.current = lockdown.blockers;

  // Run face detection


  // Clean up resources
  const cleanupResources = useCallback(() => {
    console.log('Cleaning up resources...');
    isDisposedRef.current = true;
    // Stop copying the share and mic into the recording; the recording itself
    // is stopped and finished by the submit or the unmount finalizer.
    recVideoRef.current?.setSource(null);
    recAudioRef.current?.setSource(null);
    
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach(track => track.stop());
      webcamStreamRef.current = null;
    }

    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach(track => track.stop());
      screenStreamRef.current = null;
    }
    
    if (roomRef.current) {
      roomRef.current.disconnect();
      roomRef.current = null;
    }
  }, []);

  // Constants for upload configuration
  const MAX_RETRIES = 3;
  const CHUNK_SIZE = 1024 * 1024; // 1MB chunks
  const UPLOAD_TIMEOUT = 30000; // 30 seconds
  const CONCURRENCY = 3; // Number of parallel uploads
  
  // Configure react-media-recorder with optimized settings
  const [recordingBlob, setRecordingBlob] = useState(null);
  // What the recorder records: a copy of the one screen share plus the
  // microphone, added when recording starts (startScreenRecording).
  const [recordStream] = useState(() => (typeof MediaStream === 'undefined' ? null : new MediaStream()));
  const [isRecording, setIsRecording] = useState(false);
  const [_recordingReady, setRecordingReady] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadWarning, setUploadWarning] = useState(null);

  const {
    status,
    startRecording,
    stopRecording
  } = useReactMediaRecorder({
    // Records the one screen share (see startScreenRecording): with a
    // customMediaStream the library never opens its own screen picker.
    customMediaStream: recordStream,
    screen: true,
    video: SCREEN_VIDEO,
    // Fixed objects (made once, below the imports): the library redoes its
    // setup whenever these change, and new ones every render did that every second.
    audio: RECORDER_AUDIO,
    mimeType: 'video/webm',
    mediaRecorderOptions: RECORDER_OPTIONS,
    onStop: async (blobUrl, blob) => {
      try {
        if (!blob || blob.size === 0) {
          console.error('Empty or invalid recording blob received');
          return;
        }
        
        const sizeInMB = (blob.size / (1024 * 1024)).toFixed(2);
        console.log(`Recording stopped, size: ${sizeInMB}MB`);
        
        // Create a new blob reference to avoid potential issues with the original
        const blobCopy = new Blob([blob], { type: blob.type });
        
        // The recording is finished: end its steady tracks.
        recVideoRef.current?.stop();
        recAudioRef.current?.stop();

        // Update state with the new blob
        setRecordingBlob(blobCopy);
        setRecordingUrl(blobUrl);
        setRecordingReady(true);
        
        // Resolve the submission resolver if active
        if (onStopResolver.current) {
          console.log('Resolving deferred stopResolver with blob Copy');
          onStopResolver.current(blobCopy);
          onStopResolver.current = null;
        }
        
        console.log('Recording processing completed');
      } catch (error) {
        console.error('Error in recording onStop handler:', error);
        setError('Error processing recording: ' + error.message);
      }
    }
  });

  // Keep isRecording state synced with react-media-recorder status
  useEffect(() => {
    // The exact moment the screen recording starts / stops. Review markers are
    // measured from RECORDING_STARTED (examlytic_attempt_events), so they line
    // up with the video instead of the attempt start.
    const ctx = { attemptId: examAttemptIdRef.current, studentId: studentIdRef.current, examId: examIdRef.current };
    if (status === 'recording' && recordingStateLoggedRef.current !== 'recording') {
      recordingStateLoggedRef.current = 'recording';
      void logExamEvent('RECORDING_STARTED', { message: 'Screen recording started', kind: 'screen' }, ctx);
    } else if (status === 'stopped' && recordingStateLoggedRef.current === 'recording') {
      recordingStateLoggedRef.current = 'stopped';
      void logExamEvent('RECORDING_STOPPED', { message: 'Screen recording stopped', kind: 'screen' }, ctx);
    }
    if (status === 'recording') {
      setIsRecording(true);
      setRecordingReady(false);
    } else if (status === 'stopped' || status === 'idle') {
      setIsRecording(false);
    }
  }, [status]);

  // Clean up recording URL on unmount
  useEffect(() => {
    return () => {
      if (recordingUrl) {
        URL.revokeObjectURL(recordingUrl);
      }
    };
  }, [recordingUrl]);

  // Initialize LiveKit connection with reconnection logic
  // Start (or redo) the screen share and publish it to the exam room.
  // reuse: keep an already active share (first start). Without it (the lock
  // screen's "Share entire screen" button) the student picks again and the
  // old share is replaced. Whether the WHOLE screen was shared is checked
  // here (Exam Builder → Device checks → "Whole screen shared").
  const startScreenShareRef = useRef(null);
  const shareAskedRef = useRef(false); // a screen picker was opened on this page
  const shareTakingRef = useRef(null); // the device check's share being handed over (once)
  const pickerOpenRef = useRef(null); // the screen picker that is open, if any
  const devicePolicyRef = useRef(devicePolicy);
  useEffect(() => {
    devicePolicyRef.current = devicePolicy;
  }, [devicePolicy]);
  const startScreenShare = async (room, { reuse = false } = {}) => {
    const ctx = activityCtx();
    try {
      let stream = reuse ? screenStreamRef.current : null;
      let reaskReason = null;
      // First start: use the share the student picked on the device check.
      // It's handed over once per page. Two start-ups at the same time (React
      // runs it twice while developing; a live-view reconnect) share that one
      // hand-over: the second waits for the first instead of opening a picker.
      if (reuse && !isLiveShare(stream)) {
        if (!shareTakingRef.current) {
          shareTakingRef.current = (async () => {
            const taken = takeScreenShareWithReason();
            if (taken.stream) {
              screenStreamRef.current = taken.stream; // stored at once, before the resize
              await limitScreenShare(taken.stream); // in case it was picked at full size
            }
            return taken;
          })();
        }
        const taken = await shareTakingRef.current;
        stream = isLiveShare(screenStreamRef.current) ? screenStreamRef.current : taken.stream;
        if (!isLiveShare(stream)) reaskReason = taken.reason === 'kept' ? 'ended' : taken.reason;
      }
      if (!stream || stream.getVideoTracks().length === 0 || !stream.active) {
        shareAskedRef.current = true;
        const constraints = {
          video: {
            displaySurface: 'monitor',
            logicalSurface: true,
            ...SCREEN_VIDEO
          },
          audio: false,
          // Chrome / Edge: offer whole screens, never this exam tab itself.
          monitorTypeSurfaces: 'include',
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'exclude',
        };

        // One picker at a time: a second caller waits for the open one.
        let picking = pickerOpenRef.current;
        const mine = !picking;
        if (mine) {
          if (reaskReason) {
            // Asked again automatically: say why (the device check's share was
            // never made, already used, or had ended).
            void logExamEvent('SCREEN_SHARE_REASKED', {
              message: reaskReason === 'ended'
                ? 'The screen share from the device check had ended, so the student was asked again'
                : 'There was no screen share from the device check, so the student was asked again',
              reason: reaskReason,
            }, ctx);
          }
          beginNativePrompt();
          picking = navigator.mediaDevices.getDisplayMedia(constraints).finally(endNativePrompt).catch(err => {
            console.warn('[LiveKit] Screen sharing dismissed or not permitted:', err);
            void logExamEvent('SCREEN_SHARE_DECLINED', {
              message: 'Screen sharing was dismissed or not permitted',
              error: err?.name || String(err),
            }, ctx);
            return null;
          }).finally(() => {
            pickerOpenRef.current = null;
          });
          pickerOpenRef.current = picking;
        }
        const fresh = await picking;
        if (!fresh) {
          // Keep a share that is still running (a re-share was cancelled).
          const current = screenStreamRef.current;
          if (!current?.active) setShareState('none');
          return;
        }

        // Replace the previous share (the lock screen's "Share entire screen").
        // Only the caller that opened the picker does this.
        const old = mine ? screenStreamRef.current : null;
        if (old && old !== fresh) {
          const oldTrack = old.getVideoTracks()[0];
          if (oldTrack && room?.localParticipant) {
            try {
              await room.localParticipant.unpublishTrack(oldTrack);
            } catch (unpubErr) {
              console.warn('[LiveKit] Could not unpublish the old screen share:', unpubErr);
            }
          }
          // stop() doesn't fire "ended", so this isn't logged as stopped.
          stopAllTracks(old);
        }
        stream = fresh;
        screenStreamRef.current = stream;
      }

      if (stream && stream.getVideoTracks().length > 0) {
        setIsScreenSharing(true);
        setConnectionStatus('Screen sharing active');

        const videoTrack = stream.getVideoTracks()[0];
        if (room?.localParticipant) {
          await room.localParticipant.publishTrack(videoTrack, { name: 'screen-share', source: Track.Source.ScreenShare });
        }

        // Already recording: record this share from now on.
        recVideoRef.current?.setSource(videoTrack);
        startWaitingRecordingRef.current?.();

        const shareSettings = videoTrack.getSettings?.() || {};
        void logExamEvent('SCREEN_SHARE_STARTED', {
          display_surface: shareSettings.displaySurface || null,
          width: shareSettings.width || null,
          height: shareSettings.height || null,
          label: videoTrack.label || null,
        }, ctx);
        const whole = wholeScreenShared(shareSettings);
        setShareState(whole === null ? 'unknown' : whole ? 'whole' : 'partial');
        if (whole === false) {
          const mode = devicePolicyRef.current?.share_surface || DEVICE_CHECKS.share_surface.default;
          void logExamEvent(DEVICE_CHECKS.share_surface.event, {
            check: 'share_surface',
            mode,
            enforced: mode === 'block',
            detail: { display_surface: shareSettings.displaySurface },
          }, ctx);
        }
        // The OS or browser can pause a share without ending it.
        videoTrack.onmute = () => {
          if (isDisposedRef.current) return;
          void logExamEvent('SCREEN_SHARE_PAUSED', { message: 'Screen share stopped sending video' }, ctx);
        };
        videoTrack.onunmute = () => {
          if (isDisposedRef.current) return;
          void logExamEvent('SCREEN_SHARE_RESUMED', { message: 'Screen share is sending video again' }, ctx);
        };

        videoTrack.onended = () => {
          console.log('[LiveKit] Screen sharing track ended');
          setIsScreenSharing(false);
          setShareState('none');
          setConnectionStatus('Screen sharing ended by user');
          if (!isDisposedRef.current) {
            void logExamEvent('SCREEN_SHARE_STOPPED', {
              message: 'Screen sharing stopped by the user',
            }, ctx);
          }
          stopAllTracks(stream);
        };
      }
    } catch (err) {
      console.warn('[LiveKit] Screen share setup note (camera feed active):', err);
    }
  };
  useEffect(() => {
    startScreenShareRef.current = startScreenShare;
  });

  // Record the screen share the live view uses: copies of its tracks, so
  // stopping the recorder at submit doesn't stop the live view, and no
  // second screen picker opens. Returns false when there's no share.
  const startScreenRecording = () => {
    const screenTrack = screenStreamRef.current?.getVideoTracks?.()[0];
    if (!recordStream || !screenTrack || screenTrack.readyState !== 'live') {
      console.warn('[Recording] No screen share to record yet.');
      return false;
    }
    recordStream.getTracks().forEach((t) => { recordStream.removeTrack(t); t.stop(); });
    recVideoRef.current?.stop();
    recAudioRef.current?.stop();
    recVideoRef.current = null;
    recAudioRef.current = null;
    const mic = webcamStreamRef.current?.getAudioTracks?.()[0];
    const video = createSwitchableTrack('video');
    if (video && video.setSource(screenTrack)) {
      // Chrome / Edge: steady tracks that follow a new share or camera.
      recVideoRef.current = video;
      recordStream.addTrack(video.track);
      const audio = createSwitchableTrack('audio');
      if (audio) {
        recAudioRef.current = audio;
        audio.setSource(mic);
        recordStream.addTrack(audio.track);
      }
    } else {
      // Other browsers: a plain copy of this share (a new share isn't recorded).
      video?.stop();
      recordStream.addTrack(screenTrack.clone());
      if (mic && mic.readyState === 'live') recordStream.addTrack(mic.clone());
    }
    startRecording();
    return true;
  };
  useEffect(() => {
    startScreenRecordingRef.current = startScreenRecording;
  });
  // The recording waited for the camera or the screen share: start it once both are on.
  const startWaitingRecording = () => {
    if (!recordingWaitsRef.current || isDisposedRef.current) return;
    if (!isLiveCamera(webcamStreamRef.current)) return;
    if (startScreenRecordingRef.current?.()) recordingWaitsRef.current = false;
  };
  const startWaitingRecordingRef = useRef(null);
  useEffect(() => {
    startWaitingRecordingRef.current = startWaitingRecording;
  });

  // Show the camera on the teacher's live view (again, after it came back).
  const publishCamera = async (room, stream) => {
    const track = stream?.getVideoTracks?.()[0];
    if (!room?.localParticipant || !track || track.readyState !== 'live') return;
    const old = cameraPubRef.current;
    if (old?.room === room && old.track === track) return;
    if (old?.room === room && old.track) {
      try { await room.localParticipant.unpublishTrack(old.track, false); } catch { /* already gone */ }
    }
    await room.localParticipant.publishTrack(track, { name: 'camera', source: Track.Source.Camera });
    cameraPubRef.current = { room, track };
  };
  const publishCameraRef = useRef(null);
  useEffect(() => {
    publishCameraRef.current = publishCamera;
  });

  const setupPeerConnection = useCallback(async () => {
    // The page is gone (submitted, left): never connect, or ask for a screen.
    if (isDisposedRef.current) return;
    if (reconnectAttempts.current >= maxReconnectAttempts) {
      setConnectionStatus('Failed to connect after multiple attempts. Please refresh the page.');
      return;
    }

    try {
      setConnectionStatus('Requesting streaming credentials...');
      
      const { data: { user } } = await supabase.auth.getUser();
      const resolvedStudentName = user?.user_metadata?.full_name || user?.email || 'Student';
      const effectiveAttemptId = currentAttemptIdRef.current || examAttemptId || 'attempt';
      const effectiveStudentId = studentId || user?.id || 'unknown';

      const { token, url } = await fetchLiveKitToken({
        roomName: `exam-${examId}`,
        participantName: `student___${effectiveAttemptId}___${effectiveStudentId}`,
        studentName: resolvedStudentName,
        isPublisher: true,
      });

      if (!url) {
        throw new Error('LiveKit streaming server URL is missing from server response. Please verify configuration.');
      }

      setConnectionStatus('Connecting to streaming server...');
      const room = new Room();

      room.on('disconnected', () => {
        if (isDisposedRef.current) {
          console.log('Disconnected intentionally. Skipping reconnect.');
          return;
        }
        console.log('Disconnected from LiveKit server. Reconnecting...');
        setConnectionStatus('Disconnected. Reconnecting...');
        reconnectAttempts.current++;
        setTimeout(() => {
          if (!isDisposedRef.current) {
            setupPeerConnection();
          }
        }, 2000);
      });

      if (isDisposedRef.current) return;
      // Stored before connecting, so leaving the page mid-connect disconnects it.
      roomRef.current = room;
      await room.connect(url, token);
      if (isDisposedRef.current) {
        room.disconnect();
        return;
      }
      console.log('Connected to LiveKit room:', room.name);
      setConnectionStatus('Connected to streaming server');
      reconnectAttempts.current = 0;
      roomRef.current = room;

      // 1. Publish the camera for live monitoring. When it isn't on yet, it's
      // published as soon as it starts (setupWebcamStream).
      try {
        if (isLiveCamera(webcamStreamRef.current)) {
          console.log('[LiveKit] Publishing student camera track...');
          await publishCamera(room, webcamStreamRef.current);
        }
      } catch (camErr) {
        console.warn('[LiveKit] Could not publish camera track:', camErr);
      }

      // 2. Notify backend that the stream is now connected
      if (effectiveAttemptId && effectiveAttemptId !== 'attempt') {
        try {
          await sendStudentHeartbeat(effectiveAttemptId, 'STREAM_CONNECTED');
        } catch (hbErr) {
          console.warn('[LiveKit] Initial heartbeat notice:', hbErr);
        }
      }

      // 3. Start screen share and publish track (non-blocking)
      await startScreenShareRef.current?.(room, { reuse: true });

    } catch (error) {
      console.error('Error initializing LiveKit:', error);
      setConnectionStatus(`Error: ${error.message}. Retrying...`);
      reconnectAttempts.current++;
      setTimeout(() => {
        if (!isDisposedRef.current) setupPeerConnection();
      }, 2000);
    }
  }, [examId, studentId, examAttemptId]);

  // Stop all tracks in a stream
  const stopAllTracks = (stream) => {
    if (stream) {
      stream.getTracks().forEach(track => {
        track.stop();
        track.onended = null;
      });
    }
  };

  // Set up the webcam (camera + mic). One request at a time. retries: try
  // again every 2.5 s first (a camera still waking up after a restart). When
  // it can't start, the pause card asks for it (cameraOff). When it ends
  // mid-exam (unplugged, Mac slept, another app took it), the same.
  const setupWebcamStream = useCallback(async ({ retries = 0 } = {}) => {
    if (isLiveCamera(webcamStreamRef.current)) return webcamStreamRef.current;
    if (cameraPendingRef.current) return cameraPendingRef.current;

    const started = (stream) => {
      webcamStreamRef.current = stream;
      setWebcamReady(true);
      setCameraOff(null);
      // Already recording: record this microphone from now on (camera restarted).
      recAudioRef.current?.setSource(stream.getAudioTracks()[0]);

      if (videoRef.current) {
        if (videoRef.current.srcObject && videoRef.current.srcObject !== stream) {
          videoRef.current.srcObject.getTracks().forEach(track => track.stop());
        }
        videoRef.current.srcObject = stream;
        videoRef.current.muted = true;
        videoRef.current.playsInline = true;
        videoRef.current.setAttribute('playsinline', '');
        videoRef.current.style.transform = 'scaleX(-1)'; // Mirror the video
        videoRef.current.play().catch(err => console.warn('[Webcam] Play notice:', err));
        // The webcam checks (useWebcamProctoring) pick the video up by
        // themselves once it is playing.
      }

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        // "ended" fires only when the camera stops by itself (stop() doesn't fire it).
        videoTrack.onended = () => {
          if (webcamStreamRef.current !== stream || isDisposedRef.current) return;
          console.warn('[Webcam] Camera stopped sending video.');
          setWebcamReady(false);
          setCameraOff('lost');
          if (!cameraOffLoggedRef.current) {
            cameraOffLoggedRef.current = true;
            void logExamEvent('CAMERA_OFF', { message: 'Camera stopped during the exam', reason: 'lost' }, activityCtx());
          }
        };
      }
      if (cameraOffLoggedRef.current) {
        cameraOffLoggedRef.current = false;
        void logExamEvent('CAMERA_RESTORED', { message: 'Camera is on again' }, activityCtx());
      }
      const room = roomRef.current;
      if (room?.state === 'connected') {
        publishCameraRef.current?.(room, stream)?.catch?.((err) => console.warn('[LiveKit] Could not publish camera track:', err));
      }
      startWaitingRecordingRef.current?.();
      return stream;
    };

    const failed = (err) => {
      const problem = cameraProblemOf(err);
      console.error('Webcam error:', err);
      setWebcamReady(false);
      setCameraOff(problem);
      setConnectionStatus('Camera is off. Turn it on to continue.');
      if (!cameraOffLoggedRef.current) {
        cameraOffLoggedRef.current = true;
        void logExamEvent('CAMERA_OFF', { message: 'Camera could not start', reason: problem, error: err?.name || String(err) }, activityCtx());
        // Only a refused permission is "access denied"; a busy or missing
        // camera is in the CAMERA_OFF event above (with its reason).
        if (problem === 'denied') void saveFlag('WEBCAM_ACCESS_DENIED', { reason: problem });
      }
      return null;
    };

    const run = async () => {
      // A camera that ended (unplugged, sleep): drop it before asking again.
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((track) => { track.onended = null; track.stop(); });
        webcamStreamRef.current = null;
      }
      const preferredCameraId = localStorage.getItem('examlytic_preferred_camera_id');
      const videoConstraints = {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 15, max: 24 },
        facingMode: 'user'
      };
      if (preferredCameraId) {
        videoConstraints.deviceId = { ideal: preferredCameraId };
      }
      let lastErr = null;
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 2500));
        try {
          console.log('Requesting webcam access...');
          beginNativePrompt();
          const stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          }).finally(endNativePrompt);
          return started(stream);
        } catch (err) {
          lastErr = err;
          console.warn(`[Webcam] Start attempt ${attempt + 1} failed:`, err?.name || err);
        }
      }
      return failed(lastErr);
    };

    cameraPendingRef.current = run().finally(() => {
      cameraPendingRef.current = null;
    });
    return cameraPendingRef.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On mount: notification permission + webcam stream
  useEffect(() => {
    const init = async () => {
      try {
        // Camera first: never wait on the notification prompt (a tab the
        // browser reopened after a restart can leave it unanswered).
        console.log('Setting up webcam stream...');
        const camera = setupWebcamStream({ retries: 2 });
        if (typeof Notification !== 'undefined' && Notification.permission !== 'granted' && Notification.permission !== 'denied') {
          Notification.requestPermission()
            .then((permission) => console.log('Notification permission:', permission))
            .catch(() => { /* optional */ });
        }
        await camera;
      } catch (error) {
        console.error('❌ Error during initialization:', {
          message: error.message,
          stack: error.stack,
          timestamp: new Date().toISOString()
        });
      }
    };
    
    init();
    
    // Cleanup function
    return () => {
      console.log('Cleaning up...');
      // Stop all tracks in the stream
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach(track => {
          track.stop();
        });
        webcamStreamRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Removed dependencies to prevent re-runs


  // Answer saving for this attempt: starts once the attempt is known.
  // serverAnswers: what the server has. Anything newer on this computer wins
  // and is sent straight away. Rough work (notes, drawing) is restored too.
  // Returns the answers to show: the server's, plus any restored from this computer.
  const startAnswerSync = useCallback((attemptId, serverAnswers) => {
    if (!attemptId || syncRef.current) return serverAnswers || {};
    let storage = null;
    try { storage = window.localStorage; } catch { /* blocked: server saves still run */ }
    const local = readLocal(storage, attemptId);
    const { answers: merged, restored } = restoreAnswers(serverAnswers, local);
    const sync = createAnswerSync({
      attemptId,
      save: (a) => saveAnswersOnce(attemptId, a),
      storage,
      deadlineAt: () => expiresAtRef.current,
      now: serverNow, // the deadline is on the server's clock
      onStatus: setSaveStatus,
    });
    syncRef.current = sync;
    if (restored > 0) {
      setAnswers(merged);
      sync.change(merged); // keep the merged set here and send it now
      setRestoredCount(restored);
    }
    try {
      const savedNotes = storage?.getItem(roughKey(attemptId, 'notes'));
      if (savedNotes) setNotes(savedNotes);
      diagramImageRef.current = storage?.getItem(roughKey(attemptId, 'drawing')) || null;
    } catch { /* ignore */ }
    return merged;
  }, []);

  useEffect(() => {
    // The time ran out but the attempt was never submitted: submit the saved
    // answers plus the ones kept on this computer. Returns the done page's
    // state when the server took it, otherwise null (the caller shows "time's
    // up" as before). The server decides: it refuses after its grace minute.
    const submitLateAnswers = async (attemptId) => {
      try {
        const { data: row } = await supabase.from('exam_attempts')
          .select('answers').eq('id', attemptId).maybeSingle();
        let storage = null;
        try { storage = window.localStorage; } catch { /* blocked */ }
        const { answers: merged } = restoreAnswers(row?.answers || {}, readLocal(storage, attemptId));
        const result = await submitExamAttempt(attemptId, merged, []);
        if (!result || result.success === false) return null;
        try {
          storage?.removeItem(storageKey(attemptId));
        } catch { /* ignore */ }
        void logExamEvent('EXAM_EXPIRED', {
          reason: 'submitted_after_reload',
          message: 'Time ran out before the submit went through; the answers were sent after a reload',
        }, { attemptId, examId });
        return { attemptId, attemptStatus: 'expired' };
      } catch (lateErr) {
        console.warn('[Exam] Late submit after reload failed:', lateErr);
        return null;
      }
    };

    const loadExam = async () => {
      setIsLoading(true);
      setError(null);
      try {
        if (isInitializingAttempt.current) {
          console.log('Already initializing exam attempt, skipping concurrent loadExam call.');
          return false;
        }
        isInitializingAttempt.current = true;

        // 1. Authenticate student
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) {
          isInitializingAttempt.current = false;
          throw new Error('User not authenticated. Please login again.');
        }
        setStudentId(user.id);

        // 2. Fetch basic exam metadata (title, duration_minutes, is_active)
        const { data: examMeta, error: metaError } = await supabase
          .from('exams')
          .select('id, title, duration_minutes, is_active')
          .eq('id', examId)
          .maybeSingle();

        if (metaError || !examMeta) {
          isInitializingAttempt.current = false;
          setError('Exam not found or unavailable.');
          return false;
        }

        // Admins and tester accounts (users.is_tester, migration
        // 20261205000100) may open locked exams and retake submitted ones.
        const { data: userProfile } = await supabase
          .from('users')
          .select('role, is_tester, user_name, email, roll_no')
          .eq('id', user.id)
          .maybeSingle();
        // Watermark over the questions: who is looking at them (a photo or a
        // screenshot of the questions shows the student and the attempt).
        setWatermarkWho(
          [userProfile?.user_name || user.user_metadata?.full_name || userProfile?.email || user.email, userProfile?.roll_no]
            .filter(Boolean)
            .join(' · ')
        );
        const isUserAdmin = userProfile?.role === 'admin';
        const canRetake = isUserAdmin || userProfile?.is_tester === true;

        // Check if instructor has locked the exam from dashboard
        if (examMeta.is_active === false && !canRetake) {
          console.warn('[Exam Lifecycle] Exam is locked by instructor.');
          isInitializingAttempt.current = false;
          navigate(`/exam/${examId}/blocked`, { replace: true });
          return false;
        }

        const durationMinutes = Number(examMeta.duration_minutes) || 90;
        const durationSeconds = durationMinutes * 60;
        setExamDurationSec(durationSeconds);

        // 3. One attempt per exam. The server decides (get_my_attempt_access_v1,
        // migration 20261212000100) and enforces it again when the attempt is
        // created; this only shows the right page. Admins, tester accounts and
        // a retake an admin allowed may start again. Without that function
        // (older database) the old browser check below runs.
        const { data: accessData, error: accessError } = await supabase.rpc('get_my_attempt_access_v1', { p_exam_id: examId });
        const serverAccess = !accessError && accessData ? accessData : null;
        const mayStartAgain = serverAccess ? ['admin', 'tester', 'retake'].includes(serverAccess.reason) : canRetake;
        if (serverAccess && !serverAccess.can_start) {
          isInitializingAttempt.current = false;
          // The time ran out (by the server's clock) but the attempt was never
          // submitted: e.g. the auto-submit at 00:00 failed and the student
          // reloaded. The server still takes a submit for a minute after the
          // deadline, so send the answers kept on this computer too.
          const lastAttempt = serverAccess.attempt;
          if (lastAttempt?.id && !lastAttempt.submitted_at && lastAttempt.status === 'expired') {
            const ended = await submitLateAnswers(lastAttempt.id);
            if (ended) {
              navigate(`/exam/${examId}/done`, { replace: true, state: { examId, ...ended } });
              return false;
            }
          }
          navigate(`/exam/${examId}/done`, {
            replace: true,
            state: { examId, attemptId: serverAccess.attempt?.id, alreadySubmitted: true, attemptStatus: serverAccess.attempt?.status },
          });
          return false;
        }
        const { data: completedAttempt } = serverAccess ? { data: null } : await supabase
          .from('exam_attempts')
          .select('id, submitted_at, completed_at, status')
          .eq('exam_id', examId)
          .eq('student_id', user.id)
          .or('submitted_at.not.is.null,completed_at.not.is.null,status.eq.completed')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        // Students who already submitted cannot retake (admins and testers can)
        if (completedAttempt && !canRetake) {
          console.log('Student has already submitted this exam, redirecting to completion page...');
          isInitializingAttempt.current = false;
          navigate(`/exam/${examId}/done`, {
            replace: true,
            state: { examId, attemptId: completedAttempt.id, alreadySubmitted: true },
          });
          return false;
        }

        // 4. Check for an active (unsubmitted) attempt for this student and exam
        const { data: existingAttempt } = await supabase
          .from('exam_attempts')
          .select('id, answers, created_at, started_at, status')
          .eq('exam_id', examId)
          .eq('student_id', user.id)
          .is('submitted_at', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        // A new attempt only after the device check and the agreement in this
        // tab (src/student/pages/checkInPass.js): typing /exam/<id>/attempt
        // goes back to the exam details. Resuming never needs it.
        const resumable = Boolean(existingAttempt && ['in_progress', 'interrupted'].includes(existingAttempt.status));
        let passRaw = null;
        try { passRaw = sessionStorage.getItem(passKey(examId)); } catch { /* storage off */ }
        if (!mayOpenAttempt({ resumable, exempt: isUserAdmin || userProfile?.is_tester === true, raw: passRaw })) {
          console.warn('[Exam Lifecycle] No device check / agreement in this tab: back to the exam details.');
          isInitializingAttempt.current = false;
          navigate(`/exam/${examId}`, { replace: true });
          return false;
        }

        let _activeAttemptId = null;
        let loadedAnswers = {};
        let attemptStartTime = Date.now();

        if (existingAttempt) {
          // The server says there's time left: learn its clock first (one
          // heartbeat), so a laptop clock that's off doesn't end it early.
          if (serverAccess?.reason === 'resume' && ['in_progress', 'interrupted'].includes(existingAttempt.status)) {
            try { await sendStudentHeartbeat(existingAttempt.id, 'STREAM_RECONNECTING'); } catch { /* the timer corrects itself on the next one */ }
          }
          const startTime = new Date(existingAttempt.started_at || existingAttempt.created_at).getTime();
          // src/services/examRules.js: resume, done, or (admins / testers / retakes) fresh.
          const onOpen = attemptOnOpen({ status: existingAttempt.status, startMs: startTime, durationSeconds, now: serverNow(), mayStartAgain });
          const remainingSeconds = onOpen.remaining;

          // Time left: resume it (also after a lost connection, 'interrupted').
          if (onOpen.action === 'resume') {
            console.log('Resuming active in-flight attempt:', existingAttempt.id);
            _activeAttemptId = existingAttempt.id;
            currentAttemptIdRef.current = existingAttempt.id;
            setExamAttemptId(existingAttempt.id);
            attemptStartTime = startTime;
            expiresAtRef.current = startTime + (durationSeconds * 1000);
            setTimeLeft(remainingSeconds);

            if (existingAttempt.answers) {
              loadedAnswers = existingAttempt.answers;
              setAnswers(existingAttempt.answers);
            }
          } else if (onOpen.action === 'done') {
            // One attempt per exam: the time ran out, or the proctor ended it.
            // Never a fresh start (that used to give a full timer again).
            isInitializingAttempt.current = false;
            navigate(`/exam/${examId}/done`, {
              replace: true,
              state: {
                examId,
                attemptId: existingAttempt.id,
                alreadySubmitted: true,
                attemptStatus: onOpen.attemptStatus,
              },
            });
            return false;
          } else {
            // Admins, testers and allowed retakes: close the stale attempt and start fresh.
            console.log('[Exam Lifecycle] Closing stale attempt and provisioning fresh attempt:', existingAttempt.id);
            await supabase
              .from('exam_attempts')
              .update({ status: 'expired' })
              .eq('id', existingAttempt.id);

            const nowIso = new Date().toISOString();
            const { data: freshAttempt, error: freshErr } = await supabase
              .from('exam_attempts')
              .insert({
                exam_id: examId,
                student_id: user.id,
                started_at: nowIso,
                last_heartbeat_at: nowIso,
                status: 'in_progress',
                stream_status: 'STREAM_NOT_STARTED',
                answers: {},
                score: 0,
                submitted_at: null,
                completed_at: null
              })
              .select()
              .single();

            if (freshErr) throw freshErr;

            _activeAttemptId = freshAttempt.id;
            currentAttemptIdRef.current = freshAttempt.id;
            setExamAttemptId(freshAttempt.id);
            attemptStartTime = Date.parse(freshAttempt.started_at || freshAttempt.created_at) || serverNow();
            expiresAtRef.current = attemptStartTime + (durationSeconds * 1000);
            setTimeLeft(durationSeconds);
            setAnswers({});
          }
          isInitializingAttempt.current = false;
        } else {
          // Double-check to prevent concurrent insertion race in Strict Mode
          const { data: doubleCheckAttempt } = await supabase
            .from('exam_attempts')
            .select('id, answers, created_at, started_at, status')
            .eq('exam_id', examId)
            .eq('student_id', user.id)
            .is('submitted_at', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

          if (doubleCheckAttempt) {
            const startTime = new Date(doubleCheckAttempt.started_at || doubleCheckAttempt.created_at).getTime();
            const elapsedSeconds = Math.max(0, Math.floor((serverNow() - startTime) / 1000));
            const remainingSeconds = durationSeconds - elapsedSeconds;

            if (remainingSeconds > 0 && ['in_progress', 'interrupted'].includes(doubleCheckAttempt.status)) {
              console.log('Race condition prevented, resuming verified attempt:', doubleCheckAttempt.id);
              _activeAttemptId = doubleCheckAttempt.id;
              currentAttemptIdRef.current = doubleCheckAttempt.id;
              setExamAttemptId(doubleCheckAttempt.id);
              attemptStartTime = startTime;
              expiresAtRef.current = startTime + (durationSeconds * 1000);
              setTimeLeft(remainingSeconds);

              if (doubleCheckAttempt.answers) {
                loadedAnswers = doubleCheckAttempt.answers;
                setAnswers(doubleCheckAttempt.answers);
              }
            } else if (!mayStartAgain) {
              // One attempt per exam (see above): no fresh start.
              isInitializingAttempt.current = false;
              navigate(`/exam/${examId}/done`, {
                replace: true,
                state: {
                  examId,
                  attemptId: doubleCheckAttempt.id,
                  alreadySubmitted: true,
                  attemptStatus: doubleCheckAttempt.status === 'terminated' ? 'terminated' : 'expired',
                },
              });
              return false;
            } else {
              await supabase
                .from('exam_attempts')
                .update({ status: 'expired' })
                .eq('id', doubleCheckAttempt.id);

              const nowIso = new Date().toISOString();
              const { data: freshAttempt, error: freshErr } = await supabase
                .from('exam_attempts')
                .insert({
                  exam_id: examId,
                  student_id: user.id,
                  started_at: nowIso,
                  last_heartbeat_at: nowIso,
                  status: 'in_progress',
                  stream_status: 'STREAM_NOT_STARTED',
                  answers: {},
                  score: 0,
                  submitted_at: null,
                  completed_at: null
                })
                .select()
                .single();

              if (freshErr) throw freshErr;

              _activeAttemptId = freshAttempt.id;
              currentAttemptIdRef.current = freshAttempt.id;
              setExamAttemptId(freshAttempt.id);
              attemptStartTime = Date.parse(freshAttempt.started_at || freshAttempt.created_at) || serverNow();
              expiresAtRef.current = attemptStartTime + (durationSeconds * 1000);
              setTimeLeft(durationSeconds);
              setAnswers({});
            }
          } else {
            // Insert a new attempt record with submitted_at = null
            const nowIso = new Date().toISOString();
            const { data: newAttempt, error: insertError } = await supabase
              .from('exam_attempts')
              .insert({
                exam_id: examId,
                student_id: user.id,
                started_at: nowIso,
                last_heartbeat_at: nowIso,
                status: 'in_progress',
                stream_status: 'STREAM_NOT_STARTED',
                answers: {},
                score: 0,
                submitted_at: null,
                completed_at: null
              })
              .select()
              .single();

            if (insertError) {
              // Refused by a database rule (exam not open, one attempt per
              // exam): don't retry with the older columns.
              if (/EXAM_NOT_AVAILABLE|ALREADY_ATTEMPTED|ATTEMPT_IN_PROGRESS/.test(String(insertError.message || ''))) throw insertError;
              // Backward-compatibility fallback if started_at/status columns are not yet applied to DB
              console.warn('Initial insert with extended schema failed, retrying with core columns:', insertError.message);
              const { data: fallbackAttempt, error: fallbackError } = await supabase
                .from('exam_attempts')
                .insert({
                  exam_id: examId,
                  student_id: user.id,
                  answers: {},
                  score: 0,
                  submitted_at: null,
                  completed_at: null
                })
                .select()
                .single();

              if (fallbackError) {
                console.error('Error starting exam attempt in DB:', fallbackError);
                isInitializingAttempt.current = false;
                throw new Error('Could not initialize exam session on the server. Please try again.');
              }
              _activeAttemptId = fallbackAttempt.id;
              currentAttemptIdRef.current = fallbackAttempt.id;
              setExamAttemptId(fallbackAttempt.id);
              attemptStartTime = new Date(fallbackAttempt.created_at).getTime();
              expiresAtRef.current = attemptStartTime + (durationSeconds * 1000);
              setTimeLeft(durationSeconds);
            } else {
              console.log('Created new exam attempt in DB:', newAttempt.id);
              _activeAttemptId = newAttempt.id;
              currentAttemptIdRef.current = newAttempt.id;
              setExamAttemptId(newAttempt.id);
              attemptStartTime = new Date(newAttempt.started_at || newAttempt.created_at).getTime();
              expiresAtRef.current = attemptStartTime + (durationSeconds * 1000);
              setTimeLeft(durationSeconds);
            }
          }
          isInitializingAttempt.current = false;
        }

        // 4b. Answer saving. After a refresh or crash, answers this computer has
        // but the server never got are put back and sent at once.
        loadedAnswers = startAnswerSync(currentAttemptIdRef.current, loadedAnswers);

        // 5. Fetch sanitized exam configuration via secure RPC
        // (Active attempt is verified in DB, so get_student_exam_questions_v1 will return questions)
        const examData = await fetchExamDetails(examId);
        setExam(examData);
        rawQuestionsRef.current = Array.isArray(examData?.questions) ? examData.questions : [];

        if (!examData || !examData.questions || !Array.isArray(examData.questions) || examData.questions.length === 0) {
          isInitializingAttempt.current = false;
          setError('No questions found in this exam.');
          return false;
        }

        // Format and set questions
        // MCQ options are { key, text }: `key` is the letter saved as the
        // answer. With "Shuffle questions and options" the server sends the
        // questions in this attempt's order and an option_order per MCQ
        // (migration 20261207000100); the page shows the options in that
        // order with position labels A-D, but saves the ORIGINAL letter, so
        // grading is unchanged. Without it, letters follow the position (as before).
        const formattedQuestions = examData.questions.map((q, index) => {
          let options = q.options || [];
          if (q.type === 'mcq') {
            const order = Array.isArray(q.option_order) && q.option_order.length ? q.option_order : null;
            options = order
              ? order.filter((k) => q[`option${k}`]).map((k) => ({ key: k, text: q[`option${k}`] }))
              : [q.optionA, q.optionB, q.optionC, q.optionD].filter(Boolean)
                  .map((text, i) => ({ key: String.fromCharCode(65 + i), text }));
          }
          return {
            id: q.id || `q-${index}`,
            question_text: q.question || q.question_text || '',
            options,
            marks: q.marks || 1,
            type: q.type || 'mcq',
          };
        });
        setQuestions(formattedQuestions);
        
        // Re-initialize answers if not loaded from active attempt
        const initialAnswers = {};
        formattedQuestions.forEach(q => {
          initialAnswers[q.id] = loadedAnswers[q.id] !== undefined ? loadedAnswers[q.id] : '';
        });
        setAnswers(initialAnswers);

        setIsExamLoaded(true);
        isInitializingAttempt.current = false;
        return true;
      } catch (err) {
        console.error(err);
        isInitializingAttempt.current = false;
        const notAvailable = String(err?.message || '').match(/EXAM_NOT_AVAILABLE:(\w+)/);
        if (notAvailable) {
          navigate(`/exam/${examId}/blocked`, { replace: true, state: { reason: notAvailable[1] } });
          return false;
        }
        // One attempt per exam (database rule, migration 20261212000100).
        const taken = String(err?.message || '').match(/ALREADY_ATTEMPTED:(\w+)/);
        if (taken) {
          navigate(`/exam/${examId}/done`, { replace: true, state: { examId, alreadySubmitted: true, attemptStatus: taken[1] } });
          return false;
        }
        if (String(err?.message || '').includes('ATTEMPT_IN_PROGRESS')) {
          setError('This exam is already open in another tab or window. Close the other one, then reload this page.');
          return false;
        }
        setError(err.message || 'Failed to load exam.');
        return false;
      } finally {
        setIsLoading(false);
      }
    };

    // Sequential startup: setup webcam -> load exam & attempt -> connect LiveKit & recorder
    const startAssessment = async () => {
      try {
        isDisposedRef.current = false;
        // Not awaited: a camera that's slow or off doesn't hold up the exam
        // loading; the pause card asks for it, and it joins the live view and
        // the recording when it's on.
        void setupWebcamStream({ retries: 2 });
        const attemptReady = await loadExam();
        if (attemptReady) {
          await setupPeerConnection();
          // No live share yet (the live view couldn't connect before reaching
          // it, and the device check's share is gone): ask once here.
          if (!isLiveShare(screenStreamRef.current) && !shareAskedRef.current) {
            await startScreenShareRef.current?.(roomRef.current, { reuse: true });
          }
          // The recording needs the camera's mic and the screen: if either
          // isn't on yet, it starts as soon as both are.
          recordingWaitsRef.current = true;
          startWaitingRecording();
        }
      } catch (err) {
        console.error('Assessment startup error:', err);
      }
    };

    startAssessment();
    
    // Set up periodic status updates
    const statusInterval = setInterval(() => {
      if (roomRef.current && roomRef.current.state === 'connected') {
        setConnectionStatus(prev => {
          if (!prev.includes('Connected')) {
            return 'Connected to admin';
          }
          return prev;
        });
      }
    }, 10000);

    return () => {
      // Clean up resources
      cleanupResources();
      clearInterval(statusInterval);
      
      // Stop screen recording if active
      if (status === 'recording') {
        stopRecording();
      }
      // Clean up peer connection
      if (roomRef.current) {
        roomRef.current.disconnect();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId]);

  // Authoritative Exam Countdown Timer
  useEffect(() => {
    if (!isExamLoaded || !examAttemptId) return;

    if (timeLeft <= 0) {
      if (otherTabRef.current) return; // the tab in use submits
      toast.info("Exam time has expired. Submitting your assessment...");
      handleSubmit(null, { isAutoSubmit: true, reason: 'time_expired' });
      return;
    }
    const timer = setInterval(() => {
      if (expiresAtRef.current) {
        const remaining = secondsUntil(expiresAtRef.current, serverNow());
        setTimeLeft(remaining);
      } else {
        setTimeLeft(prev => Math.max(0, prev - 1));
      }
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft, examAttemptId, isExamLoaded]);

  // Time is up but the submit failed (offline, server busy): try again by
  // itself, sooner when the connection comes back. The server takes a submit
  // for a minute after the deadline; after that it refuses, and the submit
  // goes to the done page saying so.
  const autoRetryRef = useRef(0);
  useEffect(() => {
    if (!submitError || timeLeft > 0 || !examAttemptId) return undefined;
    const delay = autoSubmitRetryDelay(autoRetryRef.current);
    const retry = () => {
      if (isFinishingRef.current || otherTabRef.current) return;
      autoRetryRef.current += 1;
      handleSubmitRef.current?.(null, { isAutoSubmit: true, reason: 'time_expired_retry' });
    };
    const timer = setTimeout(retry, delay);
    const onOnline = () => { clearTimeout(timer); retry(); };
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [submitError, timeLeft, examAttemptId]);

  // One tab per attempt. Two tabs would each save their own copy of the
  // answers over the other's. The newest tab takes over; an older one pauses
  // (no saves, no submit) behind the pause card, and "Use this tab" reloads it
  // with the latest answers.
  useEffect(() => {
    if (!examAttemptId || typeof BroadcastChannel === 'undefined') return undefined;
    if (!tabIdRef.current) tabIdRef.current = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
    const me = tabIdRef.current;
    const channel = new BroadcastChannel(`examlytic-attempt-${examAttemptId}`);
    channel.onmessage = (ev) => {
      const msg = ev.data || {};
      if (msg.type !== 'claim' || msg.tab === me || otherTabRef.current || isFinishingRef.current) return;
      otherTabRef.current = true;
      setOtherTab(true);
      syncRef.current?.stop();
      void logExamEvent('EXAM_OPEN_IN_ANOTHER_TAB', {
        message: 'The exam was opened in another tab; this tab paused',
      }, activityCtx());
    };
    channel.postMessage({ type: 'claim', tab: me });
    return () => channel.close();
  }, [examAttemptId]);

  // 15-second heartbeat ping for session vitality
  useEffect(() => {
    if (!examAttemptId) return;

    const pingHeartbeat = async () => {
      // The server closes the attempt on a heartbeat after the deadline (no
      // grace minute, unlike the submit): never send one while submitting or
      // in the last seconds, or it could close the attempt under the auto-submit.
      if (!shouldSendHeartbeat({ finishing: isFinishingRef.current, expiresAt: expiresAtRef.current, now: serverNow() })) return;
      try {
        const streamState = (roomRef.current && roomRef.current.state === 'connected')
          ? 'STREAM_CONNECTED'
          : (roomRef.current && roomRef.current.state === 'reconnecting')
            ? 'STREAM_RECONNECTING'
            : 'STREAM_DISCONNECTED';

        const beat = await sendStudentHeartbeat(examAttemptId, streamState);
        // Backup for the realtime message: the proctor ended this exam.
        if (beat?.status === 'terminated') endedByProctorRef.current?.('Your exam was ended by the proctor.');
      } catch (err) {
        console.warn('[Heartbeat] Ping notice (non-fatal):', err);
      }
    };

    pingHeartbeat();
    const interval = setInterval(pingHeartbeat, 15000);
    return () => clearInterval(interval);
  }, [examAttemptId]);

  // Telemetry (Phase 6, migration 20261208000100): one device snapshot per
  // page load, then a numbered tick every 15 s with tamper signals and the
  // typing statistics. If ticks stop while other events still arrive, the
  // admin summary shows "checks blocked". Never blocks or breaks the exam.
  useEffect(() => {
    if (!examAttemptId) return undefined;
    const session =
      typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `s-${Date.now().toString(36)}`;
    let seq = 0;
    let stopped = false;
    const send = async (kind, n, payload) => {
      if (stopped) return;
      const { error } = await supabase.rpc('record_attempt_telemetry_v1', {
        p_attempt_id: examAttemptId,
        p_session: session,
        p_kind: kind,
        p_seq: n,
        p_payload: payload,
        p_client_at: new Date().toISOString(),
      });
      // Older database without the function: stop trying.
      if (error && (error.code === 'PGRST202' || error.code === '42883')) stopped = true;
      return !error;
    };
    const tick = () => {
      try {
        seq += 1;
        const blockers = lockdownBlockersRef.current || [];
        const timeline = answerTimelineRef.current;
        const answerEvents = timeline.pending(Date.now());
        send('tick', seq, {
          tamper: tamperSignals(window),
          typing: typingRef.current.summary(Date.now()),
          answers: answerEvents.events,
          hidden: document.hidden,
          focused: document.hasFocus(),
          fullscreen: Boolean(document.fullscreenElement),
          blockers: blockers.map((b) => b.key),
        })
          // Saved: drop those answer events. Failed: they go with the next tick.
          .then((ok) => { if (ok) timeline.ack(answerEvents.upTo); })
          .catch(() => {});
      } catch (err) {
        console.warn('[Telemetry] tick skipped:', err);
      }
    };
    deviceSnapshot({ webglRenderer })
      .then((snap) => send('snapshot', 0, snap))
      .catch(() => {});
    const interval = setInterval(tick, 15000);
    return () => {
      clearInterval(interval);
      tick(); // the last numbers before leaving / submitting
      stopped = true;
    };
  }, [examAttemptId]);

  // Messages from the proctor (Live Monitor): warnings, notes, or "exam ended".
  // Delivered by Supabase Realtime on public.proctor_messages (RLS: own rows only).
  useEffect(() => {
    if (!examAttemptId) return undefined;
    const channel = supabase
      .channel(`proctor-messages-${examAttemptId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'proctor_messages', filter: `attempt_id=eq.${examAttemptId}` },
        (payload) => {
          const msg = payload?.new;
          if (!msg) return;
          if (msg.kind === 'terminated') {
            endedByProctorRef.current?.(msg.body);
            return;
          }
          setProctorNotice({ kind: msg.kind, body: msg.body, at: msg.created_at || new Date().toISOString() });
          if (msg.kind === 'warning') toast.warning(msg.body, { autoClose: 8000 });
          else toast.info(msg.body, { autoClose: 8000 });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [examAttemptId]);

  // typing: written answers wait for a 1.5 s pause before the server save;
  // an option choice saves after 0.3 s. Either way it's on this computer at once.
  const handleOptionChange = async (questionId, selectedOption, { typing = false } = {}) => {
    setAnswers(prev => {
      const updated = { ...prev, [questionId]: selectedOption };
      if (syncRef.current) syncRef.current.change(updated, { typing });
      else if (examAttemptId) autoSaveAnswers(examAttemptId, updated); // saver not started (shouldn't happen)
      return updated;
    });
  }

  // Answer saving: back online, page hidden or closing, token for the last-chance save.
  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) accessTokenRef.current = data?.session?.access_token || null;
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      accessTokenRef.current = session?.access_token || null;
    });
    const goOnline = () => { setIsOnline(true); syncRef.current?.online(); };
    const goOffline = () => setIsOnline(false);
    const lastChance = () => {
      const sync = syncRef.current;
      if (!sync?.pending || otherTabRef.current) return;
      saveAnswersKeepalive(currentAttemptIdRef.current, sync.answers, accessTokenRef.current);
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') lastChance(); };
    const tick = setInterval(() => syncRef.current?.tick(), 5000);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('pagehide', lastChance);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
      clearInterval(tick);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('pagehide', lastChance);
      document.removeEventListener('visibilitychange', onVisibility);
      syncRef.current?.stop();
    };
  }, []);

  // Rough work stays on this computer (never sent, never marked).
  useEffect(() => {
    const id = currentAttemptIdRef.current;
    if (!id || !isExamLoaded) return;
    try { localStorage.setItem(roughKey(id, 'notes'), notes); } catch { /* storage full or blocked */ }
  }, [notes, isExamLoaded]);

  // Move to question i, sliding in from the side it comes from.
  const goToQuestion = (i) => {
    if (!questions?.length || i < 0 || i >= questions.length || i === currentQuestionIndex) return;
    setSwapDir(i > currentQuestionIndex ? 1 : -1);
    setCurrentQuestionIndex(i);
  };

  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return undefined;
    const set = () => bar.parentElement?.style.setProperty('--st-x-bar-h', `${bar.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [isLoading, isExamLoaded]);

  // Question palette: show a fade while more tiles are below, and keep the
  // question you're on in view (long exams scroll).
  const updatePaletteMore = useCallback(() => {
    const g = paletteRef.current;
    setPaletteMore(Boolean(g) && g.scrollHeight - g.scrollTop - g.clientHeight > 4);
  }, []);
  useEffect(() => {
    const g = paletteRef.current;
    const now = g?.querySelector('[aria-current="step"]');
    if (now) {
      const top = now.offsetTop - g.offsetTop;
      if (top < g.scrollTop || top + now.offsetHeight > g.scrollTop + g.clientHeight) {
        g.scrollTo({ top: Math.max(0, top - g.clientHeight / 2 + now.offsetHeight / 2), behavior: 'smooth' });
      }
    }
    updatePaletteMore();
  }, [currentQuestionIndex, navFilter, questions.length, updatePaletteMore]);

  // The in-page submit check (the browser's confirm() exits fullscreen).
  const openSubmitCheck = (reason) => {
    if (isFinishingRef.current) return;
    confirmReasonRef.current = reason;
    setConfirmOpen(true);
  };

  const handleNextQuestion = () => {
    if (!questions || questions.length === 0) return;
    if (currentQuestionIndex < questions.length - 1) goToQuestion(currentQuestionIndex + 1);
    else openSubmitCheck('last_question_button');
  }

  const handlePreviousQuestion = () => goToQuestion(currentQuestionIndex - 1)

  // Issue #4 — ONE consolidated activity listener system + Browser Lock enforcement.
  useEffect(() => {
    // Canonical emitter: resolves the *current* ids from refs (no stale closure)
    // and debounces per event type so one physical action -> one row.
    const emit = (eventType, details = {}, debounceMs = 1200) => {
      const now = Date.now();
      const last = lastEventTimes.current[eventType] || 0;
      if (now - last < debounceMs) return;
      lastEventTimes.current[eventType] = now;
      void logExamEvent(eventType, details, {
        attemptId: examAttemptIdRef.current,
        studentId: studentIdRef.current,
        examId: examIdRef.current,
      });
    };
    // Every way of leaving the exam is ONE kind of event, TAB_SWITCH
    // (strict_tabs only marks whether the exam enforces it):
    //   kind 'tab'    - the page went hidden (other tab, minimised, other app full screen)
    //   kind 'window' - the page stayed visible but lost focus (Cmd/Alt+Tab to
    //                   another app next to the browser, clicking outside it)
    // The return logs WINDOW_FOCUS with how long the student was away.
    const leave = (kind, at) => {
      awaySinceRef.current = { at, type: 'TAB_SWITCH', kind };
      emit('TAB_SWITCH', {
        message: kind === 'tab'
          ? 'User switched tabs or minimized the browser'
          : 'User left the exam window (another app or outside the browser)',
        kind,
        url: window.location.href,
        enforced: strictTabsRef.current,
        left_at: new Date(at).toISOString(),
      }, 300);
    };

    const handleVisibilityChange = () => {
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
      if (document.hidden) {
        // Already away through the window (e.g. Cmd+Tab, then minimised): same trip.
        if (!awaySinceRef.current) leave('tab', Date.now());
      } else {
        emitReturn();
        void flushQueuedExamEvents();
      }
    };

    const emitReturn = () => {
      const away = awaySinceRef.current;
      awaySinceRef.current = null;
      const now = Date.now();
      emit('WINDOW_FOCUS', {
        message: 'Window/tab regained focus',
        url: window.location.href,
        returned_from: away?.type || null,
        kind: away?.kind || null,
        left_at: away ? new Date(away.at).toISOString() : null,
        away_ms: away ? now - away.at : null,
      }, 300);
    };

    const promptOpen = () => nativePromptsOpenRef.current > 0 || Date.now() < blurQuietUntilRef.current;

    const handleWindowBlur = () => {
      if (document.hidden || awaySinceRef.current || promptOpen()) return;
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      const at = Date.now();
      blurTimerRef.current = setTimeout(() => {
        blurTimerRef.current = null;
        if (document.hidden) return; // it was a tab switch, logged as kind 'tab'
        if (document.hasFocus() || promptOpen()) return;
        leave('window', at);
      }, 700);
    };

    const handleWindowFocus = () => {
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
        return; // focus came back before the blur counted
      }
      if (awaySinceRef.current?.kind === 'window') emitReturn();
    };

    const handleFullscreenChange = () => {
      const inFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      setIsFullscreenLocked(inFullscreen);
      // Leaving fullscreen because the submit dialog opened (or the exam is
      // finishing) is not suspicious; don't flag it.
      if (!inFullscreen && !isFinishingRef.current) {
        emit('FULLSCREEN_EXIT', {
          message: 'Fullscreen mode exited',
          url: window.location.href,
        }, 1500);
      }
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
      emit('RIGHT_CLICK', {
        message: 'Right-click detected',
        target_element: e.target?.tagName,
        page_x: e.pageX,
        page_y: e.pageY,
      }, 1000);
    };

    const handleCopyCutPaste = (e) => {
      e.preventDefault();
      // For the reviewer: which question, and what they tried to paste or
      // had selected to copy (their own answer, or the question's text).
      const questionId = currentQuestionIdRef.current || null;
      let extra = { question_id: questionId };
      if (e.type === 'paste') {
        try {
          const text = e.clipboardData?.getData('text') || '';
          extra = { ...extra, pasted_length: text.length, pasted_text: text.slice(0, 2000) };
        } catch {
          // clipboard unreadable: the attempt is still logged
        }
        typingRef.current.input({ questionId, inputType: 'insertFromPaste', length: extra.pasted_length || 0, at: Date.now() });
      } else {
        try {
          extra = { ...extra, ...describeSelection(document.activeElement, window.getSelection?.()?.toString() || '') };
        } catch {
          // selection unreadable: the attempt is still logged
        }
      }
      emit('COPY_CUT_PASTE', { type: e.type, message: `Clipboard action: ${e.type}`, ...extra }, 1000);
    };

    const handleKeyDown = (e) => {
      const keyLower = (e.key || '').toLowerCase();
      // Option/Cmd + ArrowLeft are normal caret keys on macOS while typing
      // (move by word / to line start). Never treat them as "Back" inside a
      // text field, or editing a written answer would submit the exam.
      const target = e.target;
      const isTyping = Boolean(
        target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      );
      const isBackNavShortcut =
        (!isTyping && (e.altKey || e.metaKey) && e.key === 'ArrowLeft') ||
        e.key === 'BrowserBack';

      if (isBackNavShortcut) {
        // Block the navigation itself; the exam is NOT submitted for a key press.
        // A real Back navigation still goes through the popstate guard below.
        e.preventDefault();
        emit('BACK_NAVIGATION_BLOCKED', { key: e.key, message: 'Back shortcut blocked' }, 3000);
        toast.warning('Going back is disabled during the exam.');
        return;
      }

      const isDevToolsShortcut =
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(keyLower)) ||
        ((e.ctrlKey || e.metaKey) && ['u', 'c', 'v', 'x', 'p', 's'].includes(keyLower));

      if (isDevToolsShortcut) {
        e.preventDefault();
      }

      if (!(e.ctrlKey || e.metaKey || e.key === 'F12')) return;
      const now = Date.now();
      if (now - lastLogTime.current <= logCooldown) return;
      lastLogTime.current = now;
      emit('KEYBOARD_SHORTCUT', {
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        message: 'Keyboard shortcut detected',
      }, 0);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('copy', handleCopyCutPaste);
    document.addEventListener('cut', handleCopyCutPaste);
    document.addEventListener('paste', handleCopyCutPaste);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('copy', handleCopyCutPaste);
      document.removeEventListener('cut', handleCopyCutPaste);
      document.removeEventListener('paste', handleCopyCutPaste);
      document.removeEventListener('keydown', handleKeyDown);
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };
  }, []);

  // Request fullscreen lock when exam finishes loading
  useEffect(() => {
    if (isExamLoaded) {
      requestFullscreenLock();
    }
  }, [isExamLoaded, requestFullscreenLock]);

  // EXAM_STARTED — exactly once per attempt, as soon as the attempt id exists.
  useEffect(() => {
    if (!examAttemptId || !studentId) return;
    if (examStartedLoggedRef.current) return;
    examStartedLoggedRef.current = true;
    void logExamEvent('EXAM_STARTED', {
      message: 'Exam session started',
      user_agent: navigator.userAgent,
      screen_resolution: `${window.screen.width}x${window.screen.height}`,
      window_size: `${window.innerWidth}x${window.innerHeight}`,
    }, { attemptId: examAttemptId, studentId, examId });
  }, [examAttemptId, studentId, examId]);

  // EXAM_ENDED — idempotent, fired on submit / pagehide / real unmount.
  const logExamEnded = useCallback((reason = 'unmount') => {
    if (!examStartedLoggedRef.current) return;
    if (examEndedLoggedRef.current) return;
    examEndedLoggedRef.current = true;
    void logExamEvent('EXAM_ENDED', {
      message: 'Exam session ended',
      reason,
    }, {
      attemptId: examAttemptIdRef.current,
      studentId: studentIdRef.current,
      examId: examIdRef.current,
    });
  }, []);

  useEffect(() => {
    const handlePageHide = () => logExamEnded('pagehide');
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, [logExamEnded]);

  // Function to upload blob to Cloudinary
  const uploadBlob = async (blob, userId, onProgress) => {
    if (!blob) {
      console.warn('No recording blob available');
      return null;
    }

    const sizeInMB = (blob.size / (1024 * 1024)).toFixed(2);
    console.log('Starting upload of', sizeInMB, 'MB recording to Cloudinary...');
    
    try {
      // Convert blob to file with a meaningful name
      const fileName = `exam_${examId}_${userId}_${Date.now()}.webm`;
      const file = new File([blob], fileName, { type: 'video/webm' });
      
      // Upload to Cloudinary
      const uploadResult = await uploadToCloudinary(file, userId, `examlytic/recordings/${examId}/${userId}`, onProgress);
      
      console.log('Upload to Cloudinary successful:', uploadResult.url);
      return {
        url: uploadResult.url,
        public_id: uploadResult.public_id,
        duration: uploadResult.duration
      };
    } catch (error) {
      console.error('Error uploading to Cloudinary:', error);
      throw new Error('Failed to upload recording to Cloudinary');
    }
  };

  // Helper function to update the latest exam attempt with recording info
  const updateLatestAttemptWithRecording = async (userId, examId, recordingData) => {
    try {
      console.log('Looking for latest exam attempt for user:', userId, 'exam:', examId);
      
      // Find the most recent exam attempt for this user and exam
      const { data: latestAttempt, error } = await supabase
        .from('exam_attempts')
        .select('id, submitted_at')
        .eq('student_id', userId)
        .eq('exam_id', examId)
        .order('submitted_at', { ascending: false })
        .limit(1)
        .single();

      if (error || !latestAttempt) {
        console.error('Error finding latest attempt:', error || 'No attempts found');
        return null;
      }

      console.log('Found latest attempt:', latestAttempt.id);
      
      // Update the attempt with recording info
      const { error: updateError } = await supabase
        .from('exam_attempts')
        .update(recordingData)
        .eq('id', latestAttempt.id);

      if (updateError) {
        console.error('Error updating latest attempt:', updateError);
        return null;
      }

      console.log('Successfully updated latest attempt with recording info');
      return latestAttempt.id;
    } catch (error) {
      console.error('Error in updateLatestAttemptWithRecording:', error);
      return null;
    }
  };

  // Process recording asynchronously
  const processRecording = async (blob, userId, onComplete) => {
    if (!blob || blob.size === 0) {
      console.log('No valid recording blob to process');
      onComplete?.();
      return;
    }

    console.log('Starting async recording processing...');
    
    try {
      console.log('Processing recording, size:', (blob.size / (1024 * 1024)).toFixed(2), 'MB');
      
      // Upload to Cloudinary
      const uploadResult = await uploadBlob(blob, userId);
      
      if (uploadResult?.url) {
        console.log('Recording uploaded successfully:', uploadResult.url);
        
        // If we have a valid attempt reference, update the record
        const targetAttemptId = currentAttemptIdRef.current || examAttemptIdRef.current || examAttemptId;
        if (targetAttemptId) {
          console.log('Updating exam attempt with recording URL, attempt ID:', targetAttemptId);
          const { error: updateError } = await supabase
            .from('exam_attempts')
            .update({ 
              recording_url: uploadResult.url,
              cloudinary_public_id: uploadResult.public_id,
              recording_duration: uploadResult.duration
            })
            .eq('id', targetAttemptId);
            
          if (updateError) {
            console.error('Error updating attempt with recording URL:', updateError);
            // If update fails, try to find the latest attempt for this user and exam
            await updateLatestAttemptWithRecording(userId, examId, {
              recording_url: uploadResult.url,
              cloudinary_public_id: uploadResult.public_id,
              recording_duration: uploadResult.duration
            });
          }
        } else {
          console.log('No examAttemptId available, trying to find latest attempt...');
          // If we don't have an examAttemptId, try to find the latest attempt for this user and exam
          await updateLatestAttemptWithRecording(userId, examId, {
            recording_url: uploadResult.url,
            cloudinary_public_id: uploadResult.public_id,
            recording_duration: uploadResult.duration
          });
        }
      }
    } catch (error) {
      console.error('Error processing recording:', error);
      // Don't throw, just log the error
    } finally {
      console.log('Recording processing completed');
      onComplete?.();
    }
  };

  // ---------------------------------------------------------------------------
  // Issue #4 — keep refs mirrored on the latest render values so the delayed
  // unmount finalizer never reads a stale closure.
  // ---------------------------------------------------------------------------
  useEffect(() => { userIdRef.current = studentId }, [studentId])
  useEffect(() => { statusRef.current = status }, [status])
  useEffect(() => { recordingBlobRef.current = recordingBlob }, [recordingBlob])
  useEffect(() => { processRecordingRef.current = processRecording })

  useEffect(() => { stopRecordingRef.current = stopRecording })

  // ---------------------------------------------------------------------------
  // Issue #4 — single StrictMode-safe unmount finalizer.
  //
  // Logs EXAM_ENDED once AND finalizes the recording (processRecording ->
  // Cloudinary), which previously lived inside the listener-cleanup effect that
  // was removed during the listener consolidation. A delayed timer is used so
  // React StrictMode's throwaway mount/unmount does not end the session or stop
  // the recording: the re-mount body cancels the pending timer. The database is
  // untouched — this only preserves the existing recording flow.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (unmountTimerRef.current) {
      clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }

    return () => {
      unmountTimerRef.current = setTimeout(async () => {
        unmountTimerRef.current = null;

        logExamEnded('component_unmount');

        // Finalize the recording at most once for this attempt.
        if (recordingFinalizedRef.current) return;
        recordingFinalizedRef.current = true;

        try {
          let blob = recordingBlobRef.current;

          if (statusRef.current === 'recording') {
            setRecordingReady(false);
            const stopPromise = new Promise((resolve) => {
              onStopResolver.current = resolve;
            });
            stopRecordingRef.current?.();
            blob = await stopPromise;
          }

          if (blob) {
            console.log('Starting background recording processing...');
            processRecordingRef.current?.(blob, userIdRef.current, () => {
              console.log('Background recording processing completed');
            });
          }
        } catch (finalizeError) {
          console.error('Error finalizing recording on unmount:', finalizeError);
        }
      }, 1200);
    };
  }, [logExamEnded]);

  // On submit, save answers and all logs
  const handleSubmit = async (e, options = {}) => {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    const isAutoSubmit = options?.isAutoSubmit || false;
    const submitReason = options?.reason || (isAutoSubmit ? 'auto' : 'manual');
    if (isFinishingRef.current) return; // a submit is already running
    isFinishingRef.current = true;
    // A student's own submit goes through the in-page check first
    // (openSubmitCheck → "Submit exam" passes confirmed: true).
    if (!isAutoSubmit && !options?.confirmed) {
      isFinishingRef.current = false;
      openSubmitCheck(submitReason);
      return;
    }

    setConfirmOpen(false);
    setSubmitError(null);
    setSubmitReasonShown(submitReason);
    setIsSubmitting(true);
    setError(null);
    // The submit carries every answer: no background saves while it runs.
    syncRef.current?.stop();

    let user = null;
    let currentAttemptId = examAttemptId; // Store the current attempt ID

    try {
      // Get the current authenticated user
      const userResult = await supabase.auth.getUser();
      user = userResult?.data?.user;
      if (!user || userResult.error) {
        throw new Error('User not authenticated');
      }

      // 0. Rare case: no attempt row yet (creation failed earlier). Create an
      //    in-progress attempt, then submit it through the same server path so
      //    the score is always computed by the server.
      if (!currentAttemptId) {
        const { data: inserted, error: insertError } = await supabase
          .from('exam_attempts')
          .insert([{ exam_id: examId, student_id: user.id, answers, status: 'in_progress' }])
          .select('id')
          .single();

        if (insertError || !inserted) {
          console.error('Error inserting attempt:', insertError);
          throw new Error('Could not save your answers to the server. Please try again or inform your instructor.');
        }

        currentAttemptId = inserted.id;
        currentAttemptIdRef.current = inserted.id;
        setExamAttemptId(inserted.id);
      }

      // 1. Submit to the server for authoritative scoring & completion.
      //    Retry a few times; if it still fails, keep the student on this page
      //    (answers are autosaved) instead of pretending it was submitted.
      let submitResult = null;
      let lastSubmitError = null;
      for (let attempt = 0; attempt < 3 && !submitResult; attempt += 1) {
        try {
          submitResult = await submitExamAttempt(currentAttemptId, answers, rawQuestionsRef.current);
          console.log('Authoritative exam submission result:', submitResult);
        } catch (subErr) {
          lastSubmitError = subErr;
          console.warn(`Exam submission failed (try ${attempt + 1}/3):`, subErr);
          if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        }
      }
      if (!submitResult) {
        console.error('Exam submission failed after retries:', lastSubmitError);
        throw new Error('We could not submit your exam. Your answers are saved — check your internet connection and press Submit again.');
      }

      // The server can refuse the submit without an error: the deadline passed
      // (EXAM_EXPIRED) or the attempt was already closed (ATTEMPT_CLOSED). The
      // answers sent now were not taken, so keep the copies on this computer
      // and tell the done page how the exam really ended.
      const { refused, closedStatus, score: finalScore } = readSubmitResult(submitResult);
      if (refused) {
        void logExamEvent('SUBMIT_REFUSED', {
          message: 'The server did not accept the submit',
          error: submitResult.error || null,
          status: submitResult.status || null,
        }, { attemptId: currentAttemptId, studentId: user.id, examId });
      }

      // finalScore: null = not graded yet (e.g. the server could not grade); never a fake 0

      if (!refused) {
        // Submitted: the copies on this computer aren't needed any more.
        syncRef.current?.clear();
        try {
          localStorage.removeItem(roughKey(currentAttemptId, 'notes'));
          localStorage.removeItem(roughKey(currentAttemptId, 'drawing'));
        } catch { /* ignore */ }
      }
      const isExpired = closedStatus === 'expired' || submitResult.status === 'expired' || submitResult.error === 'EXAM_EXPIRED' ||
        ((expiresAtRef.current && serverNow() > expiresAtRef.current) || timeLeft <= 0);

      // Stop the recording only now the exam is over (a failed submit keeps
      // the student on the page, still recording) and wait for the file.
      // The recording is uploaded here, once: the unmount finalizer skips it.
      recordingFinalizedRef.current = true;
      let blobToUpload = recordingBlob;
      if (status === 'recording') {
        console.log('Stopping recording after submission...');
        const stopPromise = new Promise((resolve) => {
          onStopResolver.current = resolve;
          // Safety timeout in case onStop event is delayed
          setTimeout(() => {
            if (onStopResolver.current) {
              console.warn('stopRecording timeout elapsed (5s), proceeding with existing recordingBlob');
              resolve(recordingBlobRef.current);
              onStopResolver.current = null;
            }
          }, 5000);
        });
        stopRecording();
        blobToUpload = await stopPromise;
        console.log('Received recording blob from stopped recorder:', blobToUpload);
      }
      recordingBlobRef.current = null;

      // 2. Upload video recording to Cloudinary with real-time feedback
      let uploadWarningMsg = null;
      if (blobToUpload && currentAttemptId) {
        const savedAttemptId = currentAttemptId;
        const savedUserId = user.id;
        console.log('Uploading proctoring recording for attempt:', savedAttemptId);
        setIsUploading(true);
        setUploadProgress(0);

        try {
          const uploadPromise = uploadBlob(blobToUpload, savedUserId, (percent) => {
            setUploadProgress(percent);
          });

          // Timeout safety: 45 seconds max
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Recording upload timed out after 45 seconds')), 45000)
          );

          const uploadResult = await Promise.race([uploadPromise, timeoutPromise]);

          if (uploadResult?.url) {
            console.log('Recording uploaded successfully to Cloudinary:', uploadResult.url);
            setRecordingUrl(uploadResult.url);
            await supabase
              .from('exam_attempts')
              .update({
                recording_url: uploadResult.url,
                cloudinary_public_id: uploadResult.public_id,
                recording_duration: uploadResult.duration || 0
              })
              .eq('id', savedAttemptId);
            console.log('Exam attempt successfully updated with recording URL');
          }
        } catch (uploadErr) {
          console.warn('Recording upload notice (non-fatal):', uploadErr);
          uploadWarningMsg = 'Screen recording upload could not complete due to network limits, but your answers were submitted successfully.';
          setUploadWarning(uploadWarningMsg);
        } finally {
          setIsUploading(false);
        }
      }

      // 3. Log completion event
      void logExamEvent(isExpired ? 'EXAM_EXPIRED' : 'EXAM_SUBMITTED', {
        score: finalScore,
        totalQuestions: questions.length,
        reason: submitReason,
      }, {
        attemptId: currentAttemptId,
        studentId: user.id,
        examId
      });

      // 4. Mark older unsubmitted duplicate attempts as abandoned (never delete records)
      if (currentAttemptId) {
        supabase
          .from('exam_attempts')
          .update({ status: 'abandoned' })
          .eq('exam_id', examId)
          .eq('student_id', user.id)
          .is('submitted_at', null)
          .neq('id', currentAttemptId)
          .then(({ error }) => {
            if (error) console.warn('Mark older attempts notice:', error.message);
          });
      }

      // 5. Record intentional end & navigate to the done page with the current state
      logExamEnded('submitted');
      navigate(`/exam/${examId}/done`, {
        state: {
          examId,
          attemptId: currentAttemptId,
          answers,
          questions: questions, // Use the questions from state
          score: finalScore,
          totalQuestions: questions.length,
          attemptStatus: closedStatus,
          submitRefused: refused,
          warning: uploadWarningMsg || uploadWarning,
          endedByProctor: submitReason === 'ended_by_proctor' ? (options?.proctorMessage || 'Your exam was ended by the proctor.') : null,
        }
      });
      
    } catch (error) {
      console.error('Error during exam submission:', error);
      // Stay on the exam: the strip under the top bar offers "Submit again".
      setSubmitError(error.message || 'Failed to submit exam. Please try again.');
      // Allow the student to press Submit again (back-nav guard re-arms too).
      isFinishingRef.current = false;
      hasTriggeredBackSubmitRef.current = false;
      syncRef.current?.resume(); // keep saving in the background until the next try
    } finally {
      setIsSubmitting(false);
    }
  };

  // The proctor ended this exam: stop, upload the recording, go to the done page.
  // The server already submitted and graded the saved answers.
  useEffect(() => {
    endedByProctorRef.current = (message) => {
      if (isFinishingRef.current) return;
      toast.error(message || 'Your exam was ended by the proctor.', { autoClose: 10000 });
      handleSubmitRef.current?.(null, { isAutoSubmit: true, reason: 'ended_by_proctor', proctorMessage: message });
    };
  });

  // Keep ref pointing to latest handleSubmit for popstate / back-navigation auto-submit
  useEffect(() => {
    handleSubmitRef.current = handleSubmit;
  });

  // Attach webcam stream to <video> as soon as the exam UI mounts (fixes black/missing live feed)
  useEffect(() => {
    if (isLoading) return;
    const stream = webcamStreamRef.current;
    const videoEl = videoRef.current;
    if (stream && videoEl) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.style.transform = 'scaleX(-1)';
      videoEl.play().catch(err => console.warn('[Webcam] Auto-play notice:', err));
    }
  }, [isLoading, isExamLoaded, webcamReady]);

  // Auto-submit on browser Back button / popstate navigation once exam has started
  useEffect(() => {
    if (!isExamLoaded || isSubmitting) return;

    // Push the guard entry only once per session (this effect re-runs when
    // ids/submitting change; re-pushing piled up history entries).
    if (!historyGuardPushedRef.current) {
      window.history.pushState({ examSessionLock: true }, '', window.location.href);
      historyGuardPushedRef.current = true;
    }

    const handlePopState = () => {
      if (!hasTriggeredBackSubmitRef.current) {
        hasTriggeredBackSubmitRef.current = true;
        toast.warning('Browser back navigation detected! Submitting your exam automatically.');
        if (studentId) {
          void logExamEvent('BACK_NAVIGATION_AUTO_SUBMIT', {
            timestamp: new Date().toISOString()
          }, {
            attemptId: examAttemptIdRef.current || examAttemptId,
            studentId,
            examId
          });
        }
        handleSubmitRef.current?.(null, { isAutoSubmit: true, reason: 'back_navigation' });
      }
    };

    const handleBeforeUnload = (e) => {
      if (!hasTriggeredBackSubmitRef.current) {
        e.preventDefault();
        e.returnValue = 'Leaving this page will end your exam session.';
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isExamLoaded, isSubmitting, examAttemptId, examId, studentId]);

  // Interactive Diagram Sketchpad helpers
  const getCanvasCoordinates = (e, canvas) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const startDiagramDraw = (e) => {
    const canvas = diagramCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasCoordinates(e, canvas);
    try { canvas.setPointerCapture?.(e.pointerId); } catch { /* mouse without pointer id */ }
    ctx.beginPath();
    ctx.moveTo(x, y);
    isDrawingRef.current = true;
  };

  const drawDiagramMove = (e) => {
    if (!isDrawingRef.current) return;
    const canvas = diagramCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { x, y } = getCanvasCoordinates(e, canvas);
    ctx.lineWidth = isEraser ? 18 : 2.5;
    ctx.lineCap = 'round';
    ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
    ctx.strokeStyle = diagramColor;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  // Keep the drawing on this computer (it used to vanish on a tab switch or refresh).
  const keepDrawing = () => {
    const canvas = diagramCanvasRef.current;
    const id = currentAttemptIdRef.current;
    if (!canvas || !id) return;
    try {
      const url = canvas.toDataURL('image/png');
      diagramImageRef.current = url;
      localStorage.setItem(roughKey(id, 'drawing'), url);
    } catch { /* storage full or blocked */ }
  };

  const stopDiagramDraw = () => {
    if (isDrawingRef.current) keepDrawing();
    isDrawingRef.current = false;
  };

  const clearDiagramCanvas = () => {
    const canvas = diagramCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    keepDrawing();
  };

  // Put the kept drawing back whenever the pad is shown.
  useEffect(() => {
    if (referenceTab !== 'diagram' || !isExamLoaded) return;
    const canvas = diagramCanvasRef.current;
    const url = diagramImageRef.current;
    if (!canvas || !url) return;
    const img = new Image();
    img.onload = () => canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = url;
  }, [referenceTab, isExamLoaded]);

  
  // Pick an option (mouse or keyboard). Shown label = position; saved value = the option's letter.
  const chooseOption = (key) => {
    const q = questions[currentQuestionIndex];
    if (!q) return;
    if (answers[q.id] !== key) answerTimelineRef.current.choose(q.id, key, Date.now());
    handleOptionChange(q.id, key);
  };

  // Keyboard: A–D choose, ← → move, F mark for review. Never inside a text
  // box (there the arrows, and Option/Alt + arrows on a Mac, move the cursor),
  // and never with Alt/Cmd/Ctrl (Alt+← is the browser's Back, blocked and
  // logged separately). Off while a dialog, the pause card or the submit runs.
  const examKeysRef = useRef(null);
  examKeysRef.current = (e) => {
    if (!isExamLoaded || isSubmitting || confirmOpen) return;
    if (document.querySelector('.lock-overlay, .st-modal-root')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = e.target?.closest?.('textarea, input, select, [contenteditable="true"]');
    if (typing) return;
    const q = questions[currentQuestionIndex];
    if (e.key === 'ArrowRight') { e.preventDefault(); handleNextQuestion(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); handlePreviousQuestion(); return; }
    if (!q) return;
    if (q.type === 'mcq') {
      const i = optionIndexForKey(e.key, q.options?.length || 0);
      if (i >= 0) { chooseOption(q.options[i].key); return; }
    }
    if (e.key === 'f' || e.key === 'F') setFlaggedQuestions((prev) => ({ ...prev, [q.id]: !prev[q.id] }));
  };
  useEffect(() => {
    const onKey = (e) => examKeysRef.current?.(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const currentQuestion = questions[currentQuestionIndex] || {}
  currentQuestionIdRef.current = currentQuestion.id || null;

  if (isLoading) return <Loader fullPage message="Loading your exam" detail="Getting your questions ready. This takes a few seconds." />;
  if (error) {
    return (
      <div className="student st-x" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <ErrorState title="We couldn't load your exam" onRetry={() => navigate('/examcode')} retryLabel="Back to exam code">
          {error}
        </ErrorState>
      </div>
    );
  }

  // ---------- Exam screen (Phase 3, mockup ui-mockups/exam.html v2) ----------
  const counts = examCounts(questions, answers, flaggedQuestions);
  const tone = timerTone(timeLeft);
  const save = saveStatusText(saveStatus, isOnline);
  const saveClass = { ok: '', busy: ' is-busy', warn: ' is-warn', bad: ' is-bad' }[save.tone] || '';
  const totalMarks = questions.reduce((sum, q) => sum + (Number(q.marks) || 0), 0);
  const isMcq = currentQuestion.type === 'mcq';
  const isFlagged = !!flaggedQuestions[currentQuestion.id];
  const isLast = currentQuestionIndex === questions.length - 1;
  const pace = paceMinutes(timeLeft, counts.left);
  const toggleFlag = () => setFlaggedQuestions((prev) => ({ ...prev, [currentQuestion.id]: !prev[currentQuestion.id] }));
  const screenOk = isScreenSharing && shareState !== 'partial' && shareState !== 'none';
  const nudgeMsg = nudge ? nudgeText(nudge.type) : null;
  const watermark = [watermarkWho, examAttemptId ? `#${String(examAttemptId).slice(0, 8)}` : ''].filter(Boolean).join(' · ');
  const ok = <LuCheck aria-hidden="true" />;
  const bad = <LuTriangleAlert aria-hidden="true" />;
  const submittingTitle = submitReasonShown === 'time_expired'
    ? 'Time’s up'
    : submitReasonShown === 'ended_by_proctor' ? 'Your proctor ended the exam' : 'Submitting your exam';
  const submittingLead = submitReasonShown === 'time_expired'
    ? 'We’re submitting your answers for you. Everything you answered counts.'
    : 'Please keep this page open.';

  return (
    <div className="student st-x">
      {/* ---------- top bar ---------- */}
      <header className="st-x-bar" ref={barRef}>
        <div className="st-x-bar__in">
          <div className="st-x-brand">
            {(() => {
              const kind = brandMarkKind(branding, brandLogoFailed);
              if (kind === 'logo') return <img className="st-x-logo" src={branding.logo_url} alt="" onError={() => setBrandLogoFailed(true)} />;
              if (kind === 'initials') return <span className="st-x-logo st-x-logo--ini" aria-hidden="true">{collegeInitials(branding.institution)}</span>;
              return <ExamlyticMark size={30} />;
            })()}
            <div className="st-x-ttl">
              {branding.institution && <small className="st-x-college">{branding.institution}</small>}
              <b>{exam?.title || 'Exam'}</b>
              <span>{[exam?.subject, `${questions.length} questions`, totalMarks ? `${totalMarks} marks` : null].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
          {/* Narrow windows show the short label; the full text stays the title and for screen readers. */}
          <span className={`st-x-chip${saveClass}`} role="status" aria-live="polite" title={save.text}>
            <i aria-hidden="true" /><span className="st-x-long">{save.text}</span><span className="st-x-short" aria-hidden="true">{save.short}</span>
          </span>
          {isFullscreenLocked ? (
            <span className="st-x-chip" title="Fullscreen on"><LuMaximize aria-hidden="true" /><span className="st-x-long">Fullscreen on</span><span className="st-x-short" aria-hidden="true">Fullscreen</span></span>
          ) : (
            <button type="button" className="st-x-chip is-bad" onClick={requestFullscreenLock} title="Fullscreen off: turn it back on"><LuMaximize aria-hidden="true" /><span className="st-x-long">Fullscreen off</span><span className="st-x-short" aria-hidden="true">Off</span></button>
          )}
          <div className={`st-x-timer${tone === 'normal' ? '' : ` is-${tone}`}`} role="timer" aria-label={`Time left ${clock(timeLeft)}`}>
            <svg viewBox="0 0 34 34" aria-hidden="true">
              <circle className="track" cx="17" cy="17" r="14" />
              <circle className="left" cx="17" cy="17" r="14" style={{ strokeDashoffset: 88 * (1 - (examDurationSec ? Math.max(0, timeLeft) / examDurationSec : 1)) }} />
            </svg>
            <span className="val">
              <b>{clock(timeLeft)}</b>
              <small>{tone === 'critical' ? 'Submits at 00:00' : examDurationSec ? `left of ${Math.round(examDurationSec / 60)} min` : 'left'}</small>
            </span>
          </div>
          <Button onClick={() => openSubmitCheck('finish_button')} disabled={isSubmitting}>Submit exam</Button>
        </div>
        <div className="st-x-prog" aria-hidden="true"><i style={{ transform: `scaleX(${counts.share})` }} /></div>

        {restoredCount > 0 && (
          <div className="st-x-strip is-info">
            <LuRotateCcw aria-hidden="true" />
            <span><b>Welcome back.</b> {restoredCount} answer{restoredCount === 1 ? '' : 's'} from this computer {restoredCount === 1 ? 'was' : 'were'} restored. The timer kept running while you were away.</span>
            <Button size="sm" variant="ghost" onClick={() => setRestoredCount(0)}>OK</Button>
          </div>
        )}
        {tone !== 'normal' && timeLeft > 0 && !isSubmitting && (
          <div className="st-x-strip is-warn">
            <LuClock aria-hidden="true" />
            <span>
              <b>{timeWords(timeLeft)} left.</b>{' '}
              {counts.left ? `${counts.left} question${counts.left === 1 ? ' is' : 's are'} still not answered. ` : ''}
              Your exam submits by itself when the timer ends.
            </span>
          </div>
        )}
        {!isOnline && (
          <div className="st-x-strip is-warn">
            <LuWifiOff aria-hidden="true" />
            <span><b>You&rsquo;re offline.</b> Keep going, and don&rsquo;t close or refresh this page: your answers save as soon as you&rsquo;re back.</span>
          </div>
        )}
        {!isFullscreenLocked && !isSubmitting && (
          <div className="st-x-strip is-warn">
            <LuMaximize aria-hidden="true" />
            <span><b>Fullscreen is off.</b> This exam must stay in fullscreen. Pressing the browser&rsquo;s Back button submits your exam.</span>
            <Button size="sm" onClick={requestFullscreenLock}>Back to fullscreen</Button>
          </div>
        )}
        {submitError && !isSubmitting && (
          <div className="st-x-strip is-bad" role="alert">
            <LuCircleAlert aria-hidden="true" />
            <span><b>Your exam didn&rsquo;t submit.</b> {submitError}</span>
            <Button size="sm" onClick={() => handleSubmit(null, { reason: 'submit_retry', confirmed: true })}>Submit again</Button>
          </div>
        )}
      </header>

      {/* Hides the exam while something set to "Block" isn't fixed: one reason at a time. */}
      <LockOverlay
        items={isExamLoaded && !isSubmitting ? [
          ...(otherTab ? [{
            key: 'tab',
            label: 'This exam is open in another tab',
            fix: 'Answer in one tab only, or your answers could overwrite each other. Close the other tab, or carry on here.',
            action: { label: 'Use this tab', onClick: () => window.location.reload() },
          }] : []),
          // Camera first (every exam: the live view uses it), then screen, then
          // fullscreen: a screen picker always exits fullscreen.
          ...(cameraOff ? [{
            key: 'camera',
            ...cameraPauseText(cameraOff),
            action: { label: 'Turn on camera', onClick: () => { void setupWebcamStream(); } },
          }] : []),
          ...(devicePolicy.share_surface === 'block' && (shareState === 'partial' || shareState === 'none') ? [{
            key: 'share',
            label: shareState === 'partial' ? 'Share your entire screen to continue' : 'Share your screen to continue',
            fix: DEVICE_CHECKS.share_surface.fix,
            action: { label: 'Share entire screen', onClick: () => startScreenShare(roomRef.current) },
          }] : []),
          ...(strictTabsOn && !isFullscreenLocked ? [{
            key: 'fullscreen',
            label: 'Turn fullscreen back on',
            fix: 'The exam must stay in fullscreen.',
            action: { label: 'Back to fullscreen', onClick: requestFullscreenLock },
          }] : []),
          ...lockdown.blockers,
        ] : []}
        onRecheck={lockdown.recheck}
        timeLeft={timeLeft}
      />

      <main className="st-x-grid">
        {/* ---------- left: camera + questions ----------
            Under 1100px this column becomes a slim strip above the question
            (ui-mockups/narrow-screens.html, option 1A): the camera shrinks
            (it keeps playing: the webcam checks read it), the summary shows
            the progress, and "Show questions" opens the palette. */}
        <aside className={`st-x-col st-x-left${paletteOpen ? ' is-open' : ''}`}>
          <div className="st-x-qsum">
            <div className="st-x-qsum__txt">
              <b>{counts.done} of {counts.total} answered</b>
              <span> · on question {currentQuestionIndex + 1}</span>
              <div className="st-x-qsum__track" aria-hidden="true"><i style={{ transform: `scaleX(${counts.share})` }} /></div>
            </div>
            <button type="button" className="st-x-qsum__btn" aria-expanded={paletteOpen} onClick={() => setPaletteOpen((v) => !v)}>
              {paletteOpen ? 'Hide questions' : 'Show questions'}
            </button>
          </div>
          <section className="st-x-panel st-x-monpanel" aria-label="Monitoring">
            <div className="st-x-phead">
              <h2>You&rsquo;re being recorded</h2>
              <StatusPill tone={isRecording ? 'success' : 'neutral'} dot>{isRecording ? 'Live' : 'Starting'}</StatusPill>
            </div>
            <div className="st-x-cam">
              <video ref={videoRef} autoPlay muted playsInline />
              <canvas ref={canvasRef} />
              <span className="corner c1" /><span className="corner c2" /><span className="corner c3" /><span className="corner c4" />
              {isRecording && <span className="cchip tl"><span className="rec" />Recording</span>}
              <span className="cchip br">{currentDateTime.toLocaleTimeString('en-GB')}</span>
            </div>
            <div className="st-x-mons">
              <div className={`st-x-mon${webcamReady ? '' : ' is-bad'}`}>{webcamReady ? ok : bad}<span>{webcamReady ? 'Camera' : 'No camera'}</span></div>
              <div className={`st-x-mon${screenOk ? '' : ' is-bad'}`} title={connectionStatus}>
                {screenOk ? ok : bad}<span>{screenOk ? 'Screen' : shareState === 'partial' ? 'Part only' : 'Not shared'}</span>
              </div>
              <div className={`st-x-mon${isFullscreenLocked ? '' : ' is-bad'}`}>{isFullscreenLocked ? ok : bad}<span>{isFullscreenLocked ? 'Fullscreen' : 'Off'}</span></div>
            </div>
            {nudgeMsg && (
              <div className="st-x-nudge" role="status"><LuCircleAlert aria-hidden="true" /><span>{nudgeMsg}</span></div>
            )}
          </section>

          <section className="st-x-panel st-x-qpanel d2" aria-label="Questions">
            {/* Question palette (option C, ui-mockups/question-palette.html):
                the question you're on, tabs with counts, tiles with a status line. */}
            {questions.length > 0 && (() => {
              const nowQ = questions[currentQuestionIndex];
              const nowFlag = nowQ && !!flaggedQuestions[nowQ.id];
              const nowDone = nowQ && isAnswered(answers[nowQ.id]);
              return (
                <div className="st-x-pnow" aria-live="polite">
                  <span className="st-x-pnow__num">{currentQuestionIndex + 1}</span>
                  <div>
                    <b>You&rsquo;re on question {currentQuestionIndex + 1}</b>
                    <span>{nowFlag ? 'Marked for review' : nowDone ? 'Answered' : 'Not answered yet'}</span>
                  </div>
                  <em aria-label={`${counts.done} of ${counts.total} answered`}>{counts.done}/{counts.total}</em>
                </div>
              );
            })()}
            <div className="st-x-ptabs" role="tablist" aria-label="Show questions">
              {[['all', 'All', counts.total], ['left', 'Left', counts.left], ['flag', 'Review', counts.flag]].map(([key, label, n]) => (
                <button key={key} type="button" role="tab" aria-selected={navFilter === key} onClick={() => setNavFilter(key)}>
                  {label}<em>{n}</em>
                </button>
              ))}
            </div>
            <div className={`st-x-pfade${paletteMore ? ' is-more' : ''}`}>
              <div className="st-x-qgrid" ref={paletteRef} onScroll={updatePaletteMore}>
                {(() => {
                  const shownTiles = questions.map((q, idx) => {
                    const answered = isAnswered(answers[q.id]);
                    const flagged = !!flaggedQuestions[q.id];
                    if (!shownByFilter(navFilter, { answered, flagged })) return null;
                    const now = idx === currentQuestionIndex;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        className={`st-x-qb${answered ? ' is-done' : ''}${flagged ? ' is-flag' : ''}${now ? ' is-now' : ''}`}
                        aria-label={`Question ${idx + 1}, ${answered ? 'answered' : 'not answered'}${flagged ? ', for review' : ''}`}
                        aria-current={now ? 'step' : undefined}
                        onClick={() => goToQuestion(idx)}
                      >
                        {idx + 1}
                        <i aria-hidden="true" />
                      </button>
                    );
                  }).filter(Boolean);
                  if (shownTiles.length) return shownTiles;
                  return (
                    <p className="st-x-pempty">
                      {navFilter === 'flag' ? 'Nothing marked for review' : navFilter === 'left' ? 'All questions answered' : 'No questions'}
                    </p>
                  );
                })()}
              </div>
            </div>
          </section>
        </aside>

        {/* ---------- centre: the question ---------- */}
        <section aria-label="Question">
          <article className="st-x-qcard">
            <QuestionWatermark text={watermark} />
            <div className="st-x-qhead">
              <StatusPill>Question {currentQuestionIndex + 1} of {questions.length}</StatusPill>
              <StatusPill tone="primary">{isMcq ? 'Multiple choice' : 'Written answer'}</StatusPill>
              <StatusPill>{currentQuestion.marks || 1} mark{Number(currentQuestion.marks || 1) === 1 ? '' : 's'}</StatusPill>
              <span className="grow" />
              <Button variant="ghost" size="sm" className="st-x-flag" aria-pressed={isFlagged} onClick={toggleFlag}>
                <LuFlag aria-hidden="true" />{isFlagged ? 'Marked for review' : 'Mark for review'}
              </Button>
            </div>

            <div key={currentQuestionIndex} className={`st-x-qbody${swapDir > 0 ? ' swap-next' : swapDir < 0 ? ' swap-prev' : ''}`}>
              <p className="st-x-qtext">{currentQuestion.question_text}</p>
              {isMcq ? (
                <div className="st-x-opts" role="radiogroup" aria-label="Answer">
                  {currentQuestion.options?.map((opt, oidx) => {
                    // Shown label = position; saved value = the option's own letter.
                    const label = String.fromCharCode(65 + oidx);
                    const selected = answers[currentQuestion.id] === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        className={`st-x-opt${selected ? ' is-on' : ''}`}
                        onClick={() => chooseOption(opt.key)}
                      >
                        <span className="key">{label}</span>
                        <span className="txt">{opt.text}</span>
                        <span className="radio" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="st-x-write">
                  <textarea
                    className="st-x-answer"
                    data-answer-box="true"
                    aria-label="Your answer"
                    placeholder="Type your answer here. It saves as you type."
                    value={answers[currentQuestion.id] || ''}
                    onKeyDown={e => {
                      keyRepeatRef.current = e.repeat === true;
                    }}
                    onChange={e => {
                      const before = (answers[currentQuestion.id] || '').length;
                      const after = e.target.value.length;
                      const inputType = e.nativeEvent?.inputType || (after < before ? 'deleteContentBackward' : 'insertText');
                      typingRef.current.input({
                        questionId: currentQuestion.id,
                        inputType,
                        length: Math.abs(after - before),
                        at: Date.now(),
                        repeat: keyRepeatRef.current,
                      });
                      keyRepeatRef.current = false;
                      answerTimelineRef.current.write(currentQuestion.id, after, Date.now());
                      handleOptionChange(currentQuestion.id, e.target.value, { typing: true });
                    }}
                  />
                  <div className="st-x-write-meta">
                    <span>{wordCount(answers[currentQuestion.id])} word{wordCount(answers[currentQuestion.id]) === 1 ? '' : 's'}</span>
                    <span>{save.text}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="st-x-qfoot">
              <Button variant="outline" onClick={handlePreviousQuestion} disabled={currentQuestionIndex === 0}>
                <LuArrowLeft aria-hidden="true" />Previous
              </Button>
              <span className="st-x-keys">
                {isMcq
                  ? <><kbd>A</kbd>–<kbd>{String.fromCharCode(64 + Math.max(1, currentQuestion.options?.length || 4))}</kbd> choose · <kbd>←</kbd> <kbd>→</kbd> move · <kbd>F</kbd> mark</>
                  : <>Your answer saves as you type</>}
              </span>
              <Button onClick={handleNextQuestion}>
                {isLast ? 'Review & submit' : <>Next<LuArrowRight aria-hidden="true" /></>}
              </Button>
            </div>
          </article>
        </section>

        {/* ---------- right: tools ---------- */}
        <aside className="st-x-col">
          <section className="st-x-panel" aria-label="Rough work">
            <div className="st-x-phead"><h2>Rough work</h2><span className="st-x-small">Not marked</span></div>
            <div className="st-x-seg" role="tablist" aria-label="Rough work">
              <button type="button" role="tab" aria-selected={referenceTab === 'notes'} onClick={() => setReferenceTab('notes')}>Notes</button>
              <button type="button" role="tab" aria-selected={referenceTab === 'diagram'} onClick={() => setReferenceTab('diagram')}>Drawing</button>
            </div>
            {referenceTab === 'notes' ? (
              <textarea
                className="st-x-notes"
                aria-label="Notes"
                placeholder="Formulas, working, anything. Only you see this."
                value={notes}
                onChange={e => setNotes(e.target.value)}
              />
            ) : (
              <div>
                <div className="st-x-pens">
                  {[['#000000', 'black', 'Black pen'], ['#174E4F', 'teal', 'Teal pen'], ['#E7000B', 'red', 'Red pen']].map(([col, cls, label]) => (
                    <button
                      key={col}
                      type="button"
                      className={`st-x-pen ${cls}`}
                      aria-label={label}
                      aria-pressed={!isEraser && diagramColor === col}
                      onClick={() => { setDiagramColor(col); setIsEraser(false); }}
                    />
                  ))}
                  <Button variant="ghost" size="sm" className="push" aria-pressed={isEraser} onClick={() => setIsEraser(!isEraser)}>Eraser</Button>
                  <Button variant="ghost" size="sm" onClick={clearDiagramCanvas}>Clear</Button>
                </div>
                <canvas
                  ref={diagramCanvasRef}
                  className={`st-x-pad${isEraser ? ' is-erase' : ''}`}
                  aria-label="Drawing pad"
                  width={528}
                  height={420}
                  onPointerDown={startDiagramDraw}
                  onPointerMove={drawDiagramMove}
                  onPointerUp={stopDiagramDraw}
                  onPointerLeave={stopDiagramDraw}
                />
              </div>
            )}
          </section>

          <section className="st-x-panel d2" aria-label="Overview">
            <div className="st-x-phead"><h2>Overview</h2></div>
            <div className="st-x-over">
              {[['Answered', counts.done, 'done'], ['For review', counts.flag, 'flag'], ['Not answered', counts.left, 'left']].map(([label, n, cls]) => (
                <div className="st-x-orow" key={cls}>
                  <span>{label}</span>
                  <div className="st-x-obar"><i className={cls} style={{ transform: `scaleX(${counts.total ? n / counts.total : 0})` }} /></div>
                  <b>{n}</b>
                </div>
              ))}
            </div>
            <div className="st-x-pace">
              {pace === null
                ? <><b>All answered.</b> Check your marked questions, then submit.</>
                : <>About <b>{pace} min</b> for each question left.</>}
            </div>
          </section>

          <section className="st-x-panel d3" aria-label="Good to know">
            <div className="st-x-phead"><h2>Good to know</h2></div>
            <ul className="st-x-rules">
              <li><LuCheck aria-hidden="true" />Answers save by themselves as you go.</li>
              <li><LuCornerUpLeft aria-hidden="true" />The browser&rsquo;s Back button submits your exam.</li>
              <li><LuMaximize aria-hidden="true" />Stay in fullscreen with your face in view.</li>
            </ul>
          </section>
        </aside>
      </main>

      {/* ---------- message / warning from the proctor ---------- */}
      {proctorNotice && (
        <div className={`st-x-pmsg${proctorNotice.kind === 'warning' ? ' is-warn' : ''}`} role="alert">
          <span className="pico" aria-hidden="true">{proctorNotice.kind === 'warning' ? <LuTriangleAlert /> : <LuMessageSquare />}</span>
          <div className="grow">
            <b>{proctorNotice.kind === 'warning' ? 'Warning from your proctor' : 'Message from your proctor'}</b>
            <p>{proctorNotice.body}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setProctorNotice(null)} style={{ alignSelf: 'center' }}>OK</Button>
        </div>
      )}

      {/* ---------- submit: check first ---------- */}
      <Modal
        open={confirmOpen && !isSubmitting}
        onClose={() => setConfirmOpen(false)}
        title="Submit your exam?"
        description="You can’t change your answers after this."
        width={500}
        footer={(
          <>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>Keep working</Button>
            <Button data-autofocus onClick={() => handleSubmit(null, { reason: confirmReasonRef.current, confirmed: true })}>Submit exam</Button>
          </>
        )}
      >
        <div className="st-x-sum">
          <div><b>{counts.done}</b><span>Answered</span></div>
          <div className={counts.left ? 'is-warn' : undefined}><b>{counts.left}</b><span>Not answered</span></div>
          <div><b>{counts.flag}</b><span>For review</span></div>
        </div>
        <p className="st-x-small" style={{ margin: 0 }}>
          You still have <b>{timeWords(timeLeft)}</b>.{counts.left ? ' Jump to a question you haven’t answered:' : ''}
        </p>
        {counts.left > 0 && (
          <div className="st-x-jump">
            {counts.leftIndexes.map((i) => (
              <button key={i} type="button" aria-label={`Go to question ${i + 1}`} onClick={() => { setConfirmOpen(false); goToQuestion(i); }}>{i + 1}</button>
            ))}
          </div>
        )}
      </Modal>

      {/* ---------- submitting / time's up ---------- */}
      <Modal open={isSubmitting} dismissible={false} role="alertdialog" title={submittingTitle} description={submittingLead} width={460}>
        <ul className="st-x-steps">
          <li className={isUploading ? 'is-done' : undefined}>
            <span className="dot">{isUploading ? <LuCheck aria-hidden="true" /> : <span className="st-spinner" aria-hidden="true" />}</span>
            <div className="grow">
              <b>{isUploading ? 'Answers submitted' : 'Submitting your answers'}</b>
              <div className="st-x-small">{counts.done} answered</div>
            </div>
          </li>
          {isUploading && (
            <li>
              <span className="dot"><span className="st-spinner" aria-hidden="true" /></span>
              <div className="grow">
                <b>Uploading the recording</b> · {uploadProgress}%
                <div className="st-x-up"><i style={{ transform: `scaleX(${Math.min(100, uploadProgress) / 100})` }} /></div>
              </div>
            </li>
          )}
        </ul>
        <p className="st-x-small" style={{ margin: '16px 0 0' }}>
          {isUploading ? 'Your answers are already in. If the upload fails, you won’t lose any marks.' : 'This takes a few seconds.'}
        </p>
      </Modal>
    </div>
  );
}
