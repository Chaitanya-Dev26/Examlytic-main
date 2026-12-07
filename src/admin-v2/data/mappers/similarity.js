/**
 * Group-cheating check (build plan Phase 7, step 3): which pairs of students
 * in one exam answered more alike than luck allows.
 *
 * Input: admin_similarity_v1 JSON (migration 20261210000100). Output: pairs
 * and groups with a level and plain reasons, for the Results drawer.
 *
 * Clues, each scored as "how likely is this by luck" (a probability):
 *   answers  the same WRONG option on MCQs both got wrong. Each match is as
 *            likely as that wrong option is among students at the same score
 *            level, so a common trap proves nothing. Right answers never count.
 *   timing   the same question answered (same option, or started writing)
 *            within 10 s of each other. Each match is as likely as other
 *            students answering that question at that moment.
 *   wording  written answers sharing word sequences (5 words) that nobody
 *            else wrote and that aren't in the question or model answer.
 *   browser  both accounts used in one browser at the same time: near-proof.
 *   context  same small network, an unusual right/wrong pattern: support only.
 *
 *   When the exam didn't shuffle questions (answer order follows the question
 *   numbers), students of similar pace answer in step naturally, so timing is
 *   support only there (fixedOrder in the result).
 *
 * Fairness (docs/proctoring/ANTI-CHEATING-PLAN.md, rule 6):
 *   - every exam is its own baseline, and the bar is stricter when there are
 *     more pairs (the chance is multiplied by the number of pairs);
 *   - red needs two different strong clues, or near-proof: the browser
 *     clue, or 8+ matches whose chance stays under 1 in a million even after
 *     multiplying by the number of pairs;
 *     yellow is one strong clue; a shared network alone is never shown;
 *   - fewer than MIN_STUDENTS finished attempts: "not enough data".
 *
 * Pure (no React, no Supabase): tests/admin-v2-similarity.test.js.
 */

export const MIN_STUDENTS = 5;
export const TIMING_WINDOW_MS = 10_000;
const SHINGLE = 5;
const STRONG_ALPHA = 0.01; // after multiplying by the number of pairs
const NEAR_PROOF_ALPHA = 1e-6; // also after multiplying: far beyond any coincidence
const NEAR_PROOF_MATCHES = 8;
const PEER_BAND = 0.2; // score level: within 20 points
const MIN_PEERS = 6;
const SMALL_NETWORK = 5;

const norm = (v) => (v === null || v === undefined ? '' : String(v)).trim().toUpperCase();
const time = (iso) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : null;
};

/** P(X >= k) for X = number of successes among independent trials with probabilities ps. */
export function tailProbability(ps, k) {
  if (k <= 0) return 1;
  if (k > ps.length) return 0;
  // dist[c] = P(exactly c successes so far), c < k; everything >= k is "done".
  let dist = new Array(k).fill(0);
  dist[0] = 1;
  let reached = 0;
  for (const raw of ps) {
    const p = Math.min(1, Math.max(0, raw));
    const next = new Array(k).fill(0);
    for (let c = 0; c < k; c++) {
      if (!dist[c]) continue;
      next[c] += dist[c] * (1 - p);
      if (c + 1 >= k) reached += dist[c] * p;
      else next[c + 1] += dist[c] * p;
    }
    dist = next;
  }
  return Math.min(1, Math.max(0, reached));
}

/** 0.0004 -> "about 1 in 2,500". */
export function formatChance(p) {
  if (!(p > 0)) return 'less than 1 in a million';
  if (p < 1e-6) return 'less than 1 in a million';
  if (p >= 0.5) return 'likely';
  const n = 1 / p;
  const round = n >= 1000 ? Math.round(n / 100) * 100 : n >= 100 ? Math.round(n / 10) * 10 : Math.round(n);
  return `about 1 in ${round.toLocaleString('en-US')}`;
}

