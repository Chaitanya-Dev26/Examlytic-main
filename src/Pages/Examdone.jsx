import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { jsPDF } from "jspdf";
import {
  LuBookOpen, LuCalendar, LuCheck, LuChevronDown, LuCircleAlert, LuClock, LuCopy, LuDownload,
  LuEye, LuEyeOff, LuFlag, LuInfo, LuLock, LuMessageSquare, LuRefreshCw, LuTriangleAlert, LuTrophy, LuX,
} from "react-icons/lu";
import supabase from "../SupabaseClient";
import Loader from "../Components/common/Loader";
import { isMissingFunctionError } from "../services/grading";
import { useAuth } from "../hooks/useAuth";
import { loadBranding, useBranding } from "../hooks/useBranding";
import { drawAnswerSheet, sheetFileName, sheetModel } from "../student/pdf/answerSheet.js";
import { Button, ErrorState, StudentFooter, StudentHeader } from "../student/ui";
import {
  endingOf, fmtNum, heroText, marksShort, pdfContents, receiptNumber, resultMode, reviewCounts,
  reviewRows, rowShown, showsScore, submittedBy, timeUsed, verdictOf,
} from "../student/pages/doneView.js";
import "../student/pages/done.css";

/**
 * An image as a PNG data URL the PDF can hold (any format the browser reads,
 * SVG included). Null when it can't be loaded (offline, blocked) in 4 s.
 */
function imageForPdf(url, px = 256) {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const w0 = img.naturalWidth || px;
        const h0 = img.naturalHeight || px;
        const k = px / Math.max(w0, h0);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w0 * k));
        canvas.height = Math.max(1, Math.round(h0 * k));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve({ data: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height });
      } catch {
        resolve(null); // a logo host without CORS taints the canvas
      }
    };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = url;
  });
}

const POLL_MS = 3000; // while written answers are being marked
const MAX_POLLS = 20;

/** The answer sheet's result block, as the page keeps it. */
const resultFromSheet = (sheet) => ({
  visible: sheet.result_visible === true,
  visibility: sheet.results_visibility || null,
  pending: sheet.grading_status === 'pending',
  scorePct: Number(sheet.score_pct) || 0,
  marksObtained: Number(sheet.marks_obtained) || 0,
  marksTotal: Number(sheet.marks_total) || 0,
  passed: typeof sheet.passed === 'boolean' ? sheet.passed : null,
  passPct: sheet.pass_percentage ?? null,
});

// Confetti pieces: fixed angles and spreads (no randomness while rendering).
const CONFETTI = Array.from({ length: 22 }, (_, i) => {
  const a = (i / 22) * Math.PI * 2;
  const d = 110 + ((i * 37) % 60);
  return { x: Math.cos(a) * d, y: Math.sin(a) * d, r: ((i * 97) % 540) - 270, delay: 1.1 + ((i * 13) % 15) / 100, tone: ['c-wait', 'c-warn', 'c-good'][i % 3] };
});

// Helper to normalize questions from any DB/state shape
const normalizeQuestions = (rawQuestions = []) => {
  if (!Array.isArray(rawQuestions)) return [];
  return rawQuestions.map((q, i) => {
    try {
      const question = typeof q === 'string' ? JSON.parse(q) : (q || {});
      const fallbackId = `q-${i}`;
      const questionId = question.id || fallbackId;

      let options = [];
      const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];

      if (Array.isArray(question.options) && question.options.length > 0) {
        options = question.options.map((opt, oidx) => {
          const letter = optionLetters[oidx] || String(oidx + 1);
          if (typeof opt === 'object' && opt !== null) {
            return {
              letter: opt.letter || opt.value || letter,
              text: String(opt.text ?? opt.label ?? opt.value ?? ''),
              value: opt.value || opt.letter || letter,
            };
          }
          return {
            letter,
            text: String(opt ?? ''),
            value: letter,
          };
        });
      } else {
        optionLetters.slice(0, 4).forEach((letter) => {
          const optionKey = `option${letter}`;
          if (question[optionKey] !== undefined && question[optionKey] !== null && question[optionKey] !== '') {
            options.push({
              letter,
              text: String(question[optionKey]),
              value: letter,
            });
          }
        });
      }

      const rawCorrect =
        question.correct_answer ??
        question.correctAnswer ??
        question.answer ??
        question.expected_answer ??
        '';

      return {
        ...question,
        id: questionId,
        fallbackId,
        text: String(question.text || question.question || question.question_text || `Question ${i + 1}`),
        options,
        correctAnswer: rawCorrect !== null && rawCorrect !== undefined ? String(rawCorrect).trim() : '',
      };
    } catch (e) {
      console.error(`Error parsing question ${i}:`, e);
      return {
        id: `q-${i}`,
        fallbackId: `q-${i}`,
        text: `Question ${i + 1}`,
        options: [],
        correctAnswer: '',
      };
    }
  });
};

