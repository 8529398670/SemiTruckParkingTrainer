/* cab.js — the overlay control set: a steering wheel you turn with your
   thumb, a gas pedal, a brake pedal and an R/N/D shifter.
   It drives the same Controls object as the simple deck, so the rest of the
   game does not care which one is on screen. */
(function () {
  const S = window.STP, U = S.U, R = S.RIG;

  const LOCK = U.rad(215);        // wheel rotation for full steering lock

  function Cab(el, ctl) {
    this.ctl = ctl;
    this.wheelCv = el.wheel;
    this.gaugeCv = el.gauge;
    this.shifter = el.shifter;
    this.gas = el.gas;
    this.brake = el.brake;
    this.drag = null;
    this.bind();
  }

  Cab.prototype.bind = function () {
    const self = this, ctl = this.ctl, cv = this.wheelCv;

    /* ---- wheel: track the finger's angle about the hub.  Capturing the
       pointer means you can slide away from the wheel for finer control,
       exactly like holding the rim at arm's length. ---- */
    const angleAt = e => {
      const r = cv.getBoundingClientRect();
      return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
    };
    cv.addEventListener('pointerdown', e => {
      // start the drag first: losing capture must not cost you the wheel
      self.drag = { prev: angleAt(e), acc: 0, from: ctl.steer, id: e.pointerId, moved: 0 };
      try { cv.setPointerCapture(e.pointerId); } catch (_) { }
      e.preventDefault();
    });
    cv.addEventListener('pointermove', e => {
      const d = self.drag;
      if (!d || d.id !== e.pointerId) return;
      const a = angleAt(e), step = U.wrap(a - d.prev);
      d.prev = a; d.acc += step; d.moved += Math.abs(step);
      ctl.setSteer(d.from - d.acc / LOCK);
      e.preventDefault();
    });
    const end = e => {
      const d = self.drag;
      if (!d) return;
      if (d.moved < 0.05 && Date.now() - (self.lastTap || 0) < 320) ctl.setSteer(0);  // double tap centres
      self.lastTap = Date.now();
      self.drag = null;
      try { cv.releasePointerCapture(e.pointerId); } catch (_) { }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);

    /* ---- pedals ---- */
    const pedal = (node, key) => {
      const on = e => { ctl[key] = true; node.classList.add('held'); e.preventDefault(); };
      const off = () => { ctl[key] = false; node.classList.remove('held'); };
      node.addEventListener('pointerdown', on);
      node.addEventListener('pointerup', off);
      node.addEventListener('pointerleave', off);
      node.addEventListener('pointercancel', off);
    };
    pedal(this.gas, 'throttle');
    pedal(this.brake, 'braking');

    /* ---- shifter ---- */
    this.shifter.querySelectorAll('button').forEach(b => {
      b.addEventListener('click', () => {
        ctl.setGear(parseInt(b.dataset.g, 10));
        self.syncGear();
      });
    });
    this.syncGear();
  };

  Cab.prototype.syncGear = function () {
    const g = this.ctl.gear;
    this.shifter.querySelectorAll('button').forEach(b =>
      b.classList.toggle('on', parseInt(b.dataset.g, 10) === g));
  };

  /* --------------------------------------------------------------- draw */
  Cab.prototype.draw = function (hint) {
    const cv = this.wheelCv, r = cv.getBoundingClientRect();
    if (r.width < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (cv.width !== Math.round(r.width * dpr)) {
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, r.width, r.height);

    const cx = r.width / 2, cy = r.height / 2, rad = Math.min(r.width, r.height) / 2 - 4;
    const rot = -this.ctl.steer * LOCK;

    // recommended wheel position, marked on the outside of the rim
    if (hint != null) {
      const a = -hint * LOCK - Math.PI / 2;
      c.strokeStyle = 'rgba(61,220,132,.95)'; c.lineWidth = 4; c.lineCap = 'round';
      c.beginPath();
      c.arc(cx, cy, rad, a - 0.22, a + 0.22);
      c.stroke();
    }

    c.save();
    c.translate(cx, cy); c.rotate(rot);
    c.strokeStyle = '#20242a'; c.lineWidth = rad * 0.30;
    c.beginPath(); c.arc(0, 0, rad * 0.80, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = '#39414b'; c.lineWidth = rad * 0.22;
    c.beginPath(); c.arc(0, 0, rad * 0.80, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = '#2b323a'; c.lineWidth = rad * 0.17;
    for (const a of [Math.PI * 0.5, Math.PI * 1.17, Math.PI * 1.83]) {
      c.beginPath(); c.moveTo(0, 0);
      c.lineTo(Math.cos(a) * rad * 0.78, Math.sin(a) * rad * 0.78); c.stroke();
    }
    c.fillStyle = '#4a535e';
    c.beginPath(); c.arc(0, 0, rad * 0.27, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#e6ebf1';
    c.font = '700 ' + (rad * 0.2) + 'px ui-sans-serif,system-ui,sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('▲', 0, -rad * 0.52);                      // top-of-wheel index
    // the hand mark: bottom of the wheel goes the way the trailer goes
    c.fillStyle = '#ffb020';
    c.beginPath(); c.arc(0, rad * 0.80, rad * 0.115, 0, Math.PI * 2); c.fill();
    c.restore();
  };

  S.Cab = Cab;
})();