const tokens = (text) => String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];
function shingles(text) {
  const t = tokens(text);
  const out = new Set();
  for (let i = 0; i + SHINGLE <= t.length; i++) out.add(t.slice(i, i + SHINGLE).join(' '));
  return out;
}

/** Normalize the RPC data: questions, and per student the answers, right/wrong, events, loads. */
function prepare(data) {
  const questions = (Array.isArray(data?.questions) ? data.questions : [])
    .filter((q) => q && q.id !== undefined && q.id !== null)
    .map((q, i) => ({ id: String(q.id), index: Number.isFinite(q.index) ? q.index : i, type: q.type === 'mcq' ? 'mcq' : 'written', text: q.text || '', key: q.key || '' }));
  const qById = new Map(questions.map((q) => [q.id, q]));

  const students = (Array.isArray(data?.attempts) ? data.attempts : []).map((a) => {
    const answers = a?.answers && typeof a.answers === 'object' ? a.answers : {};
    const res = new Map((Array.isArray(a?.results) ? a.results : []).map((r) => [String(r.id), r]));
    const given = new Map();
    const correct = new Map();
    for (const q of questions) {
      const raw = answers[q.id] ?? answers[`q-${q.index}`] ?? answers[String(q.index)];
      const r = res.get(q.id);
      const answered = r ? Boolean(r.answered) : norm(raw) !== '';
      if (answered && raw !== undefined && raw !== null && String(raw).trim() !== '') given.set(q.id, String(raw));
      if (r) correct.set(q.id, Boolean(r.correct));
    }
    const gradable = questions.filter((q) => correct.has(q.id));
    const right = gradable.filter((q) => correct.get(q.id)).length;
    const events = new Map(); // qid -> [{ at, kind, value }]
    for (const e of Array.isArray(a?.events) ? a.events : []) {
      const at = time(e?.at);
      if (at === null || !qById.has(String(e.q))) continue;
      const list = events.get(String(e.q)) || [];
      list.push({ at, kind: e.kind === 'write' ? 'write' : 'choose', value: norm(e.value) });
      events.set(String(e.q), list);
    }
    const loads = (Array.isArray(a?.loads) ? a.loads : [])
      .map((l) => ({ device: l?.device_id || null, ip: l?.ip || null, from: time(l?.from), to: time(l?.to) }))
      .filter((l) => l.from !== null && l.to !== null);
    return {
      attempt_id: a?.attempt_id,
      student_id: a?.student_id,
      name: a?.user_name || 'Student',
      class_name: a?.class_name || null,
      roll_no: a?.roll_no || null,
      score: gradable.length ? right / gradable.length : null,
      given,
      correct,
      events,
      loads,
      ips: new Set(loads.map((l) => l.ip).filter(Boolean)),
    };
  });
  return { questions, qById, students };
}

/** How often each question is answered correctly, for the unusual-pattern check. */
function questionEase(questions, students) {
  const ease = new Map();
  for (const q of questions) {
    const graded = students.filter((s) => s.correct.has(q.id));
    if (graded.length) ease.set(q.id, graded.filter((s) => s.correct.get(q.id)).length / graded.length);
  }
  return ease;
}

/**
 * Hard questions right and easy ones wrong (Guttman errors, 0..1). Support only.
 * null when there is too little to judge.
 */
export function unusualPattern(student, questions, ease) {
  const qs = questions.filter((q) => student.correct.has(q.id) && ease.has(q.id));
  if (qs.length < 8) return null;
  const right = qs.filter((q) => student.correct.get(q.id));
  const wrong = qs.filter((q) => !student.correct.get(q.id));
  if (right.length < 2 || wrong.length < 2) return null;
  let errors = 0;
  for (const r of right) for (const w of wrong) if (ease.get(r.id) < ease.get(w.id)) errors += 1;
  return errors / (right.length * wrong.length);
}

