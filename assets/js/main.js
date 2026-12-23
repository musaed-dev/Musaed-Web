(() => {
  'use strict';

  const DASH_ORIGIN = 'https://dashboard.musaed.dev';
  const STATS_ENDPOINT = `${DASH_ORIGIN}/api/public/stats`;
  const PARTNERS_ENDPOINT = `${DASH_ORIGIN}/api/public/partners`;
  const STATS_TTL_MS = 5 * 60 * 1000;
  const STATS_BACKOFF_MS = 15 * 60 * 1000;
  const STATS_CACHE_KEY = 'musaed:stats';

  const I = window.MUSAED_I18N;
  const root = document.documentElement;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const wait = ms => new Promise(r => setTimeout(r, ms));

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function onVisible(target, cb, opts = {}) {
    new IntersectionObserver(entries => entries.forEach(e => cb(e.isIntersecting)), opts).observe(target);
  }

  /* ---------- Motion: every loop runs only while seen, and the visitor can stop them all ---------- */
  let still = false;
  const motionSyncs = [];
  function playWhileSeen(target, start, stop, threshold) {
    let seen = false, on = false;
    const sync = () => {
      const want = seen && !document.hidden && !still;
      if (want !== on) { on = want; (on ? start : stop)(); }
    };
    motionSyncs.push(sync);
    onVisible(target, v => { seen = v; sync(); }, { threshold });
    document.addEventListener('visibilitychange', sync);
  }

  /* ---------- Language ---------- */
  let lang = root.lang === 'ar' ? 'ar' : 'en';
  const D = () => I.dyn[lang];
  const langListeners = [];
  const onLang = fn => langListeners.push(fn);

  // The HTML holds the Arabic; i18n.js holds the English.
  const textNodes = $$('[data-i18n]').map(n => ({ n, key: n.dataset.i18n, ar: n.innerHTML }));
  const attrNodes = $$('[data-i18n-attr]').flatMap(n =>
    n.dataset.i18nAttr.split(',').map(pair => {
      const [attr, key] = pair.split(':');
      return { n, attr, key, ar: n.getAttribute(attr) };
    }));

  function applyLang() {
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    const pick = (key, ar) => (lang === 'en' && I.en[key] != null ? I.en[key] : ar);
    textNodes.forEach(({ n, key, ar }) => { n.innerHTML = pick(key, ar); });
    attrNodes.forEach(({ n, attr, key, ar }) => n.setAttribute(attr, pick(key, ar)));
    document.title = D().title;
    $$('[data-lang-toggle]').forEach(b => {
      b.setAttribute('aria-label', D().langAria);
      $('[data-lang-label]', b).setAttribute('lang', lang === 'ar' ? 'en' : 'ar');
      $('[data-lang-label]', b).textContent = D().langLabel;
    });
    langListeners.forEach(fn => fn());
  }

  $$('[data-lang-toggle]').forEach(b => b.addEventListener('click', () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    try { localStorage.setItem('musaed-lang', lang); } catch (e) { /* storage blocked */ }
    applyLang();
  }));

  /* ---------- Live stats (endpoint only allows the musaed.dev origin) ---------- */
  (function liveStats() {
    const line = $('[data-live-stats]');
    const lineText = $('[data-live-text]');
    const status = $('[data-bot-status]');
    const statusText = $('[data-status-text]');
    let data = null;

    const readCache = () => { try { return JSON.parse(sessionStorage.getItem(STATS_CACHE_KEY)); } catch (e) { return null; } };
    const writeCache = entry => { try { sessionStorage.setItem(STATS_CACHE_KEY, JSON.stringify(entry)); } catch (e) { /* storage blocked */ } };

    function render() {
      if (!data) return;
      if (Number.isFinite(data.guild_count) && Number.isFinite(data.member_count) && data.guild_count > 0) {
        lineText.textContent = D().live(data.guild_count, data.member_count);
        line.hidden = false;
      }
      if (data.status) {
        const up = data.status === 'up';
        statusText.textContent = D().status(up);
        status.classList.toggle('down', !up);
        status.hidden = false;
      }
    }

    async function load() {
      const cache = readCache();
      const now = Date.now();
      if (cache && cache.data) { data = cache.data; render(); }
      if (cache && (now - cache.at < STATS_TTL_MS || now < (cache.retryAt || 0))) return;
      try {
        const res = await fetch(STATS_ENDPOINT, { headers: { Accept: 'application/json' } });
        if (!res.ok) {
          const retry = Number(res.headers.get('Retry-After')) * 1000 || STATS_BACKOFF_MS;
          writeCache({ at: now, retryAt: now + retry, data: cache && cache.data });
          return;
        }
        data = await res.json();
        writeCache({ at: now, data });
        render();
      } catch (e) {
        writeCache({ at: now, retryAt: now + STATS_BACKOFF_MS, data: cache && cache.data });
      }
    }

    onLang(render);
    load();
  })();

  /* ---------- Partners: live icon + member count (name and link are in the HTML) ---------- */
  (function partners() {
    const cards = $$('[data-partner]');
    if (!cards.length) return;
    let live = null;

    function render() {
      if (!live) return;
      cards.forEach(card => {
        const p = live[card.dataset.partner];
        if (!p) return;
        // No member count means Discord couldn't resolve the invite, so the button would be a dead link.
        $('[data-partner-join]', card).hidden = p.member_count == null;
        const show = (sel, n, fmt) => {
          const li = $(sel, card);
          if (Number.isInteger(n) && n > 0) { li.textContent = fmt(n); li.hidden = false; }
        };
        show('[data-partner-count]', p.member_count, D().partnerMembers);
        show('[data-partner-online]', p.online_count, D().partnerOnline);
        // Only a path on the dashboard's own partner route ever becomes an image URL.
        const ours = path => typeof path === 'string' && path.startsWith('/api/public/partners/');
        const slot = $('[data-partner-icon]', card);
        if (ours(p.icon) && !slot.classList.contains('has-img')) {
          const img = el('img');
          img.alt = '';
          img.width = img.height = 120;
          img.decoding = 'async';
          img.onload = () => { slot.textContent = ''; slot.appendChild(img); slot.classList.add('has-img'); };
          img.src = DASH_ORIGIN + p.icon;
        }
        const banner = $('[data-partner-banner]', card);
        if (ours(p.banner) && banner.hidden) {
          const url = DASH_ORIGIN + p.banner;
          const probe = new Image();
          probe.onload = () => { banner.style.backgroundImage = `url("${url}")`; banner.hidden = false; };
          probe.src = url;
        }
      });
    }

    fetch(PARTNERS_ENDPOINT, { headers: { Accept: 'application/json' } })
      .then(res => (res.ok ? res.json() : null))
      .then(data => { live = data && data.partners; render(); })
      .catch(() => { /* the card already reads fine without the live bits */ });
    onLang(render);
  })();

  /* ---------- Nav ---------- */
  const nav = $('#nav');
  const menuBtn = $('.menu-btn');
  const menu = $('#mobile-menu');
  const setMenu = open => {
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? D().navClose : D().navOpen);
    menu.hidden = !open;
    nav.classList.toggle('open', open);
  };
  menuBtn.addEventListener('click', () => setMenu(menuBtn.getAttribute('aria-expanded') !== 'true'));
  $$('a, button', menu).forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && !menu.hidden) { setMenu(false); menuBtn.focus(); }
  });
  onLang(() => setMenu(!menu.hidden));
  // On phones the bar has room for one of the two: the language button, or "Add" once the hero's own is gone.
  onVisible($('[data-hero-cta]'), v => nav.classList.toggle('past-hero', !v));

  // Mark the section being read.
  const navLinks = $$('.nav-links a[href^="#"]');
  const sectionIO = new IntersectionObserver(entries => entries.forEach(e => {
    const a = navLinks.find(l => l.hash === '#' + e.target.id);
    if (e.isIntersecting) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  }), { rootMargin: '-45% 0px -54% 0px' });
  navLinks.forEach(a => sectionIO.observe($(a.hash)));

  /* ---------- Undo demo ---------- */
  (function undoDemo() {
    const box = $('[data-undo]');
    if (reduce) return;   // the HTML already shows the last frame
    const rows = $$('.u-row', box);
    // [hold ms, items hit, stage, items back]
    const frames = [
      [1100, 0, 'watch', 0],
      [620, 1, 'watch', 0], [620, 2, 'watch', 0], [620, 3, 'watch', 0], [620, 4, 'watch', 0],
      [800, 5, 'stopped', 0], [2800, 5, 'alert', 0], [380, 5, 'press', 0],
      [420, 5, 'done', 1], [420, 5, 'done', 2], [420, 5, 'done', 3], [420, 5, 'done', 4],
      [4600, 5, 'done', 5],
    ];
    let k = 0, timer = 0;
    function show([, hits, stage, back]) {
      rows.forEach((r, i) => { r.classList.toggle('hit', i < hits); r.classList.toggle('back', i < back); });
      box.dataset.stage = stage;
      box.style.setProperty('--hits', hits / rows.length);
    }
    function step() {
      show(frames[k]);
      timer = setTimeout(step, frames[k][0]);
      k = (k + 1) % frames.length;
    }
    show(frames[0]);
    playWhileSeen(box, step, () => clearTimeout(timer), .3);
  })();

  /* ---------- Film: native controls without JS; a big play button with it ---------- */
  (function film() {
    const box = $('[data-film]');
    if (!box) return;
    const video = $('video', box);
    const play = $('[data-film-play]', box);
    video.controls = false;
    play.hidden = false;
    play.addEventListener('click', () => {
      play.hidden = true;
      video.controls = true;
      video.play().catch(() => {});   // if playback is refused, the native controls are still there
    });
  })();

  /* ---------- Join-gate demo ---------- */
  (function gateDemo() {
    const demo = $('[data-demo]');
    const track = $('[data-track]');
    const station = k => $(`[data-station="${k}"]`, track);
    const logOf = k => $(`[data-log="${k}"]`, track);
    const statEls = { joined: $('[data-stat="joined"]'), verified: $('[data-stat="verified"]'), stopped: $('[data-stat="stopped"]') };
    const stats = { joined: 0, verified: 0, stopped: 0 };
    const bump = k => { stats[k]++; statEls[k].textContent = stats[k]; };
    const tokens = new Set();
    const logTimers = {};
    let running = false, spawnTimer = 0, idx = 0, gen = 0;

    const vertical = () => getComputedStyle(track).gridTemplateColumns.trim().split(/\s+/).length === 1;

    function target(tok, key) {
      const tr = track.getBoundingClientRect();
      const node = $('.node', station(key)).getBoundingClientRect();
      const w = tok.offsetWidth, h = tok.offsetHeight;
      if (vertical()) {
        const x = root.dir === 'rtl' ? 0 : tr.width - w;
        return { x, y: node.top - tr.top + node.height / 2 - h / 2 };
      }
      return { x: node.left - tr.left + node.width / 2 - w / 2, y: 10 };
    }

    function place(tok, p) {
      tok._p = p;
      tok.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }

    async function move(tok, key, dur) {
      const from = tok._p;
      const to = target(tok, key);
      place(tok, to);
      const anim = tok.animate(
        [{ transform: `translate(${from.x}px, ${from.y}px)` }, { transform: `translate(${to.x}px, ${to.y}px)` }],
        { duration: dur, easing: 'cubic-bezier(.65, 0, .35, 1)' });
      await anim.finished.catch(() => {});
    }

    function makeToken(p) {
      const t = el('div', 'tok');
      const av = el('span', 'av', p.n[0].toUpperCase());
      av.style.setProperty('--c', p.c);
      t.append(av, el('span', 'nm', p.n), el('span', 'age', p[lang]));
      return t;
    }

    function showLog(key, text) {
      const log = logOf(key);
      log.textContent = text;
      log.classList.add('show');
      clearTimeout(logTimers[key]);
      logTimers[key] = setTimeout(() => log.classList.remove('show'), 2600);
    }

    function retire(t) {
      t.classList.add('gone');
      setTimeout(() => { t.remove(); tokens.delete(t); }, 500);
    }

    async function journey(p, g) {
      const t = makeToken(p);
      t.style.opacity = '0';
      track.append(t);
      tokens.add(t);
      place(t, target(t, 'start'));
      requestAnimationFrame(() => requestAnimationFrame(() => { t.style.opacity = ''; }));
      bump('joined');
      const alive = () => g === gen;

      for (const key of ['age', 'captcha', 'honeypot']) {
        await wait(key === 'age' ? 500 : 0);
        if (!alive()) return;
        await move(t, key, 800);
        if (!alive()) return;
        const s = station(key);
        s.classList.add('scanning');
        await wait(key === 'captcha' ? 1000 : 520);
        s.classList.remove('scanning');
        if (!alive()) return;
        if (p.fail === key) {
          s.classList.add('deny');
          t.classList.add('bad');
          showLog(key, D().reason[key](p.long ? p.long[lang] : ''));
          bump('stopped');
          await wait(900);
          s.classList.remove('deny');
          retire(t);
          return;
        }
      }
      await move(t, 'end', 800);
      if (!alive()) return;
      t.classList.add('ok');
      bump('verified');
      await wait(1100);
      retire(t);
    }

    function tick() {
      if (!running) return;
      journey(I.joiners[idx++ % I.joiners.length], gen);
      spawnTimer = setTimeout(tick, 2300);
    }
    function start() { if (running) return; running = true; tick(); }
    function stop() { running = false; clearTimeout(spawnTimer); }
    function reset() {
      gen++;
      tokens.forEach(t => t.remove());
      tokens.clear();
      $$('.station', track).forEach(s => s.classList.remove('scanning', 'deny'));
      $$('.gate-log', track).forEach(l => l.classList.remove('show'));
    }

    if (reduce) {
      const staticState = () => {
        Object.assign(stats, { joined: 9, verified: 5, stopped: 4 });
        Object.keys(stats).forEach(k => { statEls[k].textContent = stats[k]; });
        logOf('age').textContent = D().reason.age(lang === 'ar' ? 'يومين' : '2 days');
        logOf('captcha').textContent = D().reason.captcha();
        logOf('honeypot').textContent = D().reason.honeypot();
        $$('.gate-log', track).forEach(l => l.classList.add('show'));
      };
      staticState();
      onLang(staticState);
      return;
    }

    playWhileSeen(demo, start, stop, .25);
    const restart = () => { reset(); if (running) { stop(); start(); } };
    onLang(restart);
    let rt;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(restart, 200); });
  })();

  /* ---------- Reveal ---------- */
  $$('[data-stagger]').forEach(g => [...g.children].forEach((c, i) => c.style.setProperty('--i', i)));
  const revealIO = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('in');
      revealIO.unobserve(e.target);
    });
  }, { threshold: .18, rootMargin: '0px 0px -6% 0px' });
  $$('.reveal').forEach(n => revealIO.observe(n));

  /* ---------- Toolkit tabs: cycle while in view until someone picks one ---------- */
  (function toolkit() {
    const box = $('[data-tk]');
    if (!box) return;
    const tabs = $$('[role="tab"]', box);
    const panels = tabs.map(t => $('#' + t.getAttribute('aria-controls')));
    const CYCLE_MS = 5000;   // matches the tkProg bar in styles.css
    let cur = 0, timer = 0, auto = !reduce;

    function select(i, focus) {
      cur = (i + tabs.length) % tabs.length;
      tabs.forEach((t, k) => {
        const on = k === cur;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        panels[k].hidden = !on;
      });
      if (focus) tabs[cur].focus();
    }
    function play() {
      if (!auto) return;
      box.classList.add('auto');
      timer = setTimeout(() => { select(cur + 1); play(); }, CYCLE_MS);
    }
    function pause() { clearTimeout(timer); box.classList.remove('auto'); }
    function stopAuto() { auto = false; pause(); }

    tabs.forEach((t, k) => t.addEventListener('click', () => { stopAuto(); select(k); }));
    box.addEventListener('keydown', e => {
      if (!e.target.matches('[role="tab"]')) return;
      const rtl = root.dir === 'rtl';
      const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }[e.key];
      if (step) { e.preventDefault(); stopAuto(); select(cur + step, true); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); stopAuto(); select(e.key === 'Home' ? 0 : tabs.length - 1, true); }
    });
    select(0);
    playWhileSeen(box, play, pause, .3);
  })();

  /* ---------- Dashboard ---------- */
  (function dashboard() {
    const form = $('[data-dash]');
    const state = { age: true, captcha: true, honeypot: true, days: 7, type: 'math', diff: 'medium', attempts: 3 };
    const diffRow = $('[data-diff-row]', form);
    const range = $('[data-range="age"]', form);
    const outAge = $('[data-out="age"]', form);
    const outAtt = $('[data-out="attempts"]', form);
    const steps = $$('[data-step]', form);
    const prev = k => $(`[data-prev="${k}"]`);
    const synced = $('[data-synced]');
    const embed = prev('title').closest('.embed');
    const restart = (node, cls) => { node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); };

    function render(flash) {
      const d = D();
      outAge.textContent = d.days(state.days);
      range.setAttribute('aria-valuetext', d.days(state.days));
      range.style.setProperty('--p', (state.days - range.min) / (range.max - range.min));
      outAtt.textContent = state.attempts;

      $$('[data-dep]', form).forEach(row => {
        const on = state[row.dataset.dep];
        row.classList.toggle('off', !on);
        $$('input, button', row).forEach(c => { c.disabled = !on; });
      });
      if (state.captcha) {
        steps[0].disabled = state.attempts <= 1;
        steps[1].disabled = state.attempts >= 10;
      }
      const diffOn = state.captcha && state.type === 'math';
      diffRow.classList.toggle('off', !diffOn);
      $$('input', diffRow).forEach(c => { c.disabled = !diffOn; });

      prev('title').textContent = d.prev.title;
      prev('desc').textContent = !state.captcha ? d.prev.off : state.type === 'math' ? d.prev.math(state.attempts, state.diff) : d.prev.button;
      prev('age').textContent = state.age ? d.prev.age(state.days) : '';
      const btn = prev('btn');
      btn.hidden = !state.captcha;
      btn.textContent = state.type === 'math' ? d.prev.start : d.prev.verify;
      const trap = prev('trap');
      trap.classList.toggle('off', !state.honeypot);
      $('span', trap).textContent = state.honeypot ? d.prev.trapOn : d.prev.trapOff;

      if (flash) {
        restart(synced, 'flash');
        restart(embed, 'bump');
      }
    }

    $$('[data-toggle]', form).forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.toggle;
      state[k] = !state[k];
      b.setAttribute('aria-checked', String(state[k]));
      render(true);
    }));
    range.addEventListener('input', () => { state.days = Number(range.value); render(false); });
    range.addEventListener('change', () => render(true));
    $$('input[name="ctype"]', form).forEach(r => r.addEventListener('change', () => { state.type = r.value; render(true); }));
    $$('input[name="cdiff"]', form).forEach(r => r.addEventListener('change', () => { state.diff = r.value; render(true); }));
    steps.forEach(b => b.addEventListener('click', () => {
      state.attempts = clamp(state.attempts + Number(b.dataset.step), 1, 10);
      render(true);
    }));

    render(false);
    onLang(() => render(false));
  })();

  /* ---------- Commands ---------- */
  (function commands() {
    const list = $('[data-cmd-list]');
    const search = $('[data-cmd-search]');
    const filters = $('[data-cmd-filters]');
    const empty = $('[data-cmd-empty]');
    if (!list) return;   // the section is commented out of index.html (2026-11-22)
    const CATS = ['all', 'mod', 'verify', 'setup', 'info'];
    let cat = 'all';

    function renderFilters() {
      filters.replaceChildren(...CATS.map(k => {
        const b = el('button', null, D().cats[k]);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(k === cat));
        b.addEventListener('click', () => { cat = k; renderFilters(); renderList(); });
        return b;
      }));
    }

    function renderList() {
      const q = search.value.trim().toLowerCase().replace(/^\//, '');
      const items = I.commands.filter(c =>
        (cat === 'all' || c.cat === cat) &&
        (!q || c.name.includes(q) || c.en.toLowerCase().includes(q) || c.ar.includes(q)));
      list.replaceChildren(...items.map((c, i) => {
        const li = el('li');
        li.style.setProperty('--i', i);
        const top = el('div', 'cmd-top');
        top.append(el('code', null, '/' + c.name), el('span', null, D().cats[c.cat]));
        li.append(top, el('p', null, c[lang]));
        return li;
      }));
      empty.hidden = items.length > 0;
    }

    search.addEventListener('input', renderList);
    renderFilters();
    renderList();
    onLang(() => { renderFilters(); renderList(); });
  })();

  /* ---------- Motion switch, and CSS loops asleep while off screen ---------- */
  $$('.pvis, .dash-row, .finale-box').forEach(n => onVisible(n, v => n.classList.toggle('asleep', !v)));
  const motionBtns = reduce ? [] : $$('[data-motion]');
  function renderMotion() {
    root.classList.toggle('still', still);
    motionBtns.forEach(b => {
      b.hidden = false;
      $('use', b).setAttribute('href', still ? '#i-play' : '#i-pause');
      $('[data-motion-label]', b).textContent = D().motion(still);
    });
  }
  motionBtns.forEach(b => b.addEventListener('click', () => {
    still = !still;
    renderMotion();
    motionSyncs.forEach(fn => fn());
  }));
  onLang(renderMotion);

  /* ---------- Nav background after scrolling ---------- */
  let ticking = false;
  function onScroll() {
    ticking = false;
    nav.classList.toggle('scrolled', scrollY > 24);
  }
  addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });

  /* ---------- Boot ---------- */
  applyLang();
  onScroll();
  root.classList.remove('i18n-pending');
})();
