/* controls.js — the cab: steering bar, pedals, wheel + articulation gauges,
   plus pan/pinch on the canvas.  Everything is pointer-event based so touch,
   pen and mouse behave the same. */
(function () {
  const S = window.STP, U = S.U, R = S.RIG;

  function Controls(el, rend) {
    this.rend = rend;
    this.steer = 0;          // -1 .. 1  (left positive, matches +rad)
    this.gear = 0;           // -1 reverse, 0 neutral, 1 forward
    this.throttle = false;   // cab scheme: gas pedal down
    this.braking = false;    // cab scheme: brake pedal down
    this.hint = null;        // -1..1 recommended position, or null
    this.busy = 0;           // controls currently under a finger
    this.keys = {};
    this.onGear = null;
    this.dragMode = 'pan';   // 'look' while the driver view is up
    this.onLook = null;

    this.bar = el.bar; this.knob = el.knob; this.hintEl = el.hint;
    this.wheelCv = el.wheel; this.gaugeCv = el.gauge;
    this.bind(el);
    this.render();
  }

  Controls.prototype.setSteer = function (v) {
    this.steer = U.clamp(v, -1, 1);
    this.render();
  };
  /* The one place every input path turns into an angle — the deck bar, both
     wheels and the keyboard all land here, so the feel curve goes on once. */
  Controls.prototype.rad = function () { return S.veh.curve(this.steer) * R.maxSteer; };

  Controls.prototype.bind = function (el) {
    const self = this;

    /* ---- steering bar: absolute position, holds where you leave it ---- */
    let dragging = false;
    const setFromX = (clientX) => {
      const r = self.bar.getBoundingClientRect();
      const pad = 22;                                   // knob half width
      const t = (clientX - r.left - pad) / (r.width - pad * 2);
      self.setSteer(U.clamp(1 - t * 2, -1, 1));
    };
    const down = e => {
      if (!dragging) { dragging = true; self.busy++; }
      try { self.bar.setPointerCapture(e.pointerId); } catch (_) { }
      setFromX(e.clientX); e.preventDefault();
    };
    const move = e => { if (dragging) { setFromX(e.clientX); e.preventDefault(); } };
    const up = e => {
      if (dragging) { dragging = false; self.busy = Math.max(0, self.busy - 1); }
      try { self.bar.releasePointerCapture(e.pointerId); } catch (_) { }
    };
    self.bar.addEventListener('pointerdown', down);
    self.bar.addEventListener('pointermove', move);
    self.bar.addEventListener('pointerup', up);
    self.bar.addEventListener('pointercancel', up);

    /* ---- pedals: hold to move ---- */
    this.holdBtn(el.fwd, 1);
    this.holdBtn(el.rev, -1);
    el.center.addEventListener('click', () => self.setSteer(0));

    /* ---- keyboard (desktop) ---- */
    window.addEventListener('keydown', e => {
      if (e.repeat || !S.keyOk(e)) return;
      const k = e.key.toLowerCase();
      self.keys[k] = true;
      if (self.scheme === 'cab') {
        if (k === 'w' || k === 'arrowup') self.throttle = true;
        if (k === 's' || k === 'arrowdown' || k === 'b') self.braking = true;
        if (k === '1') self.setGear(-1);
        if (k === '2') self.setGear(0);
        if (k === '3') self.setGear(1);
      } else {
        if (k === 'w' || k === 'arrowup') self.setGear(1);
        if (k === 's' || k === 'arrowdown') self.setGear(-1);
      }
      if (k === ' ') { self.setSteer(0); e.preventDefault(); }
    });
    window.addEventListener('keyup', e => {
      const k = e.key.toLowerCase();
      self.keys[k] = false;
      if (self.scheme === 'cab') {
        if (k === 'w' || k === 'arrowup') self.throttle = false;
        if (k === 's' || k === 'arrowdown' || k === 'b') self.braking = false;
      } else {
        if ((k === 'w' || k === 'arrowup') && self.gear === 1) self.setGear(0);
        if ((k === 's' || k === 'arrowdown') && self.gear === -1) self.setGear(0);
      }
    });

    /* ---- canvas: drag to pan, pinch to zoom, double tap to re-fit ----
       Every one of these only ever fires for a finger that came down on the
       yard itself and while no control is being worked, so driving the rig
       can never move the view out from under you. */
    const cv = el.canvas, pts = new Map();
    let lastDist = 0, lastTap = 0, moved = 0;
    cv.addEventListener('pointerdown', e => {
      if (self.busy) return;              // a wheel or a pedal has a thumb on it
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      try { cv.setPointerCapture(e.pointerId); } catch (_) { }
    });
    cv.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const arr = [...pts.values()];
      const cam = self.rend.cam;
      if (arr.length === 1) {
        const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
        moved += Math.abs(dx) + Math.abs(dy);
        // grabbing a control mid-drag ends the drag rather than dragging on
        if (self.busy) return;
        if (moved > 8) {
          if (self.dragMode === 'look') {
            if (self.onLook) self.onLook(dx, dy);
          } else {
            self.rend.follow = false;
            self.rend.panScreen(dx, dy);
          }
        }
      } else if (arr.length === 2) {
        const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        if (self.busy) { lastDist = 0; return; }
        if (lastDist) { cam.tz = cam.z = U.clamp(cam.z * (d / lastDist), 2.2, 26); self.rend.userZoom = true; }
        lastDist = d;
      }
    });
    const endPtr = e => {
      if (!pts.delete(e.pointerId)) return;      // never one of ours
      if (pts.size < 2) lastDist = 0;
      if (moved < 8 && !self.busy) {
        const now = Date.now();
        if (now - lastTap < 300) {
          if (!self.rend.manual) { self.rend.follow = true; self.rend.userZoom = false; }
          if (self.onDoubleTap) self.onDoubleTap();
        }
        lastTap = now;
      }
    };
    cv.addEventListener('pointerup', endPtr);
    cv.addEventListener('pointercancel', endPtr);
    cv.addEventListener('wheel', e => {
      const cam = self.rend.cam;
      cam.tz = cam.z = U.clamp(cam.z * (e.deltaY > 0 ? 0.92 : 1.09), 2.2, 26);
      self.rend.userZoom = true;
      e.preventDefault();
    }, { passive: false });
  };

  /**
   * Hold-to-move: the button owns the gear only while it is held down.
   * Shared by the deck's pedals and the floating overlay's forward/reverse.
   */
  Controls.prototype.holdBtn = function (node, g) {
    const self = this;
    let held = false;                     // pointerup and pointerleave both fire
    const on = e => {
      if (!held) { held = true; self.busy++; }
      self.setGear(g); node.classList.add('held'); e.preventDefault();
    };
    const off = () => {
      if (held) { held = false; self.busy = Math.max(0, self.busy - 1); }
      if (self.gear === g) self.setGear(0);
      node.classList.remove('held');
    };
    node.addEventListener('pointerdown', on);
    node.addEventListener('pointerup', off);
    node.addEventListener('pointerleave', off);
    node.addEventListener('pointercancel', off);
  };

  Controls.prototype.setGear = function (g) {
    if (this.gear === g) return;
    const prev = this.gear;
    this.gear = g;
    if (this.onGear) this.onGear(g, prev);
  };

  /** continuous keyboard steering, called each frame */
  Controls.prototype.tick = function (dt) {
    const k = this.keys;
    let d = 0;
    if (k['a'] || k['arrowleft']) d += 1;
    if (k['d'] || k['arrowright']) d -= 1;
    if (d) this.setSteer(this.steer + d * dt * 1.25);
  };

  /* ------------------------------------------------------------- visuals */
  Controls.prototype.render = function () {
    const r = this.bar.getBoundingClientRect();
    if (r.width < 60) return;
    const pad = 22;
    const span = r.width - pad * 2;
    this.knob.style.left = (pad + (1 - this.steer) / 2 * span) + 'px';
    if (this.hint == null) this.hintEl.style.display = 'none';
    else {
      this.hintEl.style.display = 'block';
      this.hintEl.style.left = (pad + (1 - U.clamp(this.hint, -1, 1)) / 2 * span) + 'px';
    }
  };

  function fitCanvas(cv) {
    const r = cv.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return null;      // hidden (demo mode)
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (cv.width !== Math.round(r.width * dpr)) {
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
    }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { c, w: r.width, h: r.height };
  }

  /** steering wheel: turns the way a real wheel turns for this steer angle */
  Controls.prototype.drawWheel = function () {
    const g = fitCanvas(this.wheelCv);
    if (!g) return;
    const c = g.c, w = g.w, h = g.h;
    c.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, rad = Math.min(w, h) / 2 - 3;
    const turn = -this.steer * 2.2;          // ~2 turns lock to lock, visual
    c.save(); c.translate(cx, cy); c.rotate(turn);
    c.strokeStyle = '#c9d2dd'; c.lineWidth = rad * 0.22;
    c.beginPath(); c.arc(0, 0, rad * 0.82, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = '#8f99a6'; c.lineWidth = rad * 0.16;
    for (const a of [Math.PI * 0.5, Math.PI * 1.17, Math.PI * 1.83]) {
      c.beginPath(); c.moveTo(0, 0);
      c.lineTo(Math.cos(a) * rad * 0.8, Math.sin(a) * rad * 0.8); c.stroke();
    }
    c.fillStyle = '#5a636e';
    c.beginPath(); c.arc(0, 0, rad * 0.26, 0, Math.PI * 2); c.fill();
    // hand mark at the bottom of the wheel — the classic backing reference
    c.fillStyle = '#ffb020';
    c.beginPath(); c.arc(0, rad * 0.82, rad * 0.13, 0, Math.PI * 2); c.fill();
    c.restore();
  };

  /** articulation gauge: trailer angle with the danger band */
  Controls.prototype.drawGauge = function (art, jack, cv) {
    const g = fitCanvas(cv || this.gaugeCv);
    if (!g) return;
    const c = g.c, w = g.w, h = g.h;
    c.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h * 0.82, rad = Math.min(w / 2, h * 0.78) - 4;
    const lim = R.jack;
    const map = a => -Math.PI / 2 + (a / lim) * (Math.PI / 2 * 0.95);   // up = straight
    const band = (a0, a1, col, lw) => {
      c.strokeStyle = col; c.lineWidth = lw; c.lineCap = 'butt';
      c.beginPath(); c.arc(cx, cy, rad - lw / 2, map(a0), map(a1)); c.stroke();
    };
    // sweeps drawn from straight-ahead outward, both directions
    band(-lim, -U.rad(55), '#ff4d4f', 7); band(-U.rad(55), -U.rad(38), '#ffb020', 7);
    band(-U.rad(38), U.rad(38), '#2f3a45', 7);
    band(U.rad(38), U.rad(55), '#ffb020', 7); band(U.rad(55), lim, '#ff4d4f', 7);
    const a = U.clamp(art, -lim, lim), ang = map(a);
    c.strokeStyle = jack ? '#ff4d4f' : (Math.abs(a) > U.rad(55) ? '#ffb020' : '#eef2f7');
    c.lineWidth = 2.5; c.lineCap = 'round';
    c.beginPath(); c.moveTo(cx, cy);
    c.lineTo(cx + Math.cos(ang) * rad * 0.82, cy + Math.sin(ang) * rad * 0.82); c.stroke();
    c.fillStyle = '#eef2f7';
    c.font = '600 11px ui-sans-serif,system-ui,sans-serif';
    c.textAlign = 'center';
    c.fillText(Math.round(Math.abs(U.deg(art))) + '°', cx, cy - 3);
    if (w > 66) {
      c.font = '600 8px ui-sans-serif,system-ui,sans-serif';
      c.fillStyle = '#98a2b0';
      c.fillText(U.t('game.canvas.trailer'), cx, cy + 8);
    }
  };

  S.Controls = Controls;
})();