function peersOf(students, a, b) {
  const mid = ((a.score ?? 0) + (b.score ?? 0)) / 2;
  const others = students.filter((s) => s !== a && s !== b);
  const band = others.filter((s) => s.score !== null && Math.abs(s.score - mid) <= PEER_BAND);
  if (band.length >= MIN_PEERS) return band;
  return [...others].sort((x, y) => Math.abs((x.score ?? 0) - mid) - Math.abs((y.score ?? 0) - mid)).slice(0, MIN_PEERS);
}

/** Same wrong options, weighed by how common each wrong option is among peers. */
function answersClue(a, b, students, questions) {
  const peers = peersOf(students, a, b);
  const ps = [];
  const matches = [];
  for (const q of questions) {
    if (q.type !== 'mcq') continue;
    if (a.correct.get(q.id) !== false || b.correct.get(q.id) !== false) continue;
    const va = norm(a.given.get(q.id));
    const vb = norm(b.given.get(q.id));
    if (!va || !vb) continue;
    const counts = new Map();
    let wrong = 0;
    for (const p of peers) {
      if (p.correct.get(q.id) !== false) continue;
      const v = norm(p.given.get(q.id));
      if (!v) continue;
      counts.set(v, (counts.get(v) || 0) + 1);
      wrong += 1;
    }
    const m = Math.max(3, counts.size);
    const alpha = 0.5;
    const denom = wrong + alpha * m;
    let p = (m - counts.size) * (alpha / denom) ** 2;
    for (const c of counts.values()) p += ((c + alpha) / denom) ** 2;
    ps.push(p);
    if (va === vb) matches.push({ q, value: va, peersWithIt: counts.get(va) || 0, peers: peers.length });
  }
  return { ps, matches, chance: tailProbability(ps, matches.length) };
}

function eventsMatch(ea, eb) {
  for (const x of ea) {
    for (const y of eb) {
      if (Math.abs(x.at - y.at) > TIMING_WINDOW_MS) continue;
      if (x.kind === 'write' && y.kind === 'write') return { x, y };
      if (x.kind === 'choose' && y.kind === 'choose' && x.value && x.value === y.value) return { x, y };
    }
  }
  return null;
}

