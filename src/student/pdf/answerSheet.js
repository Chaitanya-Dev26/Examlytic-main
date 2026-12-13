/**
 * The answer sheet PDF (Phase 4b, approved mockup ui-mockups/answer-sheet-pdf.html).
 *
 * sheetModel(input)            pure: what goes on the pages
 * drawAnswerSheet(pdf, model)  draws it on a jsPDF document (A4, mm)
 * Tests: tests/student-answer-sheet-pdf.test.js
 *
 * Results not shown ('later' / 'hidden'): no score, no correct answers, no
 * marks earned and no teacher's notes, even if the input had them. The server
 * already strips them; this module never prints them either.
 *
 * The PDF uses the built-in Helvetica, which only knows Latin-1: every text
 * goes through pdfText() first so curly quotes, dashes and symbols don't
 * turn into garbage.
 */
import { fmtNum, marksShort, reviewCounts, reviewRows, showsScore, verdictOf } from '../pages/doneView.js';

/* ---------- palette (theme/tokens.css), as RGB for jsPDF ---------- */
const C = {
  primary: [23, 78, 79],
  white: [255, 255, 255],
  black: [0, 0, 0],
  success: [0, 166, 62],
  warning: [252, 200, 0],
  danger: [231, 0, 11],
  g50: [243, 244, 246],
  g100: [229, 231, 235],
  g200: [209, 213, 220],
  g400: [153, 161, 175],
  g500: [106, 114, 130],
};
/** a over b at alpha (no transparency in the PDF: blend the colour). */
const mix = (a, b, alpha) => a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)));
const T = {
  primary10: mix(C.primary, C.white, 0.1),
  primary6: mix(C.primary, C.white, 0.06),
  success12: mix(C.success, C.white, 0.12),
  success8: mix(C.success, C.white, 0.08),
  danger10: mix(C.danger, C.white, 0.1),
  danger6: mix(C.danger, C.white, 0.06),
  warning30: mix(C.warning, C.white, 0.3),
  onTeal18: mix(C.white, C.primary, 0.18),
  onTeal45: mix(C.white, C.primary, 0.45),
  onTeal80: mix(C.white, C.primary, 0.8),
};

const PAGE_W = 210;
const PAGE_H = 297;
const M = 15; // side margin
const W = PAGE_W - 2 * M; // 180
const BOTTOM = PAGE_H - 22; // content stops here (footer below)
const PT = 2.8346; // points per mm

/* ---------- text ---------- */
const SWAP = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '–': '-', '—': '-', '−': '-', '‐': '-', '‑': '-',
  '…': '...', '•': '·', '→': '->', '←': '<-', '⇒': '=>',
  '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~', '√': 'sqrt',
  'π': 'pi', 'Δ': 'Delta', 'θ': 'theta', 'μ': 'µ', 'Ω': 'Ohm',
  '✓': 'v', '✔': 'v', '✗': 'x', '✘': 'x',
  ' ': ' ', ' ': ' ', ' ': ' ', '​': '',
};
/** Text the built-in PDF font can show (Latin-1 only; others become '?'). */
export function pdfText(value) {
  const s = String(value ?? '').normalize('NFC');
  let out = '';
  for (const ch of s) {
    if (SWAP[ch] !== undefined) out += SWAP[ch];
    else if (ch === '\t') out += '    ';
    else if (ch === '\n' || ch === '\r') out += ch;
    else if (ch.codePointAt(0) <= 0xff) out += ch;
    else out += '?';
  }
  return out.replace(/\r\n?/g, '\n');
}

/* ---------- model ---------- */
const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';

function fmtDate(value, withDay) {
  const d = value instanceof Date ? value : new Date(value);
  if (!value || Number.isNaN(d.getTime())) return null;
  const opts = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  if (withDay) opts.weekday = 'short';
  return d.toLocaleString('en-GB', opts).replace(' at ', ', ');
}

function initialsOf(name) {
  const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const skip = new Set(['of', 'the', 'and', 'for', 'de', 'la']);
  const main = words.filter((w) => !skip.has(w.toLowerCase()));
  const pick = (main.length ? main : words).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  return pick || 'E';
}

/** Which option a stored answer means: the letter, or the option's text. */
function optionLetter(q, value) {
  if (!has(value)) return null;
  const v = String(value).trim().toUpperCase();
  const opt = (q.options || []).find((o) => String(o.letter).toUpperCase() === v || String(o.text ?? '').trim().toUpperCase() === v);
  return opt ? String(opt.letter).toUpperCase() : null;
}

/**
 * input: {
 *   mode: 'shown'|'pending'|'later'|'hidden' (doneView.resultMode),
 *   result: { scorePct, marksObtained, marksTotal, passPct, passed } | null,
 *   institution, exam: { title, subject, code, durationMinutes },
 *   student: { name, email, roll }, receipt, submittedAt, timeUsed, generatedAt,
 *   questions: [{ type, text, options[{letter,text}], student_answer,
 *                 correct_answer, correct, awarded, marks, feedback }],
 * }
 */
