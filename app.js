(() => {
  'use strict';

  const ALL = window.QUESTIONS || [];
  const MIN_ID = Math.min(...ALL.map(q => q.id));
  const MAX_ID = Math.max(...ALL.map(q => q.id));
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  const app = document.getElementById('app');

  /* ---------- Helpers ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const shuffle = arr => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const fmtTime = ms => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, '0')}`;
  };
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const kbd = k => h('kbd', { class: 'kbd-hint' }, k);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* ---------- Theme ---------- */
  const root = document.documentElement;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : mq.matches);
  const themeBtn = document.getElementById('theme-toggle');
  const syncTheme = () => {
    root.classList.toggle('is-dark', isDark());
    themeBtn.setAttribute('aria-label', isDark() ? 'Switch to light theme' : 'Switch to dark theme');
  };
  mq.addEventListener('change', syncTheme);
  syncTheme();
  themeBtn.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    syncTheme();
  });

  /* ---------- Settings (kept in memory for this visit only) ---------- */
  const settings = {
    tab: 'quiz',
    quiz: { count: 25, order: 'shuffle', feedback: 'instant', from: MIN_ID, to: MAX_ID },
    cards: { count: 25, order: 'shuffle', showChoices: true, from: MIN_ID, to: MAX_ID },
    exam: { count: 50, order: 'shuffle', minutes: 50, from: MIN_ID, to: MAX_ID },
  };

  /* ---------- Session state ---------- */
  let session = null;   // active quiz/exam/cards session
  let keyHandler = null;
  let timerId = null;

  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
  }

  function makeItem(q) {
    const idx = q.choices.map((_, i) => i);
    return { q, order: q.fixedOrder ? idx : shuffle(idx), picked: null };
  }

  function pickQuestions(cfg) {
    const pool = ALL.filter(q => q.id >= cfg.from && q.id <= cfg.to);
    const n = cfg.count === 'all' ? pool.length : Math.min(cfg.count, pool.length);
    if (cfg.order === 'shuffle') return shuffle(pool).slice(0, n);
    return pool.slice(0, n);
  }

  /* ---------- Motion helpers ---------- */
  const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const calm = () => reducedMq.matches;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // A small drawn check or cross; its stroke draws in when it first appears.
  function glyph(kind) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', `glyph glyph-${kind}`);
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', kind === 'ok' ? 'M3 8.5l3.2 3.2L13 4.8' : 'M4 4l8 8M12 4l-8 8');
    path.setAttribute('pathLength', '1');
    svg.append(path);
    return svg;
  }
  // Animate a number from `from` to `to`; jumps straight there under reduced motion.
  function countUp(el, from, to, ms, fmt = v => String(v)) {
    if (calm() || from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now();
    const step = now => {
      const k = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(Math.round(from + (to - from) * e));
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    el.textContent = fmt(from);
    requestAnimationFrame(step);
  }
  // Replay a one-shot animation class on an element.
  function replay(el, cls) {
    if (!el || calm()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  // Segmented controls and tabs share one sliding marker: it takes the new option's size at
  // once, starts scaled to the old one and travels by transform alone.
  const prevMarker = {};
  function placeMarkers(scope) {
    scope.querySelectorAll('[data-marker]').forEach(group => {
      const key = group.dataset.marker;
      const ind = group.querySelector(':scope > .marker');
      const opts = [...group.querySelectorAll(':scope > button')];
      const cur = opts.findIndex(b => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true');
      if (!ind || cur < 0) return;
      const box = b => ({ x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight });
      const to = box(opts[cur]);
      const prev = prevMarker[key];
      const set = (b, sx, animate) => {
        ind.style.transition = animate ? '' : 'none';
        ind.style.width = `${to.w}px`;
        ind.style.height = `${to.h}px`;
        ind.style.transform = `translate(${b.x}px, ${b.y}px) scaleX(${sx})`;
      };
      if (prev && prev.label !== opts[cur].textContent && !calm()) {
        set(prev.box, prev.box.w / to.w, false);
        ind.getBoundingClientRect();
        requestAnimationFrame(() => set(to, 1, true));
      } else {
        set(to, 1, false);
      }
      prevMarker[key] = { box: to, label: opts[cur].textContent };
    });
  }
  window.addEventListener('resize', () => {
    app.querySelectorAll('[data-marker]').forEach(g => { delete prevMarker[g.dataset.marker]; });
    placeMarkers(app);
  });

  function setView(node, onKey, enter) {
    keyHandler = onKey || null;
    if (enter && !calm()) node.classList.add(`view-in-${enter}`);
    app.replaceChildren(node);
    placeMarkers(node);
  }

  function scrollTop() {
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  window.addEventListener('beforeunload', e => {
    if (session && !session.done && session.items.some(it => it.picked != null || it.known != null)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  document.addEventListener('keydown', e => {
    if (!keyHandler || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (keyHandler(e) === true) e.preventDefault();
  });

  function confirmQuit() {
    if (!session || session.done) return true;
    const started = session.items.some(it => it.picked != null || it.known != null);
    return !started || window.confirm('End this session? Your answers so far will be lost.');
  }

  function goHome() {
    if (!confirmQuit()) return;
    stopTimer();
    session = null;
    homeEnter = 'fade';
    renderHome();
    scrollTop();
  }
  document.getElementById('brand').addEventListener('click', goHome);

  /* ====================================================================
     HOME
     ==================================================================== */
  const TABS = [
    { id: 'quiz', label: 'Quiz', sub: 'Pick and score', start: 'quiz' },
    { id: 'cards', label: 'Flashcards', sub: 'Reveal and self-check', start: 'flashcards' },
    { id: 'exam', label: 'Timed exam', sub: 'Answer on the clock', start: 'exam' },
  ];
  let entered = false;      // the home entrance plays once per visit
  let prevTab = null;       // to cross-fade the panel when the mode changes
  let homeEnter = null;     // how home enters when coming back from a session

  function seg(options, current, onPick, label) {
    return h('div', { class: 'seg', role: 'group', 'aria-label': label, 'data-marker': `seg:${label}` },
      h('span', { class: 'marker', 'aria-hidden': 'true' }),
      options.map(([value, text]) => h('button', {
        type: 'button',
        'aria-pressed': String(value === current),
        onclick: () => onPick(value),
      }, text)));
  }

  function renderHome() {
    const cfg = settings[settings.tab];
    const rerender = () => renderHome();

    const tabChanged = prevTab != null && prevTab !== settings.tab;
    prevTab = settings.tab;
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Study mode', 'data-marker': 'tabs' },
      h('span', { class: 'marker tab-ind', 'aria-hidden': 'true' }),
      TABS.map(t => h('button', {
        type: 'button', role: 'tab', class: 'tab', id: `tab-${t.id}`,
        'aria-selected': String(t.id === settings.tab),
        'aria-controls': 'mode-panel',
        onclick: () => { if (settings.tab !== t.id) { settings.tab = t.id; rerender(); } },
      }, t.label, h('small', null, t.sub))));

    const pool = ALL.filter(q => q.id >= cfg.from && q.id <= cfg.to).length;
    const n = cfg.count === 'all' ? pool : Math.min(cfg.count, pool);
    const rangeValid = cfg.from <= cfg.to && pool > 0;

    const countField = h('div', { class: 'field' },
      h('span', { class: 'field-label' }, 'Number of questions'),
      seg([[10, '10'], [25, '25'], [50, '50'], [100, '100'], ['all', 'All']], cfg.count, v => {
        cfg.count = v;
        if (settings.tab === 'exam') {
          const p = ALL.filter(q => q.id >= cfg.from && q.id <= cfg.to).length;
          cfg.minutes = v === 'all' ? p : Math.min(v, p);
        }
        rerender();
      }, 'Number of questions'));

    const orderField = h('div', { class: 'field' },
      h('span', { class: 'field-label' }, 'Question order'),
      seg([['shuffle', 'Shuffled'], ['original', 'As numbered']], cfg.order, v => { cfg.order = v; rerender(); }, 'Question order'),
      h('div', { class: 'field-hint' }, 'Answer choices are shuffled too, except on true/false and “all of these” questions.'));

    const numInput = (key, labelText) => h('label', { class: 'range-label', for: `range-${key}` },
      labelText,
      h('input', {
        id: `range-${key}`, class: 'num', type: 'number', inputmode: 'numeric', min: MIN_ID, max: MAX_ID, value: cfg[key],
        onchange: e => {
          const v = parseInt(e.target.value, 10);
          cfg[key] = Number.isFinite(v) ? Math.min(MAX_ID, Math.max(MIN_ID, v)) : (key === 'from' ? MIN_ID : MAX_ID);
          rerender();
        },
      }));

    const rangeField = h('div', { class: 'field', style: 'margin-bottom:0' },
      h('span', { class: 'field-label' }, 'Question range'),
      h('div', { class: 'row' }, numInput('from', 'From number'), numInput('to', 'To number')),
      rangeValid
        ? h('div', { class: 'field-hint' }, `${pool} questions in this range. The study sheet numbers them ${MIN_ID} to ${MAX_ID}.`)
        : h('div', { class: 'error' }, 'No questions in that range. Set the first number lower than the second.'));

    let body;
    if (settings.tab === 'quiz') {
      body = [
        h('p', { class: 'panel-lead' }, 'Pick an answer for each question and see your score.'),
        countField, orderField,
        h('div', { class: 'field' },
          h('span', { class: 'field-label' }, 'When to show answers'),
          seg([['instant', 'After each question'], ['end', 'At the end']], cfg.feedback, v => { cfg.feedback = v; rerender(); }, 'When to show answers')),
        rangeField,
      ];
    } else if (settings.tab === 'cards') {
      body = [
        h('p', { class: 'panel-lead' }, 'Read the question, reveal the answer, then mark whether you knew it.'),
        countField, orderField,
        h('div', { class: 'field' },
          h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: cfg.showChoices, onchange: e => { cfg.showChoices = e.target.checked; } }),
            h('span', { class: 'check-text' }, 'Show the answer choices with the question',
              h('div', { class: 'field-hint' }, 'Useful for “which of the following” questions.')))),
        rangeField,
      ];
    } else {
      body = [
        h('p', { class: 'panel-lead' }, 'Answer before the timer runs out. The exam hands itself in at zero, and answers show at the end.'),
        countField,
        h('div', { class: 'field' },
          h('label', { class: 'field-label', for: 'exam-min' }, 'Time limit in minutes'),
          h('div', { class: 'row' },
            h('input', {
              id: 'exam-min', class: 'num', type: 'number', inputmode: 'numeric', min: 1, max: 600, value: cfg.minutes,
              onchange: e => {
                const v = parseInt(e.target.value, 10);
                cfg.minutes = Number.isFinite(v) ? Math.min(600, Math.max(1, v)) : 1;
                e.target.value = cfg.minutes;
                rerender();
              },
            }),
            h('span', { class: 'muted' }, n ? `About ${Math.round((cfg.minutes * 60) / n)} seconds a question` : ''))),
        orderField, rangeField,
      ];
    }

    const tabInfo = TABS.find(t => t.id === settings.tab);
    const start = h('button', {
      type: 'button', class: 'btn btn-primary btn-block', disabled: !rangeValid,
      onclick: () => startSession(settings.tab),
    }, `Start ${n}-question ${tabInfo.start}`);

    const shortcuts = settings.tab === 'cards'
      ? h('div', { class: 'shortcuts kbd-hint' }, 'Keys: ', kbd('Space'), ' reveal · ', kbd('←'), ' missed it · ', kbd('→'), ' got it')
      : h('div', { class: 'shortcuts kbd-hint' }, 'Keys: ', kbd('1'), '–', kbd('4'), ' or ', kbd('A'), '–', kbd('D'), ' pick · ', kbd('Enter'), ' next', settings.tab === 'quiz' && cfg.feedback === 'instant' ? '' : [' · ', kbd('←'), ' ', kbd('→'), ' move between questions']);

    const firstVisit = !entered;
    entered = true;
    const view = h('div', { class: firstVisit ? 'enter' : null },
      h('section', { class: 'hero', 'aria-labelledby': 'home-h' },
        h('h1', { id: 'home-h' }, h('span', { class: 'h1-mask' }, h('span', null, 'Health and wellness exam practice'))),
        h('p', { class: 'enter-up enter-d1' }, h('strong', null, `${ALL.length} review questions with answers.`), ' Study them as a quiz, as flashcards or as an exam on the clock.')),
      h('div', { class: 'enter-up enter-d2' }, tabs),
      h('section', { class: 'panel enter-up enter-d3', role: 'tabpanel', id: 'mode-panel', 'aria-labelledby': `tab-${settings.tab}` },
        body,
        h('div', { class: 'start-row' }, start, shortcuts)));

    if (tabChanged && !calm()) view.querySelector('.panel').classList.add('panel-swap');
    setView(view, e => {
      if (e.key === 'Enter' && rangeValid && document.activeElement === document.body) { startSession(settings.tab); return true; }
    }, homeEnter);
    homeEnter = null;
  }

  /* ====================================================================
     START
     ==================================================================== */
  function startSession(mode, questions, opts = {}) {
    const cfg = settings[mode];
    const qs = questions || pickQuestions(cfg);
    if (!qs.length) return;
    session = {
      mode,
      feedback: mode === 'exam' ? 'end' : (mode === 'quiz' ? cfg.feedback : null),
      showChoices: cfg.showChoices,
      items: qs.map(makeItem),
      idx: 0,
      done: false,
      startedAt: Date.now(),
      enter: 'fade',   // how the next render enters: fade | forward | back
      prog: 0,         // last progress fraction drawn, so the bar grows from it
    };
    if (mode === 'exam') {
      const minutes = opts.minutes || cfg.minutes;
      session.limitMs = minutes * 60000;
      session.endAt = Date.now() + session.limitMs;
      stopTimer();
      timerId = setInterval(tick, 250);
    }
    if (mode === 'cards') renderCard();
    else renderQuestion();
    scrollTop();
  }

  function tick() {
    if (!session || session.mode !== 'exam' || session.done) return stopTimer();
    const left = session.endAt - Date.now();
    const el = document.getElementById('timer');
    if (el) {
      const txt = fmtTime(left);
      if (txt !== el.textContent && left <= 10000 && left > 0) replay(el, 'tick');
      el.textContent = txt;
      el.classList.toggle('low', left <= 5 * 60000 && left > 60000);
      el.classList.toggle('critical', left <= 60000);
    }
    if (left <= 0) finishQuiz(true);
  }

  /* ====================================================================
     QUIZ / EXAM
     ==================================================================== */
  function sessionHead(statsNodes) {
    const label = session.mode === 'exam' ? 'Timed exam' : session.mode === 'cards' ? 'Flashcards' : 'Quiz';
    return h('div', { class: 'session-head' },
      h('div', { class: 'session-title' }, label),
      h('div', { class: 'session-stats' }, statsNodes,
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: goHome }, 'End session')));
  }

  function progressBar(done, total) {
    const s = session;
    const to = done / total;
    const from = calm() ? to : (s.prog ?? to);
    s.prog = to;
    const bar = h('span', { style: `transform:scaleX(${from})` });
    if (from !== to) requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = `scaleX(${to})`; }));
    return h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done, 'aria-label': 'Progress' }, bar);
  }

  // A score pill whose number bumps when it changes.
  function statPill(cls, title, sym, value, key) {
    const s = session;
    s.lastStats = s.lastStats || {};
    const changed = s.lastStats[key] != null && s.lastStats[key] !== value;
    s.lastStats[key] = value;
    return h('span', { class: `pill ${cls}${changed && !calm() ? ' bump' : ''}`, title }, `${sym} ${value}`);
  }

  function renderQuestion() {
    const s = session;
    const item = s.items[s.idx];
    const { q } = item;
    const total = s.items.length;
    const instant = s.feedback === 'instant';
    const answered = item.picked != null;
    const locked = instant && answered;
    const isLast = s.idx === total - 1;

    // Stats
    let stats;
    if (instant) {
      const right = s.items.filter(it => it.picked != null && it.picked === it.q.answer).length;
      const wrong = s.items.filter(it => it.picked != null && it.picked !== it.q.answer).length;
      stats = [statPill('ok', 'Correct', '✓', right, 'right'), statPill('bad', 'Incorrect', '✗', wrong, 'wrong')];
    } else if (s.mode === 'exam') {
      stats = [h('span', { class: 'pill timer', id: 'timer', 'aria-label': 'Time remaining' }, fmtTime(s.endAt - Date.now()))];
    } else {
      stats = [statPill('', 'Answered', '', `${s.items.filter(it => it.picked != null).length}/${total}`, 'answered')];
    }

    const just = s.justPicked === s.idx;
    s.justPicked = null;
    const choiceList = h('ul', { class: `choices${just ? ' just' : ''}`, role: 'list' },
      item.order.map((ci, pos) => {
        let cls = 'choice';
        let mark = null;
        if (locked) {
          if (ci === q.answer) { cls += ' correct'; mark = glyph('ok'); }
          else if (ci === item.picked) { cls += ' wrong'; mark = glyph('bad'); }
          else cls += ' dim';
        } else if (ci === item.picked) cls += ' selected';
        if (just && ci === item.picked) cls += ' picked';
        return h('li', null, h('button', {
          type: 'button', class: cls, disabled: locked,
          'aria-pressed': String(ci === item.picked),
          onclick: () => pick(ci),
        },
        h('span', { class: 'letter', 'aria-hidden': 'true' }, LETTERS[pos]),
        h('span', { class: 'text' }, q.choices[ci]),
        mark && h('span', { class: 'mark', 'aria-hidden': 'true' }, mark)));
      }));

    let feedback = null;
    if (locked) {
      const ok = item.picked === q.answer;
      feedback = h('div', { class: `feedback ${ok ? 'ok' : 'bad'}${just ? ' just' : ''}`, role: 'status' },
        glyph(ok ? 'ok' : 'bad'),
        h('div', null, ok ? 'Correct' : ['Not quite. ', h('span', null, 'The answer is ', h('b', null, q.choices[q.answer].replace(/[.!?]$/, '')), '.')]));
    }

    // Actions
    let actions;
    if (instant) {
      actions = h('div', { class: 'actions' },
        h('span', { class: 'hint-text' }, answered ? h('span', { class: 'kbd-hint' }, 'Press ', kbd('Enter')) : 'Pick an answer'),
        h('span', { class: 'spacer' }),
        h('button', {
          type: 'button', class: `btn btn-primary${just ? ' ready' : ''}`, disabled: !answered, id: 'next-btn',
          onclick: next,
        }, isLast ? 'See results' : ['Next', h('span', { class: 'wide-only' }, ' question')]));
    } else {
      actions = h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn', disabled: s.idx === 0, onclick: () => go(s.idx - 1) }, 'Previous', h('span', { class: 'wide-only' }, ' question')),
        h('span', { class: 'spacer' }),
        isLast
          ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => submit() }, s.mode === 'exam' ? 'Hand in exam' : 'Hand in quiz')
          : h('button', { type: 'button', class: 'btn btn-primary', onclick: () => go(s.idx + 1) }, 'Next', h('span', { class: 'wide-only' }, ' question')));
    }

    let overview = null;
    if (!instant) {
      overview = h('details', { class: 'overview', open: s.overviewOpen || null, ontoggle: e => { s.overviewOpen = e.target.open; } },
        h('summary', null, `All questions (${s.items.filter(it => it.picked != null).length}/${total} answered)`),
        h('div', { class: 'grid-nav' },
          s.items.map((it, i) => h('button', {
            type: 'button',
            class: [it.picked != null && 'answered', i === s.idx && 'current', just && i === s.idx && 'just'].filter(Boolean).join(' '),
            'aria-label': `Question ${i + 1}${it.picked != null ? ', answered' : ''}`,
            'aria-current': i === s.idx ? 'step' : null,
            onclick: () => go(i),
          }, i + 1))),
        !isLast && h('div', { class: 'submit-early' },
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => submit() }, s.mode === 'exam' ? 'Hand in the exam now' : 'Hand in the quiz now')));
    }

    const done = instant ? s.items.filter(it => it.picked != null).length : s.idx;
    const enter = s.enter;
    s.enter = null;
    const slide = enter === 'forward' || enter === 'back' ? ` slide-${enter}` : '';
    setView(h('div', null,
      sessionHead(stats),
      progressBar(instant ? done : s.idx + 1, total),
      h('article', { class: `card${calm() ? '' : slide}`, 'aria-live': 'polite' },
        h('div', { class: 'q-meta' }, `Question ${s.idx + 1} of ${total}`, h('span', { class: 'mono' }, `#${q.id}`)),
        h('h2', { class: 'q-prompt' }, q.prompt),
        choiceList,
        feedback),
      actions,
      overview),
    onQuizKey, enter === 'fade' ? 'fade' : null);

    if (locked) document.getElementById('next-btn')?.focus({ preventScroll: true });
  }

  function pick(ci) {
    const s = session;
    const item = s.items[s.idx];
    if (s.feedback === 'instant' && item.picked != null) return;
    if (item.picked === ci) return;
    item.picked = ci;
    s.justPicked = s.idx;
    renderQuestion();
  }

  function go(i) {
    if (i < 0 || i >= session.items.length || i === session.idx) return;
    session.enter = i > session.idx ? 'forward' : 'back';
    session.idx = i;
    renderQuestion();
    scrollTop();
  }

  function next() {
    const s = session;
    if (s.idx >= s.items.length - 1) finishQuiz(false);
    else go(s.idx + 1);
  }

  function submit() {
    const left = session.items.filter(it => it.picked == null).length;
    if (left && !window.confirm(`${plural(left, 'question')} still unanswered. Hand it in anyway?`)) return;
    finishQuiz(false);
  }

  function onQuizKey(e) {
    const s = session;
    if (!s || s.done) return;
    const item = s.items[s.idx];
    const k = e.key;
    let pos = -1;
    if (/^[1-6]$/.test(k)) pos = Number(k) - 1;
    else if (/^[a-fA-F]$/.test(k)) pos = k.toUpperCase().charCodeAt(0) - 65;
    if (pos >= 0) {
      if (pos < item.order.length) pick(item.order[pos]);
      return true;
    }
    if (s.feedback === 'instant') {
      if (k === 'Enter' && item.picked != null) { next(); return true; }
    } else {
      if (k === 'ArrowRight' || (k === 'Enter' && s.idx < s.items.length - 1)) { go(s.idx + 1); return true; }
      if (k === 'ArrowLeft') { go(s.idx - 1); return true; }
      if (k === 'Enter') { submit(); return true; }
    }
  }

  /* ---------- Results ---------- */
  function finishQuiz(timeUp) {
    const s = session;
    if (!s || s.done) return;
    s.done = true;
    s.timeUp = timeUp;
    s.elapsed = Date.now() - s.startedAt;
    stopTimer();
    s.reviewFilter = 'missed';
    renderResults();
    scrollTop();
  }

  // A ring that draws to the score once, the number counting up in its middle.
  function scoreRing(frac, first, label, numberEl, sub) {
    const tone = frac >= 0.8 ? 'ok' : frac < 0.5 ? 'bad' : 'mid';
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 120 120');
    svg.setAttribute('class', 'ring');
    svg.setAttribute('aria-hidden', 'true');
    const mk = cls => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', '60'); c.setAttribute('cy', '60'); c.setAttribute('r', '53');
      c.setAttribute('pathLength', '100'); c.setAttribute('class', cls);
      return c;
    };
    const arc = mk(`ring-arc ${tone}`);
    const end = 100 - frac * 100;
    if (frac === 0) arc.style.opacity = '0';
    arc.style.strokeDashoffset = first && !calm() ? '100' : String(end);
    if (first && !calm()) requestAnimationFrame(() => requestAnimationFrame(() => { arc.style.strokeDashoffset = String(end); }));
    svg.append(mk('ring-track'), arc);
    return h('div', { class: 'ring-wrap' }, svg,
      h('div', { class: 'ring-inner' }, h('div', { class: 'score-label' }, label), numberEl, h('div', { class: 'score-sub' }, sub)));
  }

  function renderResults() {
    const s = session;
    const total = s.items.length;
    const right = s.items.filter(it => it.picked === it.q.answer).length;
    const skipped = s.items.filter(it => it.picked == null).length;
    const missed = s.items.filter(it => it.picked !== it.q.answer);
    const score = pct(right, total);

    const notes = [
      h('span', { class: 'pill ok' }, `✓ ${right} correct`),
      h('span', { class: 'pill bad' }, `✗ ${total - right - skipped} incorrect`),
      skipped ? h('span', { class: 'pill' }, `${skipped} unanswered`) : null,
      s.mode === 'exam' ? h('span', { class: 'pill' }, `Time: ${fmtTime(Math.min(s.elapsed, s.limitMs))} of ${fmtTime(s.limitMs)}`) : null,
    ];

    const list = s.items
      .map((it, i) => ({ it, i }))
      .filter(({ it }) => s.reviewFilter === 'all' || it.picked !== it.q.answer);

    const review = h('div', { class: `review-list${s.resultsShown ? ' list-swap' : ''}` },
      list.length ? list.map(({ it, i }) => reviewItem(it, i)) : h('div', { class: 'card empty' }, 'Nothing missed. Nice work!'));

    const first = !s.resultsShown;
    s.resultsShown = true;
    const big = h('div', { class: 'score-big' }, `${score}%`);
    if (first) countUp(big, 0, score, 900, v => `${v}%`);

    setView(h('div', { class: first ? 'results-first' : null },
      h('section', { class: 'card score' },
        s.timeUp && h('div', { class: 'time-up' }, 'Time ran out, so the exam was handed in.'),
        scoreRing(right / total, first, s.mode === 'exam' ? 'Exam score' : 'Quiz score', big, `${right} of ${total} correct`),
        h('div', { class: 'score-notes' }, notes)),
      h('div', { class: 'result-actions' },
        h('button', {
          type: 'button', class: 'btn btn-primary', disabled: !missed.length,
          onclick: () => retry(missed.map(it => it.q)),
        }, missed.length ? `Retry ${plural(missed.length, 'missed question')}` : 'No missed questions'),
        h('button', { type: 'button', class: 'btn', onclick: () => { session = null; homeEnter = 'fade'; renderHome(); scrollTop(); } }, 'Start a new session')),
      h('div', { class: 'review-head' },
        h('h2', null, 'Review'),
        seg([['missed', `Missed (${missed.length})`], ['all', `All (${total})`]], s.reviewFilter, v => { if (v !== s.reviewFilter) { s.reviewFilter = v; renderResults(); } }, 'Which questions to review')),
      review), null, first ? 'fade' : null);
  }

  function reviewItem(it, i) {
    const { q } = it;
    const ok = it.picked === q.answer;
    const status = it.picked == null ? h('span', { class: 'status skip' }, 'Unanswered')
      : ok ? h('span', { class: 'status ok' }, 'Correct') : h('span', { class: 'status bad' }, 'Incorrect');
    return h('article', { class: 'card review-item' },
      h('div', { class: 'q-meta' }, `Question ${i + 1}`, h('span', { class: 'mono' }, `#${q.id}`), status),
      h('h3', { class: 'q-prompt' }, q.prompt),
      h('ul', { class: 'choices', role: 'list' },
        it.order.map((ci, pos) => {
          let cls = 'choice';
          let mark = '';
          if (ci === q.answer) { cls += ' correct'; mark = it.picked === ci ? 'Your answer' : 'Correct answer'; }
          else if (ci === it.picked) { cls += ' wrong'; mark = 'Your answer'; }
          else cls += ' dim';
          return h('li', null, h('div', { class: cls },
            h('span', { class: 'letter', 'aria-hidden': 'true' }, LETTERS[pos]),
            h('span', { class: 'text' }, q.choices[ci]),
            mark && h('span', { class: 'mark review-mark' }, glyph(ci === q.answer ? 'ok' : 'bad'), mark)));
        })));
  }

  function retry(questions) {
    const s = session;
    const opts = {};
    if (s.mode === 'exam') opts.minutes = Math.max(1, Math.round((s.limitMs / 60000) * (questions.length / s.items.length)));
    const qs = settings[s.mode].order === 'shuffle' ? shuffle(questions) : questions;
    startSession(s.mode, qs, opts);
  }

  /* ====================================================================
     FLASHCARDS
     ==================================================================== */
  function renderCard() {
    const s = session;
    const item = s.items[s.idx];
    const { q } = item;
    const total = s.items.length;
    const flipped = !!s.flipped;
    const got = s.items.filter(it => it.known === true).length;
    const miss = s.items.filter(it => it.known === false).length;

    const front = h('div', { class: 'card flash-face flash-front', hidden: flipped },
      h('div', { class: 'q-meta' }, `Card ${s.idx + 1} of ${total}`, h('span', { class: 'mono' }, `#${q.id}`)),
      h('h2', { class: 'q-prompt' }, q.prompt),
      q.type === 'tf'
        ? h('p', { class: 'muted', style: 'margin:0' }, 'True or false?')
        : s.showChoices && h('ul', { class: 'flash-choices' },
          item.order.map((ci, pos) => h('li', null, h('b', null, LETTERS[pos]), h('span', null, q.choices[ci])))),
      h('div', { class: 'flash-hint' }, 'Tap the card to reveal the answer', h('span', { class: 'kbd-hint' }, ' · ', kbd('Space'))));

    const answerPos = item.order.indexOf(q.answer);
    const back = h('div', { class: 'card flash-face flash-back', hidden: !flipped },
      h('div', { class: 'answer-label' }, 'Answer'),
      h('p', { class: 'answer-text' },
        q.type === 'mc' && s.showChoices ? `${LETTERS[answerPos]}. ` : '', q.choices[q.answer]),
      h('p', { class: 'answer-q' }, q.prompt),
      h('div', { class: 'flash-hint' }, 'Did you know it?'));

    const enter = s.enter;
    s.enter = null;
    const card = h('div', {
      class: `flash${!calm() && (enter === 'forward' || enter === 'back') ? ` slide-${enter}` : ''}`, role: 'button', tabindex: '0',
      'aria-label': flipped ? 'Showing the answer. Press to see the question again.' : 'Showing the question. Press to reveal the answer.',
      onclick: flip,
      onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); flip(); } },
    }, front, back);

    const actions = h('div', { class: 'flash-actions', id: 'flash-actions' }, cardActions());

    setView(h('div', null,
      sessionHead([statPill('ok', 'Got it', '✓', got, 'got'), statPill('bad', 'Missed', '✗', miss, 'miss')]),
      progressBar(s.idx, total),
      card,
      actions),
    e => {
      const k = e.key;
      if (k === ' ' || k === 'Spacebar') { flip(); return true; }
      if (s.flipped && (k === 'ArrowRight' || k === '2')) { mark(true); return true; }
      if (s.flipped && (k === 'ArrowLeft' || k === '1')) { mark(false); return true; }
      if (!s.flipped && k === 'ArrowLeft' && s.idx > 0) { prevCard(); return true; }
      if (!s.flipped && k === 'Enter') { flip(); return true; }
    }, enter === 'fade' ? 'fade' : null);
  }

  function cardActions() {
    const s = session;
    return s.flipped
      ? [h('button', { type: 'button', class: 'btn btn-miss', onclick: () => mark(false) }, 'Missed it ', kbd('←')),
        h('button', { type: 'button', class: 'btn btn-got', onclick: () => mark(true) }, 'Got it ', kbd('→'))]
      : [h('button', { type: 'button', class: 'btn', disabled: s.idx === 0, onclick: prevCard }, 'Previous card'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: flip }, 'Reveal the answer')];
  }

  // Swap the faces in place (no re-render) so the answer fades up.
  function flip() {
    const s = session;
    if (s.busy) return;
    s.flipped = !s.flipped;
    const wrap = app.querySelector('.flash');
    if (!wrap) return;
    const show = wrap.querySelector(s.flipped ? '.flash-back' : '.flash-front');
    const hide = wrap.querySelector(s.flipped ? '.flash-front' : '.flash-back');
    hide.hidden = true;
    show.hidden = false;
    show.classList.remove('swap-in');
    void show.offsetWidth;
    show.classList.add('swap-in');
    wrap.setAttribute('aria-label', s.flipped
      ? 'Showing the answer. Press to see the question again.'
      : 'Showing the question. Press to reveal the answer.');
    document.getElementById('flash-actions').replaceChildren(...cardActions());
  }

  function prevCard() {
    const s = session;
    if (s.busy || s.idx === 0) return;
    s.idx--;
    s.flipped = false;
    s.enter = 'back';
    renderCard();
  }

  // The marked card leaves to its side (right for got it, left for missed), then the next arrives.
  function mark(known) {
    const s = session;
    if (s.busy) return;
    s.items[s.idx].known = known;
    s.flipped = false;
    const advance = () => {
      s.busy = false;
      if (!session || session !== s) return;
      if (s.idx >= s.items.length - 1) {
        s.done = true;
        renderCardResults();
      } else {
        s.idx++;
        s.enter = 'forward';
        renderCard();
      }
      scrollTop();
    };
    const wrap = app.querySelector('.flash');
    if (!wrap || calm()) { advance(); return; }
    s.busy = true;
    wrap.classList.add(known ? 'leave-got' : 'leave-miss');
    app.querySelectorAll('#flash-actions .btn').forEach(b => { b.disabled = true; });
    setTimeout(advance, 200);
  }

  function renderCardResults() {
    const s = session;
    const total = s.items.length;
    const got = s.items.filter(it => it.known).length;
    const missed = s.items.filter(it => !it.known);

    const big = h('div', { class: 'score-big' }, `${got}/${total}`);
    countUp(big, 0, got, 800, v => `${v}/${total}`);
    setView(h('div', { class: 'results-first' },
      h('section', { class: 'card score' },
        scoreRing(got / total, true, 'Cards you knew', big, `${pct(got, total)}% of this deck`)),
      h('div', { class: 'result-actions' },
        h('button', {
          type: 'button', class: 'btn btn-primary', disabled: !missed.length,
          onclick: () => retry(missed.map(it => it.q)),
        }, missed.length ? `Study ${plural(missed.length, 'missed card')} again` : 'No missed cards'),
        h('button', { type: 'button', class: 'btn', onclick: () => { session = null; homeEnter = 'fade'; renderHome(); scrollTop(); } }, 'Start a new session')),
      h('div', { class: 'review-head' }, h('h2', null, `Missed cards (${missed.length})`)),
      h('div', { class: 'review-list' },
        missed.length
          ? missed.map(it => h('article', { class: 'card review-item' },
            h('div', { class: 'q-meta' }, h('span', { class: 'mono' }, `#${it.q.id}`)),
            h('h3', { class: 'q-prompt' }, it.q.prompt),
            h('div', { class: 'choice correct' },
              h('span', { class: 'letter', 'aria-hidden': 'true' }, '✓'),
              h('span', { class: 'text' }, it.q.choices[it.q.answer]))))
          : h('div', { class: 'card empty' }, 'You knew every card. Nice work!'))), null, 'fade');
  }

  /* ---------- Go ---------- */
  if (!ALL.length) {
    app.textContent = 'Could not load the questions.';
    return;
  }
  renderHome();
})();