// Helper to normalize answers into a lookup map AND array
const normalizeAnswersMap = (rawAnswers) => {
  const map = {};
  if (!rawAnswers) return map;

  let parsed = rawAnswers;
  if (typeof rawAnswers === 'string') {
    try {
      parsed = JSON.parse(rawAnswers);
    } catch {
      return map;
    }
  }

  if (Array.isArray(parsed)) {
    parsed.forEach((item, idx) => {
      if (item && typeof item === 'object' && item.questionId !== undefined) {
        map[String(item.questionId)] = item.answer;
      } else {
        map[`q-${idx}`] = item;
        map[String(idx)] = item;
      }
    });
  } else if (typeof parsed === 'object' && parsed !== null) {
    Object.entries(parsed).forEach(([k, v]) => {
      map[String(k)] = v;
    });
  }

  return map;
};

// Normalize answer token (handles 'optionA' -> 'A', '0' -> 'A', 'A' -> 'A', or text)
const normalizeAnswerToken = (val, options = []) => {
  if (val === undefined || val === null) return '';
  let str = String(val).trim();
  if (!str) return '';
  const optionKeyMatch = str.match(/^option([A-F])$/i);
  if (optionKeyMatch) return optionKeyMatch[1].toUpperCase();
  if (/^[0-5]$/.test(str) && options.length > 0) {
    const idx = Number(str);
    if (options[idx]) return String(options[idx].letter || String.fromCharCode(65 + idx)).toUpperCase();
  }
  return str;
};

// Evaluate a single question's user answer and correctness
const evaluateQuestionResult = (question, index, answersMap) => {
  const rawUserAns =
    answersMap[String(question.id)] ??
    answersMap[question.fallbackId || `q-${index}`] ??
    answersMap[`q-${index}`] ??
    answersMap[String(index)];

  const userAnswer = normalizeAnswerToken(rawUserAns, question.options);
  const correctAnswer = normalizeAnswerToken(question.correctAnswer, question.options);

  let isCorrect = false;
  if (userAnswer && correctAnswer) {
    const uNorm = userAnswer.toUpperCase();
    const cNorm = correctAnswer.toUpperCase();
    if (uNorm === cNorm) {
      isCorrect = true;
    } else if (Array.isArray(question.options) && question.options.length > 0) {
      const userOpt = question.options.find(
        (o) => o.letter.toUpperCase() === uNorm || o.text.trim().toUpperCase() === uNorm
      );
      const correctOpt = question.options.find(
        (o) => o.letter.toUpperCase() === cNorm || o.text.trim().toUpperCase() === cNorm
      );
      if (userOpt && correctOpt && userOpt.letter.toUpperCase() === correctOpt.letter.toUpperCase()) {
        isCorrect = true;
      }
    }
  }

  // The answer sheet RPC sends the server's grading (`correct`), which also covers written answers.
  if (typeof question.correct === 'boolean') isCorrect = question.correct;

  return { userAnswer, correctAnswer, isCorrect };
};