export function sheetModel(input = {}) {
  const mode = input.mode || 'shown';
  const shown = showsScore(mode);
  const questions = input.questions || [];
  const rows = reviewRows(questions, mode);
  const counts = reviewCounts(rows);
  const result = shown ? input.result || null : null;
  const verdict = result ? verdictOf(result, mode) : null;
  const institution = String(input.institution || '').trim();
  const exam = input.exam || {};
  const student = input.student || {};
  const marksTotal = result?.marksTotal
    || questions.reduce((sum, q) => sum + (Number.isFinite(Number(q.marks)) ? Number(q.marks) : 0), 0);

  const cards = questions.map((q, i) => {
    const row = rows[i];
    const max = Number(q.marks);
    const maxText = Number.isFinite(max) && max > 0 ? `${fmtNum(max)} mark${max === 1 ? '' : 's'}` : null;
    let mark = null;
    let markTone = '';
    if (shown && row.status === 'wait') mark = 'Being marked';
    else if (shown && row.markText) {
      mark = `${row.markText} marks`;
      markTone = row.status === 'good' ? 'g' : row.status === 'bad' || row.status === 'skip' ? 'b' : '';
    } else mark = maxText;
    const card = {
      n: row.n,
      written: row.written,
      status: shown ? row.status : '',
      text: pdfText(row.text),
      mark: mark && pdfText(mark),
      markTone,
      answered: Boolean(row.you),
      note: row.feedback ? pdfText(row.feedback) : null, // only when shown (reviewRows)
    };
    if (row.written) {
      card.answer = has(q.student_answer) ? pdfText(String(q.student_answer).trim()) : null;
      card.model = shown && row.status !== 'wait' && has(q.correct_answer) ? pdfText(String(q.correct_answer).trim()) : null;
    } else {
      const you = optionLetter(q, q.student_answer);
      const key = shown ? optionLetter(q, q.correct_answer) : null;
      card.options = (q.options || []).map((o) => {
        const L = String(o.letter).toUpperCase();
        let role = '';
        let label = '';
        if (shown && key) {
          if (L === you && L === key) { role = 'right'; label = 'YOUR ANSWER'; }
          else if (L === you) { role = 'wrong'; label = 'YOUR ANSWER'; }
          else if (L === key) { role = 'right'; label = 'CORRECT ANSWER'; }
        } else if (L === you) { role = 'you'; label = 'YOUR ANSWER'; }
        return { letter: pdfText(L), text: pdfText(o.text ?? ''), role, label, mark: role === 'right' && L === you ? 'tick' : role === 'wrong' ? 'cross' : null };
      });
      // An answer that matches no option (old data): show it as written text.
      if (has(q.student_answer) && !you) card.answer = pdfText(String(q.student_answer).trim());
    }
    return card;
  });

  const tiles = rows.map((r) => {
    if (!shown) return { n: r.n, tone: r.you ? 'n' : 's', sub: r.you ? 'answered' : 'skipped' };
    const tone = { good: 'g', part: 'p', bad: 'b', skip: 's', wait: 'n' }[r.status] || 'n';
    const sub = r.status === 'wait' ? 'marking' : r.markText ? r.markText.replace(/\s/g, '') : r.status === 'skip' ? 'skipped' : r.you ? 'answered' : '';
    return { n: r.n, tone, sub };
  });

  const titleBits = [
    exam.subject,
    has(exam.code) ? `Exam code ${exam.code}` : null,
    `${questions.length} question${questions.length === 1 ? '' : 's'}`,
    marksTotal ? `${fmtNum(marksTotal)} marks` : null,
    Number(exam.durationMinutes) > 0 ? `${fmtNum(exam.durationMinutes)} minutes` : null,
  ].filter(Boolean);

  let resultBlock = null;
  if (shown && result) {
    const pass = has(result.passPct) ? Number(result.passPct) : null;
    const short = marksShort(result);
    const spare = pass === null ? 0 : Math.floor((Number(result.marksObtained || 0) - (pass / 100) * Number(result.marksTotal || 0)) * 10) / 10;
    let line;
    if (mode === 'pending') line = `${counts.wait || 'Some'} written answer${counts.wait === 1 ? ' is' : 's are'} still being marked`;
    else if (pass === null) line = 'No pass mark set for this exam';
    else if (verdict === 'fail') line = `Pass mark ${fmtNum(pass)}%${short ? ` · needed ${fmtNum(short)} more mark${short === 1 ? '' : 's'}` : ''}`;
    else line = `Pass mark ${fmtNum(pass)}%${spare > 0 ? ` · passed with ${fmtNum(spare)} mark${spare === 1 ? '' : 's'} to spare` : ''}`;
    const bars = [
      { label: 'Correct', n: counts.good, color: 'white' },
      ...(counts.part ? [{ label: 'Part marks', n: counts.part, color: 'white' }] : []),
      { label: 'Wrong', n: counts.bad, color: 'warning' },
      { label: 'Skipped', n: counts.skip, color: 'soft' },
    ];
    if (mode === 'pending') bars.push({ label: 'Marking', n: counts.wait, color: 'soft' });
    resultBlock = {
      pct: Math.max(0, Math.min(100, Math.round(Number(result.scorePct) || 0))),
      passPct: pass,
      marks: `${fmtNum(result.marksObtained)} of ${fmtNum(result.marksTotal)} marks${mode === 'pending' ? ' so far' : ''}`,
      line: pdfText(line),
      verdict: verdict === 'pass' ? 'PASSED' : verdict === 'fail' ? 'NOT PASSED' : verdict === 'pending' ? 'BEING MARKED' : null,
      verdictTone: verdict,
      bars,
      total: counts.all || 1,
    };
  }

  const legend = shown
    ? [['g', 'Correct'], ['p', 'Part marks'], ['b', 'Wrong'], ['s', 'Skipped'], ...(mode === 'pending' ? [['n', 'Being marked']] : [])]
    : [['n', 'Answered'], ['s', 'Skipped']];

  return {
    mode,
    shown,
    brand: {
      name: pdfText(institution || 'Examlytic'),
      sub: institution ? 'Powered by Examlytic' : 'Proctored exams',
      initials: initialsOf(institution),
      hasInstitution: Boolean(institution),
    },
    docType: shown ? 'RESULT & ANSWER SHEET' : 'ANSWER SHEET · STUDENT COPY',
    receipt: input.receipt || '',
    title: pdfText(exam.title || 'Exam'),
    subtitle: pdfText(titleBits.join(' · ')),
    tags: [
      { text: input.endedBy === 'proctor' ? 'Ended by proctor' : input.endedBy === 'expired' ? 'Submitted at time up' : 'Submitted', tone: 'ok' },
      { text: 'Proctored exam', tone: 'teal' },
      { text: mode === 'shown' ? 'Results released' : mode === 'pending' ? 'Marking in progress' : mode === 'later' ? 'Results not released yet' : 'Results not shared', tone: '' },
    ],
    student: [
      ['Name', pdfText(student.name || 'Student')],
      ['Email', pdfText(student.email || '-')],
      ...(has(student.roll) ? [['Roll number', pdfText(student.roll)]] : []),
    ],
    submission: [
      ['Receipt', input.receipt || '-', 'mono'],
      ['Submitted', pdfText(fmtDate(input.submittedAt, true) || '-')],
      ...(input.timeUsed ? [['Time used', pdfText(input.timeUsed)]] : []),
      ['Answered', `${counts.answered} of ${counts.all}`],
    ],
    result: resultBlock,
    noResult: shown ? null : mode === 'later'
      ? { title: 'Result to be released by your teacher', text: 'This copy lists the answers you submitted. Your score and the correct answers appear on the results page once they are released.' }
      : { title: 'Scores are not shown for this exam', text: 'This copy lists the answers you submitted. Your teacher will tell you your result.' },
    tiles,
    legend,
    about: 'This is the student\'s copy of the answers submitted for this exam. The exam was taken under online proctoring (camera, screen and activity monitoring); your teacher may review the session. Marks can change after a review. Quote the receipt number in any question about this exam.',
    sectionTitle: shown ? 'Answers and marks' : 'Your answers',
    sectionSub: shown ? 'Your answer, the correct one where different, and marks' : 'Correct answers and marks are not included',
    footerLeft: pdfText(`${exam.title || 'Exam'} · ${student.name || 'Student'}${input.receipt ? ` · ${input.receipt}` : ''}`),
    footerMid: pdfText(`Generated by Examlytic · ${fmtDate(input.generatedAt || new Date(), false) || ''}`),
    cards,
  };
}

