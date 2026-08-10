/* vehicle.js — kinematic tractor / semi-trailer model.
 *
 * World frame: x east, y north, angles CCW from +x.
 * State reference point is the centre of the tractor's drive axle group.
 *
 *   x' = v cos(th1)
 *   y' = v sin(th1)
 * th1' = v tan(steer) / L1
 * th2' = ( v sin(th1-th2) - M th1' cos(th1-th2) ) / L2
 *
 * M is the fifth-wheel offset BEHIND the drive axle; it is negative on a real
 * tractor (the fifth wheel sits slightly ahead of the drives), which is what
 * produces the small "wrong way first" kick you feel when you start a back.
 */
(function () {
  const S = window.STP, U = S.U;

  const RIG = {
    L1: 5.20,          // drive axle -> steer axle (wheelbase)
    M: -0.55,          // fifth wheel offset behind drive axle (neg = ahead)
    L2: 12.20,         // kingpin -> trailer tandem centre
    tW: 2.50,          // tractor width
    tFront: 1.45,      // bumper ahead of steer axle
    tRear: 1.05,       // frame behind drive axle
    trW: 2.60,         // trailer width
    trNose: 0.90,      // nose ahead of kingpin
    trLen: 16.15,      // 53 ft box
    maxSteer: U.rad(33),
    steerRate: U.rad(78),
    vRev: 2.0,         // m/s crawl in reverse (~4.5 mph)
    vFwd: 3.6,
    accel: 1.9,
    decel: 3.6,
    jack: U.rad(75)    // trailer nose contacts the cab / frame here
  };
  RIG.trTail = RIG.trLen - RIG.trNose;   // kingpin -> rear door  (15.25)
  RIG.trOver = RIG.trTail - RIG.L2;      // tandem -> rear door   ( 3.05)
  RIG.totalLen = RIG.tFront + RIG.L1 - RIG.M + RIG.trTail;
  S.RIG = RIG;

  /* ------------------------------------------------------------ the feel
   * Stock is a quick wheel on a quick truck: the road wheels reach full lock
   * in 0.42 s and the crawl is 4.5 mph, which is faster than a yard back
   * really goes.  The three presets slow the clock down without shrinking the
   * turning circle, so every yard stays solvable.
   *
   * Steering authority per METRE travelled is deliberately held roughly
   * constant across all three (35 / 36 / 39 deg per metre) — the geometry of
   * what you can do is unchanged, you just get longer to do it in.
   */
  const BASE = {
    steerRate: RIG.steerRate, vRev: RIG.vRev, vFwd: RIG.vFwd,
    accel: RIG.accel, decel: RIG.decel
  };

  const FEEL = {
    student: { spd: 0.50, rate: 0.45, expo: 2.2 },
    yard: { spd: 0.70, rate: 0.65, expo: 1.6 },
    road: { spd: 1.00, rate: 1.00, expo: 1.0 }
  };

  /** Write a named feel onto the shared RIG.  Everything holds RIG by
      reference, so this reaches the whole app at once.  Geometry is never
      touched: trTail, trOver and totalLen above are derived once and would go
      stale, and a smaller maxSteer would cost turning circle. */
  function feel(name) {
    const f = FEEL[name] || FEEL.yard;
    RIG.steerRate = BASE.steerRate * f.rate;
    RIG.vRev = BASE.vRev * f.spd;
    RIG.vFwd = BASE.vFwd * f.spd;
    // accel scales with the speeds, so the time to reach the crawl is the same
    // and only the crawl itself is slower — otherwise a slow rig lurches.
    RIG.accel = BASE.accel * f.spd;
    RIG.decel = BASE.decel * f.spd;
    RIG.feel = f;
    return f;
  }
  feel('yard');                   // storage.js loads later; never leave feel unset

  /* Steering curve.  Every backing correction lives inside about 5 degrees,
     which on a linear bar is a sliver of the travel — so soften the middle
     while +/-1 still reaches full lock.  A sign-preserving power curve, so the
     inverse is exact, which is what the instructor's hint mark needs. */
  function curve(x) { const p = RIG.feel.expo; return Math.sign(x) * Math.pow(Math.abs(x), p); }
  function uncurve(y) { const p = RIG.feel.expo; return Math.sign(y) * Math.pow(Math.abs(y), 1 / p); }

  /** a copy of the rig at stock feel — the demo pilot is tuned for it */
  function baseRig() { return Object.assign({}, RIG, BASE, { feel: FEEL.road }); }

  function state(x, y, th1, th2) {
    return { x: x, y: y, th1: th1, th2: (th2 === undefined ? th1 : th2), steer: 0, v: 0, jack: false };
  }
  function copy(s) {
    return { x: s.x, y: s.y, th1: s.th1, th2: s.th2, steer: s.steer, v: s.v, jack: s.jack };
  }

  /** one Euler step. steerCmd/vCmd are targets; both are rate limited. */
  function step(s, dt, steerCmd, vCmd, R) {
    R = R || RIG;
    s.steer = U.toward(s.steer, U.clamp(steerCmd, -R.maxSteer, R.maxSteer), R.steerRate * dt);
    const braking = vCmd === 0 || (s.v !== 0 && Math.sign(vCmd) !== Math.sign(s.v));
    s.v = U.toward(s.v, vCmd, (braking ? R.decel : R.accel) * dt);

    const v = s.v;
    if (Math.abs(v) > 1e-9) {
      const d1 = v * Math.tan(s.steer) / R.L1;
      const art = U.wrap(s.th1 - s.th2);
      const d2 = (v * Math.sin(art) - R.M * d1 * Math.cos(art)) / R.L2;
      s.x += v * Math.cos(s.th1) * dt;
      s.y += v * Math.sin(s.th1) * dt;
      s.th1 += d1 * dt;
      s.th2 += d2 * dt;
      const na = U.wrap(s.th1 - s.th2);
      if (Math.abs(na) > R.jack) {           // cab and trailer are in contact
        s.th1 = s.th2 + Math.sign(na) * R.jack;
        s.jack = true;
      } else s.jack = false;
    }
    return s;
  }

  /** integrate dt with sub-stepping for stability */
  function advance(s, dt, steerCmd, vCmd, R, sub) {
    sub = sub || 4;
    const h = dt / sub;
    for (let i = 0; i < sub; i++) step(s, h, steerCmd, vCmd, R);
    return s;
  }

  /** derived geometry for rendering / collision */
  function pose(s, R) {
    R = R || RIG;
    const c1 = Math.cos(s.th1), n1 = Math.sin(s.th1);
    const c2 = Math.cos(s.th2), n2 = Math.sin(s.th2);
    const hitch = { x: s.x - R.M * c1, y: s.y - R.M * n1 };
    const tOff = (R.L1 + R.tFront - R.tRear) / 2;
    const trOff = R.trNose - R.trLen / 2;
    return {
      drive: { x: s.x, y: s.y },
      steerAxle: { x: s.x + R.L1 * c1, y: s.y + R.L1 * n1 },
      hitch: hitch,
      tandem: { x: hitch.x - R.L2 * c2, y: hitch.y - R.L2 * n2 },
      tail: { x: hitch.x - R.trTail * c2, y: hitch.y - R.trTail * n2 },
      tractor: {
        cx: s.x + tOff * c1, cy: s.y + tOff * n1, a: s.th1,
        hl: (R.L1 + R.tFront + R.tRear) / 2, hw: R.tW / 2
      },
      trailer: {
        cx: hitch.x + trOff * c2, cy: hitch.y + trOff * n2, a: s.th2,
        hl: R.trLen / 2, hw: R.trW / 2
      },
      art: U.wrap(s.th1 - s.th2)
    };
  }

  /** build a state from a trailer-tandem position + travel direction,
      with the rig straight (used for setup marks and demo runs). */
  function fromTandem(x, y, travelH, R) {
    R = R || RIG;
    const th = U.wrap(travelH + Math.PI);          // rig points opposite travel
    const c = Math.cos(th), s2 = Math.sin(th);
    const hx = x + R.L2 * c, hy = y + R.L2 * s2;   // kingpin
    return state(hx + R.M * c, hy + R.M * s2, th, th);
  }

  /** first obstacle the rig is touching, or null */
  function hitTest(p, obstacles) {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (U.overlap(p.trailer, o) || U.overlap(p.tractor, o)) return o;
    }
    return null;
  }

  S.veh = {
    RIG, state, copy, step, advance, pose, fromTandem, hitTest,
    FEEL, feel, curve, uncurve, baseRig
  };
})();
