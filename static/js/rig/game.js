/* game.js — screens, the run loop, scoring and all the UI wiring. */
(function () {
  const S = window.STP, U = S.U, V = S.veh, R = S.RIG;

  const $ = id => document.getElementById(id);
  const on = (el, ev, fn) => el && el.addEventListener(ev, fn);
  const t = U.t;
  // Everything the game toggles or looks up sits inside the Play screen's
  // section, never on <body>: the rest of the app shares that.
  let root = null;
  const all = sel => root.querySelectorAll(sel);
  const el = (tag, cls, text, kids) => Dom.el(tag, { class: cls, text: text, children: kids });
  const starRow = (cls, stars) => el('span', cls, null, [1, 2, 3].map(n =>
    el('em', stars >= n ? 'on' : '', '★')));

  const App = {
    sc: null, st: null, rend: null, ctl: null,
    mode: 'menu',                  // menu | drive | demo | done
    run: null,
    demo: null,
    last: 0, t: 0,
    coachMsg: { text: '', tone: '' },
    hint: null,
    flash: 0,
    headYaw: 0                     // how far you have turned your head
  
  };
  S.App = App;

  /* --------------------------------------------------------------- boot */
  App.init = function () {
    root = $('rig-play');
    this.rend = new S.Renderer($('view'));
    this.ctl = new S.Controls({
      bar: $('steerbar'), knob: $('steerKnob'), hint: $('steerHint'),
      wheel: $('wheelCv'), gauge: $('gaugeCv'),
      fwd: $('pFwd'), rev: $('pRev'), center: $('pCenter'),
      canvas: $('view')
    }, this.rend);

    this.v3 = new S.View3D();
    this.cab = new S.Cab({
      wheel: $('cabWheel'), gauge: $('cabGauge'), shifter: $('shifter'),
      gas: $('pGas'), brake: $('pBrake')
    }, this.ctl);

    /* the floating overlay: the cab's wheel plus the deck's hold-to-move
       forward and reverse, so nothing sits under the yard at all */
    this.el = { cabGauge: $('cabGauge'), ovlWheel: $('ovlWheel'), ovlGauge: $('ovlGauge') };
    S.bindWheel(this.el.ovlWheel, this.ctl);
    this.ctl.holdBtn($('ovlFwd'), 1);
    this.ctl.holdBtn($('ovlRev'), -1);
    on($('ovlCenter'), 'click', () => this.ctl.setSteer(0));

    this.ctl.onLook = dx => {
      this.headYaw = U.clamp(this.headYaw + dx * 0.0042, -U.rad(155), U.rad(155));
    };
    this.ctl.onGear = (g, prev) => {
      if (!this.run || this.mode !== 'drive') return;
      if (g === 1 && this.run.movedBack) { this.run.pull++; this.run.movedBack = false; this.syncHud(); }
      if (g !== 0) this.run.started = true;
    };
    // double tap: face forward in the cab, or toggle the whole-yard view
    this.ctl.onDoubleTap = () => {
      if (!this.sc) return;
      if (this.view3d()) { this.headYaw = 0; return; }
      this.rend.wide = !this.rend.wide;
      if (this.rend.wide) { this.rend.userZoom = true; this.rend.fit(this.sc.bounds, 3); }
      else if (this.rend.manual && this.st) {
        // nothing is going to bring the rig back for you, so coming out of the
        // wide view is also how you re-centre on it
        this.rend.userZoom = true;
        this.rend.cam.tz = this.rend.cam.z = 6.5;
        this.rend.snapTo(V.pose(this.st, R));
      }
    };

    // iOS Safari pinch-zooms the whole page no matter what touch-action or the
    // viewport meta say, and the only thing that stops it is refusing the
    // gesture events.  The yard has its own pinch; the page must never scale.
    ['gesturestart', 'gesturechange', 'gestureend'].forEach(ev =>
      document.addEventListener(ev, e => {
        if (root.classList.contains('in-game')) e.preventDefault();
      }, { passive: false }));

    this.buildMenu();
    this.buildHow();
    this.bindUi();
    this.applySettings();

    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    // a hidden canvas measures nothing, so size it again whenever Play opens,
    // and leave the yard (pausing a drive) whenever another screen does
    window.addEventListener('nav', () => {
      const here = root.classList.contains('view-active');
      document.documentElement.classList.toggle('rig-driving', here && root.classList.contains('in-game'));
      if (here) { this.resize(); return; }
      if (this.mode === 'drive') {
        this.pausedMode = this.mode; this.mode = 'paused'; this.modal('pause', true);
      }
    });
    this.resize();
    requestAnimationFrame(ts => this.loop(ts));
  };

  App.resize = function () {
    this.rend.resize();
    if (this.ctl) this.ctl.render();
  };

  /* --------------------------------------------------------------- menu */
  App.buildMenu = function () {
    const cards = S.scen.LEVELS.map((lv, i) => {
      const open = S.store.unlocked(i) || S.viewing;   // a view shows every yard, none of them playable
      const stars = starRow('stars', S.store.stars(lv.id));
      if (!open) stars.appendChild(Dom.el('i', { class: 'bi bi-lock-fill lock', attrs: { 'aria-hidden': 'true' } }));
      const card = el('button', 'lvcard' + (open ? '' : ' locked'), null, [
        el('span', 'num', lv.n),
        el('span', 'body', null, [el('b', '', lv.name), el('i', '', lv.sub)]),
        stars
      ]);
      card.type = 'button';
      const best = S.store.progress[lv.id] && S.store.progress[lv.id].best;
      if (S.viewing) {
        card.disabled = true;
        if (best) card.title = t('game.view.best', { time: U.fmtTime(best.time), pulls: best.pull, hits: best.hit });
      } else if (open) on(card, 'click', () => this.openBrief(lv.id));
      else card.disabled = true;
      return card;
    });
    Dom.swap($('levelGrid'), ...cards);
  };

  /** "How to back a trailer": game.how.s1_title, s1_body, s2_... in
      language.yaml, read until the first missing number. **x** is bold. */
  App.buildHow = function () {
    const parts = [];
    for (let i = 1; t('game.how.s' + i + '_title'); i++) {
      parts.push(el('h3', '', t('game.how.s' + i + '_title')));
      parts.push(el('p', '', null, t('game.how.s' + i + '_body').split('**').map((bit, j) =>
        j % 2 ? el('b', '', bit) : document.createTextNode(bit))));
    }
    Dom.swap($('howBody'), ...parts);
  };

  App.show = function (name) {
    ['menu', 'game'].forEach(s => $('screen-' + s).classList.toggle('on', s === name));
    root.classList.toggle('in-game', name === 'game');
    // the shell's own scrollbar and navbar stay out from under the drive
    document.documentElement.classList.toggle('rig-driving', name === 'game');
  };
  App.modal = function (name, open) {
    const m = $('modal-' + name);
    if (m) m.classList.toggle('on', open !== false);
  };
  App.closeModals = function () {
    all('.rig-modal').forEach(m => m.classList.remove('on'));
  };

  /* --------------------------------------------------- gear popover */
  /** the five drive-time toggles, out of the deck and behind one icon */
  App.quick = function (open) {
    const pop = $('quickPop'), gear = $('btnQuick');
    if (open == null) open = !pop.classList.contains('on');
    pop.classList.toggle('on', open);
    gear.classList.toggle('on', open);
    gear.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  /* -------------------------------------------------------------- brief */
  /** Par times were written against the stock crawl.  A gentler feel is the
      same drive on a slower clock, so give it proportionally longer rather
      than putting the third star out of reach. */
  App.parTime = function (sc) { return sc.par.time / R.feel.spd; };

  App.openBrief = function (id) {
    if (S.viewing) return;         // a view link looks, it never plays
    const sc = S.scen.get(id);
    this.pendingId = id;
    $('briefTitle').textContent = sc.free ? sc.name : t('game.brief.title', { n: sc.n, name: sc.name });
    $('briefSub').textContent = sc.sub;
    $('briefText').textContent = sc.brief;
    Dom.swap($('briefTips'), ...sc.tips.map(tip => el('li', '', tip)));
    $('briefPar').textContent = sc.free ? t('game.brief.free')
      : t(sc.par.pull === 1 ? 'game.brief.par_one' : 'game.brief.par',
        { time: U.fmtTime(this.parTime(sc)), pulls: sc.par.pull });
    this.modal('brief', true);
  };

  /* --------------------------------------------------------------- play */
  App.start = function (id) {
    if (S.viewing) return;
    const sc = S.scen.get(id);
    this.sc = sc;
    this.st = V.copy(sc.startState);
    this.rend.setScene(sc);
    this.rend.manual = !!S.store.settings.manualCam;
    this.rend.follow = !this.rend.manual;
    this.rend.userZoom = this.rend.manual;
    this.rend.wide = false;
    this.rend.snapTo(V.pose(this.st, R));
    if (this.rend.manual) this.rend.cam.tz = this.rend.cam.z = 6.5;
    this.rend.cam.rot = this.upHeading(this.st);
    this.ctl.setSteer(0);
    this.ctl.gear = 0;
    this.run = {
      time: 0, pull: 0, hit: 0, started: false, movedBack: false,
      lastHit: -9, holding: 0, done: false
    };
    this.demo = null;
    this.mode = 'drive';
    this.flash = 0;
    this.dir = 1;
    this.headYaw = 0;
    this.ctl.throttle = this.ctl.braking = false;
    this.cab.syncGear();
    this.quick(false);
    this.closeModals();
    this.show('game');
    $('hudLevel').textContent = sc.free ? sc.name : t('game.hud.level', { n: sc.n, name: sc.name });
    this.syncHud();
    this.resize();
  };

  App.startDemo = function (id) {
    if (S.viewing) return;
    const sc = S.scen.get(id);
    this.sc = sc;
    this.rend.setScene(sc);
    this.rend.manual = !!S.store.settings.manualCam;
    this.rend.follow = !this.rend.manual;
    this.rend.userZoom = this.rend.manual;
    // the pilot is pure pursuit tuned for the stock rig; on a slow wheel it
    // lags its own commands and wanders, so the textbook run always runs stock
    const d = S.pilot.demo(sc, V.baseRig());
    this.demo = { frames: d.frames, i: 0 };
    this.st = V.copy(d.frames[0]);
    this.rend.wide = false;
    this.rend.snapTo(V.pose(this.st, R));
    this.rend.cam.rot = this.upHeading(this.st);
    // a replay nothing is allowed to follow has to start framed on the whole
    // yard, or the rig simply drives out of shot
    if (this.rend.manual) { this.rend.wide = true; this.rend.fit(sc.bounds, 3); }
    this.mode = 'demo';
    this.run = { time: 0, pull: 0, hit: 0, started: false, movedBack: false, lastHit: -9, holding: 0, done: false };
    this.quick(false);
    this.closeModals();
    this.show('game');
    $('hudLevel').textContent = t('game.hud.demo', { name: sc.name });
    root.classList.add('demo');
    this.syncHud();
    this.resize();
  };
  App.stopDemo = function () {
    root.classList.remove('demo');
    this.demo = null;
    if (this.pendingId) this.openBrief(this.pendingId);
    this.show('menu');
  };

  /* --------------------------------------------------------------- loop */
  App.loop = function (ts) {
    requestAnimationFrame(t => this.loop(t));      // schedule first: one bad
    const dt = Math.min(0.05, (ts - this.last) / 1000 || 0.016);   // frame must
    this.last = ts;                                                // not end the
    this.t += dt;                                                  // whole run
    if (this.mode !== 'drive' && this.mode !== 'demo') return;
    try {
      this.update(dt);
      this.draw(dt);
    } catch (e) {
      if (!this.errored) { this.errored = true; console.error('frame failed:', e); }
    }
  };

  App.update = function (dt) {
    const sc = this.sc, set = S.store.settings;

    if (this.mode === 'demo') {
      const d = this.demo;
      d.i = Math.min(d.i + dt * 30, d.frames.length - 1);
      this.st = d.frames[Math.floor(d.i)];
      const p = V.pose(this.st, R);
      this.rend.track(p, dt, -1, sc);
      if (d.i >= d.frames.length - 1) { this.mode = 'done-demo'; setTimeout(() => this.stopDemo(), 1400); }
      return;
    }

    this.ctl.tick(dt);
    const st = this.st, run = this.run;

    /* physics with a hard stop on contact */
    const before = V.copy(st);
    let vCmd;
    const g = this.ctl.gear;
    if (set.cabControls) {
      if (g === 0 || this.ctl.braking) vCmd = 0;
      else if (this.ctl.throttle) vCmd = g > 0 ? R.vFwd * 0.72 : -R.vRev;
      else vCmd = g > 0 ? 0.85 : -0.85;             // idle creep
    } else {
      vCmd = g === 0 ? 0 : (g > 0 ? R.vFwd * 0.72 : -R.vRev);
    }
    V.advance(st, dt, this.ctl.rad(), vCmd, R, 4);
    const pose = V.pose(st, R);
    const obj = V.hitTest(pose, sc.obstacles);
    if (obj) {
      Object.assign(st, before);
      st.v = 0;
      if (!set.cabControls) this.ctl.setGear(0);
      if (!run.latch) {                    // one count per bump, not per frame
        run.latch = true;
        run.hit++; this.flash = 0.55;
        if (navigator.vibrate && navigator.userActivation && navigator.userActivation.hasBeenActive)
          try { navigator.vibrate(70); } catch (_) { }
        this.syncHud();
      }
    } else run.latch = false;
    if (st.v < -0.2) run.movedBack = true;
    if (Math.abs(st.v) > 0.05) run.started = true;
    if (run.started && !run.done) { run.time += dt; }

    /* instructor */
    this.hint = sc.guide ? S.pilot.steer(st, sc.guide, R) : null;
    // the hint is an angle but it is drawn at an INPUT position on the bar and
    // the rim, so it has to come back through the feel curve or it points at
    // the wrong place on every setting but Road
    this.ctl.hint = (set.hint && this.hint && S.pilot.onLine(this.hint) && this.ctl.gear <= 0)
      ? V.uncurve(this.hint.steer / R.maxSteer) : null;
    this.ctl.render();

    /* scoring / completion */
    const m = S.scen.evaluate(st, sc.target, R);
    this.meas = m;
    const stopped = Math.abs(st.v) < 0.06;
    if (m.ok && stopped && !obj) run.holding += dt; else run.holding = 0;
    if (run.holding > 0.55 && !run.done) this.finish(m);

    this.coachMsg = S.pilot.coach({
      state: st, pose: pose, sc: sc, hint: this.hint, gear: this.ctl.gear,
      contact: !!obj, parked: run.done || (m.ok && stopped), imperial: set.imperial,
      started: run.started
    });

    // Which way the rig is travelling, held over while it is stopped.  Letting
    // this fall back to "forward" the instant a pedal came up meant every
    // release mid-back re-aimed the camera 12 m the other way.
    if (this.ctl.gear) this.dir = this.ctl.gear;
    else if (st.v < -0.1) this.dir = -1;
    else if (st.v > 0.1) this.dir = 1;
    this.rend.track(pose, dt, this.dir, sc);
    this.syncReadouts(m, pose);
    if (this.flash > 0) this.flash -= dt;
  };

  /* ------------------------------------------------------------- finish */
  App.finish = function (m) {
    const run = this.run, sc = this.sc;
    run.done = true;
    this.mode = 'done';
    this.ctl.setGear(0);
    if (sc.free) {
      this.coachMsg = { text: t('game.calls.free_parked'), tone: 'good' };
      run.done = false; run.holding = -3; this.mode = 'drive';
      return;
    }
    const par = this.parTime(sc);
    let stars = 1;
    if (run.hit === 0) stars++;
    if (run.hit === 0 && run.pull <= sc.par.pull && run.time <= par) stars++;
    const stats = { time: Math.round(run.time * 10) / 10, pull: run.pull, hit: run.hit };
    S.store.record(sc.id, stars, stats);
    this.buildMenu();

    const imp = S.store.settings.imperial;
    Dom.swap($('resStars'), ...starRow('', stars).childNodes);
    $('resTitle').textContent = t('game.result.title_' + stars);
    Dom.swap($('resStats'),
      row('game.result.time', U.fmtTime(run.time), run.time <= par),
      row('game.result.pulls', run.pull, run.pull <= sc.par.pull),
      row('game.result.contacts', run.hit, run.hit === 0),
      row('game.result.off_centre', U.fmtLen(Math.abs(m.lat), imp), true),
      row('game.result.angle_out', Math.abs(U.deg(m.ang)).toFixed(1) + '°', true));
    const next = S.scen.LEVELS[sc.n];        // sc.n is 1-based
    $('btnNext').style.display = next ? '' : 'none';
    this.nextId = next ? next.id : null;
    this.modal('result', true);

    function row(k, v, good) {
      return el('div', 'rrow', null, [el('span', '', t(k)), el('b', good ? 'g' : 'b', v)]);
    }
  };

  /* ---------------------------------------------------------------- hud */
  App.syncHud = function () {
    if (!this.run) return;
    $('hudPull').textContent = this.run.pull;
    $('hudHit').textContent = this.run.hit;
  };
  App.syncReadouts = function (m, pose) {
    const imp = S.store.settings.imperial;
    $('hudTime').textContent = U.fmtTime(this.run.time);
    const d = -m.along;
    $('roDist').textContent = d > 60 ? '—' : U.fmtLen(Math.max(0, d), imp);
    $('roOff').textContent = U.fmtLen(Math.abs(m.lat), imp) + (Math.abs(m.lat) < 0.15 ? '' : (m.lat > 0 ? ' L' : ' R'));
    $('roAng').textContent = Math.abs(U.deg(m.ang)).toFixed(0) + '°';
    $('roDist').className = m.inDepth ? 'g' : '';
    $('roOff').className = m.inLat ? 'g' : '';
    $('roAng').className = m.inAng ? 'g' : '';

    const c = $('coach');
    const txt = S.store.settings.calls ? this.coachMsg.text : '';
    if (c.dataset.msg !== txt) {              // :empty hides the panel entirely
      c.dataset.msg = txt;
      c.textContent = txt;
    }
    c.className = 'coach ' + (txt ? (this.coachMsg.tone || '') : '');
  };

  /* --------------------------------------------------------------- draw */
  App.view3d = function () { return !!S.store.settings.driverView; };

  /**
   * Which world heading sits at the top of the screen.  Fixed for the whole
   * level from the way the cab starts out facing, so a reverse begins pointing
   * up the screen and walks the trailer down it — without the yard swinging
   * around every time you turn the wheel.
   */
  App.upHeading = function (st) {
    return S.store.settings.northUp ? Math.PI / 2 : st.th1;
  };

  /** the projection is shared by the map, the windscreen and both mirrors */
  App.projection = function () {
    const set = S.store.settings;
    if (this.mode !== 'drive' || (!set.trajLine && !set.trajBox) || this.run.done) return null;
    const room = this.meas ? -this.meas.along : 40;
    return S.traj.project(this.st, {
      rig: R, dist: U.clamp(room + 4.5, 7, 17), steps: 40,
      obstacles: this.sc.obstacles, gear: this.ctl.gear
    });
  };

  App.draw = function (dt) {
    if (this.view3d()) this.drawCab(dt); else this.drawMap(dt);
    this.ctl.drawWheel();
    const art = V.pose(this.st, R).art;
    // each of these bails out on its own when its canvas is hidden, so the
    // three control schemes need no branching here
    this.ctl.drawGauge(art, this.st.jack);
    this.ctl.drawGauge(art, this.st.jack, this.el.cabGauge);
    this.ctl.drawGauge(art, this.st.jack, this.el.ovlGauge);
    this.cab.draw(this.ctl.hint);
    S.drawWheel(this.el.ovlWheel, this.ctl, this.ctl.hint);
    this.cab.syncGear();
  };

  /* ------------------------------------------------- out of the windscreen */
  App.drawCab = function (dt) {
    const rd = this.rend, sc = this.sc, set = S.store.settings, v3 = this.v3;
    const ctx = rd.ctx, W = rd.W, H = rd.H;
    ctx.setTransform(rd.dpr, 0, 0, rd.dpr, 0, 0);

    const opts = {
      sc: sc, st: this.st, C: rd.C, night: !!sc.night,
      target: sc.target,
      traj: this.projection(),
      trajLines: !!set.trajLine, trajBoxes: !!set.trajBox,
      guide: (set.guide || this.mode === 'demo') ? sc.guide : null,
      setup: (set.setup && this.mode === 'drive' && !this.run.started) ? sc.setupPose : null
    };

    v3.render(ctx, { x: 0, y: 0, w: W, h: H }, v3.driverCam(this.st, this.headYaw), opts);
    v3.cab(ctx, W, H, !!sc.night, this.headYaw);

    if (set.mirrors) {
      // the mirrors are the instrument you actually back on, so give them room
      const mw = U.clamp(W * 0.32, 96, 156), mh = mw * 1.18, top = Math.max(94, H * 0.12);
      const L = { x: 8, y: top, w: mw, h: mh }, Rt = { x: W - mw - 8, y: top, w: mw, h: mh };
      v3.render(ctx, L, v3.mirrorCam(this.st, 1), opts);
      v3.mirrorFrame(ctx, L, t('game.canvas.sight_side'));
      v3.render(ctx, Rt, v3.mirrorCam(this.st, -1), opts);
      v3.mirrorFrame(ctx, Rt, t('game.canvas.blind_side'));
    }

    if (set.calls && Math.abs(this.headYaw) > 0.05) {   // remind you your head is turned
      ctx.save();
      ctx.fillStyle = 'rgba(57,192,237,.9)';
      ctx.font = '700 10px ui-sans-serif,system-ui,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t(this.headYaw > 0 ? 'game.canvas.looking_left' : 'game.canvas.looking_right',
        { deg: Math.round(Math.abs(U.deg(this.headYaw))) }), W / 2, H * 0.66);
      ctx.restore();
    }
    if (this.flash > 0 && Math.floor(this.flash * 12) % 2 === 0) {
      ctx.save();
      ctx.strokeStyle = rd.C.bad; ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, W - 6, H - 6);
      ctx.restore();
    }
  };

  /* ----------------------------------------------------- down on the yard */
  App.drawMap = function (dt) {
    const rd = this.rend, sc = this.sc, set = S.store.settings;
    rd.begin();
    rd.ground(sc);
    rd.paint(sc, sc.target);
    if (set.guide || this.mode === 'demo') rd.guide(sc.guide, this.t);
    rd.obstacles(sc);
    if (set.setup && this.mode === 'drive' && !this.run.started) rd.setupMark(sc);

    const tj = this.projection();
    if (tj) rd.trajectory(tj, { lines: !!set.trajLine, boxes: !!set.trajBox });
    rd.rig(this.st, { flash: this.flash > 0 && Math.floor(this.flash * 12) % 2 === 0 });
    rd.end();
    rd.offscreenPointer(sc.target);
  };

  /* ----------------------------------------------------------- settings */
  App.applySettings = function () {
    const s = S.store.settings;
    all('[data-t]').forEach(b => {
      b.classList.toggle('on', !!s[b.dataset.t]);
      b.setAttribute('aria-pressed', s[b.dataset.t] ? 'true' : 'false');
    });
    // pickers: one button per value, the matching one lights up
    all('[data-s]').forEach(b =>
      b.classList.toggle('on', s[b.dataset.s] === b.dataset.v));
    V.feel(s.feel);                  // before anything reads a speed off the rig
    // toggling this mid-level takes effect at once, either way — but only on
    // the toggle, so that any other setting change leaves a camera the player
    // has already panned exactly where they put it
    const wasManual = this.rend.manual;
    this.rend.manual = !!s.manualCam;
    if (this.rend.manual !== wasManual) {
      this.rend.follow = !this.rend.manual;
      this.rend.userZoom = this.rend.manual;
      if (!this.rend.manual) this.rend.wide = false;
    }
    root.classList.toggle('view3d', !!s.driverView);
    root.classList.toggle('cabctl', !!s.cabControls);
    // the cab set is already a floating overlay, so it simply wins: turning
    // both on is not two layers of controls, it is the fuller of the two
    root.classList.toggle('ovlctl', !!s.overlayCtl && !s.cabControls);
    root.classList.toggle('swapctl', !!s.swapCtl);
    root.classList.toggle('swappdl', !!s.swapPedals);
    root.classList.toggle('noreadouts', !s.readouts);
    this.ctl.scheme = s.cabControls ? 'cab' : 'deck';
    this.ctl.dragMode = s.driverView ? 'look' : 'pan';
    if (!s.cabControls) { this.ctl.throttle = false; this.ctl.braking = false; }
    const bv = $('btnView');
    bv.textContent = t(s.driverView ? 'game.hud.map' : 'game.hud.cab');
    bv.classList.toggle('on', !!s.driverView);
    this.resize();
  };

  App.bindUi = function () {
    const self = this;

    /* every setting change goes through here, so Ctrl+Z puts it back */
    const setTo = (k, value) => {
      const before = S.store.settings[k];
      if (before === value) return;
      const put = v => () => {
        S.store.settings[k] = v;
        S.store.save();
        self.applySettings();
        if (k === 'unlockAll') self.buildMenu();
      };
      put(value)();
      Undo.record({ label: t('game.undo.setting'), undo: put(before), redo: put(value), screen: 'play' });
    };

    all('[data-t]').forEach(b => {
      on(b, 'click', () => setTo(b.dataset.t, !S.store.settings[b.dataset.t]));
    });

    /* the same wiring for a setting that is a choice rather than a switch */
    all('[data-s]').forEach(b => {
      on(b, 'click', () => setTo(b.dataset.s, b.dataset.v));
    });

    on($('btnView'), 'click', () => setTo('driverView', !S.store.settings.driverView));

    on($('btnFree'), 'click', () => self.openBrief('free'));
    on($('btnHow'), 'click', () => self.modal('how', true));
    // no confirm: it is undoable (Ctrl+Z, or the toast's Undo)
    on($('btnReset'), 'click', () => S.store.reset(() => { self.buildMenu(); self.applySettings(); }));

    on($('btnDrive'), 'click', () => self.start(self.pendingId));
    on($('btnDemo'), 'click', () => self.startDemo(self.pendingId));
    on($('btnBriefClose'), 'click', () => self.closeModals());

    on($('btnQuick'), 'click', () => self.quick());
    // anywhere else — including the yard itself — puts it away again
    document.addEventListener('pointerdown', e => {
      const pop = $('quickPop');
      if (!pop.classList.contains('on')) return;
      if (pop.contains(e.target) || $('btnQuick').contains(e.target)) return;
      self.quick(false);
    });

    on($('btnPause'), 'click', () => {
      if (self.mode === 'demo' || self.mode === 'done-demo') { self.stopDemo(); return; }
      self.quick(false);
      self.modal('pause', true);
      self.pausedMode = self.mode;
      self.mode = 'paused';
    });
    on($('btnResume'), 'click', () => { self.closeModals(); self.mode = self.pausedMode || 'drive'; });
    on($('btnRestart'), 'click', () => { self.closeModals(); self.start(self.sc.id); });
    on($('btnQuit'), 'click', () => { self.closeModals(); self.mode = 'menu'; self.show('menu'); });

    on($('btnRetry'), 'click', () => self.start(self.sc.id));
    on($('btnNext'), 'click', () => {
      // openBrief only raises the brief; the result card is still up and, being
      // later in the DOM at the same z-index, would sit right on top of it —
      // which looked exactly like the button doing nothing
      const id = self.nextId;
      self.closeModals();
      self.mode = 'menu';
      self.show('menu');
      if (id) self.openBrief(id);
    });
    on($('btnMenu'), 'click', () => { self.closeModals(); self.mode = 'menu'; self.show('menu'); });

    all('[data-close]').forEach(b =>
      on(b, 'click', () => self.closeModals()));

    window.addEventListener('keydown', e => {
      if (!S.keyOk(e)) return;
      if (e.key === 'r' && self.sc && self.mode === 'drive') self.start(self.sc.id);
      if (e.key === 'Escape') { self.quick(false); self.closeModals(); }
    });
  };

  // started by static/js/rig.js once the language file and the account's
  // progress have loaded
})();
