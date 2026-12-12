/*
 * Mockup behaviour only (no real data, no network). Each block runs only on
 * the page that has its elements.
 */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const params = new URLSearchParams(location.search);

  /* ---------- Mock state switcher: shows [data-when~="state"] ---------- */
  const stateSelect = $('[data-mock-state]');
  function applyState(state) {
    document.body.dataset.state = state;
    $$('[data-when]').forEach((el) => {
      el.hidden = !el.dataset.when.split(' ').includes(state);
    });
    document.dispatchEvent(new CustomEvent('mockstate', { detail: state }));
  }
  if (stateSelect) {
    const initial = params.get('state');
    if (initial && $$('option', stateSelect).some((o) => o.value === initial)) stateSelect.value = initial;
    stateSelect.addEventListener('change', () => applyState(stateSelect.value));
    applyState(stateSelect.value);
  }

  /* ---------- Modals: [data-open="id"], [data-close], Escape, focus trap ---------- */
  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';
  let lastFocus = null;
  function openModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    $$('.modal').forEach((x) => (x.hidden = true));
    lastFocus = lastFocus || document.activeElement;
    m.hidden = false;
    const first = $('[data-autofocus]', m) || $$(FOCUSABLE, m)[0];
    setTimeout(() => first && first.focus(), 30);
  }
  function closeModals() {
    $$('.modal').forEach((x) => (x.hidden = true));
    if (lastFocus) lastFocus.focus();
    lastFocus = null;
  }
  window.mock = { openModal, closeModals };
  document.addEventListener('click', (e) => {
    const opener = e.target.closest('[data-open]');
    if (opener) { e.preventDefault(); openModal(opener.dataset.open); }
    if (e.target.closest('[data-close]')) closeModals();
  });
  document.addEventListener('keydown', (e) => {
    const m = $$('.modal').find((x) => !x.hidden);
    if (!m) return;
    if (e.key === 'Escape' && !m.dataset.locked) closeModals();
    if (e.key === 'Tab') {
      const list = $$(FOCUSABLE, m).filter((el) => el.offsetParent !== null);
      if (!list.length) return;
      const i = list.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (i === -1 || i === list.length - 1)) { e.preventDefault(); list[0].focus(); }
    }
  });

  /* ---------- Exam code page ---------- */
  const codeForm = $('#code-form');
  if (codeForm) {
    const input = $('#code');
    const err = $('#code-error');
    const errText = $('#code-error-text');
    const btn = $('#code-submit');
    const showError = (msg) => {
      errText.textContent = msg;
      err.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      otp && otp.classList.add('invalid');
      codeForm.classList.remove('shake'); void codeForm.offsetWidth; codeForm.classList.add('shake');
    };
    const otp = $('#otp');
    const TAKEN = {
      'MTH-8R3D': { title: 'You’ve already taken this exam', body: 'Mathematics – Algebra Test 2. You submitted it on 11 Dec at 3:42 PM. Each student gets one attempt.', fact: 'Results are out', cta: 'See your result', href: 'done.html?state=passed' },
      'CHM-5T9X': { title: 'You’ve already taken this exam', body: 'Chemistry – Organic Basics. You submitted it on 9 Dec at 11:05 AM. Each student gets one attempt.', fact: 'Results come later', cta: 'See your submission', href: 'done.html?state=hidden' },
      'BIO-2K7W': { title: 'Your time ran out on this exam', body: 'Biology – Cells Quiz. The timer ended on 8 Dec before you pressed Submit; your saved answers were kept. If something went wrong, ask your teacher about a retake.', fact: 'Answers you saved were submitted', cta: 'See your submission', href: 'done.html?state=expired', warn: true },
    };
    $('#taken-reset') && $('#taken-reset').addEventListener('click', () => {
      $('#code-taken').hidden = true; btn.hidden = false; btn.disabled = false;
      btn.innerHTML = 'Continue <svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
      input.value = ''; otp && otp.classList.remove('ok'); render(); input.focus();
    });
    const boxes = otp ? $$('.otp-box', otp) : [];
    const ALLOWED = /[^A-HJ-KM-NP-Z2-9]/g; // no 0/O, 1/I/L, like real codes
    let isLink = false;
    function render() {
      const raw = input.value.replace(/-/g, '');
      boxes.forEach((b, i) => {
        const ch = isLink ? '•' : (raw[i] || '');
        if (b.textContent !== ch) { b.textContent = ch; b.classList.toggle('filled', !!ch); }
        b.classList.toggle('active', !isLink && i === Math.min(raw.length, boxes.length - 1));
      });
    }
    input.addEventListener('input', () => {
      const v = input.value.trim();
      isLink = /^https?:\/\//i.test(v) || /^[0-9a-f-]{36}$/i.test(v);
      if (!isLink) {
        const raw = v.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const head = raw.slice(0, 3).replace(/[^A-Z]/g, '');
        const tail = raw.slice(head.length).replace(ALLOWED, '').slice(0, 4);
        input.value = head.length === 3 ? `${head}-${tail}` : head;
      }
      err.hidden = true;
      input.removeAttribute('aria-invalid');
      otp && otp.classList.remove('invalid', 'ok');
      render();
    });
    if (otp) {
      input.addEventListener('focus', () => otp.classList.add('focused'));
      input.addEventListener('blur', () => otp.classList.remove('focused'));
      render();
      if (document.activeElement === input) otp.classList.add('focused');
    }
    codeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = input.value.trim();
      if (!code) return showError('Enter the exam code your teacher gave you.');
      if (!isLink && !/^[A-Z]{3}-[A-Z0-9]{4}$/.test(code)) return showError('That code is too short. Exam codes have 7 characters, like PHY-7K2Q.');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Checking code…';
      setTimeout(() => {
        if (code === 'PHY-7K2Q' || isLink) {
          otp && otp.classList.add('ok');
          btn.innerHTML = 'Found it <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';
          $('#code-found').hidden = false;
          setTimeout(() => (location.href = 'device-check.html'), 1100);
        } else if (TAKEN[code]) {
          // Already taken: no device check, no rules. Straight to the result.
          const t = TAKEN[code];
          btn.hidden = true;
          otp && otp.classList.add('ok');
          $('#taken-title').textContent = t.title;
          $('#taken-body').textContent = t.body;
          $('#taken-fact').textContent = t.fact;
          $('#taken-go').firstChild.textContent = t.cta + ' ';
          $('#taken-go').href = t.href;
          $('#code-taken').classList.toggle('is-warn', !!t.warn);
          $('#code-taken').hidden = false;
        } else if (code === 'ENG-4M2P') {
          location.href = 'blocked.html?state=scheduled';
        } else {
          btn.disabled = false;
          btn.innerHTML = 'Continue <svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
          showError('We couldn’t find an exam with that code. Check it with your teacher and try again.');
        }
      }, 900);
    });
  }

  /* ---------- Device check page ---------- */
  const checks = $('#checks');
  if (checks) {
    const cont = $('#continue');
    const reason = $('#continue-reason');
    const set = (key, status, text) => {
      const row = $(`[data-check="${key}"]`);
      if (!row) return;
      row.dataset.status = status;
      if (text) $('.check-detail', row).textContent = text;
      update();
    };
    function update() {
      const rows = $$('[data-check]', checks).filter((r) => !r.closest('[hidden]'));
      const pending = rows.filter((r) => r.dataset.status === 'checking' || r.dataset.status === 'idle');
      const failed = rows.filter((r) => r.dataset.status === 'fail');
      const done = rows.length - pending.length;
      $('#progress-bar').style.transform = `scaleX(${rows.length ? done / rows.length : 0})`;
      $('#progress-text').textContent = `${done} of ${rows.length} checks done`;
      const passed = rows.filter((r) => r.dataset.status === 'pass' || r.dataset.status === 'warn').length;
      const arc = $('#overall-arc'), txt = $('#overall-text');
      if (arc) arc.style.strokeDashoffset = 138 * (1 - (rows.length ? passed / rows.length : 0));
      if (txt) txt.textContent = `${passed} of ${rows.length}`;
      cont.disabled = pending.length > 0 || failed.length > 0;
      reason.textContent = failed.length
        ? `Fix “${$('.check-title', failed[0]).textContent}” to continue.`
        : pending.length
          ? (pending.some((r) => r.dataset.check === 'screen') ? 'Share your screen to finish the check.' : 'Running checks…')
          : 'Everything looks good. You can continue.';
    }
    function run(state) {
      $$('[data-check]').forEach((r) => (r.dataset.status = r.dataset.check === 'screen' ? 'idle' : 'checking'));
      update();
      const plan = [
        ['browser', 'pass', 'Chrome 131 on macOS'],
        ['camera', state === 'camera' ? 'fail' : 'pass', state === 'camera' ? 'Camera access is blocked. Click the camera icon in the address bar and choose Allow.' : 'FaceTime HD Camera · 1280 × 720'],
        ['mic', 'pass', 'MacBook Pro Microphone · we can hear you'],
        ['network', 'pass', 'Connected · server replied in 84 ms'],
      ];
      // Background checks the exam requires are not listed; one appears only when it fails.
      if (state === 'monitor') plan.push(['monitors', 'fail', 'Unplug the second monitor (or turn off extended display), then press Check again.']);
      plan.forEach(([k, s, t], i) => setTimeout(() => set(k, s, t), 500 + i * 380));
    }
    $('#share-screen').addEventListener('click', () => {
      const state = document.body.dataset.state;
      set('screen', 'checking', 'Waiting for you to pick a screen…');
      setTimeout(() => {
        if (state === 'window') set('screen', 'fail', 'You shared a window. This exam needs your entire screen: click Share again and pick “Entire screen”.');
        else set('screen', 'pass', 'Entire screen shared');
        $('#share-screen').textContent = 'Share again';
      }, 1200);
    });
    $('#recheck').addEventListener('click', () => run(document.body.dataset.state));
    document.addEventListener('mockstate', (e) => run(e.detail));
    run(document.body.dataset.state);
  }

  /* ---------- Exam details: consent -> identity -> start ---------- */
  const agree = $('#agree');
  if (agree) {
    const agreeBtn = $('#agree-continue');
    agree.addEventListener('change', () => (agreeBtn.disabled = !agree.checked));
    agreeBtn.addEventListener('click', () => {
      agreeBtn.innerHTML = '<span class="spinner"></span> Saving…';
      setTimeout(() => {
        agreeBtn.innerHTML = 'I agree, continue';
        if (document.body.dataset.state === 'noid') openModal('starting'), startCountdown();
        else openModal('identity'), idStep('turn');
      }, 600);
    });
    const idSteps = $$('[data-id-step]');
    const FACE = ['turn', 'capturing', 'face-done'];
    const CARD = ['id', 'id-review', 'sending'];
    function idStep(name) {
      idSteps.forEach((s) => (s.hidden = s.dataset.idStep !== name));
      const p1 = $('#id-progress-1'), p2 = $('#id-progress-2');
      p1.classList.toggle('active', FACE.includes(name) && name !== 'face-done');
      p1.classList.toggle('done', !FACE.includes(name) || name === 'face-done');
      p2.classList.toggle('active', CARD.includes(name));
      p2.classList.toggle('done', name === 'verified');
      $('#id-step-label').textContent = FACE.includes(name) ? 'Step 1 of 2 · Face check'
        : CARD.includes(name) ? 'Step 2 of 2 · ID card' : 'All done';
      const focus = $('[data-autofocus]', $(`[data-id-step="${name}"]`));
      if (focus) setTimeout(() => focus.focus(), 30);
    }
    $('#start-turn').addEventListener('click', () => {
      idStep('capturing');
      setTimeout(() => { idStep('face-done'); setTimeout(() => idStep('id'), 1300); }, 3200);
    });
    $('#take-photo').addEventListener('click', () => {
      $('#flash').classList.remove('flash'); void $('#flash').offsetWidth; $('#flash').classList.add('flash');
      setTimeout(() => idStep('id-review'), 350);
    });
    $('#retake').addEventListener('click', () => idStep('id'));
    $('#use-photo').addEventListener('click', () => { idStep('sending'); setTimeout(() => idStep('verified'), 1200); });
    $('#id-done').addEventListener('click', () => { openModal('starting'); startCountdown(); });
    function startCountdown() {
      let n = 3;
      const el = $('#count');
      el.textContent = n;
      const t = setInterval(() => {
        n -= 1;
        if (n <= 0) { clearInterval(t); el.textContent = 'Go'; $('#start-note').hidden = false; return; }
        el.textContent = n;
        el.classList.remove('pop-now'); void el.offsetWidth; el.classList.add('pop-now');
      }, 900);
    }
  }

  /* ---------- Exam details: time left to start ---------- */
  const closesTime = $('#closes-time');
  if (closesTime) {
    const WINDOW = 3 * 3600;          // exam open for 3 h in this demo
    const DURATION = 45 * 60;
    let left = 1 * 3600 + 42 * 60 + 10;
    const arc = $('#closes-arc'), note = $('#closes-note'), box = $('#closes');
    const tick = () => {
      const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), sec = left % 60;
      closesTime.textContent = `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      arc.style.strokeDashoffset = String(302 * (1 - left / WINDOW));
      const short = left < DURATION;
      box.classList.toggle('urgent', short);
      note.textContent = short ? `You’ll get ${Math.floor(left / 60)} min, not the full 45` : 'Start by 3:15 PM to get the full 45 min';
      note.style.color = short ? 'var(--color-black)' : 'var(--color-success)';
      left = Math.max(0, left - 1);
    };
    tick();
    setInterval(tick, 1000);
  }

  /* ---------- Blocked page: countdown to opening ---------- */
  const countdown = $('#opens-countdown');
  if (countdown) {
    let secs = 2 * 86400 + 3 * 3600 + 14 * 60 + 9;
    const pad = (n) => String(n).padStart(2, '0');
    const tick = () => {
      const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
      $('#cd-d').textContent = pad(d); $('#cd-h').textContent = pad(h); $('#cd-m').textContent = pad(m); $('#cd-s').textContent = pad(s);
      secs = Math.max(0, secs - 1);
    };
    tick();
    setInterval(tick, 1000);
  }
})();