/** "physics-quiz-8F3A2C91-answer-sheet.pdf" */
export function sheetFileName(title, receipt) {
  const slug = pdfText(title || 'exam').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'exam';
  const id = String(receipt || '').replace('#', '');
  return `${slug}${id ? `-${id}` : ''}-answer-sheet.pdf`;
}

/* ---------- drawing ---------- */
/**
 * pdf: a jsPDF document (unit mm, A4). images (optional): { logo, mark },
 * each { data (PNG data URL), w, h }. logo = the college logo from Settings,
 * mark = the Examlytic mark (used when no college is set). Returns page count.
 */
export function drawAnswerSheet(pdf, model, images = {}) {
  const fill = (c) => pdf.setFillColor(c[0], c[1], c[2]);
  const stroke = (c) => pdf.setDrawColor(c[0], c[1], c[2]);
  const ink = (c) => pdf.setTextColor(c[0], c[1], c[2]);
  const font = (style, mm) => { pdf.setFont('helvetica', style); pdf.setFontSize(mm * PT); };
  const mono = (mm) => { pdf.setFont('courier', 'bold'); pdf.setFontSize(mm * PT); };
  const text = (s, x, y, opts) => pdf.text(s, x, y, opts);
  const width = (s) => pdf.getTextWidth(s);
  // jsPDF's align:'right' ignores charSpace: place letter-spaced text by hand.
  const spacedW = (s, cs) => width(s) + cs * s.length;
  const textRight = (s, right, ty, cs) => pdf.text(s, right - spacedW(s, cs), ty, { charSpace: cs });
  const lineW = (mm) => pdf.setLineWidth(mm);
  const box = (x, y, w, h, r, style) => pdf.roundedRect(x, y, w, h, r, r, style);
  const fit = (s, maxW) => {
    if (width(s) <= maxW) return s;
    let t = s;
    while (t.length > 1 && width(`${t}...`) > maxW) t = t.slice(0, -1);
    return `${t.trimEnd()}...`;
  };
  const tick = (x, y, s, c) => { stroke(c); lineW(0.45); pdf.setLineCap('round'); pdf.lines([[s * 0.35, s * 0.35], [s * 0.65, -s * 0.75]], x, y + s * 0.1); };
  const cross = (x, y, s, c) => { stroke(c); lineW(0.45); pdf.setLineCap('round'); pdf.line(x, y - s * 0.4, x + s * 0.8, y + s * 0.4); pdf.line(x, y + s * 0.4, x + s * 0.8, y - s * 0.4); };

  /* --- header (every page) --- */
  const header = (small) => {
    const top = 14;
    const size = small ? 8 : 11;
    const img = model.brand.hasInstitution ? images.logo : images.mark;
    if (img?.data) {
      const k = Math.min(size / img.w, size / img.h);
      const w = img.w * k;
      const h = img.h * k;
      pdf.addImage(img.data, 'PNG', M + (size - w) / 2, top + (size - h) / 2, w, h, undefined, 'FAST');
    } else {
      fill(C.primary); box(M, top, size, size, small ? 2 : 2.5, 'F');
      font('bold', small ? 3.2 : 4.2); ink(C.white);
      text(model.brand.initials, M + size / 2, top + size / 2 + (small ? 1.1 : 1.5), { align: 'center' });
    }
    const tx = M + size + 3.5;
    const right = PAGE_W - M;
    font('bold', 3 * 0.9);
    const typeW = spacedW(model.docType, 0.35);
    font('bold', small ? 3.6 : 4.6); ink(C.primary);
    text(fit(model.brand.name, right - tx - typeW - 6), tx, top + (small ? 3.6 : 4.8));
    font('normal', 2.7); ink(C.g500);
    text(model.brand.sub, tx, top + (small ? 7.2 : 9.2));
    font('bold', 2.7); ink(C.g500);
    textRight(model.docType, right, top + (small ? 3.4 : 4.4), 0.35);
    if (model.receipt) { mono(3.2); ink(C.black); text(model.receipt, right, top + (small ? 7.4 : 9.2), { align: 'right' }); }
    const lineY = top + size + (small ? 3 : 4);
    stroke(C.primary); lineW(0.4); pdf.line(M, lineY, right, lineY);
    return lineY;
  };

  /* --- page 1 --- */
  let y = header(false) + 10;
  font('bold', 7.4); ink(C.black);
  const titleLines = pdf.splitTextToSize(model.title, W).slice(0, 3);
  titleLines.forEach((l, i) => text(l, M, y + i * 8.2));
  y += (titleLines.length - 1) * 8.2 + 6;
  font('normal', 3.3); ink(C.g500);
  const subLines = pdf.splitTextToSize(model.subtitle, W).slice(0, 2);
  text(subLines, M, y);
  y += subLines.length * 4.4 + 2;

  // tags
  let tx = M;
  model.tags.forEach((t) => {
    font('bold', 2.8);
    const extra = t.tone === 'ok' ? 3.4 : 0;
    const w = width(t.text) + 5.2 + extra;
    fill(t.tone === 'ok' ? T.success12 : t.tone === 'teal' ? T.primary10 : C.g50);
    box(tx, y, w, 5.8, 2.9, 'F');
    const c = t.tone === 'ok' ? C.success : t.tone === 'teal' ? C.primary : C.black;
    if (extra) tick(tx + 2.4, y + 2.9, 2.4, c);
    ink(c); text(t.text, tx + 2.6 + extra, y + 3.9);
    tx += w + 2;
  });
  y += 5.8 + 7;

  // student + submission boxes
  const rowsMax = Math.max(model.student.length, model.submission.length);
  const boxH = 10.5 + rowsMax * 5.4 + 1.5;
  const boxW = (W - 4) / 2;
  [[model.student, 'STUDENT'], [model.submission, 'SUBMISSION']].forEach(([rows, label], i) => {
    const bx = M + i * (boxW + 4);
    stroke(C.g100); lineW(0.25); box(bx, y, boxW, boxH, 3, 'S');
    font('bold', 2.7); ink(C.g500); text(label, bx + 5, y + 7, { charSpace: 0.32 });
    rows.forEach(([k, v, kind], r) => {
      const ry = y + 13 + r * 5.4;
      font('normal', 3.2); ink(C.g500); text(k, bx + 5, ry);
      if (kind === 'mono') mono(3.2); else font('bold', 3.2);
      ink(C.black); text(fit(v, boxW - 36), bx + 31, ry);
    });
  });
  y += boxH + 4;

  // result panel
  if (model.result) {
    const r = model.result;
    const h = 46;
    fill(C.primary); box(M, y, W, h, 3, 'F');
    // ring
    const cx = M + 6 + 17;
    const cy = y + h / 2;
    const rad = 13.6;
    stroke(T.onTeal18); lineW(3.06); pdf.circle(cx, cy, rad, 'S');
    if (r.pct > 0) {
      const pts = [];
      const steps = Math.max(2, Math.round(r.pct * 1.2));
      for (let s = 0; s <= steps; s += 1) {
        const a = -Math.PI / 2 + (s / steps) * (r.pct / 100) * Math.PI * 2;
        pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
      }
      const deltas = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]);
      stroke(C.white); lineW(3.06); pdf.setLineCap('round'); pdf.setLineJoin('round');
      pdf.lines(deltas, pts[0][0], pts[0][1], [1, 1], 'S', false);
    }
    if (r.passPct !== null) {
      const a = -Math.PI / 2 + (r.passPct / 100) * Math.PI * 2;
      stroke(C.warning); lineW(1); pdf.setLineCap('butt');
      pdf.line(cx + 11.5 * Math.cos(a), cy + 11.5 * Math.sin(a), cx + 15.7 * Math.cos(a), cy + 15.7 * Math.sin(a));
    }
    font('bold', 8.2); ink(C.white); text(`${r.pct}%`, cx, cy + 1.6, { align: 'center' });
    font('normal', 2.5); ink(T.onTeal80); text('score', cx, cy + 5.4, { align: 'center' });
    // middle
    const mx = M + 6 + 34 + 7;
    const barsX = PAGE_W - M - 6 - 52;
    const midW = barsX - 7 - mx;
    font('bold', 5.4); ink(C.white);
    text(fit(r.marks, midW), mx, y + 15);
    font('normal', 3); ink(T.onTeal80);
    const lineLines = pdf.splitTextToSize(r.line, midW).slice(0, 2);
    text(lineLines, mx, y + 21);
    if (r.verdict) {
      font('bold', 3);
      const vw = width(r.verdict) + 6;
      const vy = y + 21 + lineLines.length * 3.9 + 1.5;
      fill(C.white); box(mx, vy, vw, 6, 3, 'F');
      ink(r.verdictTone === 'pass' ? C.success : r.verdictTone === 'pending' ? C.primary : C.black);
      text(r.verdict, mx + 3, vy + 4.1);
    }
    // bars
    const gap = r.bars.length > 3 ? 6.2 : 7.4;
    const by0 = cy - ((r.bars.length - 1) * gap) / 2;
    r.bars.forEach((b, i) => {
      const by = by0 + i * gap;
      font('normal', 2.8); ink(T.onTeal80); text(b.label, barsX, by + 1);
      const tX = barsX + 19;
      const tW = 52 - 19 - 8;
      fill(T.onTeal18); box(tX, by - 0.9, tW, 1.8, 0.9, 'F');
      const fw = (tW * b.n) / r.total;
      if (fw > 0) { fill(b.color === 'white' ? C.white : b.color === 'warning' ? C.warning : T.onTeal45); box(tX, by - 0.9, Math.max(1.8, fw), 1.8, 0.9, 'F'); }
      font('bold', 2.8); ink(C.white); text(String(b.n), barsX + 52, by + 1, { align: 'right' });
    });
    y += h;
  } else if (model.noResult) {
    const h = 26;
    stroke(C.g200); lineW(0.3); pdf.setLineDashPattern([1.2, 1], 0); box(M, y, W, h, 3, 'S'); pdf.setLineDashPattern([], 0);
    const ix = M + 6;
    const iy = y + (h - 14) / 2;
    fill(T.primary10); box(ix, iy, 14, 14, 3.5, 'F');
    // lock
    stroke(C.primary); lineW(0.55); pdf.setLineCap('round');
    box(ix + 4, iy + 6.4, 6, 4.6, 0.8, 'S');
    pdf.lines([[0, -1.4], [0, -2.2, 3, -2.2, 3, 0], [0, 1.4]], ix + 5.5, iy + 6.4, [1, 1], 'S', false);
    const tx2 = ix + 14 + 5;
    font('bold', 4.2); ink(C.black); text(model.noResult.title, tx2, y + 10);
    font('normal', 3.1); ink(C.g500);
    text(pdf.splitTextToSize(model.noResult.text, PAGE_W - M - 6 - tx2).slice(0, 3), tx2, y + 15);
    y += h;
  }
  y += 7;

  // question overview
  const aboutH = 40;
  const aboutY = BOTTOM - 2 - aboutH;
  const n = model.tiles.length;
  let cols = 10;
  let tileH = 10;
  const room = aboutY - 6 - (y + 6);
  for (const [c, th] of [[10, 10], [15, 9], [20, 8], [25, 7]]) {
    cols = c; tileH = th;
    if (Math.ceil(n / c) * (th + 2) <= room) break;
  }
  font('bold', 2.7); ink(C.g500); text('QUESTION OVERVIEW', M, y + 2, { charSpace: 0.32 });
  // legend (right aligned)
  font('normal', 2.6);
  let lx = PAGE_W - M;
  [...model.legend].reverse().forEach(([tone, label]) => {
    lx -= width(label);
    ink(C.g500); text(label, lx, y + 2);
    lx -= 3.9;
    tileColor(tone, fill, stroke);
    box(lx, y - 0.4, 2.6, 2.6, 0.6, tone === 's' ? 'FD' : 'F');
    lx -= 4;
  });
  y += 5;
  const gapT = 2;
  const tileW = (W - (cols - 1) * gapT) / cols;
  const maxRows = Math.max(1, Math.floor((aboutY - 4 - y) / (tileH + gapT)));
  model.tiles.slice(0, maxRows * cols).forEach((t, i) => {
    const tx3 = M + (i % cols) * (tileW + gapT);
    const ty = y + Math.floor(i / cols) * (tileH + gapT);
    tileColor(t.tone, fill, stroke);
    box(tx3, ty, tileW, tileH, 1.8, 'F');
    ink(tileInk(t.tone));
    const big = cols <= 10;
    font('bold', big ? 3 : 2.6);
    text(String(t.n), tx3 + tileW / 2, ty + (t.sub && tileH >= 8 ? tileH / 2 - 0.2 : tileH / 2 + 1), { align: 'center' });
    if (t.sub && tileH >= 8) { font('normal', big ? 2.1 : 1.8); text(fit(t.sub, tileW - 1), tx3 + tileW / 2, ty + tileH / 2 + 3, { align: 'center' }); }
  });
  if (n > maxRows * cols) {
    font('normal', 2.6); ink(C.g500);
    text(`+ ${n - maxRows * cols} more: see the answer pages`, M, y + maxRows * (tileH + gapT) + 2);
  }

  // about + stamp
  fill(C.g50); box(M, aboutY, W, aboutH, 3, 'F');
  font('bold', 2.9); ink(C.black);
  const lead = 'About this document. ';
  const aboutW = W - 10 - 44 - 5;
  font('normal', 2.9);
  const aboutLines = pdf.splitTextToSize(lead + pdfText(model.about), aboutW);
  const aboutTop = aboutY + aboutH / 2 - ((aboutLines.length - 1) * 4.35) / 2 + 1;
  aboutLines.forEach((l, i) => {
    const ly = aboutTop + i * 4.35;
    if (i === 0 && l.startsWith(lead.trim())) {
      font('bold', 2.9); ink(C.black); text(lead, M + 5, ly);
      const lw = width(lead);
      font('normal', 2.9); ink(C.g500); text(l.slice(lead.length), M + 5 + lw, ly);
    } else { font('normal', 2.9); ink(C.g500); text(l, M + 5, ly); }
  });
  // stamp: two rings, text tilted -10deg
  const sx = PAGE_W - M - 5 - 18;
  const sy = aboutY + aboutH / 2;
  stroke(C.primary); lineW(0.5); pdf.circle(sx, sy, 17.5, 'S');
  lineW(0.25); pdf.setLineDashPattern([0.8, 0.7], 0); pdf.circle(sx, sy, 16, 'S'); pdf.setLineDashPattern([], 0);
  const ang = 10;
  const rad = (ang * Math.PI) / 180;
  const at = (dy) => [sx + dy * Math.sin(rad), sy + dy * Math.cos(rad)]; // rotate the vertical offset
  const stampText = (s, dy, opts) => {
    const w = width(s);
    const [px, py] = at(dy);
    text(s, px - (w / 2) * Math.cos(rad), py + (w / 2) * Math.sin(rad), { angle: ang, ...opts });
  };
  font('bold', 3); ink(C.primary); stampText('SUBMITTED', -3.2, { charSpace: 0.3 });
  font('normal', 2.3); ink(C.g500); stampText(fit(model.brand.name, 26), 1.2);
  if (model.receipt) { mono(2.6); ink(C.black); stampText(model.receipt, 5.4); }

  /* --- answer pages --- */
  const pages = { first: true };
  const startAnswerPage = () => {
    pdf.addPage();
    let py = header(true) + 9;
    font('bold', 4.6); ink(C.black); text(model.sectionTitle, M, py);
    font('normal', 2.8); ink(C.g500); text(pages.first ? model.sectionSub : 'continued', PAGE_W - M, py, { align: 'right' });
    pages.first = false;
    py += 5;
    return py;
  };
  y = startAnswerPage();

  model.cards.forEach((card) => {
    const blocks = cardBlocks(pdf, card, font);
    const headH = 13.5;
    const total = headH + 3.5 + blocks.reduce((s, b) => s + b.h + 2.4, 0) - 2.4 + 4;
    const fresh = BOTTOM - (startAnswerPageTop());
    if (y + total > BOTTOM && total <= fresh) y = startAnswerPage();
    // draw (split across pages only when the card is taller than a page)
    let segTop = y;
    const drawHead = (cont) => {
      fill(C.g50); box(M, y, W, headH, 3, 'F'); pdf.rect(M, y + headH - 3, W, 3, 'F');
      stroke(C.g100); lineW(0.25); pdf.line(M, y + headH, M + W, y + headH);
      const q = card.status;
      const nb = q === 'good' ? C.success : q === 'bad' ? C.danger : q === 'part' ? C.warning : q === 'skip' ? C.g200 : C.white;
      fill(nb); stroke(q && q !== 'wait' ? nb : C.g100); box(M + 4, y + 3, 7.5, 7.5, 1.8, 'FD');
      font('bold', 3.2); ink(q === 'good' || q === 'bad' ? C.white : C.black);
      text(String(card.n), M + 4 + 3.75, y + 3 + 5, { align: 'center' });
      font('bold', 2.7); ink(C.g500);
      text(`${card.written ? 'WRITTEN ANSWER' : 'MULTIPLE CHOICE'}${cont ? ' (CONTINUED)' : ''}`, M + 4 + 7.5 + 3, y + 7.6, { charSpace: 0.27 });
      if (card.mark && !cont) {
        font('bold', 3);
        const mw = width(card.mark) + 4.8;
        fill(C.white); stroke(C.g100); box(PAGE_W - M - 4 - mw, y + 3.6, mw, 6.2, 3.1, 'FD');
        ink(card.markTone === 'g' ? C.success : card.markTone === 'b' ? C.danger : C.black);
        text(card.mark, PAGE_W - M - 4 - mw / 2, y + 7.8, { align: 'center' });
      }
      y += headH + 3.5;
    };
    const closeSeg = () => { stroke(C.g100); lineW(0.25); box(M, segTop, W, y - segTop + 1.6, 3, 'S'); };
    // A card taller than a page: don't leave its header alone at the bottom.
    if (y + headH + 3.5 + (blocks[0]?.h || 0) > BOTTOM - 1.6) {
      y = startAnswerPage();
      segTop = y;
    }
    drawHead(false);
    blocks.forEach((b, i) => {
      if (y + b.h > BOTTOM - 1.6) {
        closeSeg();
        y = startAnswerPage();
        segTop = y;
        drawHead(true);
      }
      b.draw(y);
      y += b.h + (i < blocks.length - 1 ? 2.4 : 0);
    });
    y += 2.4;
    closeSeg();
    y += 4 + 1.6;
  });

  // end mark
  if (y + 8 > BOTTOM) y = startAnswerPage();
  font('normal', 2.8); ink(C.g400);
  const endT = 'END OF ANSWER SHEET';
  const ew = width(endT) + endT.length * 0.34;
  text(endT, PAGE_W / 2 - ew / 2, y + 3, { charSpace: 0.34 });
  stroke(C.g200); lineW(0.25);
  pdf.line(PAGE_W / 2 - ew / 2 - 10, y + 2, PAGE_W / 2 - ew / 2 - 3, y + 2);
  pdf.line(PAGE_W / 2 + ew / 2 + 3, y + 2, PAGE_W / 2 + ew / 2 + 10, y + 2);

  /* --- footers --- */
  const totalPages = pdf.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    pdf.setPage(i);
    const fy = PAGE_H - 9;
    stroke(C.g100); lineW(0.2); pdf.line(M, fy - 4.5, PAGE_W - M, fy - 4.5);
    font('bold', 2.6); ink(C.black);
    const pg = `Page ${i} of ${totalPages}`;
    text(pg, PAGE_W - M, fy, { align: 'right' });
    font('normal', 2.6); ink(C.g500);
    const midW = width(model.footerMid) + 4;
    const midX = PAGE_W - M - width(pg) - 8 - midW;
    fill(C.primary); box(midX, fy - 2.3, 2.6, 2.6, 0.7, 'F');
    text(model.footerMid, midX + 4, fy);
    text(fit(model.footerLeft, midX - M - 6), M, fy);
  }
  pdf.setPage(totalPages);
  return totalPages;

  function startAnswerPageTop() { return 14 + 8 + 3 + 9 + 5; }

  function tileColor(tone, f, s) {
    const map = { g: T.success12, p: T.warning30, b: T.danger10, s: C.g50, n: T.primary10 };
    f(map[tone] || C.g50);
    s(C.g200); lineW(0.2);
  }
  function tileInk(tone) {
    return { g: C.success, p: C.black, b: C.danger, s: C.g500, n: C.primary }[tone] || C.black;
  }

  /** A card's body as blocks of known height, each with its own draw(y). */
  function cardBlocks(doc, card, setFont) {
    const out = [];
    const inner = W - 8;
    const x = M + 4;
    setFont('bold', 3.5);
    const qLines = doc.splitTextToSize(card.text, inner);
    chunk(qLines, 40).forEach((lines) => out.push({
      h: lines.length * 5.1 - 1.6,
      draw: (by) => { setFont('bold', 3.5); ink(C.black); text(lines, x, by + 2.9, { lineHeightFactor: 5.1 / 3.5 }); },
    }));

    (card.options || []).forEach((o) => {
      setFont('bold', 2.5);
      const labelW = o.label ? spacedW(o.label, 0.15) + (o.mark ? 4 : 0) + 2 : 0;
      setFont(o.role ? 'bold' : 'normal', 3.1);
      const lines = doc.splitTextToSize(o.text, inner - 5.4 - 2.6 - 5.2 - labelW);
      const h = Math.max(8.8, lines.length * 4.2 + 4.6);
      out.push({
        h,
        draw: (by) => {
          const role = o.role;
          const edge = role === 'right' ? C.success : role === 'wrong' ? C.danger : role === 'you' ? C.primary : C.g100;
          const bg = role === 'right' ? T.success8 : role === 'wrong' ? T.danger6 : role === 'you' ? T.primary6 : C.white;
          fill(bg); stroke(edge); lineW(0.25); box(x, by, inner, h, 1.8, 'FD');
          const kc = role === 'right' ? C.success : role === 'wrong' ? C.danger : role === 'you' ? C.primary : C.g50;
          fill(kc); box(x + 2.6, by + h / 2 - 2.7, 5.4, 5.4, 1.3, 'F');
          setFont('bold', 2.7); ink(role ? C.white : C.black);
          text(o.letter, x + 2.6 + 2.7, by + h / 2 + 1, { align: 'center' });
          setFont(role ? 'bold' : 'normal', 3.1); ink(C.black);
          text(lines, x + 2.6 + 5.4 + 2.6, by + h / 2 - ((lines.length - 1) * 4.2) / 2 + 1.1, { lineHeightFactor: 4.2 / 3.1 });
          if (o.label) {
            setFont('bold', 2.5); ink(edge);
            const rx = x + inner - 2.6;
            const iconW = o.mark ? 4 : 0;
            textRight(o.label, rx - iconW, by + h / 2 + 0.9, 0.15);
            if (o.mark === 'tick') tick(rx - 2.4, by + h / 2, 2.4, edge);
            if (o.mark === 'cross') cross(rx - 2.1, by + h / 2, 2.1, edge);
          }
        },
      });
    });

    const pane = (label, body, tone) => {
      setFont('normal', 3.1);
      const lines = doc.splitTextToSize(body, inner - 6);
      chunk(lines, 34).forEach((part, i) => {
        const h = 2.6 + 3.4 + part.length * 4.65 + 1.2;
        out.push({
          h,
          draw: (by) => {
            fill(tone === 'model' ? T.primary6 : C.g50); box(x, by, inner, h, 1.8, 'F');
            setFont('bold', 2.4); ink(C.g500);
            text(i ? `${label} (CONTINUED)` : label, x + 3, by + 4.4, { charSpace: 0.24 });
            setFont('normal', 3.1); ink(C.black);
            text(part, x + 3, by + 9, { lineHeightFactor: 4.65 / 3.1 });
          },
        });
      });
    };
    if (card.written || card.answer) {
      if (card.answer) pane('YOUR ANSWER', card.answer);
      if (card.model) pane('MODEL ANSWER', card.model, 'model');
    }
    if (card.note) {
      setFont('normal', 3);
      const lead2 = "Teacher's note: ";
      const lines = doc.splitTextToSize(lead2 + card.note, inner - 6);
      const h = lines.length * 4.35 + 3.4;
      out.push({
        h,
        draw: (by) => {
          fill(T.primary6); box(x, by, inner, h, 1.8, 'F');
          fill(C.primary); pdf.rect(x, by, 0.8, h, 'F');
          lines.forEach((l, i) => {
            const ly = by + 4.4 + i * 4.35;
            if (i === 0 && l.startsWith("Teacher's note:")) {
              setFont('bold', 3); ink(C.primary); text(lead2, x + 3, ly);
              const lw = width(lead2);
              setFont('normal', 3); ink(C.black); text(l.slice(lead2.length), x + 3 + lw, ly);
            } else { setFont('normal', 3); ink(C.black); text(l, x + 3, ly); }
          });
        },
      });
    }
    if (!card.answered) {
      out.push({ h: 4, draw: (by) => { setFont('italic', 3); ink(C.g500); text('Not answered', x, by + 3); } });
    }
    return out;
  }
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out.length ? out : [[]];
}
