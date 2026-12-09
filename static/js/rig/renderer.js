/* renderer.js — top-down canvas view.
 *
 * The world is metres with +y north; the canvas transform flips y so all the
 * drawing code can stay in world coordinates.  Text is drawn through wText(),
 * which un-flips locally so labels stay upright at a fixed pixel size.
 */
(function () {
  const S = window.STP, U = S.U, V = S.veh, R = S.RIG;

  const DAY = {
    sky: '#191d19', dirt: '#242a20', ground: '#3a3f46', groundEdge: '#2b2f35',
    paint: '#d8c65a', paintDim: 'rgba(216,198,90,.35)',
    building: '#4c5058', buildingTop: '#5b6069', door: '#2a2d33',
    fence: '#6a7079', barrier: '#8a8f98', cone: '#ff8a3d', crate: '#5d6b7a',
    parked: '#9aa2ad', parkedTop: '#b3bac4',
    tractor: '#e34b3d', tractorDark: '#a4322a', glass: '#2f3a45',
    trailer: '#e8ecf2', trailerEdge: '#9aa2ad', tyre: '#1c1f24', steerTyre: '#ff8a3d',
    good: '#3ddc84', warn: '#ffb020', bad: '#ff4d4f', guide: '#39c0ed',
    text: '#eef2f7', shadow: 'rgba(0,0,0,.28)'
  };
  const NIGHT = Object.assign({}, DAY, {
    sky: '#101310', dirt: '#171a14', ground: '#23272d', groundEdge: '#191c21', building: '#31353c',
    buildingTop: '#3b4048', parked: '#6f7681', parkedTop: '#7d848f',
    trailer: '#b9c0c9', fence: '#4a4f57', barrier: '#5f646c',
    paint: '#b8a63f', shadow: 'rgba(0,0,0,.5)'
  });

  function Renderer(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    // cam.rot is the WORLD heading that appears "up" on screen.  It is set
    // ONCE per level from the direction the cab starts out facing and then
    // left alone — a map that turns under you is unreadable.
    this.cam = { x: 0, y: -12, z: 7, tx: 0, ty: -12, tz: 7, rot: Math.PI / 2 };
    this.W = 0; this.H = 0; this.dpr = 1;
    this.follow = true;
    this.lead = 0;            // how far ahead of the rig the camera is sitting
    this.manual = false;      // player drives the camera; never move it for them
    this.blotches = null;
    this.C = DAY;
  }

  Renderer.prototype.resize = function () {
    const r = this.cv.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.W = r.width; this.H = r.height; this.dpr = dpr;
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
  };

  Renderer.prototype.fit = function (b, pad) {
    pad = pad || 6;
    const a = this.spin(), ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const zx = this.W / (w * ca + h * sa + pad * 2), zy = this.H / (w * sa + h * ca + pad * 2);
    this.cam.tz = this.cam.z = Math.min(zx, zy);
    this.cam.tx = this.cam.x = (b.x0 + b.x1) / 2;
    this.cam.ty = this.cam.y = (b.y0 + b.y1) / 2;
  };

  /** rotation the world gets before the y-flip, so cam.rot ends up pointing up */
  Renderer.prototype.spin = function () { return Math.PI / 2 - this.cam.rot; };

  Renderer.prototype.setScene = function (sc) {
    this.C = sc.night ? NIGHT : DAY;
    this.lead = 0;
    // deterministic asphalt mottling so the yard does not look like paper
    const b = sc.bounds, out = [], far = [];
    let seed = 20240917;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 90; i++)
      out.push({
        x: U.lerp(b.x0, b.x1, rnd()), y: U.lerp(b.y0, b.y1, rnd()),
        r: 1.2 + rnd() * 4.2, a: 0.015 + rnd() * 0.035
      });
    const M = 90;                                   // scrub outside the fence
    for (let i = 0; i < 150; i++) {
      const x = U.lerp(b.x0 - M, b.x1 + M, rnd()), y = U.lerp(b.y0 - M, b.y1 + M, rnd());
      if (x > b.x0 - 3 && x < b.x1 + 3 && y > b.y0 - 3 && y < b.y1 + 3) continue;
      far.push({ x, y, r: 3 + rnd() * 14, a: 0.25 + rnd() * 0.5 });
    }
    this.blotches = out; this.outside = far;
  };

  Renderer.prototype.w2s = function (x, y) {
    const a = this.spin(), c = Math.cos(a), s = Math.sin(a), z = this.cam.z;
    const dx = x - this.cam.x, dy = y - this.cam.y;
    return { x: this.W / 2 + (dx * c - dy * s) * z, y: this.H / 2 - (dx * s + dy * c) * z };
  };
  Renderer.prototype.s2w = function (x, y) {
    const a = this.spin(), c = Math.cos(a), s = Math.sin(a), z = this.cam.z;
    const rx = (x - this.W / 2) / z, ry = -(y - this.H / 2) / z;
    return { x: this.cam.x + rx * c + ry * s, y: this.cam.y - rx * s + ry * c };
  };
  /** move the camera by a screen-space drag, whatever way the world is turned */
  Renderer.prototype.panScreen = function (dx, dy) {
    const a = -this.spin(), c = Math.cos(a), s = Math.sin(a), z = this.cam.z;
    const rx = -dx / z, ry = dy / z;
    const c2 = this.cam;
    c2.x = c2.tx = c2.x + (rx * c - ry * s);
    c2.y = c2.ty = c2.y + (rx * s + ry * c);
  };

  Renderer.prototype.snapTo = function (p) {
    const c = this.cam;
    c.x = c.tx = (p.tail.x + p.tractor.cx) / 2;
    c.y = c.ty = (p.tail.y + p.tractor.cy) / 2;
  };

  /**
   * Follow the rig, and unless the player has pinched, pick a zoom that keeps
   * the dock in shot — so it pulls back for the long drive and closes in for
   * the last few metres.  The camera is then clamped so the yard fills the
   * view rather than drifting off into empty space.
   */
  Renderer.prototype.track = function (p, dt, gear, sc) {
    const c = this.cam;
    if (this.manual) {                  // the view is the player's to move
      c.tx = c.x; c.ty = c.y; c.tz = c.z;
      return;
    }
    if (this.follow) {
      const wTail = gear < 0 ? 0.6 : 0.35;
      c.tx = p.tail.x * wTail + p.tractor.cx * (1 - wTail);
      c.ty = p.tail.y * wTail + p.tractor.cy * (1 - wTail);
      // Lead the camera the way the rig is going, so the space you are backing
      // into sits in front of you rather than off the bottom of the screen.
      // Eased, not switched: forward and reverse want the lead 12 m apart, and
      // snapping between them threw the whole yard across the screen every
      // time a pedal went down or came up.
      if (gear) {
        const want = gear < 0 ? -7 : 5;
        this.lead += (want - this.lead) * (1 - Math.pow(0.5, dt));
      }
      c.tx += Math.cos(p.tractor.a) * this.lead;
      c.ty += Math.sin(p.tractor.a) * this.lead;
      if (sc && !this.userZoom) {
        const d = U.dist(p.tail.x, p.tail.y, sc.target.x, sc.target.y);
        c.tz = U.clamp(Math.min(this.W, this.H) / Math.max(30, d * 1.3 + 18), 4.0, 9.5);
      }
      if (sc) {
        // frame the yard rather than the void: the visible rectangle is tilted
        // by the level's fixed orientation, so use its world-axis extents
        const b = sc.bounds, m = 5;
        const a = this.spin(), ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
        const sw = this.W / (2 * c.tz), sh = this.H / (2 * c.tz);
        const hx = sw * ca + sh * sa, hy = sw * sa + sh * ca;
        c.tx = (b.x1 - b.x0 + m * 2 > hx * 2) ? U.clamp(c.tx, b.x0 - m + hx, b.x1 + m - hx) : (b.x0 + b.x1) / 2;
        c.ty = (b.y1 - b.y0 + m * 2 > hy * 2) ? U.clamp(c.ty, b.y0 - m + hy, b.y1 + m - hy) : (b.y0 + b.y1) / 2;
      }
    }
    const k = 1 - Math.pow(0.0015, dt);
    c.x += (c.tx - c.x) * k; c.y += (c.ty - c.y) * k;
    c.z += (c.tz - c.z) * (1 - Math.pow(0.02, dt));
  };

  /* ------------------------------------------------------------ drawing */
  Renderer.prototype.begin = function () {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.C.sky;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.save();
    ctx.translate(this.W / 2, this.H / 2);
    ctx.scale(this.cam.z, -this.cam.z);
    ctx.rotate(this.spin());
    ctx.translate(-this.cam.x, -this.cam.y);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  };
  Renderer.prototype.end = function () { this.ctx.restore(); };
  Renderer.prototype.px = function (n) { return n / this.cam.z; };

  Renderer.prototype.wText = function (str, x, y, size, color, align, rot) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1 / this.cam.z, -1 / this.cam.z);
    // inside the world transform the local frame carries the camera spin;
    // undo it for screen-upright text, or pin to a world angle instead
    if (rot === undefined || rot === null) ctx.rotate(this.spin());
    else ctx.rotate(-rot);
    ctx.font = '600 ' + size + 'px ui-sans-serif,-apple-system,system-ui,sans-serif';
    ctx.textAlign = align || 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, 0, 0);
    ctx.restore();
  };

  function boxPath(ctx, o) {
    const c = U.corners(o);
    ctx.beginPath();
    ctx.moveTo(c[0].x, c[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(c[i].x, c[i].y);
    ctx.closePath();
  }
  Renderer.prototype.box = function (o, fill, stroke, w) {
    const ctx = this.ctx;
    boxPath(ctx, o);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = this.px(w || 1.5); ctx.stroke(); }
  };

  Renderer.prototype.ground = function (sc) {
    const ctx = this.ctx, C = this.C, b = sc.bounds;
    ctx.fillStyle = C.dirt;                           // rough ground beyond the yard
    for (const bl of this.outside) {
      ctx.globalAlpha = bl.a;
      ctx.beginPath(); ctx.arc(bl.x, bl.y, bl.r, 0, U.TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.ground;
    ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    ctx.fillStyle = '#000';
    for (const bl of this.blotches) {
      ctx.globalAlpha = bl.a;
      ctx.beginPath(); ctx.arc(bl.x, bl.y, bl.r, 0, U.TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = C.groundEdge; ctx.lineWidth = this.px(3);
    ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  };

  Renderer.prototype.paint = function (sc, target) {
    const ctx = this.ctx, C = this.C;
    for (const p of sc.paint) {
      if (p.t === 'building') {
        ctx.fillStyle = C.building;
        ctx.fillRect(p.x0, p.y, p.x1 - p.x0, p.h);
        ctx.fillStyle = C.buildingTop;
        ctx.fillRect(p.x0, p.y + p.h - 1.2, p.x1 - p.x0, 1.2);
      } else if (p.t === 'stall' || p.t === 'slot') {
        const h = U.rad(p.h), dx = Math.cos(h), dy = Math.sin(h);
        const nx = -dy, ny = dx, hw = p.w / 2, d = p.d;
        ctx.strokeStyle = p.target ? C.paint : C.paintDim;
        ctx.lineWidth = this.px(p.target ? 3 : 2);
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(p.x + nx * hw * s, p.y + ny * hw * s);
          ctx.lineTo(p.x + nx * hw * s - dx * d, p.y + ny * hw * s - dy * d);
          ctx.stroke();
        }
        if (p.t === 'slot') {                       // closed box for the park
          ctx.beginPath();
          ctx.moveTo(p.x + nx * hw - dx * d, p.y + ny * hw - dy * d);
          ctx.lineTo(p.x - nx * hw - dx * d, p.y - ny * hw - dy * d);
          ctx.stroke();
        }
        if (p.num != null) {
          const lx = p.x - dx * 2.4, ly = p.y - dy * 2.4;
          this.wText(String(p.num), lx, ly, 11, p.target ? C.paint : 'rgba(230,235,242,.30)');
        }
      }
    }
    if (target) this.targetZone(target);
  };

  Renderer.prototype.targetZone = function (tg) {
    const ctx = this.ctx, C = this.C;
    const h = U.rad(tg.h), dx = Math.cos(h), dy = Math.sin(h), nx = -dy, ny = dx;
    const len = R.trLen, hw = tg.lat + R.trW / 2;
    const cx = tg.x - dx * (len / 2 - 0.2), cy = tg.y - dy * (len / 2 - 0.2);
    const zone = { cx, cy, a: h, hl: len / 2, hw: hw };
    ctx.save();
    ctx.globalAlpha = 0.16; this.box(zone, C.good); ctx.globalAlpha = 1;
    this.box(zone, null, 'rgba(61,220,132,.55)', 2);
    // dock line + centre line
    ctx.strokeStyle = C.good; ctx.lineWidth = this.px(3);
    ctx.beginPath();
    ctx.moveTo(tg.x + nx * hw, tg.y + ny * hw);
    ctx.lineTo(tg.x - nx * hw, tg.y - ny * hw);
    ctx.stroke();
    ctx.setLineDash([this.px(6), this.px(6)]);
    ctx.lineWidth = this.px(1.5); ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(tg.x, tg.y); ctx.lineTo(tg.x - dx * len, tg.y - dy * len);
    ctx.stroke();
    ctx.restore();
  };

  Renderer.prototype.obstacles = function (sc) {
    const ctx = this.ctx, C = this.C;
    for (const o of sc.obstacles) {
      if (o.kind === 'building') continue;               // drawn as paint
      if (o.kind === 'trailer') {
        ctx.save();
        ctx.globalAlpha = 0.35; ctx.fillStyle = C.shadow;
        boxPath(ctx, { cx: o.cx + 0.25, cy: o.cy - 0.35, a: o.a, hl: o.hl, hw: o.hw });
        ctx.fill(); ctx.restore();
        this.box(o, C.parked, C.groundEdge, 1.2);
        const c = Math.cos(o.a), s = Math.sin(o.a);
        ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = this.px(1);
        for (let i = -3; i <= 3; i++) {
          const t = i * 2.0;
          ctx.beginPath();
          ctx.moveTo(o.cx + c * t + -s * o.hw, o.cy + s * t + c * o.hw);
          ctx.lineTo(o.cx + c * t - -s * o.hw, o.cy + s * t - c * o.hw);
          ctx.stroke();
        }
        this.box({ cx: o.cx - c * (o.hl - 0.15), cy: o.cy - s * (o.hl - 0.15), a: o.a, hl: 0.15, hw: o.hw },
          C.parkedTop, null);
      } else if (o.kind === 'cone') {
        ctx.fillStyle = C.cone;
        ctx.beginPath(); ctx.arc(o.cx, o.cy, 0.42, 0, U.TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.65)';
        ctx.beginPath(); ctx.arc(o.cx, o.cy, 0.2, 0, U.TAU); ctx.fill();
      } else if (o.kind === 'fence') {
        ctx.strokeStyle = C.fence; ctx.lineWidth = this.px(3);
        const c = U.corners(o);
        ctx.beginPath(); ctx.moveTo((c[0].x + c[1].x) / 2, (c[0].y + c[1].y) / 2);
        ctx.lineTo((c[2].x + c[3].x) / 2, (c[2].y + c[3].y) / 2); ctx.stroke();
        ctx.globalAlpha = 0.35; ctx.lineWidth = this.px(9); ctx.stroke(); ctx.globalAlpha = 1;
      } else if (o.kind === 'barrier') {
        this.box(o, C.barrier, 'rgba(0,0,0,.3)', 1);
      } else {
        this.box(o, C.crate, 'rgba(0,0,0,.35)', 1.2);
        this.box({ cx: o.cx, cy: o.cy, a: o.a, hl: o.hl - 0.25, hw: o.hw - 0.25 }, null, 'rgba(255,255,255,.10)', 1);
      }
    }
  };

  /* ------------------------------------------------------------ the rig */
  /**
   * `edge` outlines the tyre in a fixed screen-pixel width — the steer axle
   * gets one, because which way the front wheels are pointing is the thing you
   * glance down at, and two dark slivers at map zoom were too easy to lose.
   */
  function wheel(rd, ctx, x, y, a, len, wid, edge) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(a);
    ctx.fillStyle = rd.C.tyre;
    ctx.fillRect(-len / 2, -wid / 2, len, wid);
    if (edge) {
      ctx.strokeStyle = edge; ctx.lineWidth = rd.px(1.8); ctx.lineJoin = 'miter';
      ctx.strokeRect(-len / 2, -wid / 2, len, wid);
    }
    ctx.restore();
  }

  Renderer.prototype.rig = function (st, opts) {
    const ctx = this.ctx, C = this.C;
    opts = opts || {};
    const p = V.pose(st, R);
    const a1 = st.th1, a2 = st.th2;
    const c1 = Math.cos(a1), s1 = Math.sin(a1), c2 = Math.cos(a2), s2 = Math.sin(a2);
    const alpha = opts.alpha === undefined ? 1 : opts.alpha;
    ctx.save();
    ctx.globalAlpha = alpha;

    if (!opts.ghost) {                                    // ground shadow
      ctx.globalAlpha = alpha * 0.3; ctx.fillStyle = C.shadow;
      boxPath(ctx, { cx: p.trailer.cx + 0.3, cy: p.trailer.cy - 0.45, a: a2, hl: p.trailer.hl, hw: p.trailer.hw });
      ctx.fill();
      boxPath(ctx, { cx: p.tractor.cx + 0.3, cy: p.tractor.cy - 0.45, a: a1, hl: p.tractor.hl, hw: p.tractor.hw });
      ctx.fill();
      ctx.globalAlpha = alpha;
    }

    /* ---- trailer wheels + landing gear (under the box) */
    if (!opts.ghost) {
      for (const off of [0, -1.35]) {
        const bx = p.tandem.x + c2 * off, by = p.tandem.y + s2 * off;
        for (const side of [-1, 1]) {
          wheel(this, ctx, bx - s2 * side * (R.trW / 2 - 0.28), by + c2 * side * (R.trW / 2 - 0.28), a2, 1.05, 0.62);
        }
      }
      const lg = 2.6;                                     // landing gear
      const lx = p.hitch.x - c2 * lg, ly = p.hitch.y - s2 * lg;
      ctx.fillStyle = '#4a5058';
      for (const side of [-1, 1])
        ctx.fillRect(lx - s2 * side * 0.9 - 0.18, ly + c2 * side * 0.9 - 0.18, 0.36, 0.36);
    }

    /* ---- trailer box */
    const trFill = opts.ghost ? 'transparent' : C.trailer;
    if (opts.ghost) {
      ctx.setLineDash([this.px(7), this.px(6)]);
      this.box(p.trailer, null, opts.color || 'rgba(238,242,247,.55)', 2);
      this.box(p.tractor, null, opts.color || 'rgba(238,242,247,.4)', 2);
      ctx.setLineDash([]);
      ctx.restore();
      return p;
    }
    this.box(p.trailer, trFill, C.trailerEdge, 1.2);
    // ribs
    ctx.strokeStyle = 'rgba(0,0,0,.10)'; ctx.lineWidth = this.px(1);
    for (let i = -6; i <= 6; i++) {
      const t = i * 1.15;
      ctx.beginPath();
      ctx.moveTo(p.trailer.cx + c2 * t - s2 * p.trailer.hw, p.trailer.cy + s2 * t + c2 * p.trailer.hw);
      ctx.lineTo(p.trailer.cx + c2 * t + s2 * p.trailer.hw, p.trailer.cy + s2 * t - c2 * p.trailer.hw);
      ctx.stroke();
    }
    // rear doors + markers
    this.box({ cx: p.tail.x + c2 * 0.25, cy: p.tail.y + s2 * 0.25, a: a2, hl: 0.25, hw: p.trailer.hw },
      '#c3cad3', null);
    ctx.fillStyle = '#ff4d4f';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(p.tail.x - s2 * side * (p.trailer.hw - 0.25), p.tail.y + c2 * side * (p.trailer.hw - 0.25), 0.2, 0, U.TAU);
      ctx.fill();
    }

    /* ---- tractor */
    const frame = { cx: p.tractor.cx, cy: p.tractor.cy, a: a1, hl: p.tractor.hl, hw: R.tW / 2 };
    this.box(frame, C.tractor, C.tractorDark, 1.4);
    // hood + cab
    const hoodC = { cx: st.x + c1 * (R.L1 + 0.55), cy: st.y + s1 * (R.L1 + 0.55), a: a1, hl: 1.35, hw: R.tW / 2 - 0.12 };
    this.box(hoodC, C.tractorDark, null);
    const glass = { cx: st.x + c1 * (R.L1 - 1.1), cy: st.y + s1 * (R.L1 - 1.1), a: a1, hl: 0.75, hw: R.tW / 2 - 0.28 };
    this.box(glass, C.glass, null);
    // mirrors
    ctx.fillStyle = '#22252a';
    for (const side of [-1, 1]) {
      const mx = st.x + c1 * (R.L1 - 0.5) - s1 * side * (R.tW / 2 + 0.35);
      const my = st.y + s1 * (R.L1 - 0.5) + c1 * side * (R.tW / 2 + 0.35);
      ctx.beginPath(); ctx.arc(mx, my, 0.22, 0, U.TAU); ctx.fill();
    }
    // fifth wheel
    ctx.fillStyle = '#3a3f47';
    ctx.beginPath(); ctx.arc(p.hitch.x, p.hitch.y, 0.7, 0, U.TAU); ctx.fill();
    ctx.fillStyle = '#20242a';
    ctx.beginPath(); ctx.arc(p.hitch.x, p.hitch.y, 0.26, 0, U.TAU); ctx.fill();
    // wheels
    for (const side of [-1, 1]) {
      wheel(this, ctx, p.steerAxle.x - s1 * side * (R.tW / 2 - 0.16), p.steerAxle.y + c1 * side * (R.tW / 2 - 0.16),
        a1 + st.steer, 1.22, 0.54, C.steerTyre);
      for (const off of [0, -1.35])
        wheel(this, ctx, st.x + c1 * off - s1 * side * (R.tW / 2 - 0.28), st.y + s1 * off + c1 * side * (R.tW / 2 - 0.28),
          a1, 1.05, 0.6);
    }

    if (opts.flash) {                                     // contact outline
      this.box(p.trailer, null, C.bad, 3);
      this.box(p.tractor, null, C.bad, 3);
    }
    ctx.restore();
    return p;
  };

  /* --------------------------------------------------------- overlays */
  Renderer.prototype.guide = function (path, t) {
    const ctx = this.ctx, C = this.C;
    ctx.save();
    ctx.strokeStyle = C.guide; ctx.globalAlpha = 0.55;
    ctx.lineWidth = this.px(2.5);
    ctx.setLineDash([this.px(9), this.px(7)]);
    ctx.lineDashOffset = -(t * 14) % (this.px(16) * this.cam.z);
    ctx.beginPath();
    ctx.moveTo(path[0].x, path[0].y);
    for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.85;
    for (let i = 6; i < path.length - 2; i += 14) {       // direction arrows
      const p = path[i], c = Math.cos(p.h), s = Math.sin(p.h);
      ctx.beginPath();
      ctx.moveTo(p.x + c * 0.9, p.y + s * 0.9);
      ctx.lineTo(p.x - c * 0.5 - s * 0.55, p.y - s * 0.5 + c * 0.55);
      ctx.lineTo(p.x - c * 0.5 + s * 0.55, p.y - s * 0.5 - c * 0.55);
      ctx.closePath(); ctx.fillStyle = C.guide; ctx.fill();
    }
    ctx.restore();
  };

  /** o: {lines, boxes} — the swept lines and the ghost footprints toggle apart */
  Renderer.prototype.trajectory = function (tj, o) {
    const ctx = this.ctx, C = this.C;
    const lines = !o || o.lines !== false, boxes = !o || o.boxes !== false;
    const cut = tj.hitAt < 0 ? tj.tail.length : tj.hitAt + 1;
    ctx.save();
    if (lines) {
      // swept band behind the trailer's rear doors
      ctx.lineWidth = this.px(2.5);
      ctx.strokeStyle = C.guide;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      for (let i = 0; i < cut; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, tj.tail[i].x, tj.tail[i].y);
      ctx.stroke();
      if (cut < tj.tail.length) {
        ctx.strokeStyle = C.bad;
        ctx.beginPath();
        for (let i = cut - 1; i < tj.tail.length; i++)
          (i > cut - 1 ? ctx.lineTo : ctx.moveTo).call(ctx, tj.tail[i].x, tj.tail[i].y);
        ctx.stroke();
      }
      // tractor path, thinner
      ctx.globalAlpha = 0.4; ctx.lineWidth = this.px(1.5);
      ctx.strokeStyle = C.text; ctx.setLineDash([this.px(4), this.px(5)]);
      ctx.beginPath();
      for (let i = 0; i < tj.drive.length; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, tj.drive[i].x, tj.drive[i].y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (boxes) {
      // ghost footprints
      for (let i = 0; i < tj.ghosts.length; i++) {
        const g = tj.ghosts[i];
        const last = i === tj.ghosts.length - 1;
        ctx.globalAlpha = last ? 0.16 : 0.07;
        this.box(g.trailer, g.bad ? C.bad : C.guide, null);
        ctx.globalAlpha = last ? 0.7 : 0.3;
        this.box(g.trailer, null, g.bad ? C.bad : C.guide, last ? 2 : 1.2);
        if (last) {
          ctx.globalAlpha = 0.35;
          this.box(g.tractor, null, g.bad ? C.bad : C.guide, 1.2);
        }
      }
    }
    // the warnings ride with whichever half is on: without them the boxes-only
    // view would go red with nothing saying where the contact is
    if (tj.hitAt >= 0) {
      const h = tj.tail[tj.hitAt];
      ctx.globalAlpha = 0.9; ctx.fillStyle = C.bad;
      ctx.beginPath(); ctx.arc(h.x, h.y, 0.6, 0, U.TAU); ctx.fill();
    }
    if (tj.jackAt >= 0 && (tj.hitAt < 0 || tj.jackAt < tj.hitAt)) {
      const j = tj.tail[tj.jackAt];
      ctx.globalAlpha = 0.95; ctx.strokeStyle = C.warn; ctx.lineWidth = this.px(2.5);
      ctx.beginPath(); ctx.arc(j.x, j.y, 1.0, 0, U.TAU); ctx.stroke();
      this.wText(U.t('game.canvas.jackknife'), j.x, j.y + 2.2, 10, C.warn);
    }
    ctx.restore();
  };

  Renderer.prototype.setupMark = function (sc) {
    const ctx = this.ctx;
    ctx.save(); ctx.globalAlpha = 0.75;
    this.rig(sc.setupState, { ghost: true, color: 'rgba(57,192,237,.75)' });
    const p = sc.setupPose;
    const onScreen = U.wrap(p.trailer.a + this.spin());
    const rot = Math.abs(onScreen) > Math.PI / 2 ? p.trailer.a + Math.PI : p.trailer.a;
    ctx.save();                                        // keep the label readable
    ctx.translate(p.trailer.cx, p.trailer.cy);
    ctx.rotate(rot);
    ctx.globalAlpha = 0.72; ctx.fillStyle = '#0e1116';
    ctx.fillRect(-4.4, -0.95, 8.8, 1.9);
    ctx.restore();
    this.wText(U.t('game.canvas.set_up_here'), p.trailer.cx, p.trailer.cy, 11, 'rgba(57,192,237,.95)', 'center', rot);
    ctx.restore();
  };

  /** arrow at the screen edge when the dock is out of view */
  Renderer.prototype.offscreenPointer = function (tg) {
    const s = this.w2s(tg.x, tg.y);
    const m = 34;
    if (s.x > m && s.x < this.W - m && s.y > m && s.y < this.H - m) return;
    const ctx = this.ctx;
    const cx = this.W / 2, cy = this.H / 2;
    const dx = s.x - cx, dy = s.y - cy;
    const k = Math.min((this.W / 2 - m) / Math.abs(dx || 1e-6), (this.H / 2 - m) / Math.abs(dy || 1e-6));
    const px = cx + dx * k, py = cy + dy * k, a = Math.atan2(dy, dx);
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.translate(px, py); ctx.rotate(a);
    ctx.fillStyle = this.C.good;
    ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-7, 7); ctx.lineTo(-7, -7); ctx.closePath(); ctx.fill();
    ctx.restore();
  };

  S.Renderer = Renderer;
  S.PALETTE = { DAY, NIGHT };
})();
