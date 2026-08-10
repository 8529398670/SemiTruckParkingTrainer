/* pilot.js — the instructor.
 *
 * Two jobs:
 *  1. steer()  – pure pursuit on the guide line, converted into a steering
 *                angle through the articulation angle.  Used for the live
 *                "steer hint" and for the demo run.
 *  2. coach()  – short plain-English calls based on what the rig is doing.
 *
 * Backing maths (with M ignored for the intuition):
 *     trailer path curvature  k = -tan(art) / L2        (art = th1 - th2)
 *  so the articulation we WANT is   artDes = -atan(k * L2)
 *  and to drive art toward it:
 *     tan(steer) = L1 * [ g*(artDes-art)/v + sin(art)/L2 ] / (1 + M cos(art)/L2)
 *  v is negative when backing, which is what flips the wheel the "wrong" way.
 */
(function () {
  const S = window.STP, U = S.U, V = S.veh, P = S.path;

  const MAX_ART = U.rad(52);   // never ask for more than this
  const GAIN = 0.75;           // articulation tracking gain, per METRE travelled

  function steer(st, path, R, opts) {
    R = R || V.RIG;
    opts = opts || {};
    const p = V.pose(st, R);
    const travelH = U.wrap(st.th2 + Math.PI);
    const near = P.nearest(path, p.tandem.x, p.tandem.y);
    const rem = P.remaining(path, near.i);
    const err = P.errors(path, near.i, p.tandem.x, p.tandem.y, travelH);

    const ld = 6.6 * (rem < 6 ? 0.75 : 1);        // fixed in metres, not seconds
    const la = P.lookahead(path, near.i, ld);
    const dx = la.x - p.tandem.x, dy = la.y - p.tandem.y;
    const L = Math.max(2.5, Math.hypot(dx, dy));
    const alpha = U.wrap(Math.atan2(dy, dx) - travelH);

    /* Pure pursuit is fine out in the yard, but in the last couple of metres
       the lookahead point is behind the tandems and chasing it slams the wheel
       to the stop.  Blend into a heading/offset law and stop fighting a lateral
       error you can no longer fix — which is also what you tell a student:
       straighten the wheel for the last few metres. */
    const kPP = 2 * Math.sin(alpha) / L;
    const damp = U.clamp(rem / 3, 0.15, 1);
    const kEnd = -(0.035 * err.lat * damp + 0.28 * Math.sin(err.head));
    const w = U.clamp((rem - 1.5) / 2.5, 0, 1);
    const kappa = w * kPP + (1 - w) * kEnd;

    const artDes = U.clamp(Math.atan(-kappa * R.L2), -MAX_ART, MAX_ART);
    const art = p.art;
    const dir = (Math.abs(st.v) > 0.05 ? Math.sign(st.v) : -1);   // reversing unless told otherwise
    const den = 1 + (R.M / R.L2) * Math.cos(art);
    const tanD = R.L1 * (GAIN * dir * U.wrap(artDes - art) + Math.sin(art) / R.L2) / den;

    return {
      steer: U.clamp(Math.atan(tanD), -R.maxSteer, R.maxSteer),
      artDes, art, alpha,
      lat: err.lat, head: err.head,
      idx: near.i, off: near.d, remaining: rem
    };
  }

  /** Can the hint be trusted right now?  Far off the line it is nonsense. */
  function onLine(h) {
    return Math.abs(h.lat) < 6.5 && Math.abs(h.head) < U.rad(55);
  }

  /* ---------------------------------------------------------------- demo */
  /** Roll a whole back-in from the setup mark; returns the frames to replay. */
  function demo(sc, R) {
    R = R || V.RIG;
    const path = sc.guide;
    const p0 = path[0];
    const st = V.fromTandem(p0.x, p0.y, p0.h, R);
    const frames = [];
    const dt = 1 / 30;
    let t = 0, hit = false;

    while (t < 140) {
      const h = steer(st, path, R);
      let v = -R.vRev * 0.85;
      if (h.remaining < 5) v = -R.vRev * 0.42;
      V.advance(st, dt, h.steer, v, R, 2);
      frames.push(V.copy(st));
      if (sc.obstacles && V.hitTest(V.pose(st, R), sc.obstacles)) hit = true;
      if (h.remaining < 0.45) break;
      t += dt;
    }
    return { frames, hit, ok: !hit && t < 140, result: sc.target ? S.scen.evaluate(st, sc.target, R) : null };
  }

  /* --------------------------------------------------------------- coach */
  /** ctx: {state, pose, sc, hint, gear, contact, parked, imperial} */
  function coach(ctx) {
    const R = V.RIG, p = ctx.pose, st = ctx.state, sc = ctx.sc;
    const artDeg = Math.abs(U.deg(p.art));

    if (ctx.parked) return { text: 'Set. Trailer is in the hole.', tone: 'good' };
    if (ctx.contact) return { text: 'Contact — stop, pull forward, reset.', tone: 'bad' };
    if (st.jack) return { text: 'JACKKNIFE — pull FORWARD to open the angle.', tone: 'bad' };

    if (artDeg > 58 && st.v < -0.1)
      return { text: 'Angle is running away — pull FORWARD to straighten.', tone: 'bad' };

    if (!sc.guide) return { text: '', tone: '' };
    const h = ctx.hint;

    if (!onLine(h)) {
      if (!ctx.started) return { text: 'Drive up to the dashed setup mark and square the rig up.', tone: 'info' };
      if (st.v > 0.1) return { text: 'Good — bring it round to the dashed mark, rig straight.', tone: 'info' };
      return { text: 'Off the line. Pull FORWARD and set up again.', tone: 'warn' };
    }

    if (h.remaining < 1.2 && st.v < -0.1)
      return { text: 'That is it — straighten up and stop.', tone: 'good' };
    if (h.remaining < 3.5 && st.v < -0.1)
      return { text: 'Almost in — ease off and straighten the wheel.', tone: 'good' };

    if (st.v > -0.05 && !ctx.gear)
      return { text: 'Ready. Select REVERSE and creep — slow is smooth.', tone: 'info' };

    const dd = U.wrap(h.steer - st.steer);
    if (Math.abs(dd) > U.rad(7))
      return {
        text: (dd > 0 ? 'More LEFT wheel' : 'More RIGHT wheel') +
              (Math.abs(h.lat) > 1.2 ? ' — trailer is ' + U.fmtLen(Math.abs(h.lat), ctx.imperial) +
               (h.lat > 0 ? ' left' : ' right') + ' of the line.' : '.'),
        tone: 'warn', dir: dd > 0 ? 1 : -1
      };
    if (artDeg > 42) return { text: 'Holding a big angle — watch the tandems.', tone: 'info' };
    return { text: 'Good — hold that wheel and follow it in.', tone: 'good' };
  }

  S.pilot = { steer, coach, demo, onLine, MAX_ART };
})();