function ExamDone() {
  const location = useLocation();
  const navigate = useNavigate();
  const { examId: routeExamId } = useParams();
  
  // Resolve exam ID from route params or location state
  const { examId: stateExamId, attemptId: stateAttemptId } = location.state || {};
  const examId = routeExamId || stateExamId;

  const [examData, setExamData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [noAttempt, setNoAttempt] = useState(false); // nothing submitted for this exam
  const [pdfError, setPdfError] = useState(null);
  const [score, setScore] = useState(0);
  const [_totalQuestions, setTotalQuestions] = useState(0);
  const [percentage, setPercentage] = useState(0);
  
  const [userProfile, setUserProfile] = useState(null);
  const [examInfo, setExamInfo] = useState(null);
  const [submittedAt, setSubmittedAt] = useState(null);
  // Phase 4 page
  const { signOut } = useAuth();
  const { institution, logo_url: logoUrl } = useBranding();
  const [attempt, setAttempt] = useState(null); // { id, status, started_at, recording_url }
  const [filter, setFilter] = useState('all');
  const [openRows, setOpenRows] = useState({});
  const [copied, setCopied] = useState(false); // true | 'failed' | false
  const [pollGaveUp, setPollGaveUp] = useState(false); // stopped checking for marks
  const [pollRound, setPollRound] = useState(0); // "Check again" restarts it
  const [dlState, setDlState] = useState('idle'); // idle | busy | done
  const [shownPct, setShownPct] = useState(0); // counts up
  const [ringOn, setRingOn] = useState(false); // fills the ring after the first paint

  useEffect(() => {
    const fetchExamAndUserData = async () => {
      if (!examId) {
        setError('No exam code found.');
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        console.log('Fetching data for examId:', examId);
        
        // 1. Authenticate user
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) {
          console.error('Auth error:', userError || 'No user found');
          throw new Error('Please login again.');
        }

        // 2. Fetch student info from the 'users' table
        const { data: userData, error: _userDbError } = await supabase
          .from('users')
          .select('*')
          .eq('id', user.id)
          .maybeSingle();

        setUserProfile(userData || {
          user_name: user.email.split('@')[0],
          email: user.email,
          id: user.id
        });

        // 3. The answer sheet (get_my_answer_sheet_v1): questions, the student's
        //    answers and - only when results are visible - the key and marks.
        //    Answer keys can't be read from the exams table (20261130000100).
        const { data: sheet, error: sheetErr } = await supabase.rpc('get_my_answer_sheet_v1', { p_exam_id: examId });
        if (!sheetErr) {
          if (!sheet) {
            const none = new Error('No submitted attempt was found for this exam.');
            none.noAttempt = true;
            throw none;
          }
          const { data: info } = await supabase.from('exams').select('id, title, subject, code, duration_minutes').eq('id', examId).maybeSingle();
          setExamInfo(info || { id: examId, title: sheet.exam_title });
          // Receipt details: start time (time used) and the recording. Optional.
          const attemptId = sheet.attempt_id || stateAttemptId;
          let attemptStartedAt = null;
          if (attemptId) {
            const { data: row } = await supabase.from('exam_attempts')
              .select('id, status, started_at, recording_url').eq('id', attemptId).maybeSingle();
            setAttempt(row || { id: attemptId, status: sheet.status });
            attemptStartedAt = row?.started_at || null;
          }

          const questions = normalizeQuestions(sheet.questions);
          const answersMap = Object.fromEntries(questions.map((q) => [String(q.id), q.student_answer ?? '']));
          const visible = sheet.result_visible === true;
          // Time's-up attempts have no submit time: use when the time ran out
          // (start + duration), never "now" (wrong when reopened later).
          const endedAt = attemptStartedAt && info?.duration_minutes
            ? new Date(Date.parse(attemptStartedAt) + Number(info.duration_minutes) * 60000)
            : null;
          setSubmittedAt(sheet.submitted_at ? new Date(sheet.submitted_at) : endedAt);
          setExamData({
            questions,
            answersMap,
            result: resultFromSheet(sheet),
          });
          setScore(questions.filter((q) => q.correct === true).length);
          setTotalQuestions(questions.length);
          setPercentage(visible ? Number(sheet.score_pct) || 0 : 0);
          setLoading(false);
          return;
        }
        if (!isMissingFunctionError(sheetErr)) throw sheetErr;

        // Older database without the answer sheet RPC: read the exam directly.
        const { data: dbExamData, error: examErr } = await supabase
          .from('exams')
          .select('*')
          .eq('id', examId)
          .maybeSingle();
        
        if (examErr) {
          console.error('Error fetching exam details:', examErr);
          throw examErr;
        }
        
        if (!dbExamData) {
          console.error('No exam details found for ID:', examId);
          throw new Error('Exam not found.');
        }
        
        setExamInfo(dbExamData);

        // Process questions to handle different options format
        const questions = normalizeQuestions(dbExamData.questions);

        // 4. Fetch SUBMITTED attempt data from 'exam_attempts'
        // If attemptId was passed from ExamAttempt, fetch that exact attempt first
        let attemptRow = null;
        let attErr = null;

        if (stateAttemptId) {
          const exactRes = await supabase
            .from('exam_attempts')
            .select('*')
            .eq('id', stateAttemptId)
            .eq('student_id', user.id)
            .maybeSingle();
          attemptRow = exactRes.data;
          attErr = exactRes.error;
        }

        if (!attemptRow && !attErr) {
          const latestRes = await supabase
            .from('exam_attempts')
            .select('*')
            .eq('exam_id', examId)
            .eq('student_id', user.id)
            .not('submitted_at', 'is', null)
            .order('submitted_at', { ascending: false, nullsFirst: false })
            .limit(1)
            .maybeSingle();
          attemptRow = latestRes.data;
          attErr = latestRes.error;
        }

        if (!attemptRow && !attErr) {
          const fallbackRes = await supabase
            .from('exam_attempts')
            .select('*')
            .eq('exam_id', examId)
            .eq('student_id', user.id)
            .in('status', ['completed', 'submitted', 'expired'])
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          attemptRow = fallbackRes.data;
          attErr = fallbackRes.error;
        }
        
        if (attErr) {
          console.error('Error fetching attempt:', attErr);
          throw attErr;
        }

        // Prefer the exact answers just submitted in location.state if present & non-empty
        const stateAnswersMap = normalizeAnswersMap(location.state?.answers);
        const dbAnswersMap = normalizeAnswersMap(attemptRow?.answers);
        const answersMap = Object.keys(stateAnswersMap).length > 0 ? stateAnswersMap : dbAnswersMap;

        const submissionTime = attemptRow?.submitted_at
          ? new Date(attemptRow.submitted_at)
          : (attemptRow?.completed_at ? new Date(attemptRow.completed_at) : null);
        setSubmittedAt(submissionTime);

        // Cross-check submitted answers against authoritative questions
        let correctAnswersCnt = 0;
        let hasAnyCorrectKey = false;

        questions.forEach((q, idx) => {
          const { correctAnswer, isCorrect } = evaluateQuestionResult(q, idx, answersMap);
          if (correctAnswer) hasAnyCorrectKey = true;
          if (isCorrect) correctAnswersCnt++;
        });

        let examScorePercent = questions.length > 0 ? (correctAnswersCnt / questions.length) * 100 : 0;
        // Fallback to server-authoritative score if correct keys were absent on client
        if (!hasAnyCorrectKey && typeof attemptRow?.score === 'number' && questions.length > 0) {
          examScorePercent = attemptRow.score;
          correctAnswersCnt = Math.round((attemptRow.score / 100) * questions.length);
        }

        setExamData({ questions, answersMap });
        setScore(correctAnswersCnt);
        setTotalQuestions(questions.length);
        setPercentage(examScorePercent);
        setLoading(false);
      } catch (err) {
        console.error('Error processing exam results from DB:', err);
        
        // Try fallback to location.state details
        try {
          // Show the answers just submitted, but no score: the result (and
          // whether it may be shown at all) couldn't be loaded. A score
          // worked out here could be wrong, or shown on an exam whose
          // results are hidden. "Try again" reloads it.
          const { answers: stateAnswers, questions: stateQuestions, totalQuestions: stateTotal } = location.state || {};
          if (stateAnswers && stateQuestions) {
            const normQs = normalizeQuestions(stateQuestions).map((q) => ({ ...q, correct_answer: undefined }));
            const answersMap = normalizeAnswersMap(stateAnswers);
            const totalCnt = stateTotal || normQs.length;
            setExamData({
              questions: normQs.map((q) => ({ ...q, student_answer: answersMap[String(q.id)] ?? '' })),
              answersMap,
              result: { visible: false, unavailable: true },
            });
            setScore(0);
            setTotalQuestions(totalCnt);
            setPercentage(0);
            setSubmittedAt(new Date());
            setLoading(false);
            return;
          }
        } catch (innerErr) {
          console.error('Fallback failed:', innerErr);
        }

        if (err?.noAttempt) setNoAttempt(true);
        setError(err.message || 'Failed to fetch exam data');
        setLoading(false);
      }
    };

    fetchExamAndUserData();
  }, [examId, stateAttemptId, location.state]);

  /**
   * The answer sheet PDF (approved mockup ui-mockups/answer-sheet-pdf.html),
   * drawn by src/student/pdf/answerSheet.js. sheet: what the page already
   * worked out ({ questions, mode, result, ending, receipt, used }).
   */
  const generatePDF = async (sheet) => {
    if (!sheet?.questions?.length) {
      setPdfError('There is no exam data to generate the PDF.');
      return false;
    }
    setPdfError(null);
    try {
      // The college's name and logo, asked for again if the page doesn't have
      // them yet, so the PDF always carries the institution's branding.
      const brand = institution ? { institution, logo_url: logoUrl } : await loadBranding({ fresh: true });
      const college = String(brand?.institution || '').trim();
      const [logo, mark] = await Promise.all([
        college && brand.logo_url ? imageForPdf(brand.logo_url) : null,
        college ? null : imageForPdf('/logo-mark.svg'),
      ]);
      const model = sheetModel({
        mode: sheet.mode,
        result: sheet.result,
        institution: college,
        exam: { title: examInfo?.title, subject: examInfo?.subject, code: examInfo?.code, durationMinutes: examInfo?.duration_minutes },
        student: {
          name: userProfile?.user_name || userProfile?.email?.split('@')[0] || 'Student',
          email: userProfile?.email,
          roll: userProfile?.roll_no,
        },
        receipt: sheet.receipt,
        submittedAt,
        timeUsed: sheet.used,
        endedBy: sheet.ending,
        generatedAt: new Date(),
        questions: sheet.questions,
      });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      pdf.setProperties({
        title: `${examInfo?.title || 'Exam'} - answer sheet`,
        subject: sheet.receipt ? `Receipt ${sheet.receipt}` : 'Answer sheet',
        author: college || 'Examlytic',
        creator: 'Examlytic',
      });
      drawAnswerSheet(pdf, model, { logo, mark });
      pdf.save(sheetFileName(examInfo?.title, sheet.receipt));
      return true;
    } catch (err) {
      console.error('Error generating PDF:', err);
      setPdfError(`Failed to generate PDF: ${err.message || 'Please try again.'}`);
      return false;
    }
  };

  // ---------- Phase 4 page (mockup ui-mockups/done.html v2) ----------
  const result = examData?.result || null;
  const mode = resultMode(result);
  const scoreShown = showsScore(mode);
  const pct = result ? result.scorePct : percentage;

  // While written answers are being marked, ask again every few seconds, for
  // a minute; then say so and offer "Check again" (marking can take longer).
  useEffect(() => {
    if (!examId || !result?.visible || !result.pending) return undefined;
    setPollGaveUp(false);
    let polls = 0;
    let cancelled = false;
    let timer = null;
    const tick = async () => {
      polls += 1;
      const { data: sheet, error: e } = await supabase.rpc('get_my_answer_sheet_v1', { p_exam_id: examId });
      if (cancelled) return;
      if (!e && sheet) {
        const next = resultFromSheet(sheet);
        setExamData((prev) => (prev ? { ...prev, questions: normalizeQuestions(sheet.questions), result: next } : prev));
        if (!next.pending) return;
      }
      if (polls < MAX_POLLS) timer = setTimeout(tick, POLL_MS);
      else setPollGaveUp(true);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [examId, result?.visible, result?.pending, pollRound]);

  // Fill the ring and count the number up once the score is on screen.
  const countedRef = useRef(null);
  useEffect(() => {
    if (loading || !scoreShown) return undefined;
    const target = Math.round(Number(pct) || 0);
    const raf = requestAnimationFrame(() => setRingOn(true));
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const from = countedRef.current === null ? 0 : countedRef.current;
    countedRef.current = target;
    if (reduce || from === target) { setShownPct(target); return () => cancelAnimationFrame(raf); }
    const start = performance.now();
    let id = 0;
    const step = (now) => {
      const p = Math.min(1, (now - start) / 1500);
      setShownPct(Math.round(from + (target - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); cancelAnimationFrame(id); };
  }, [loading, scoreShown, pct]);

  if (loading) {
    return <Loader fullPage message="Getting your result" detail="Loading your submission." />;
  }

  if (error) {
    return (
      <div className="student st-done">
        <StudentHeader />
        <main className="st-d-main" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          {noAttempt ? (
            <ErrorState
              title="We couldn’t find a submission for this exam"
              actions={<Button variant="outline" onClick={() => navigate('/examcode')}>Back to exam code</Button>}
            >
              There’s no submitted attempt for this exam on your account. If you think that’s wrong, ask your teacher.
            </ErrorState>
          ) : (
            <ErrorState
              title="We couldn’t load this page"
              onRetry={() => window.location.reload()}
              actions={<Button variant="outline" onClick={() => navigate('/examcode')}>Back to exam code</Button>}
            >
              Your exam was submitted and is safe. Only this summary didn’t load. Check your connection and try again.
            </ErrorState>
          )}
        </main>
        <StudentFooter />
      </div>
    );
  }

  const state = location.state || {};
  const ending = endingOf(state, attempt?.status);
  const firstName = String(userProfile?.user_name || '').trim().split(/\s+/)[0] || '';
  const hero = heroText(ending, firstName);
  const receipt = receiptNumber(attempt?.id || stateAttemptId);
  const answersMap = examData?.answersMap || {};
  // Older databases (no answer sheet) only have the answers map and a local check.
  const sheetQuestions = (examData?.questions || []).map((q, i) => {
    if (q.student_answer !== undefined) return q;
    const ev = evaluateQuestionResult(q, i, answersMap);
    return { ...q, student_answer: ev.userAnswer, correct_answer: ev.correctAnswer || undefined, correct: ev.correctAnswer ? ev.isCorrect : undefined };
  });
  const rows = reviewRows(sheetQuestions, mode);
  const counts = reviewCounts(rows);
  const verdict = verdictOf(result, mode);
  const short = marksShort(result);
  const pdf = pdfContents(mode);
  const used = timeUsed(attempt?.started_at, submittedAt, examInfo?.duration_minutes);
  const recording = state.warning ? 'failed' : attempt?.recording_url ? 'uploaded' : null;
  const subDate = submittedAt ? new Date(submittedAt) : null;
  const subText = subDate && !Number.isNaN(subDate.getTime())
    ? subDate.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;
  const total = counts.all || 1;
  const bars = [
    { key: 'good', label: 'Correct', n: counts.good },
    ...(counts.part ? [{ key: 'part', label: 'Part marks', n: counts.part }] : []),
    { key: 'bad', label: 'Wrong', n: counts.bad },
    { key: 'skip', label: 'Skipped', n: counts.skip },
    ...(mode === 'pending' ? [{ key: 'wait', label: 'Being marked', n: counts.wait }] : []),
  ];
  const marksLine = result
    ? `${fmtNum(result.marksObtained)} of ${fmtNum(result.marksTotal)} marks${mode === 'pending' ? ' so far' : ''}`
    : `${score} of ${counts.all} correct`;
  const verdictLead = mode === 'pending'
    ? `${counts.wait || 'Some'} written answer${counts.wait === 1 ? ' is' : 's are'} still being marked. ${pollGaveUp ? 'This is taking longer than usual: check again in a few minutes.' : 'This page updates by itself when they’re done.'}`
    : verdict === 'pass'
      ? `You reached the ${fmtNum(result.passPct)}% pass mark.${counts.bad + counts.skip ? ' Have a look at the ones you missed below.' : ''}`
      : verdict === 'fail'
        ? `The pass mark is ${fmtNum(result.passPct)}%${short ? `: you needed ${fmtNum(short)} more mark${short === 1 ? '' : 's'}` : ''}. The answer review below shows where the marks went.`
        : 'The answer review below shows each question.';
  const filters = [['all', 'All', counts.all], ['good', 'Correct', counts.good], ...(counts.part ? [['part', 'Part marks', counts.part]] : []), ['bad', 'Wrong', counts.bad], ['skip', 'Skipped', counts.skip]];
  const shownRows = rows.filter((r) => !scoreShown || rowShown(filter, r));

  const copyReceipt = async () => {
    try {
      await navigator.clipboard.writeText(receipt.replace('#', ''));
      setCopied(true);
    } catch {
      setCopied('failed'); // clipboard blocked: say so rather than "Copied"
    }
    setTimeout(() => setCopied(false), 1600);
  };
  const download = async () => {
    if (dlState === 'busy') return;
    setDlState('busy');
    const started = Date.now();
    const ok = await generatePDF({
      questions: sheetQuestions,
      mode,
      result: result || { scorePct: pct, marksObtained: counts.good, marksTotal: counts.all, passPct: null, passed: null },
      ending,
      receipt,
      used,
    });
    await new Promise((r) => setTimeout(r, Math.max(0, 700 - (Date.now() - started))));
    setDlState(ok ? 'done' : 'idle');
    if (ok) setTimeout(() => setDlState('idle'), 2200);
  };
  const leave = async () => {
    try { await signOut?.(); } finally { navigate('/login'); }
  };

  const tick = <LuCheck aria-hidden="true" />;

  return (
    <div className="student st-done">
      <StudentHeader />
      <div className="st-d-main">
        {/* ================= Hero ================= */}
        <section className="st-d-hero">
          <div className="st-d-hero__in">
            <div>
              <div className={`st-d-seal${ending === 'expired' ? ' is-warn' : ending === 'proctor' ? ' is-stop' : ''}`} aria-hidden="true">
                <span className="ripple" /><span className="ripple r2" />
                <span className="core">
                  {ending === 'expired' ? <LuClock /> : ending === 'proctor' ? <LuFlag /> : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path className="draw" d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  )}
                </span>
              </div>
              <h1>{hero.title}</h1>
              <p className="st-d-lead">{hero.lead}</p>
              <div className="st-d-meta">
                <span><LuBookOpen aria-hidden="true" />{examInfo?.title || 'Exam'}</span>
                {subText && <span><LuCalendar aria-hidden="true" />{subText}</span>}
              </div>
            </div>

            <div className="st-d-ticket" aria-label="Submission receipt">
              <div className="st-d-ticket__top">
                <div>
                  <span className="st-d-label">Submission receipt</span>
                  <div className="st-d-rid">{receipt || '—'}</div>
                </div>
                {receipt && (
                  <button type="button" className={`st-d-copy${copied === true ? ' is-done' : ''}`} onClick={copyReceipt}>
                    {copied === true ? <LuCheck aria-hidden="true" /> : <LuCopy aria-hidden="true" />}<span>{copied === true ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy'}</span>
                  </button>
                )}
              </div>
              <div className="st-d-perf" aria-hidden="true"><i /><i /></div>
              <div className="st-d-rows">
                <div><span>Answered</span><b>{counts.answered} of {counts.all}</b></div>
                {used && <div><span>Time used</span><b>{used}</b></div>}
                <div><span>Submitted</span><b>{submittedBy(ending)}</b></div>
                {recording && (
                  <div>
                    <span>Recording</span>
                    <b>{recording === 'uploaded'
                      ? <><LuCheck className="st-d-ok" aria-hidden="true" />Uploaded</>
                      : <><LuX className="st-d-bad" aria-hidden="true" />Didn’t upload</>}</b>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ================= Body ================= */}
        <main className="st-d-wrap">
          <div className="st-d-col">
            {state.warning && (
              <div className="st-d-note warn" role="alert"><LuTriangleAlert aria-hidden="true" /><div><b>The recording didn’t upload.</b><p>Your answers are in and your marks are safe. Your teacher can see this; you don’t need to do anything.</p></div></div>
            )}
            {ending === 'again' && (
              <div className="st-d-note info"><LuInfo aria-hidden="true" /><div><b>You’ve already taken this exam.</b><p>Each student gets one attempt, so it can’t be started again. Here’s your summary.</p></div></div>
            )}
            {ending === 'proctor' && (
              <div className="st-d-note bad"><LuMessageSquare aria-hidden="true" /><div><b>Message from your proctor</b><p>{state.endedByProctor ? `“${state.endedByProctor}” ` : ''}Your saved answers were submitted.</p></div></div>
            )}
            {ending === 'expired' && (
              state.submitRefused ? (
                <div className="st-d-note warn"><LuClock aria-hidden="true" /><div><b>Your submit reached us after the exam had closed.</b><p>The answers saved before then are kept; changes made after that may be missing. If something went wrong (a slow connection, a crash), ask your teacher: they can allow a retake.</p></div></div>
              ) : (
                <div className="st-d-note warn"><LuClock aria-hidden="true" /><div><b>Your time ran out before you pressed Submit.</b><p>Every answer you saved was submitted. If something went wrong (a power cut, a crash), ask your teacher: they can allow a retake.</p></div></div>
              )
            )}

            {scoreShown && (
              <section className="st-d-panel" aria-label="Your result" aria-live="polite">
                <div className="st-d-score">
                  <div className={`st-d-gauge${verdict === 'fail' ? ' is-fail' : mode === 'pending' && !pollGaveUp ? ' is-pending' : ''}`}>
                    <svg viewBox="0 0 210 210" aria-hidden="true">
                      <circle className="track" cx="105" cy="105" r="85" />
                      <circle className="val" cx="105" cy="105" r="85" style={{ strokeDashoffset: ringOn ? 534 * (1 - Math.min(100, Math.max(0, pct)) / 100) : 534 }} />
                    </svg>
                    {mode === 'shown' && result?.passPct !== null && result?.passPct !== undefined && (
                      <span className="pass" title={`Pass mark ${fmtNum(result.passPct)}%`} style={{ transform: `rotate(${Number(result.passPct) * 3.6}deg)` }} />
                    )}
                    <div className="shine" />
                    <div className="mid">
                      <b aria-label={`${Math.round(pct)} percent`}>{shownPct}<small>%</small></b>
                      <span>{mode === 'pending' ? 'score so far' : 'your score'}</span>
                    </div>
                    {verdict === 'pass' && (
                      <div className="st-d-burst" aria-hidden="true">
                        {CONFETTI.map((c, i) => (
                          <i key={i} className={c.tone} style={{ '--x': `${c.x}px`, '--y': `${c.y}px`, '--r': `${c.r}deg`, animationDelay: `${c.delay}s` }} />
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    {verdict && (
                      <span className={`st-d-verdict ${verdict}`}>
                        {verdict === 'pass' && <><LuTrophy aria-hidden="true" />Passed</>}
                        {verdict === 'fail' && 'Not passed this time'}
                        {verdict === 'pending' && <><LuClock aria-hidden="true" />Being marked</>}
                      </span>
                    )}
                    <h3>{marksLine}</h3>
                    <p className="sub">{verdictLead}</p>
                    {mode === 'pending' && pollGaveUp && (
                      <Button size="sm" variant="outline" onClick={() => setPollRound((n) => n + 1)}><LuRefreshCw aria-hidden="true" />Check again</Button>
                    )}
                    <div className="st-d-bars">
                      {bars.map((b, i) => (
                        <div className="st-d-brow" key={b.key}>
                          <span><i className={`c-${b.key}`} />{b.label}</span>
                          <div className="st-d-bbar"><i className={`c-${b.key}`} style={{ transform: `scaleX(${ringOn ? b.n / total : 0})`, transitionDelay: `${0.35 + i * 0.09}s` }} /></div>
                          <b>{b.n}</b>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {mode === 'later' && (
              <section className="st-d-panel" aria-label="Your result">
                <div className="st-d-later">
                  <div className="st-d-vault" aria-hidden="true"><LuLock /></div>
                  <div>
                    <h3>Your result comes later</h3>
                    <p>Your teacher releases results for this exam after checking everyone’s papers. When they do, your score and the correct answers show up right here.</p>
                  </div>
                </div>
                <ol className="st-d-tl">
                  <li className="done"><span className="dot">{tick}</span><b>Submitted</b>{subText || 'Done'}</li>
                  <li className="now"><span className="dot">2</span><b>Teacher checks</b>In progress</li>
                  <li><span className="dot">3</span><b>Results released</b>Shown here</li>
                </ol>
              </section>
            )}

            {mode === 'unknown' && (
              <section className="st-d-panel" aria-label="Your result">
                <div className="st-d-later">
                  <div className="st-d-vault" aria-hidden="true"><LuRefreshCw /></div>
                  <div>
                    <h3>We couldn’t load your result just now</h3>
                    <p>Your answers were submitted and are safe. The connection dropped while we were fetching your result. Try again in a moment.</p>
                  </div>
                </div>
                <Button variant="outline" onClick={() => window.location.reload()}><LuRefreshCw aria-hidden="true" />Try again</Button>
              </section>
            )}

            {mode === 'hidden' && (
              <section className="st-d-panel" aria-label="Your result">
                <div className="st-d-later">
                  <div className="st-d-vault" aria-hidden="true"><LuEyeOff /></div>
                  <div>
                    <h3>Scores aren’t shown for this exam</h3>
                    <p>Your teacher has chosen not to share results online, and will tell you how you did. Your answers are saved, and you can download a copy of them.</p>
                  </div>
                </div>
                <div className="st-d-checks">
                  <span>{tick}Answers submitted</span>
                  <span>{tick}Saved to your account</span>
                  {recording === 'uploaded' && <span>{tick}Recording uploaded</span>}
                </div>
              </section>
            )}

            {/* ===== Answers ===== */}
            <section className="st-d-panel st-d-answers d2" aria-label="Answers">
              <div className="st-d-phead">
                <h2>{scoreShown ? 'Answer review' : 'Your answers'}</h2>
                {scoreShown && (
                  <div className="st-d-seg" role="group" aria-label="Show">
                    {filters.map(([key, label, n]) => (
                      <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}<em>{n}</em></button>
                    ))}
                  </div>
                )}
              </div>
              {!scoreShown && (
                <p className="st-d-keynote">
                  <LuLock aria-hidden="true" />
                  <span>{mode === 'later' ? 'Correct answers and marks appear here once your teacher releases results.' : mode === 'unknown' ? 'Correct answers and marks appear here once your result loads.' : 'Correct answers and marks aren’t shown for this exam.'}</span>
                </p>
              )}
              <div className="st-d-qlist">
                {shownRows.length === 0 && <div className="st-d-empty">Nothing here.</div>}
                {shownRows.map((r, k) => {
                  const open = !!openRows[r.n];
                  const mark = !scoreShown
                    ? (r.you ? null : <span className="st-d-qm muted">Skipped</span>)
                    : r.status === 'wait' ? <span className="st-d-qm muted">Being marked</span>
                      : r.markText ? <span className="st-d-qm">{r.markText}</span> : null;
                  return (
                    <div key={r.n} className={`st-d-qrow ${r.status}${open ? ' is-open' : ''}`} style={{ animationDelay: `${Math.min(k, 12) * 0.05}s` }}>
                      <button type="button" aria-expanded={open} onClick={() => setOpenRows((o) => ({ ...o, [r.n]: !o[r.n] }))}>
                        <span className="st-d-qn">{r.n}</span>
                        <span className="st-d-qt"><b>{r.text}</b><span>{r.written ? 'Written answer' : 'Multiple choice'}</span></span>
                        {mark}
                        <LuChevronDown className="st-d-chev" aria-hidden="true" />
                      </button>
                      <div className="st-d-qbody">
                        <div>
                          <div className="st-d-qin">
                            <p className="full">{r.text}</p>
                            <div className={`st-d-ans${scoreShown && ['good', 'part', 'bad'].includes(r.status) ? ` ${r.status}` : ''}`}>
                              <small>Your answer</small><span>{r.you || 'Not answered'}</span>
                            </div>
                            {r.key && <div className="st-d-ans key"><small>{r.written ? 'Model answer' : 'Correct answer'}</small><span>{r.key}</span></div>}
                            {r.feedback && <div className="st-d-fb"><b>Teacher’s note:</b> {r.feedback}</div>}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* ===== Side ===== */}
          <aside className="st-d-col">
            {mode !== 'unknown' && (
            <section className="st-d-panel st-d-dlpanel" aria-label="Download">
              <div className="st-d-doc" aria-hidden="true">
                <div className="st-d-sheet s2"><i /><i /><i /></div>
                <div className="st-d-sheet"><i /><i /><i /><i /><i /><span className="tag">PDF</span></div>
              </div>
              <h2 className="st-d-dl-title">{pdf.title}</h2>
              <p className="st-d-dl-sub">{pdf.sub}</p>
              <ul className="st-d-incl">
                {pdf.items.map((it) => (
                  <li key={it.text} className={it.yes ? undefined : 'off'}>
                    {it.yes ? <LuCheck className="y" aria-hidden="true" /> : <LuX aria-hidden="true" />}{it.text}
                  </li>
                ))}
              </ul>
              <Button
                size="lg"
                block
                className={`st-d-dl${dlState === 'busy' ? ' is-busy' : dlState === 'done' ? ' is-done' : ''}`}
                onClick={download}
                aria-busy={dlState === 'busy' || undefined}
              >
                <span className="fill" aria-hidden="true" />
                <span>
                  {dlState === 'busy' && <><span className="st-spinner" aria-hidden="true" />Making your PDF…</>}
                  {dlState === 'done' && <><LuCheck aria-hidden="true" />Downloaded</>}
                  {dlState === 'idle' && <><LuDownload aria-hidden="true" />Download PDF</>}
                </span>
              </Button>
              {pdfError && <p className="st-d-dl-err" role="alert"><LuCircleAlert aria-hidden="true" /> {pdfError}</p>}
            </section>
            )}

            <section className="st-d-panel d2" aria-label="What happens next">
              <div className="st-d-phead"><h2>What happens next</h2></div>
              <ul className="st-d-next">
                <li><span className="ic"><LuEye aria-hidden="true" /></span><div><b>Your teacher may review the session</b><p>They can watch the recording. Marks can still change if they find a problem.</p></div></li>
                <li><span className="ic"><LuMessageSquare aria-hidden="true" /></span><div><b>Questions about your result?</b><p>Ask your teacher{receipt ? ` and quote your receipt number ${receipt}` : ''}.</p></div></li>
              </ul>
            </section>

            <section className="st-d-panel d3 st-d-actions">
              <Button variant="outline" block onClick={() => navigate('/examcode')}>Take another exam</Button>
              <Button variant="ghost" block onClick={leave}>Sign out</Button>
            </section>
          </aside>
        </main>
      </div>
      <StudentFooter />
    </div>
  );
}

export default ExamDone;