/** Spearman correlation of a student's answering order with the question numbers (null: too few). */
function orderCorrelation(student, questions) {
  const firsts = questions
    .filter((q) => student.events.has(q.id))
    .map((q) => ({ index: q.index, at: Math.min(...student.events.get(q.id).map((e) => e.at)) }));
  const n = firsts.length;
  if (n < 5) return null;
  const byIndex = [...firsts].sort((x, y) => x.index - y.index);
  const rankAt = new Map([...firsts].sort((x, y) => x.at - y.at).map((f, i) => [f, i]));
  const d2 = byIndex.reduce((sum, f, i) => sum + (i - rankAt.get(f)) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

/** True when most students answered in question-number order (shuffle was off). */
export function isFixedOrder(students, questions) {
  const rs = students.map((s) => orderCorrelation(s, questions)).filter((r) => r !== null).sort((x, y) => x - y);
  if (rs.length < 3) return false;
  return rs[Math.floor(rs.length / 2)] >= 0.7;
}

/** Same question answered within seconds, weighed by how many others answered it at that moment. */
function timingClue(a, b, students, questions) {
  if (!a.events.size || !b.events.size) return null;
  const others = students.filter((s) => s !== a && s !== b && s.events.size);
  const ps = [];
  const matches = [];
  for (const q of questions) {
    const ea = a.events.get(q.id);
    const eb = b.events.get(q.id);
    if (!ea || !eb) continue;
    const withQ = others.filter((s) => s.events.has(q.id));
    let p;
    if (withQ.length >= 3) {
      const ca = withQ.filter((s) => eventsMatch(ea, s.events.get(q.id))).length;
      const cb = withQ.filter((s) => eventsMatch(eb, s.events.get(q.id))).length;
      p = ((ca + 0.5) / (withQ.length + 1) + (cb + 0.5) / (withQ.length + 1)) / 2;
    } else {
      p = 0.5; // too few others to know what's normal: assume it's common
    }
    ps.push(p);
    const hit = eventsMatch(ea, eb);
    if (hit) matches.push({ q, deltaMs: hit.y.at - hit.x.at, value: hit.x.kind === 'choose' ? hit.x.value : null });
  }
  if (!ps.length) return null;
  const aFirst = matches.filter((m) => m.deltaMs > 0).length;
  const bFirst = matches.filter((m) => m.deltaMs < 0).length;
  const leader = matches.length >= 3 && aFirst >= 0.7 * matches.length ? 'a' : matches.length >= 3 && bFirst >= 0.7 * matches.length ? 'b' : null;
  return { ps, matches, chance: tailProbability(ps, matches.length), leader };
}

/** Written answers sharing word sequences nobody else wrote. */
function wordingClue(a, b, questions, shingleIndex) {
  const hits = [];
  for (const q of questions) {
    if (q.type !== 'written') continue;
    const idx = shingleIndex.get(q.id);
    if (!idx || idx.answered < 4) continue; // too few answers to know what's rare
    const sa = idx.byStudent.get(a);
    const sb = idx.byStudent.get(b);
    if (!sa || !sb) continue;
    let shared = 0;
    for (const s of sa) if (sb.has(s) && idx.count.get(s) === 2 && !idx.excluded.has(s)) shared += 1;
    if (shared > 0) hits.push({ q, shared });
  }
  const total = hits.reduce((n, h) => n + h.shared, 0);
  return { hits, total, strong: hits.some((h) => h.shared >= 8) || total >= 12, some: total >= 3 };
}

function buildShingleIndex(questions, students) {
  const index = new Map();
  for (const q of questions) {
    if (q.type !== 'written') continue;
    const excluded = new Set([...shingles(q.text), ...shingles(q.key)]);
    const byStudent = new Map();
    const count = new Map();
    for (const s of students) {
      const text = s.given.get(q.id);
      if (!text) continue;
      const set = shingles(text);
      byStudent.set(s, set);
      for (const sh of set) count.set(sh, (count.get(sh) || 0) + 1);
    }
    index.set(q.id, { excluded, byStudent, count, answered: byStudent.size });
  }
  return index;
}

/** Both accounts used in one browser at overlapping times. */
function sameBrowserAtOnce(a, b) {
  for (const x of a.loads) {
    if (!x.device) continue;
    for (const y of b.loads) if (y.device === x.device && x.from <= y.to && y.from <= x.to) return true;
  }
  return false;
}

const secs = (ms) => {
  const s = Math.abs(ms) / 1000;
  return s < 1 ? 'under a second' : `${Math.round(s)} s`;
};
const qLabel = (q) => `Q${q.index + 1}`;
const list = (xs, max = 5) => (xs.length > max ? `${xs.slice(0, max).join(', ')}, …` : xs.join(', '));

const publicStudent = (s, extra = {}) => ({
  attempt_id: s.attempt_id,
  student_id: s.student_id,
  name: s.name,
  class_name: s.class_name,
  roll_no: s.roll_no,
  score: s.score === null ? null : Math.round(s.score * 100),
  ...extra,
});

/**
 * -> { status: 'ok' | 'not_enough', message, students, pairsChecked,
 *      withTiming, fixedOrder, pairs[], groups[] }
 * pair: { id, level: 'red'|'yellow', a, b, clues[{ kind, strength, title,
 *         detail }], leader, compare[{ q, a, b, note }] }
 * group: { id, level, members[], pairIds[] }
 */
export function analyzeSimilarity(data) {
  const { questions, students } = prepare(data);
  const withTiming = students.filter((s) => s.events.size).length;
  const base = { students: students.length, withTiming, pairs: [], groups: [] };
  if (students.length < MIN_STUDENTS) {
    return {
      ...base,
      status: 'not_enough',
      pairsChecked: 0,
      message: `Not enough data to judge: at least ${MIN_STUDENTS} finished attempts are needed (this exam has ${students.length}).`,
    };
  }

  const nPairs = (students.length * (students.length - 1)) / 2;
  const ease = questionEase(questions, students);
  const unusual = new Map(students.map((s) => [s, unusualPattern(s, questions, ease)]));
  const shingleIndex = buildShingleIndex(questions, students);
  const fixedOrder = isFixedOrder(students, questions);
  const ipCount = new Map();
  for (const s of students) for (const ip of s.ips) ipCount.set(ip, (ipCount.get(ip) || 0) + 1);

  const pairs = [];
  for (let i = 0; i < students.length; i++) {
    for (let j = i + 1; j < students.length; j++) {
      const a = students[i];
      const b = students[j];
      const clues = [];
      const strong = new Set();
      let nearProof = false;
      const compare = new Map(); // qid -> row

      const ans = answersClue(a, b, students, questions);
      const ansAdj = ans.chance * nPairs;
      if (ans.matches.length >= 3 && ansAdj < STRONG_ALPHA) {
        strong.add('answers');
        if (ans.matches.length >= NEAR_PROOF_MATCHES && ansAdj < NEAR_PROOF_ALPHA) nearProof = true;
        const rare = ans.matches.filter((m) => m.peersWithIt <= 1).length;
        clues.push({
          kind: 'answers',
          strength: 'strong',
          title: `Same wrong option on ${ans.matches.length} of ${ans.ps.length} questions both got wrong`,
          detail: `${rare ? `${rare} of them almost nobody else at their score level chose. ` : ''}Chance by luck: ${formatChance(ans.chance)}.`,
        });
      }
      for (const m of ans.matches) {
        compare.set(m.q.id, {
          q: m.q,
          note: m.peers ? `Same wrong option; ${m.peersWithIt} of ${m.peers} similar students chose it` : 'Same wrong option',
        });
      }

      const tim = timingClue(a, b, students, questions);
      if (tim) {
        const timAdj = tim.chance * nPairs;
        if (tim.matches.length >= 3 && timAdj < STRONG_ALPHA && fixedOrder) {
          clues.push({
            kind: 'timing',
            strength: 'support',
            title: `Answered ${tim.matches.length} questions within ${TIMING_WINDOW_MS / 1000} s of each other`,
            detail: "This exam didn't shuffle questions, so students working at the same pace often answer in step. Context only.",
          });
        } else if (tim.matches.length >= 3 && timAdj < STRONG_ALPHA) {
          strong.add('timing');
          if (tim.matches.length >= NEAR_PROOF_MATCHES && timAdj < NEAR_PROOF_ALPHA) nearProof = true;
          clues.push({
            kind: 'timing',
            strength: 'strong',
            title: `Answered ${tim.matches.length} questions within ${TIMING_WINDOW_MS / 1000} s of each other`,
            detail: `Their question orders differ, and other students rarely answered these at the same moment. Chance by luck: ${formatChance(tim.chance)}.`,
          });
        }
        for (const m of tim.matches) {
          const first = m.deltaMs > 0 ? a.name : m.deltaMs < 0 ? b.name : null;
          const row = compare.get(m.q.id) || { q: m.q, note: '' };
          row.note = [row.note, `Answered ${secs(m.deltaMs)} apart${first ? `, ${first} first` : ''}`].filter(Boolean).join(' · ');
          compare.set(m.q.id, row);
        }
      }

      const words = wordingClue(a, b, questions, shingleIndex);
      if (words.strong) {
        strong.add('wording');
        clues.push({
          kind: 'wording',
          strength: 'strong',
          title: `Written answers share wording nobody else used (${list(words.hits.map((h) => qLabel(h.q)))})`,
          detail: 'Whole phrases match that are not in the question or the model answer. The same AI tool can also cause this; compare the answers.',
        });
      }
      for (const h of words.hits) {
        const row = compare.get(h.q.id) || { q: h.q, note: '' };
        row.note = [row.note, `${h.shared} shared ${h.shared === 1 ? 'phrase' : 'phrases'} nobody else wrote`].filter(Boolean).join(' · ');
        compare.set(h.q.id, row);
      }

      const browser = sameBrowserAtOnce(a, b);
      if (browser) {
        clues.push({
          kind: 'browser',
          strength: 'strong',
          title: 'Both accounts used in one browser at the same time',
          detail: 'One person may have taken the exam for both accounts.',
        });
      }

      const level = browser || nearProof || strong.size >= 2 ? 'red' : strong.size === 1 ? 'yellow' : null;
      if (!level) continue;

      // Supporting context (never a level on its own).
      if (!strong.has('answers') && ans.matches.length >= 2 && ans.chance < 0.01) {
        clues.push({ kind: 'answers', strength: 'support', title: `Also ${ans.matches.length} same wrong options`, detail: `Chance by luck: ${formatChance(ans.chance)}.` });
      }
      if (!strong.has('wording') && words.some) {
        clues.push({ kind: 'wording', strength: 'support', title: 'Some shared wording in written answers', detail: `${words.total} phrases nobody else wrote.` });
      }
      const sharedIp = [...a.ips].find((ip) => b.ips.has(ip) && (ipCount.get(ip) || 0) <= SMALL_NETWORK);
      if (sharedIp) {
        clues.push({ kind: 'network', strength: 'support', title: 'Same small network', detail: `${ipCount.get(sharedIp)} students in this exam used it (a hotspot or home Wi-Fi). Context only.` });
      }
      for (const s of [a, b]) {
        const u = unusual.get(s);
        if (u !== null && u >= 0.6) {
          clues.push({ kind: 'pattern', strength: 'support', title: `${s.name}: unusual right / wrong pattern`, detail: 'Got harder questions right while missing easier ones. Supporting only.' });
        }
      }

      const leader = tim?.leader === 'a' ? a.name : tim?.leader === 'b' ? b.name : null;
      pairs.push({
        id: `${a.attempt_id}:${b.attempt_id}`,
        level,
        a: publicStudent(a),
        b: publicStudent(b),
        clues,
        leader,
        compare: [...compare.values()]
          .sort((x, y) => x.q.index - y.q.index)
          .map((row) => ({
            q: { id: row.q.id, index: row.q.index, type: row.q.type, text: row.q.text, key: row.q.type === 'mcq' ? norm(row.q.key) : '' },
            a: a.given.get(row.q.id) || '',
            b: b.given.get(row.q.id) || '',
            note: row.note,
          })),
      });
    }
  }

  pairs.sort((x, y) => (x.level === y.level ? 0 : x.level === 'red' ? -1 : 1));
  return { ...base, status: 'ok', pairsChecked: nPairs, message: null, fixedOrder, pairs, groups: groupPairs(pairs) };
}

/** Linked pairs become one group (a WhatsApp group of 4 is one case, not 6). */
export function groupPairs(pairs) {
  const parent = new Map();
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const people = new Map();
  for (const p of pairs) {
    for (const s of [p.a, p.b]) {
      if (!parent.has(s.attempt_id)) parent.set(s.attempt_id, s.attempt_id);
      people.set(s.attempt_id, s);
    }
    parent.set(find(p.a.attempt_id), find(p.b.attempt_id));
  }
  const groups = new Map();
  for (const p of pairs) {
    const root = find(p.a.attempt_id);
    const g = groups.get(root) || { id: root, level: 'yellow', members: new Map(), pairIds: [] };
    g.members.set(p.a.attempt_id, people.get(p.a.attempt_id));
    g.members.set(p.b.attempt_id, people.get(p.b.attempt_id));
    g.pairIds.push(p.id);
    if (p.level === 'red') g.level = 'red';
    groups.set(root, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, members: [...g.members.values()].sort((x, y) => x.name.localeCompare(y.name)) }))
    .sort((x, y) => (x.level === y.level ? y.members.length - x.members.length : x.level === 'red' ? -1 : 1));
}
