/**
 * Mock data for checking pages by eye: open /admin?demo=1 (Dashboard) or
 * /admin/exams?demo=1 (subject cards) on the local dev server. Never used in a production build, never saved anywhere.
 */
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

const isDemo = () => import.meta.env.DEV && new URLSearchParams(window.location.search).has('demo');

const exam = (id, { title, subject, className, type = 'mcq', start, minutes, live = 0 }) => ({
  id: `demo-${id}`,
  title,
  subject,
  className,
  code: `DEMO-${id}`,
  type,
  status: 'published',
  is_active: true,
  start_at: new Date(start).toISOString(),
  end_at: new Date(start + minutes * MIN).toISOString(),
  duration_minutes: minutes,
  live_count: live,
});

/** Later today: `hours` from now, or sooner when the day is nearly over. */
function laterToday(now, hours, share) {
  const left = new Date(now).setHours(24, 0, 0, 0) - now;
  return now + Math.min(hours * HOUR, left * share);
}

/** 10.00 am, `days` from today. */
function onDay(now, days) {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  return d.setHours(10, 0, 0, 0);
}

export function withDemoExams(exams) {
  if (!isDemo()) return exams;
  const now = Date.now();
  return [
    // Live now
    exam(1, { title: 'Physics - Class 10 Final Test', subject: 'physics', className: 'Class-10', start: now - 77 * MIN, minutes: 120, live: 120 }),
    exam(2, { title: 'Chemistry - Class 9 Final Test', subject: 'chemistry', className: 'Class-9', start: now - 37 * MIN, minutes: 120, live: 96 }),
    exam(3, { title: 'Math - Class 8 Midterm', subject: 'math', className: 'Class-8', start: now - 20 * MIN, minutes: 120, live: 64 }),
    // Today
    exam(4, { title: 'Biology Midterm', subject: 'biology', className: 'Class-10', start: laterToday(now, 2, 0.2), minutes: 60 }),
    exam(5, { title: 'English Grammar Test', subject: 'english', className: 'Class-8', type: 'written', start: laterToday(now, 4, 0.4), minutes: 90 }),
    exam(6, { title: 'Computer Science Viva', subject: 'computer science', className: 'Class-12', type: 'viva', start: laterToday(now, 6, 0.6), minutes: 30 }),
    exam(7, { title: 'Algebra Quiz', subject: 'math', className: 'Class-9', start: laterToday(now, 8, 0.8), minutes: 45 }),
    // This week
    exam(8, { title: 'Organic Chemistry Test', subject: 'chemistry', className: 'Class-12', type: 'written', start: onDay(now, 2), minutes: 120 }),
    exam(9, { title: 'React Basics', subject: 'react', className: 'Class-11', start: onDay(now, 4), minutes: 60 }),
    // This month
    exam(10, { title: 'Physics Practical Viva', subject: 'physics', className: 'Class-12', type: 'viva', start: onDay(now, 12), minutes: 30 }),
    exam(11, { title: 'Data Structures Final', subject: 'dsa', className: 'Class-11', start: onDay(now, 20), minutes: 120 }),
    ...exams,
  ];
}

const CANDIDATES = { 4: 65, 5: 48, 6: 32, 7: 54, 8: 41, 9: 58, 10: 27, 11: 73 };

/** Candidates of a mock exam, or null for a real one (mock ids must not reach the database). */
export const demoCandidates = (id) => (isDemo() && String(id).startsWith('demo-') ? CANDIDATES[id.slice(5)] ?? 0 : null);

// [attended, passed] per period, oldest first
const ATTENDANCE = [
  [130, 108], [178, 122], [142, 117], [140, 106], [268, 166], [332, 221],
  [360, 268], [253, 198], [176, 126], [150, 107], [220, 163], [238, 164],
];

/** The chart with every period filled; its labels (months, weeks, years) stay the real ones. */
export function withDemoAttendance(chart) {
  if (!isDemo()) return chart;
  const months = chart.months.map((m, i) => {
    const [attended, passed] = ATTENDANCE[i % ATTENDANCE.length];
    return { ...m, attended, passed, passRate: Math.round((passed / attended) * 100) };
  });
  const sum = (key) => months.reduce((n, m) => n + m[key], 0);
  return { ...chart, months, avgPassingRate: Math.round((sum('passed') / sum('attended')) * 100) };
}

/** Exams page, /admin/exams?demo=1: both subject cards filled. */
export const withDemoInterest = (interest) =>
  isDemo()
    ? {
        totalEnroll: 231,
        subjects: [
          { label: 'Physics', pct: 38 },
          { label: 'Math', pct: 27 },
          { label: 'Chemistry', pct: 21 },
          { label: 'English', pct: 14 },
        ],
      }
    : interest;

export const withDemoScores = (scores) =>
  isDemo()
    ? [
        { label: 'Physics', score: 82 },
        { label: 'Math', score: 64 },
        { label: 'Chemistry', score: 71 },
        { label: 'English', score: 88 },
        { label: 'Biology', score: 76 },
        { label: 'Computer Science', score: 55 },
      ]
    : scores;
