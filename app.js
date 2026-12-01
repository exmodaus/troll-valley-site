/* Troll Valley — page motion. No libraries (three.js only inside diorama.js, loaded on demand).
 * Contract: the HTML/CSS is complete and readable without this file. This script only ADDS classes, inline
 * custom properties and transforms. Under prefers-reduced-motion it does almost nothing: no video, no
 * particles, no scrub, no magnet, no cursor, no marquee — content is shown as-is, poster image only.
 *
 * Scroll is never hijacked: every listener is passive, nothing calls preventDefault on wheel/touch, and
 * nothing sets scroll position. The pinned hero is plain CSS position:sticky.
 */
(function () {
  'use strict';
  var root = document.documentElement;
  root.classList.add('js');
  var mq = function (q) { return window.matchMedia && window.matchMedia(q).matches; };
  var reduce = mq('(prefers-reduced-motion: reduce)');
  var fine = mq('(hover: hover) and (pointer: fine)');
  var hasIO = 'IntersectionObserver' in window;
  var sda = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: view()'));
  if (!sda && !reduce) root.classList.add('no-sda');
  var vh = window.innerHeight, vw = window.innerWidth;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };

  /* ---------- 0. grain overlay (static tile shifted in steps by CSS) ---------- */
  var grain = document.createElement('div');
  grain.className = 'grain'; grain.setAttribute('aria-hidden', 'true');
  document.body.appendChild(grain);

  /* ---------- 1. split headline text into word spans ---------- */
  function splitEl(el) {
    var i = 0;
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (n) {
        if (n.nodeType === 3) {
          var parts = n.textContent.split(/(\s+)/);
          var frag = document.createDocumentFragment();
          parts.forEach(function (p) {
            if (!p) return;
            if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(p)); return; }
            var w = document.createElement('span'); w.className = 'w';
            var wi = document.createElement('span'); wi.className = 'wi'; wi.textContent = p;
            wi.style.setProperty('--i', i++);
            w.appendChild(wi); frag.appendChild(w);
          });
          node.replaceChild(frag, n);
        } else if (n.nodeType === 1) walk(n);
      });
    })(el);
  }
  var splits = reduce ? [] : $$('[data-split]');
  splits.forEach(splitEl);

  /* ---------- 2. one-shot reveals (cards, stickers) with sibling stagger + split text ---------- */
  var counted = new WeakSet();
  function countUp(el) {
    if (reduce || counted.has(el)) return;
    counted.add(el);
    var target = parseInt(el.getAttribute('data-count'), 10), suffix = el.getAttribute('data-suffix') || '';
    if (!isFinite(target)) return;
    var t0 = null, dur = 1300;
    el.textContent = '0' + suffix;
    requestAnimationFrame(function step(t) {
      if (t0 === null) t0 = t;
      var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4);
      el.textContent = Math.round(target * e) + suffix;
      if (p < 1) requestAnimationFrame(step); else el.textContent = target + suffix;
    });
  }

  function setupReveal() {
    var els = $$('[data-reveal]');
    if (reduce || !hasIO) { els.forEach(function (el) { el.classList.add('is-in', 'is-done'); }); splits.forEach(function (s) { s.classList.add('is-in'); }); return; }
    $$('[data-stagger]').forEach(function (group) {
      group.querySelectorAll(':scope > [data-reveal]').forEach(function (k, i) { k.style.setProperty('--d', (i % 6) * 85 + 'ms'); });
    });
    function done(el) {
      var finish = function (e) {
        if (e && e.target !== el) return;
        el.classList.add('is-done'); el.style.removeProperty('--d');
        el.removeEventListener('transitionend', finish);
      };
      el.addEventListener('transitionend', finish);
      setTimeout(finish, 1600);
    }
    function show(el) {
      if (el.classList.contains('is-in')) return;
      el.classList.add('is-in');
      if (el.hasAttribute('data-reveal')) done(el);
      el.querySelectorAll('[data-count]').forEach(countUp);
      if (el.hasAttribute('data-count')) countUp(el);
    }
    var all = els.concat(splits);
    root.classList.add('anim');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) { show(en.target); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.01 });
    all.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.top < vh && r.bottom > 0) {
        // on screen at load: let the first paint happen, then play (the hero hook waits for the logo pop)
        var wait = el.closest('.hero') ? 650 : 60;
        setTimeout(function () { show(el); }, wait);
      } else io.observe(el);
    });
    var settle;
    window.addEventListener('scroll', function () {
      clearTimeout(settle);
      settle = setTimeout(function () {
        all.forEach(function (el) { if (!el.classList.contains('is-in') && el.getBoundingClientRect().top < window.innerHeight) show(el); });
      }, 200);
    }, { passive: true });
    window.addEventListener('beforeprint', function () { all.forEach(show); });
  }

  /* ---------- 3. the scroll engine: one rAF loop, cached geometry, no layout reads per frame ---------- */
  var pin = $('[data-hero-pin]'), hero = $('[data-hero]'), pill = $('[data-pill]'), getSec = $('#get');
  var video = $('[data-hero-video]');
  var sdEls = (!sda && !reduce) ? $$('[data-sd]').map(function (el) {
    return { el: el, end: parseFloat(el.getAttribute('data-sd-end')) || 1, top: 0, h: 0, last: -1 };
  }) : [];
  var marquees = [];
  var geo = { pinTop: 0, pinRange: 1, getTop: 1e9 };
  var lastY = window.scrollY, vel = 0, dir = 1, heroP = 0, heroVisible = true;
  var running = false, lastT = performance.now(), quietFrames = 0, marqueeVisible = 0;

  function measure() {
    vh = window.innerHeight; vw = window.innerWidth;
    var y = window.scrollY;
    if (pin) {
      var r = pin.getBoundingClientRect();
      geo.pinTop = r.top + y; geo.pinRange = Math.max(1, r.height - vh);
    }
    if (getSec) geo.getTop = getSec.getBoundingClientRect().top + y;
    sdEls.forEach(function (s) { var r = s.el.getBoundingClientRect(); s.top = r.top + y; s.h = r.height; });
    marquees.forEach(function (m) { m.half = m.track.scrollWidth / 2; });
  }

  function frame(t) {
    running = false;
    var dt = Math.min(0.05, Math.max(0, (t - lastT) / 1000)); lastT = t;
    var y = window.scrollY, dy = y - lastY; lastY = y;
    if (dy) dir = dy > 0 ? 1 : -1;
    vel = vel * 0.86 + Math.abs(dy) * 0.14;

    // hero progress 0..1 across the pinned range
    heroP = pin ? clamp((y - geo.pinTop) / geo.pinRange, 0, 1) : 1;
    if (hero && !sda && !reduce) hero.style.setProperty('--hp', heroP.toFixed(4));
    scrub(heroP);

    // scroll-timeline fallback: cover progress per element, from cached geometry
    for (var i = 0; i < sdEls.length; i++) {
      var s = sdEls[i];
      var q = clamp(((y + vh - s.top) / (vh + s.h)) / s.end, 0, 1);
      if (Math.abs(q - s.last) > 0.0005) { s.el.style.setProperty('--q', q.toFixed(4)); s.last = q; }
    }

    // pill: after the hero, hidden again while the big download block is on screen
    if (pill) pill.classList.toggle('is-on', y > geo.pinTop + geo.pinRange * 0.85 + vh * 0.3 && y + vh * 0.6 < geo.getTop);

    // kinetic marquees: speed follows scroll velocity, direction follows scroll direction
    for (var m = 0; m < marquees.length; m++) {
      var mm = marquees[m];
      if (!mm.visible || !mm.half) continue;
      var speed = 55 * (1 + Math.min(vel / 5, 9));
      mm.x -= mm.dir * dir * speed * dt;
      if (mm.x <= -mm.half) mm.x += mm.half; else if (mm.x > 0) mm.x -= mm.half;
      mm.track.style.transform = 'translate3d(' + mm.x.toFixed(1) + 'px,0,0)';
    }

    if (Math.abs(dy) < 0.5 && vel < 0.05) quietFrames++; else quietFrames = 0;
    if (marqueeVisible > 0 || quietFrames < 30) request();
  }
  function request() { if (!running) { running = true; requestAnimationFrame(frame); } }

  function setupMarquees() {
    if (reduce) return;
    $$('[data-marquee]').forEach(function (rb) {
      var track = rb.querySelector('.ribbon-track');
      if (!track) return;
      var kids = Array.prototype.slice.call(track.children), guard = 0;
      // fill past the viewport, then double it so the wrap at half-width is seamless
      while (track.scrollWidth < vw * 1.3 && guard++ < 6) kids.forEach(function (k) { track.appendChild(k.cloneNode(true)); });
      Array.prototype.slice.call(track.children).forEach(function (k) { track.appendChild(k.cloneNode(true)); });
      var m = { el: rb, track: track, x: 0, half: track.scrollWidth / 2, dir: parseFloat(rb.getAttribute('data-marquee')) || 1, visible: false };
      marquees.push(m);
      if (hasIO) new IntersectionObserver(function (en) {
        var v = en[0].isIntersecting;
        if (v !== m.visible) { m.visible = v; marqueeVisible += v ? 1 : -1; if (v) request(); }
      }).observe(rb);
      else { m.visible = true; marqueeVisible++; }
    });
  }

  /* ---------- 4. hero video: lazy after first paint, scrubbed by scroll inside the pin ---------- */
  var vid = { ready: false, mode: 'play', anchor: 0, pending: null, failed: false, started: false };
  function setupVideo() {
    if (!video || reduce) return;
    var mp4 = video.canPlayType('video/mp4; codecs="avc1.640028"');
    var webm = video.canPlayType('video/webm; codecs="vp9"');
    var hd = video.getAttribute('data-mp4-hd');
    var big = hd && vw * Math.min(window.devicePixelRatio || 1, 2) > 1600;
    var src = mp4 ? (big ? hd : video.getAttribute('data-mp4')) : webm ? video.getAttribute('data-webm') : null;
    if (!src) return; // poster stays
    var conn = navigator.connection;
    if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ''))) return; // poster only on save-data / 2g
    var start = function () {
      vid.started = true;
      video.preload = 'auto';
      video.addEventListener('loadeddata', function () { vid.ready = true; video.classList.add('is-on'); });
      video.addEventListener('seeked', function () {
        if (vid.pending !== null) { var p = vid.pending; vid.pending = null; video.currentTime = p; }
      });
      video.addEventListener('error', function () { vid.failed = true; video.classList.remove('is-on'); });
      video.src = src;
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* autoplay refused: the poster stays, scrubbing still works once data is in */ });
    };
    var kick = function () { setTimeout(start, 150); };
    if (document.readyState === 'complete') kick(); else window.addEventListener('load', kick);
  }
  function play() { var pr = video.play(); if (pr && pr.catch) pr.catch(function () {}); }
  function scrub(p) {
    if (!video || reduce || vid.failed || !vid.started) return;
    var dur = video.duration;
    var ok = vid.ready && isFinite(dur) && dur > 1 && video.readyState >= 2;
    if (p <= 0.012) { if (vid.mode !== 'play') { vid.mode = 'play'; play(); } return; }
    if (p >= 1 || !heroVisible) { if (!video.paused) video.pause(); vid.mode = 'off'; return; }
    if (!ok) { if (vid.mode !== 'play') { vid.mode = 'play'; play(); } return; } // not seekable yet: keep looping
    var span = dur * 0.92;
    if (vid.mode !== 'scrub') { vid.mode = 'scrub'; video.pause(); vid.anchor = video.currentTime - p * span; }
    var target = ((vid.anchor + p * span) % dur + dur) % dur;
    if (Math.abs(target - video.currentTime) < 1 / 60) return;
    if (video.seeking) vid.pending = target; else video.currentTime = target;
  }

  /* ---------- 5. canvas fireflies + leaves over the hero ---------- */
  function setupParticles() {
    var cv = $('[data-particles]');
    if (!cv || reduce || !cv.getContext) return;
    var ctx = cv.getContext('2d');
    var W = 0, H = 0, parts = [], px = -9999, py = -9999, on = true, raf = 0, lt = 0;
    var glow = document.createElement('canvas'); glow.width = glow.height = 48;
    var g = glow.getContext('2d'), rg = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    rg.addColorStop(0, 'rgba(255,250,190,1)'); rg.addColorStop(0.18, 'rgba(230,255,120,.85)');
    rg.addColorStop(0.5, 'rgba(170,255,90,.22)'); rg.addColorStop(1, 'rgba(120,255,80,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 48, 48);
    var LEAF = ['#e8762c', '#ffd23f', '#8aa35e', '#c38551'];
    function size() { W = cv.clientWidth; H = cv.clientHeight; cv.width = W; cv.height = H; }
    function spawn(leaf, anywhere) {
      return {
        // desktop: keep them mostly off the copy column (left ~40%)
        leaf: leaf, x: (W > 900 ? 0.38 + Math.random() * 0.62 : Math.random()) * W, y: anywhere ? Math.random() * H : (leaf ? -20 : H + 20),
        vx: (Math.random() - .5) * 12, vy: leaf ? 18 + Math.random() * 22 : -(6 + Math.random() * 14),
        s: leaf ? 5 + Math.random() * 6 : 14 + Math.random() * 22, ph: Math.random() * 6.28, rot: Math.random() * 6.28,
        vr: (Math.random() - .5) * 2.4, c: LEAF[(Math.random() * LEAF.length) | 0]
      };
    }
    size();
    var N = vw < 700 ? 30 : 46;
    for (var i = 0; i < N; i++) parts.push(spawn(i % 3 === 0, true));
    window.addEventListener('resize', size);
    window.addEventListener('pointermove', function (e) {
      if (!on) return;
      var r = cv.getBoundingClientRect(); px = e.clientX - r.left; py = e.clientY - r.top;
    }, { passive: true });
    function tick(t) {
      raf = 0;
      if (!on || document.hidden) return;
      var dt = Math.min(0.05, (t - (lt || t)) / 1000); lt = t;
      ctx.clearRect(0, 0, W, H);
      var gust = Math.min(vel, 60);
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        p.ph += dt * 2.2;
        var dx = p.x - px, dy = p.y - py, d2 = dx * dx + dy * dy;
        if (d2 < 22500) { var f = (1 - d2 / 22500) * 420 * dt, d = Math.sqrt(d2) || 1; p.vx += dx / d * f; p.vy += dy / d * f; }
        if (p.leaf) {
          p.vx += Math.sin(p.ph) * 14 * dt + gust * 2.2 * dt * dir;
          p.vy += (24 - p.vy) * dt * 0.8 - gust * 1.4 * dt;
          p.rot += (p.vr + gust * 0.05) * dt;
        } else {
          p.vx += Math.sin(p.ph * 0.7) * 6 * dt;
          p.vy += (-10 - p.vy) * dt * 0.6 - gust * 3 * dt * dir;
        }
        p.vx *= 0.985;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.y > H + 30 || p.y < -30 || p.x < -40 || p.x > W + 40) {
          var np = spawn(p.leaf, false);
          if (p.leaf && p.vy < 0) np.y = H + 20;           // blown up and out: come back from below
          if (!p.leaf && p.vy > 0) np.y = -20;
          parts[i] = np; continue;
        }
        if (p.leaf) {
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.sin(p.ph)));
          ctx.fillStyle = p.c; ctx.beginPath(); ctx.ellipse(0, 0, p.s, p.s * 0.5, 0, 0, 6.283); ctx.fill(); ctx.restore();
        } else {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.35 + 0.65 * Math.max(0, Math.sin(p.ph * 1.7));
          ctx.drawImage(glow, p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
          ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        }
      }
      raf = requestAnimationFrame(tick);
    }
    function wake() { if (!raf && on && !document.hidden) { lt = 0; raf = requestAnimationFrame(tick); } }
    if (hasIO) new IntersectionObserver(function (en) { on = heroVisible = en[0].isIntersecting; if (on) wake(); }).observe(hero || cv);
    document.addEventListener('visibilitychange', wake);
    wake();
  }

  /* ---------- 6. cursor ring + magnetic buttons/cards with a light that follows the pointer ---------- */
  function setupPointer() {
    if (!fine || reduce) return;
    var dot = document.createElement('div'), ring = document.createElement('div');
    dot.className = 'cur-dot'; ring.className = 'cur-ring';
    dot.setAttribute('aria-hidden', 'true'); ring.setAttribute('aria-hidden', 'true');
    document.body.appendChild(dot); document.body.appendChild(ring);
    var mx = -100, my = -100, rx = -100, ry = -100, raf = 0;
    var mags = new Map(); // el -> spring state
    function loop() {
      raf = 0;
      rx += (mx - rx) * 0.22; ry += (my - ry) * 0.22;
      dot.style.transform = 'translate3d(' + mx + 'px,' + my + 'px,0)';
      ring.style.transform = 'translate3d(' + rx.toFixed(1) + 'px,' + ry.toFixed(1) + 'px,0)';
      var busy = Math.abs(mx - rx) + Math.abs(my - ry) > 0.3;
      mags.forEach(function (s, el) {
        s.x += (s.tx - s.x) * 0.2; s.y += (s.ty - s.y) * 0.2; s.a += (s.ta - s.a) * 0.18; s.b += (s.tb - s.b) * 0.18;
        el.style.setProperty('--mx', s.x.toFixed(2) + 'px'); el.style.setProperty('--my', s.y.toFixed(2) + 'px');
        if (s.card) { el.style.setProperty('--rx', s.a.toFixed(2) + 'deg'); el.style.setProperty('--ry', s.b.toFixed(2) + 'deg'); }
        var moving = Math.abs(s.tx - s.x) + Math.abs(s.ty - s.y) + Math.abs(s.ta - s.a) + Math.abs(s.tb - s.b) > 0.05;
        if (moving) busy = true;
        else if (!s.hover) {
          mags.delete(el);
          ['--mx', '--my', '--rx', '--ry', '--lx', '--ly'].forEach(function (k) { el.style.removeProperty(k); });
          el.classList.remove('is-mag');
        }
      });
      if (busy) raf = requestAnimationFrame(loop);
    }
    function wake() { if (!raf) raf = requestAnimationFrame(loop); }
    function release(s, el) { s.hover = false; s.r = null; s.tx = s.ty = s.ta = s.tb = 0; el.classList.remove('is-mag'); }
    root.classList.add('cursor-on', 'cur-out'); // hidden until the first real mouse move
    window.addEventListener('pointermove', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      mx = e.clientX; my = e.clientY;
      root.classList.remove('cur-out');
      var el = e.target.closest ? e.target.closest('[data-magnet]') : null;
      mags.forEach(function (s, k) { if (k !== el && s.hover) release(s, k); });
      if (el) {
        var s = mags.get(el);
        if (!s) { s = { x: 0, y: 0, a: 0, b: 0, tx: 0, ty: 0, ta: 0, tb: 0, card: !el.classList.contains('btn'), r: null, hover: false }; mags.set(el, s); }
        if (!s.hover || !s.r) { s.hover = true; s.r = el.getBoundingClientRect(); el.classList.add('is-mag'); }
        var r = s.r, nx = clamp(((mx - r.left) / r.width) * 2 - 1, -1, 1), ny = clamp(((my - r.top) / r.height) * 2 - 1, -1, 1);
        var pull = s.card ? 7 : 12;
        s.tx = nx * pull; s.ty = ny * pull;
        if (s.card) { s.ta = nx * 7; s.tb = -ny * 7; }
        el.style.setProperty('--lx', ((nx + 1) * 50).toFixed(1) + '%'); el.style.setProperty('--ly', ((ny + 1) * 50).toFixed(1) + '%');
      }
      var hot = e.target.closest && e.target.closest('a, button, [data-magnet], .stage canvas');
      root.classList.toggle('cur-hot', !!hot);
      wake();
    }, { passive: true });
    window.addEventListener('scroll', function () { mags.forEach(release); wake(); }, { passive: true });
    document.addEventListener('pointerout', function (e) { if (!e.relatedTarget) root.classList.add('cur-out'); });
    window.addEventListener('pointerdown', function () { root.classList.add('cur-down'); }, { passive: true });
    window.addEventListener('pointerup', function () { root.classList.remove('cur-down'); }, { passive: true });
  }

  /* ---------- 7. leaf burst on Download ---------- */
  function burst(x0, y0) {
    var cv = document.createElement('canvas'); cv.className = 'burst'; cv.setAttribute('aria-hidden', 'true');
    cv.width = window.innerWidth; cv.height = window.innerHeight; document.body.appendChild(cv);
    var ctx = cv.getContext('2d'), C = ['#e8762c', '#ffd23f', '#5bfa6a', '#8aa35e', '#c38551'], ps = [];
    for (var i = 0; i < 30; i++) {
      var a = -Math.PI / 2 + (Math.random() - .5) * 2.6, sp = 240 + Math.random() * 300; // a fountain, mostly upward
      ps.push({ x: x0, y: y0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: a, vr: (Math.random() - .5) * 9, s: 9 + Math.random() * 7, c: C[i % C.length], ph: Math.random() * 6 });
    }
    function leaf(s) { // a real leaf silhouette: two arcs and a midrib
      ctx.beginPath(); ctx.moveTo(-s, 0);
      ctx.quadraticCurveTo(0, -s * .62, s, 0); ctx.quadraticCurveTo(0, s * .62, -s, 0); ctx.fill();
      ctx.strokeStyle = 'rgba(42,39,31,.55)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-s * .9, 0); ctx.lineTo(s * .8, 0); ctx.stroke();
    }
    var t0 = performance.now(), lt = t0;
    requestAnimationFrame(function tick(t) {
      var dt = Math.min(0.04, Math.max(0, (t - lt) / 1000)); lt = t;
      var age = (t - t0) / 950;
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.globalAlpha = Math.max(0, 1 - age * age * age);
      ps.forEach(function (p) {
        p.ph += dt * 9;
        p.vy += 620 * dt; p.vx *= 0.96; p.vy *= 0.985; p.x += p.vx * dt + Math.sin(p.ph) * 0.6; p.y += p.vy * dt; p.r += p.vr * dt;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.scale(1, 0.55 + 0.45 * Math.abs(Math.sin(p.ph * .5)));
        ctx.fillStyle = p.c; leaf(p.s); ctx.restore();
      });
      if (age < 1) requestAnimationFrame(tick); else cv.remove();
    });
  }
  function setupBurst() {
    if (reduce) return;
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[data-download]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      var r = a.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2);
      setTimeout(function () { window.location.href = a.href; }, 480);
    });
  }

  /* ---------- 8. 3D diorama: after first paint, only when near the viewport ---------- */
  function setupDiorama() {
    var stage = $('[data-diorama]');
    if (!stage || location.protocol === 'file:') return;
    var started = false;
    function start() {
      if (started) return; started = true;
      var go = function () {
        import('./diorama.js')
          .then(function (m) { return m.mountDiorama(stage, { reducedMotion: reduce }); })
          .catch(function (err) { console.warn('diorama: staying on the screenshot —', err); });
      };
      if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 1500 }); else setTimeout(go, 200);
    }
    var kick = function () {
      if (!hasIO) { start(); return; }
      var io = new IntersectionObserver(function (en) {
        if (en.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(); }
      }, { rootMargin: '600px 0px' });
      io.observe(stage);
    };
    if (document.readyState === 'complete') kick(); else window.addEventListener('load', kick);
  }

  setupReveal();
  setupMarquees();
  setupVideo();
  setupParticles();
  setupPointer();
  setupBurst();
  setupDiorama();
  measure();
  request();
  window.addEventListener('scroll', request, { passive: true });
  var rz;
  window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { measure(); request(); }, 120); });
  window.addEventListener('load', function () { measure(); request(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { measure(); request(); });
})();
