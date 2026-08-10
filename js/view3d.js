/* view3d.js — the view out of the windscreen.
 *
 * Everything in the yard is already an oriented box, so a first-person view is
 * just: give each box a height, project its corners through a pinhole camera,
 * clip against the near plane, and paint back to front.  Ground markings are
 * flat polygons drawn in a fixed order before the boxes, which avoids
 * z-fighting between things that are all sitting at z = 0.
 *
 * The same routine renders the mirrors — a mirror is only another camera
 * pointing backwards with its image flipped left to right.
 */
(function () {
  const S = window.STP, U = S.U, V = S.veh, R = S.RIG;

  const NEAR = 0.30;
  const FAR = 95;

  /* box heights, in metres, by obstacle kind */
  const TOP = { building: 8.5, trailer: 4.25, fence: 2.4, barrier: 1.0, cone: 0.72, crate: 2.9, block: 2.4 };
  const BOT = { trailer: 1.15 };                 // trailers float on their bogies

  const SKY = {
    day: ['#33465a', '#5f7689', '#8b9ba8'],
    night: ['#05070b', '#0c141e', '#1b2634']
  };

  function hex(c) {
    if (c[0] !== '#') return null;
    if (c.length === 4) return [parseInt(c[1] + c[1], 16), parseInt(c[2] + c[2], 16), parseInt(c[3] + c[3], 16)];
    return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  }

  function View3D() {
    this.objs = [];
    this.fog = [150, 165, 178];
  }

  /* ------------------------------------------------------------ cameras */
  View3D.prototype.driverCam = function (st, headYaw) {
    const c = Math.cos(st.th1), s = Math.sin(st.th1);
    const fwd = 3.7, lat = 0.62;                 // seat inside the cab, left hand drive
    return {
      x: st.x + c * fwd - s * lat, y: st.y + s * fwd + c * lat, z: 2.55,
      yaw: st.th1 + (headYaw || 0), pitch: U.rad(7), fov: U.rad(74)
    };
  };
  /** side = +1 left (sight side), -1 right (blind side) */
  View3D.prototype.mirrorCam = function (st, side) {
    const c = Math.cos(st.th1), s = Math.sin(st.th1);
    const fwd = 4.5, lat = side * 1.45;          // out on the door arm
    return {
      x: st.x + c * fwd - s * lat, y: st.y + s * fwd + c * lat, z: 2.15,
      yaw: st.th1 + Math.PI - side * U.rad(14), pitch: U.rad(6),
      fov: U.rad(64), flip: true
    };
  };

  /* --------------------------------------------------------- projection */
  View3D.prototype.begin = function (ctx, vp, cam, night) {
    this.ctx = ctx; this.vp = vp; this.cam = cam;
    this.focal = (vp.w / 2) / Math.tan(cam.fov / 2);
    this.cy = Math.cos(cam.yaw); this.sy = Math.sin(cam.yaw);
    this.cp = Math.cos(cam.pitch); this.sp = Math.sin(cam.pitch);
    this.night = night;
    this.fog = hex(night ? SKY.night[2] : SKY.day[2]);
    this.objs.length = 0;
  };

  View3D.prototype.pt = function (x, y, z) {
    const dx = x - this.cam.x, dy = y - this.cam.y, dz = z - this.cam.z;
    const f = dx * this.cy + dy * this.sy;
    const l = -dx * this.sy + dy * this.cy;
    return { f: f * this.cp - dz * this.sp, l: l, u: f * this.sp + dz * this.cp };
  };

  function clipNear(p) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const ain = a.f >= NEAR, bin = b.f >= NEAR;
      if (ain) out.push(a);
      if (ain !== bin) {
        const t = (NEAR - a.f) / (b.f - a.f);
        out.push({ f: NEAR, l: a.l + (b.l - a.l) * t, u: a.u + (b.u - a.u) * t });
      }
    }
    return out;
  }

  View3D.prototype.path = function (cpts) {
    const ctx = this.ctx, vp = this.vp, f = this.focal;
    const cx = vp.x + vp.w / 2, cy = vp.y + vp.h / 2, sgn = this.cam.flip ? 1 : -1;
    ctx.beginPath();
    for (let i = 0; i < cpts.length; i++) {
      const p = cpts[i], inv = f / p.f;
      const sx = cx + sgn * p.l * inv, sy = cy - p.u * inv;
      if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
    }
    ctx.closePath();
  };

  /** blend a colour toward the fog by distance, and by a light factor */
  View3D.prototype.tint = function (col, mul, dist) {
    const c = hex(col) || [128, 128, 128];
    const t = U.clamp((dist - 12) / FAR, 0, this.night ? 0.55 : 0.8);
    const f = this.fog;
    const r = U.lerp(c[0] * mul, f[0], t), g = U.lerp(c[1] * mul, f[1], t), b = U.lerp(c[2] * mul, f[2], t);
    return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
  };

  /** flat polygon, drawn immediately (ground layer, painter order by call) */
  View3D.prototype.flat = function (pts, fill, alpha) {
    const c = clipNear(pts.map(p => this.pt(p.x, p.y, p.z || 0)));
    if (c.length < 3) return;
    const ctx = this.ctx;
    this.path(c);
    if (alpha !== undefined) { ctx.save(); ctx.globalAlpha = alpha; }
    ctx.fillStyle = fill; ctx.fill();
    if (alpha !== undefined) ctx.restore();
  };

  /** queued polygon, sorted with the rest of the 3D objects */
  View3D.prototype.queue = function (pts, fill, dist) {
    const c = clipNear(pts.map(p => this.pt(p.x, p.y, p.z)));
    if (c.length < 3) return;
    this.objs.push({ c: c, fill: fill, d: dist });
  };

  View3D.prototype.flush = function () {
    const ctx = this.ctx;
    this.objs.sort((a, b) => b.d - a.d);
    for (let i = 0; i < this.objs.length; i++) {
      const o = this.objs[i];
      this.path(o.c);
      ctx.fillStyle = o.fill; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.20)'; ctx.lineWidth = 0.7; ctx.stroke();
    }
    this.objs.length = 0;
  };

  const SUN = { x: -0.45, y: 0.89 };

  /** an oriented box between z0 and z1 */
  View3D.prototype.box = function (o, z0, z1, col) {
    const q = U.corners(o);
    const dcx = o.cx - this.cam.x, dcy = o.cy - this.cam.y;
    const dist = Math.hypot(dcx, dcy);
    if (dist > FAR + o.hl) return;

    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      let nx = -(b.y - a.y), ny = (b.x - a.x);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (nx * (mx - o.cx) + ny * (my - o.cy) < 0) { nx = -nx; ny = -ny; }
      if (nx * (this.cam.x - mx) + ny * (this.cam.y - my) <= 0) continue;   // back face
      const len = Math.hypot(nx, ny) || 1;
      const lit = 0.72 + 0.28 * Math.max(0, (nx / len) * SUN.x + (ny / len) * SUN.y);
      const d = Math.hypot(mx - this.cam.x, my - this.cam.y);
      this.queue([
        { x: a.x, y: a.y, z: z0 }, { x: b.x, y: b.y, z: z0 },
        { x: b.x, y: b.y, z: z1 }, { x: a.x, y: a.y, z: z1 }
      ], this.tint(col, lit, d), d);
    }
    if (this.cam.z > z1)                        // no roofs from underneath
      this.queue(q.map(p => ({ x: p.x, y: p.y, z: z1 })), this.tint(col, 1.12, dist), dist - 0.02);
    else if (this.cam.z < z0)
      this.queue(q.map(p => ({ x: p.x, y: p.y, z: z0 })), this.tint(col, 0.55, dist), dist - 0.02);
  };

  /* ------------------------------------------------------- ground layer */
  View3D.prototype.groundQuad = function (o, fill, alpha, lift) {
    const z = lift || 0.02;
    this.flat(U.corners(o).map(p => ({ x: p.x, y: p.y, z: z })), fill, alpha);
  };

  View3D.prototype.stripe = function (x1, y1, x2, y2, w, fill, alpha) {
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L * w / 2, ny = dx / L * w / 2;
    this.flat([
      { x: x1 + nx, y: y1 + ny, z: 0.02 }, { x: x2 + nx, y: y2 + ny, z: 0.02 },
      { x: x2 - nx, y: y2 - ny, z: 0.02 }, { x: x1 - nx, y: y1 - ny, z: 0.02 }
    ], fill, alpha);
  };

  View3D.prototype.trail = function (pts, w, fill, alpha, from, to) {
    from = from || 0; to = to === undefined ? pts.length - 1 : to;
    for (let i = from; i < to; i++) {
      const a = pts[i], b = pts[i + 1];
      if (U.dist(a.x, a.y, this.cam.x, this.cam.y) > 70) continue;
      this.stripe(a.x, a.y, b.x, b.y, w, fill, alpha);
    }
  };

  /* -------------------------------------------------------------- scene */
  /**
   * opts: {sc, st, C, traj, trajLines, trajBoxes, guide, setup, target, night}
   */
  View3D.prototype.render = function (ctx, vp, cam, opts) {
    const sc = opts.sc, C = opts.C, night = !!opts.night;
    ctx.save();
    ctx.beginPath();
    ctx.rect(vp.x, vp.y, vp.w, vp.h);
    ctx.clip();
    this.begin(ctx, vp, cam, night);

    /* sky and bare ground */
    const sky = night ? SKY.night : SKY.day;
    const hor = vp.y + vp.h / 2 - this.focal * Math.tan(cam.pitch);
    const g = ctx.createLinearGradient(0, vp.y, 0, Math.max(hor, vp.y + 1));
    g.addColorStop(0, sky[0]); g.addColorStop(1, sky[2]);
    ctx.fillStyle = g;
    ctx.fillRect(vp.x, vp.y, vp.w, Math.max(0, Math.min(hor, vp.y + vp.h) - vp.y));
    ctx.fillStyle = C.dirt;
    ctx.fillRect(vp.x, Math.max(vp.y, hor), vp.w, vp.y + vp.h - Math.max(vp.y, hor));

    /* the yard surface */
    const b = sc.bounds;
    this.flat([
      { x: b.x0, y: b.y0, z: 0 }, { x: b.x1, y: b.y0, z: 0 },
      { x: b.x1, y: b.y1, z: 0 }, { x: b.x0, y: b.y1, z: 0 }
    ], C.ground);

    /* painted markings */
    for (let i = 0; i < sc.paint.length; i++) {
      const p = sc.paint[i];
      if (p.t !== 'stall' && p.t !== 'slot') continue;
      if (U.dist(p.x, p.y, cam.x, cam.y) > 75) continue;
      const h = U.rad(p.h), dx = Math.cos(h), dy = Math.sin(h), nx = -dy, ny = dx, hw = p.w / 2;
      const col = p.target ? C.paint : C.paintDim;
      for (const s of [-1, 1])
        this.stripe(p.x + nx * hw * s, p.y + ny * hw * s,
          p.x + nx * hw * s - dx * p.d, p.y + ny * hw * s - dy * p.d, 0.14, col);
      if (p.t === 'slot')
        this.stripe(p.x + nx * hw - dx * p.d, p.y + ny * hw - dy * p.d,
          p.x - nx * hw - dx * p.d, p.y - ny * hw - dy * p.d, 0.14, col);
    }

    /* the hole we are aiming at */
    const tg = opts.target;
    if (tg) {
      const h = U.rad(tg.h), dx = Math.cos(h), dy = Math.sin(h);
      const hw = tg.lat + R.trW / 2;
      this.groundQuad({
        cx: tg.x - dx * (R.trLen / 2 - 0.2), cy: tg.y - dy * (R.trLen / 2 - 0.2),
        a: h, hl: R.trLen / 2, hw: hw
      }, C.good, 0.17);
      this.stripe(tg.x - -dy * hw, tg.y - dx * hw, tg.x + -dy * hw, tg.y + dx * hw, 0.3, C.good, 0.85);
      this.stripe(tg.x, tg.y, tg.x - dx * R.trLen, tg.y - dy * R.trLen, 0.1, C.good, 0.5);
    }

    /* instructor's line and the setup mark */
    if (opts.guide) this.trail(opts.guide, 0.22, C.guide, 0.6);
    if (opts.setup) {
      const o = opts.setup.trailer, q = U.corners(o);
      for (let i = 0; i < 4; i++)
        this.stripe(q[i].x, q[i].y, q[(i + 1) % 4].x, q[(i + 1) % 4].y, 0.18, C.guide, 0.75);
    }

    /* the reversing-camera rails */
    const tj = opts.traj;
    if (tj && opts.trajLines) {
      const cut = tj.hitAt < 0 ? tj.railL.length - 1 : tj.hitAt;
      this.trail(tj.railL, 0.20, C.guide, 0.95, 0, cut);
      this.trail(tj.railR, 0.20, C.guide, 0.95, 0, cut);
      if (cut < tj.railL.length - 1) {
        this.trail(tj.railL, 0.24, C.bad, 0.95, cut, tj.railL.length - 1);
        this.trail(tj.railR, 0.24, C.bad, 0.95, cut, tj.railR.length - 1);
      }
      for (let k = 1; k <= 3; k++) {            // distance ticks across the rails
        const i = Math.round(k / 3 * (tj.railL.length - 1));
        const bad = tj.hitAt >= 0 && i >= tj.hitAt;
        this.stripe(tj.railL[i].x, tj.railL[i].y, tj.railR[i].x, tj.railR[i].y, 0.22,
          bad ? C.bad : (k === 3 ? C.warn : C.guide), 0.9);
      }
    }
    /* where the trailer would be sitting, painted flat on the yard */
    if (tj && opts.trajBoxes) {
      for (let i = 0; i < tj.ghosts.length; i++) {
        const g = tj.ghosts[i], q = U.corners(g.trailer);
        const col = g.bad ? C.bad : C.guide;
        const a = i === tj.ghosts.length - 1 ? 0.9 : 0.5;
        for (let k = 0; k < 4; k++)
          this.stripe(q[k].x, q[k].y, q[(k + 1) % 4].x, q[(k + 1) % 4].y, 0.16, col, a);
      }
    }

    /* boxes: yard furniture, then our own rig */
    for (let i = 0; i < sc.obstacles.length; i++) {
      const o = sc.obstacles[i];
      const kind = o.kind;
      if (kind === 'fence') {
        this.box(o, 0, TOP.fence, night ? '#3a4048' : '#5b626b');
        continue;
      }
      const col = kind === 'building' ? C.building
        : kind === 'trailer' ? C.parked
          : kind === 'cone' ? C.cone
            : kind === 'barrier' ? C.barrier : C.crate;
      this.box(o, BOT[kind] || 0, TOP[kind] || 2, col);
      if (kind === 'trailer') {                 // bogies + shadow so it sits down
        this.box({ cx: o.cx, cy: o.cy, a: o.a, hl: o.hl * 0.96, hw: o.hw * 0.75 }, 0, 1.15, '#20242a');
      }
    }

    const st = opts.st, p = V.pose(st, R);
    const c1 = Math.cos(st.th1), s1 = Math.sin(st.th1);
    const at = (d, hl, hw) => ({ cx: st.x + c1 * d, cy: st.y + s1 * d, a: st.th1, hl: hl, hw: hw });
    this.box(at(1.0, 2.3, 0.85), 0.55, 1.05, '#23272d');            // frame rails
    this.box(at(3.6, 1.40, R.tW / 2), 0.85, 3.40, C.tractor);       // cab
    this.box(at(4.85, 1.80, 1.06), 0.75, 1.58, C.tractorDark);      // hood
    this.box(at(6.52, 0.22, R.tW / 2), 0.45, 1.10, '#31363d');      // bumper
    this.box({ cx: p.trailer.cx, cy: p.trailer.cy, a: st.th2, hl: p.trailer.hl, hw: R.trW / 2 }, 1.15, 4.25, C.trailer);
    this.box({ cx: p.tandem.x, cy: p.tandem.y, a: st.th2, hl: 1.9, hw: R.trW / 2 - 0.2 }, 0, 1.15, '#20242a');

    this.flush();
    ctx.restore();
  };

  /* --------------------------------------------------- cab, drawn on top */
  /** windscreen surround, hood and A-pillars, all fixed in screen space */
  View3D.prototype.cab = function (ctx, W, H, night, headYaw) {
    const a = U.clamp(1 - (Math.abs(headYaw || 0) - 0.35) / 0.55, 0, 1);
    if (a <= 0.01) return;                        // looking out of the side window
    const dash = H * 0.87;
    ctx.save();
    ctx.globalAlpha = a;

    ctx.fillStyle = night ? '#0b0d10' : '#15181d';
    ctx.fillRect(0, dash, W, H - dash);
    ctx.fillStyle = 'rgba(255,255,255,.07)';
    ctx.fillRect(0, dash, W, 2);

    ctx.fillStyle = night ? '#0d1013' : '#1a1e24';
    ctx.beginPath();                              // A-pillars
    ctx.moveTo(0, 0); ctx.lineTo(W * 0.10, 0); ctx.lineTo(0, H * 0.66); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(W, 0); ctx.lineTo(W * 0.90, 0); ctx.lineTo(W, H * 0.66); ctx.closePath(); ctx.fill();
    ctx.fillRect(0, 0, W, H * 0.055);             // roof edge
    ctx.restore();
  };

  /** chrome frame + glass for a mirror viewport */
  View3D.prototype.mirrorFrame = function (ctx, vp, label) {
    ctx.save();
    ctx.strokeStyle = '#0b0e12'; ctx.lineWidth = 5;
    ctx.strokeRect(vp.x - 2.5, vp.y - 2.5, vp.w + 5, vp.h + 5);
    ctx.strokeStyle = 'rgba(200,212,224,.55)'; ctx.lineWidth = 1.5;
    ctx.strokeRect(vp.x - 0.5, vp.y - 0.5, vp.w + 1, vp.h + 1);
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(vp.x, vp.y + vp.h - 14, vp.w, 14);
    ctx.fillStyle = 'rgba(238,242,247,.8)';
    ctx.font = '600 9px ui-sans-serif,system-ui,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, vp.x + vp.w / 2, vp.y + vp.h - 7);
    ctx.restore();
  };

  S.View3D = View3D;
})();
