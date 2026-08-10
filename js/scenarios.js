/* scenarios.js — yards, levels and the pass/fail test.
 *
 * Every dock is described by its FINISHED pose (where the rear doors end up)
 * plus the guide segments walking back out of the hole.  Everything else —
 * the setup mark, the painted lines, the neighbouring trailers — is derived
 * from that, so a level is a dozen numbers rather than a pile of geometry.
 */
(function () {
  const S = window.STP, U = S.U, V = S.veh, R = S.RIG;

  /* ------------------------------------------------------------ helpers */
  const T = { len: R.trLen, wid: R.trW };

  function mkState(tx, ty, travelHdeg, artDeg) {
    const th2 = U.wrap(U.rad(travelHdeg) + Math.PI);
    const th1 = U.wrap(th2 + U.rad(artDeg || 0));
    const hx = tx + R.L2 * Math.cos(th2), hy = ty + R.L2 * Math.sin(th2);
    return V.state(hx + R.M * Math.cos(th1), hy + R.M * Math.sin(th1), th1, th2);
  }

  /** a parked trailer whose rear doors sit at (rx,ry), nose down-range of h */
  function parked(rx, ry, hDeg) {
    const h = U.rad(hDeg);                       // trailer heading (nose dir)
    return U.obb(rx + Math.cos(h) * T.len / 2, ry + Math.sin(h) * T.len / 2,
      hDeg, T.len, T.wid, 'trailer');
  }
  function cone(x, y) { return U.obb(x, y, 0, 0.55, 0.55, 'cone'); }
  function crate(x, y, l, w, a) { return U.obb(x, y, a || 0, l, w, 'crate'); }
  function kerb(x, y, hRad, len) { return U.obb(x, y, U.deg(hRad), len, 0.45, 'barrier'); }

  /* --------------------------------------------- scenery along the line
   * The levels that are really about following a path — the weave, the
   * dogleg, the chute — want their cones placed relative to the ideal line
   * rather than to the yard, so `extra` is handed the built guide and these
   * three walk it.  `s` is metres from the setup mark; negative counts back
   * from the dock, which is the end you actually care about.
   */
  function ptAt(g, s) {
    const L = g.length_m;
    if (s < 0) s += L;
    s = U.clamp(s, 0, L);
    for (let i = 1; i < g.length; i++) {
      if (g[i].s >= s) {
        const a = g[i - 1], b = g[i], t = (s - a.s) / Math.max(1e-6, b.s - a.s);
        return { x: U.lerp(a.x, b.x, t), y: U.lerp(a.y, b.y, t), h: a.h };
      }
    }
    return g[g.length - 1];
  }
  /** one roadside marker, lying along the line at (x,y) */
  function marker(x, y, hRad, kind, len) {
    if (kind === 'kerb') return kerb(x, y, hRad, len);
    if (kind === 'crate') return crate(x, y, len, 2.4, U.deg(hRad));
    return cone(x, y);
  }
  /** the two markers you have to pass between at `s` */
  function gate(g, s, halfW, kind) {
    const p = ptAt(g, s), nx = -Math.sin(p.h), ny = Math.cos(p.h);
    return [1, -1].map(sx =>
      marker(p.x + nx * halfW * sx, p.y + ny * halfW * sx, p.h + Math.PI / 2, kind, 2.2));
  }
  /**
   * A run of markers down one or both sides of the line.
   * o: {from, to, halfW | left, right, step, kind:'cone'|'kerb'|'crate'}
   * `left` is the driver's left as the trailer travels and either side may be
   * null to leave it open, which is what a slalom is.  The widths are to the
   * CENTRE of the marker, so a container run needs 1.2 m more than the gap
   * you have in mind.
   */
  function rails(g, o) {
    const out = [], step = o.step || 3.2, L = g.length_m;
    let s0 = o.from === undefined ? 0 : o.from, s1 = o.to === undefined ? L : o.to;
    if (s0 < 0) s0 += L;
    if (s1 < 0) s1 += L;
    const wL = o.left === undefined ? o.halfW : o.left;
    const wR = o.right === undefined ? o.halfW : o.right;
    for (let s = s0; s <= s1 + 1e-6; s += step) {
      const p = ptAt(g, s), nx = -Math.sin(p.h), ny = Math.cos(p.h);
      if (wL != null) out.push(marker(p.x + nx * wL, p.y + ny * wL, p.h, o.kind, step * 1.05));
      if (wR != null) out.push(marker(p.x - nx * wR, p.y - ny * wR, p.h, o.kind, step * 1.05));
    }
    return out;
  }

  /**
   * A dock face with painted stalls and optional neighbours.
   * cfg: {x,y,h,pitch,count,occupied[],wall:[x0,x1],depth}
   * Returns {obstacles, paint}.
   */
  function dockFace(cfg) {
    const h = U.rad(cfg.h), dx = Math.cos(h), dy = Math.sin(h);   // into the dock
    const nx = -dy, ny = dx;                                      // left of travel
    const obstacles = [], paint = [];
    const depth = cfg.depth || 17;

    // Building face: a wall a little behind the dock line, so the doors can
    // reach the mark without the bumpers counting as a strike.  Angled docks
    // need more clearance because the trailer corner pokes through first.
    const back = cfg.back === undefined ? 0.25 : cfg.back;
    const bx = cfg.wallX0, bx1 = cfg.wallX1;
    obstacles.push(U.wall(bx, cfg.y + 0.75 + back, bx1, cfg.y + 0.75 + back, 1.5, 'building'));
    paint.push({ t: 'building', x0: bx, x1: bx1, y: cfg.y + back, h: 6 });

    const half = Math.floor(cfg.count / 2);
    for (let i = -half; i <= half; i++) {
      const rx = cfg.x + i * cfg.pitch, ry = cfg.y;               // stall dock point
      paint.push({
        t: 'stall', x: rx, y: ry, h: cfg.h, w: cfg.pitch, d: depth,
        num: cfg.firstDoor ? cfg.firstDoor + (i + half) : null,
        target: i === 0
      });
      if (cfg.occupied && cfg.occupied.indexOf(i) >= 0) {
        const px = rx - dx * 0.35, py = ry - dy * 0.35;
        obstacles.push(parked(px, py, cfg.h + 180));
      }
    }
    return { obstacles, paint, nx, ny, dx, dy };
  }

  function boundsWalls(b) {
    const t = 1.0;
    return [
      U.wall(b.x0, b.y0, b.x1, b.y0, t, 'fence'),
      U.wall(b.x0, b.y1, b.x1, b.y1, t, 'fence'),
      U.wall(b.x0, b.y0, b.x0, b.y1, t, 'fence'),
      U.wall(b.x1, b.y0, b.x1, b.y1, t, 'fence')
    ];
  }

  /* ------------------------------------------------------------- scoring */
  /** where the trailer's rear doors are relative to the dock point */
  function measure(st, tg, rig) {
    const p = V.pose(st, rig || R);
    const h = U.rad(tg.h), c = Math.cos(h), s = Math.sin(h);
    const dx = p.tail.x - tg.x, dy = p.tail.y - tg.y;
    return {
      along: dx * c + dy * s,               // + = past the dock line
      lat: -dx * s + dy * c,                // + = left of travel
      ang: U.wrap(st.th2 - (h + Math.PI)),
      pose: p
    };
  }
  function evaluate(st, tg, rig) {
    const m = measure(st, tg, rig);
    m.inDepth = m.along >= -tg.depth && m.along <= 0.30;
    m.inLat = Math.abs(m.lat) <= tg.lat;
    m.inAng = Math.abs(m.ang) <= U.rad(tg.ang);
    m.ok = m.inDepth && m.inLat && m.inAng;
    return m;
  }

  /* -------------------------------------------------------------- levels */
  const LEVELS = [];

  function level(o) { o.n = LEVELS.length + 1; LEVELS.push(o); return o; }

  /* 1 — straight line back ------------------------------------------- */
  level({
    id: 'straight',
    name: 'Straight Line Back',
    sub: 'Chase the trailer, tiny corrections',
    diff: 1,
    brief: 'Back 30 m down the lane and stop with the doors on the dock. ' +
      'The rig starts a metre off centre — that is on purpose.',
    tips: [
      'Hands at the BOTTOM of the wheel: move your hand the way you want the trailer to go.',
      'Correct early and small. Once the trailer is chasing, you are already late.',
      'The tractor follows the trailer — straighten the wheel as the trailer comes back to line.'
    ],
    bounds: { x0: -26, y0: -58, x1: 26, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 6.0, count: 1, wallX0: -7, wallX1: 7, depth: 18 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.85, ang: 6, depth: 1.8 },
    start: { t: [0.9, -30], h: 90 },
    guide: [{ t: 'line', len: 31 }],
    extra: function () {
      const o = [];
      for (let y = -6; y > -44; y -= 5.5) { o.push(cone(-3.6, y)); o.push(cone(3.6, y)); }
      return o;
    },
    par: { time: 65, pull: 0 }
  });

  /* 2 — offset + skew ------------------------------------------------- */
  level({
    id: 'offset',
    name: 'Off Line, Off Angle',
    sub: 'Recover a drift inside a 6 m lane',
    diff: 1,
    brief: 'Same lane, but you start two metres wide and crooked, with ' +
      'concrete either side. Catch the drift before it becomes a problem.',
    tips: [
      'Steer TOWARD the side the trailer has drifted to — you are catching it, not pushing it.',
      'As soon as the trailer starts swinging back, unwind the wheel or you will overshoot.',
      'Watch the gap on both sides; the tractor swings wide the other way.'
    ],
    bounds: { x0: -26, y0: -58, x1: 26, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 5.0, count: 1, wallX0: -7, wallX1: 7, depth: 18 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.75, ang: 5, depth: 1.8 },
    start: { t: [1.4, -30], h: 94 },
    guide: [{ t: 'line', len: 31 }],
    extra: function () {
      return [
        U.wall(-4.2, -5, -4.2, -40, 0.5, 'barrier'),
        U.wall(4.2, -5, 4.2, -40, 0.5, 'barrier')
      ];
    },
    par: { time: 80, pull: 1 }
  });

  /* 3 — offset back, sight side ----------------------------------------- */
  level({
    id: 'offsetback',
    name: 'Offset Back — Left',
    sub: 'Straight, one lane over, straight again',
    diff: 2,
    brief: 'The road-test exercise, and the one every yard makes you do without ' +
      'telling you. Back down the lane, walk the trailer one lane over to your ' +
      'left, straighten it out and put the doors on door 12.',
    tips: [
      'It is two turns, not one. Steer over, then steer the same amount back.',
      'Start the second turn before the trailer looks lined up — it keeps drifting after the wheel comes straight.',
      'Arrive straight. A trailer still crabbing at the dock has run out of room to fix itself.'
    ],
    bounds: { x0: -24, y0: -62, x1: 24, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.8, count: 3, occupied: [-1, 1], wallX0: -12, wallX1: 12, depth: 17, firstDoor: 11 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.7, ang: 6, depth: 2.0 },
    start: { t: [-4.29, -35.5], h: 90 },
    guide: [{ t: 'line', len: 9 }, { t: 'arc', r: 16, turn: 30 },
    { t: 'arc', r: 16, turn: -30 }, { t: 'line', len: 11 }],
    // The lane you leave is painted, not coned: in reverse the tractor swings
    // a long way the other way, and boxing it in would fail a back that the
    // trailer got perfectly right.  The trailer is the thing being judged, so
    // the hard edges are the two loaded neighbours and the stall mouth.
    extra: sc => gate(sc.guide, -1.6, 2.5),
    paintExtra: [{ t: 'stall', x: -4.29, y: -26.5, h: 90, w: 5.0, d: 14 }],
    par: { time: 100, pull: 1 }
  });

  /* 4 — 45 degree dock ------------------------------------------------- */
  level({
    id: 'angle45',
    name: '45° Dock',
    sub: 'Your first real turn — half a corner',
    diff: 2,
    brief: 'Angled stalls only need 45° of swing. Drive past door 4, set up on ' +
      'the dashed mark, then back to your left into the hole.',
    tips: [
      'Set up straight on the mark first. A good back is 80% setup.',
      'Start the turn early and shallow; big angles are hard to take back out.',
      'When the trailer lines up with the stall, chase it straight in.'
    ],
    bounds: { x0: -34, y0: -32, x1: 58, y1: 6 },
    dock: { x: 0, y: -2.2, h: 135, pitch: 6.4, count: 5, occupied: [-1, 1], wallX0: -30, wallX1: 54, depth: 17, firstDoor: 2, back: 1.4 },
    target: { x: 0, y: -2.2, h: 135, lat: 0.8, ang: 7, depth: 2.2 },
    start: { t: [-24, -24], h: 180 },
    guide: [{ t: 'line', len: 12 }, { t: 'arc', r: 22, turn: -45 }, { t: 'line', len: 12 }],
    par: { time: 110, pull: 1 }
  });

  /* 4 — 90 sight side --------------------------------------------------- */
  level({
    id: 'alley90',
    name: '90° Alley Dock — Sight Side',
    sub: 'The classic, with room to work',
    diff: 2,
    brief: 'Straight-in dock on your left. Pull past the door, set up, and ' +
      'bring it around 90°. You can watch the whole thing in your left mirror.',
    tips: [
      'Pull far enough past the door — most bad backs are set up too short.',
      'Get the trailer swinging first, then follow it around with the tractor.',
      'When the trailer points at the hole, straighten the wheel and chase it in.'
    ],
    bounds: { x0: -44, y0: -38, x1: 50, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.6, count: 7, occupied: [-1, 1], wallX0: -40, wallX1: 46, depth: 17, firstDoor: 21 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.65, ang: 6, depth: 2.0 },
    start: { t: [-16, -28], h: 180 },
    guide: [{ t: 'line', len: 10 }, { t: 'arc', r: 13, turn: -90 }, { t: 'line', len: 11 }],
    par: { time: 130, pull: 1 }
  });

  /* 6 — 45 degree dock, blind side -------------------------------------- */
  level({
    id: 'angle45blind',
    name: '45° Dock — Blind Side',
    sub: 'Half a corner, wrong mirror',
    diff: 3,
    brief: 'The same half-corner as door 4, mirrored. The stalls are on your ' +
      'right now, so the trailer spends the whole back hiding behind the cab.',
    tips: [
      'Look before you start. On the blind side the picture is something you remember, not something you can see.',
      'Swing wider on the pull-up than you think you need — room out front buys you a shallower angle.',
      'Lost sight of the trailer? Stop. Pull up until you have it back.'
    ],
    bounds: { x0: -58, y0: -32, x1: 34, y1: 6 },
    dock: { x: 0, y: -2.2, h: 45, pitch: 6.4, count: 5, occupied: [-1, 1], wallX0: -54, wallX1: 30, depth: 17, firstDoor: 31, back: 1.4 },
    target: { x: 0, y: -2.2, h: 45, lat: 0.7, ang: 6, depth: 2.2 },
    start: { t: [24, -24], h: 0 },
    guide: [{ t: 'line', len: 12 }, { t: 'arc', r: 20, turn: 45 }, { t: 'line', len: 12 }],
    par: { time: 135, pull: 2 }
  });

  /* 7 — serpentine ------------------------------------------------------ */
  level({
    id: 'serp',
    name: 'Serpentine',
    sub: 'Weave the trailer round two stacks',
    diff: 3,
    brief: 'Two stacks of containers dumped in the aisle, one on each side. ' +
      'Weave the trailer between them, straighten it out and finish on ' +
      'door 30. Nothing here is blind — it is all about the line.',
    tips: [
      'Every turn has to be taken back out. Put in half of what you think, and put it in earlier.',
      'Backing, the tractor swings out to the OUTSIDE of each bend. Look at where the cab is going, not just the box.',
      'Come out of the second bend straight. The last 10 m is a straight-line back and nothing else.'
    ],
    bounds: { x0: -22, y0: -74, x1: 22, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 5.0, count: 1, wallX0: -8, wallX1: 8, depth: 18, firstDoor: 30 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.7, ang: 6, depth: 2.0 },
    start: { t: [0, -47], h: 90 },
    guide: [{ t: 'line', len: 9 }, { t: 'arc', r: 18, turn: -28 },
    { t: 'arc', r: 18, turn: 56 }, { t: 'arc', r: 18, turn: -28 }, { t: 'line', len: 6 }],
    /* Reversing, the tractor off-tracks to the OUTSIDE of every bend by about
       L2·sin(art) — seven or eight metres here — so only one side of each
       bend is ever free of it, and that is the side a stack can stand on.
       Boxing in both sides of a reverse weave would make it unbackable. */
    extra: sc => [].concat(
      rails(sc.guide, { from: 10, to: 18, left: 3.8, right: null, kind: 'crate', step: 4.2 }),
      rails(sc.guide, { from: 30, to: 38, right: 3.6, left: null, kind: 'crate', step: 4.2 }),
      rails(sc.guide, { from: 42, to: -1.5, halfW: 3.0, step: 3.0 })
    ),
    par: { time: 160, pull: 2 }
  });

  /* 8 — 90 blind side --------------------------------------------------- */
  level({
    id: 'blind90',
    name: '90° Alley Dock — Blind Side',
    sub: 'Same hole, wrong mirror',
    diff: 3,
    brief: 'Now the door is on your right and the trailer disappears behind the ' +
      'cab. Same technique, half the information.',
    tips: [
      'Take a good look before you start — build the picture, then trust it.',
      'Blind side means smaller bites: back a little, pull up, look again.',
      'A pull-up is free. A trailer in the neighbour\'s door is not.'
    ],
    bounds: { x0: -50, y0: -38, x1: 44, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.6, count: 7, occupied: [-1, 1], wallX0: -46, wallX1: 40, depth: 17, firstDoor: 40 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.65, ang: 6, depth: 2.0 },
    start: { t: [16, -28], h: 0 },
    guide: [{ t: 'line', len: 10 }, { t: 'arc', r: 13, turn: 90 }, { t: 'line', len: 11 }],
    par: { time: 150, pull: 2 }
  });

  /* 9 — dogleg alley ---------------------------------------------------- */
  level({
    id: 'dogleg',
    name: 'Dogleg Alley',
    sub: 'A lane that bends where you cannot see',
    diff: 3,
    brief: 'Thirty metres of concrete with a 28° kink in the middle of it, and ' +
      'door 7 at the far end. There is nowhere to set up straight — the alley ' +
      'sets you up.',
    tips: [
      'Backing, the tractor swings to the OUTSIDE of the bend. It is the wall behind your own cab you will find first.',
      'Take the kink in one steady move and take it out again straight away.',
      'Aim the tandems, not the doors. Get the tandems down the middle and the box follows.'
    ],
    bounds: { x0: -14, y0: -58, x1: 30, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 5.4, count: 1, wallX0: -9, wallX1: 9, depth: 18, firstDoor: 7 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.6, ang: 5, depth: 2.0 },
    start: { t: [11.3, -37], h: 118 },
    guide: [{ t: 'line', len: 8 }, { t: 'arc', r: 16, turn: -28 }, { t: 'line', len: 14 }],
    // kerbed tight on the inside of the kink and left open on the outside,
    // because the outside is where the tractor has to go: a wall there is a
    // wall you cannot back past
    extra: sc => [].concat(
      rails(sc.guide, { from: 6, to: -1.5, right: 2.8, left: null, kind: 'kerb', step: 3.4 }),
      rails(sc.guide, { from: 22, to: -1.5, left: 3.2, right: null, kind: 'kerb', step: 3.4 }),
      rails(sc.guide, { from: 4, to: 18, left: 8.0, right: null, kind: 'crate', step: 4.4 }),
      [crate(21, -18, 12.2, 2.9, 0)]
    ),
    par: { time: 165, pull: 2 }
  });

  /* 10 — tight street --------------------------------------------------- */
  level({
    id: 'tight90',
    name: 'Tight Street',
    sub: '17 m of room and neighbours both sides',
    diff: 3,
    brief: 'The fence is close behind you, so you cannot set up wide. Sharper ' +
      'angle, narrower doors, and two loaded trailers to miss.',
    tips: [
      'Less street means more angle. Commit to the turn early.',
      'Keep an eye on the tractor: it swings toward the fence as the trailer comes around.',
      'If the angle runs past about 55°, pull forward and give it back.'
    ],
    bounds: { x0: -40, y0: -34, x1: 42, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.3, count: 7, occupied: [-1, 1], wallX0: -36, wallX1: 38, depth: 17, firstDoor: 8 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.55, ang: 5, depth: 2.0 },
    start: { t: [-14, -24], h: 180 },
    guide: [{ t: 'line', len: 9 }, { t: 'arc', r: 11, turn: -90 }, { t: 'line', len: 9 }],
    par: { time: 165, pull: 2 }
  });

  /* 7 — parallel park --------------------------------------------------- */
  level({
    id: 'parallel',
    name: 'Parallel Park',
    sub: 'Into a marked box on the street',
    diff: 3,
    brief: 'A boxed-off space on the kerb, a rig parked at the far end. Pull ' +
      'up alongside, then S the trailer in without touching a marker.',
    tips: [
      'Line up about 4 m out from the box, tandems level with its back edge.',
      'One steady turn in, one smooth turn back out — do not saw at the wheel.',
      'Get the trailer in first; the tractor is allowed to hang out at an angle.'
    ],
    bounds: { x0: -40, y0: -24, x1: 58, y1: 5 },
    target: { x: -9.5, y: -1.7, h: 180, lat: 0.7, ang: 6, depth: 2.4 },
    start: { t: [30, -13], h: 180 },
    guide: [{ t: 'line', len: 4 }, { t: 'arc', r: 30, turn: 20 },
    { t: 'arc', r: 30, turn: -20 }, { t: 'line', len: 12 }],
    extra: function () {
      return [
        parked(-9.9, -1.7, 180),          // rig parked ahead of the box
        cone(-10.4, -0.4)                 // kerb-side corner of the box
      ];
    },
    paintExtra: [{ t: 'slot', x: -9.5, y: -1.7, h: 180, w: 3.4, d: 23.6 }],
    par: { time: 150, pull: 2 }
  });

  /* 12 — parallel park, blind side --------------------------------------- */
  level({
    id: 'parallelblind',
    name: 'Parallel Park — Blind Side',
    sub: 'The same box over your right shoulder',
    diff: 4,
    brief: 'Kerbside box again, on your blind side this time, with a rig parked ' +
      'at the far end and a kerb along the back of it. Everything you did last ' +
      'time, with none of the view.',
    tips: [
      'Set up a little further out than felt right on the sight side — you need the angle just to see anything.',
      'Two moves: one turn in, one turn back. Sawing at the wheel blind is how kerbs get hit.',
      'The tractor ends up out in the road at an angle. That is fine — the box only judges the trailer.'
    ],
    bounds: { x0: -40, y0: -25, x1: 58, y1: 3 },
    target: { x: -9.5, y: -18.3, h: 180, lat: 0.6, ang: 5, depth: 2.4 },
    start: { t: [30, -7], h: 180 },
    guide: [{ t: 'line', len: 4 }, { t: 'arc', r: 30, turn: -20 },
    { t: 'arc', r: 30, turn: 20 }, { t: 'line', len: 12 }],
    extra: function () {
      return [
        parked(-9.9, -18.3, 180),                          // rig parked ahead of the box
        cone(-10.4, -19.6),                                // kerb-side corner
        U.wall(-34, -20.9, 16, -20.9, 0.5, 'barrier')      // the kerb itself
      ];
    },
    paintExtra: [{ t: 'slot', x: -9.5, y: -18.3, h: 180, w: 3.4, d: 23.6 }],
    par: { time: 175, pull: 3 }
  });

  /* 13 — jackknife recovery ---------------------------------------------- */
  level({
    id: 'jack',
    name: 'Jackknife Recovery',
    sub: 'You inherit somebody else\'s mess',
    diff: 4,
    brief: 'You are already folded up at 60° and going nowhere in reverse. ' +
      'Straighten it out on the pull-up, re-set, then dock it.',
    tips: [
      'You cannot fix a jackknife in reverse. Pull FORWARD and steer toward the trailer.',
      'Driving forward opens the angle; how fast depends on how hard you steer.',
      'Get back to nearly straight, drive out to the setup mark, and start clean.'
    ],
    bounds: { x0: -44, y0: -38, x1: 50, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.6, count: 7, occupied: [-1, 1], wallX0: -40, wallX1: 46, depth: 17, firstDoor: 21 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.65, ang: 6, depth: 2.0 },
    start: { t: [4, -22], h: 118, art: 60 },
    guide: [{ t: 'line', len: 10 }, { t: 'arc', r: 13, turn: -90 }, { t: 'line', len: 11 }],
    par: { time: 170, pull: 2 }
  });

  /* 14 — the chute ------------------------------------------------------- */
  level({
    id: 'chute',
    name: 'Threading the Needle',
    sub: 'A 90 that finishes down a 5 m gap',
    diff: 4,
    brief: 'Swing it 90° off the street, then hold it dead straight for 14 m ' +
      'between two rows of containers with about a metre either side. The turn ' +
      'is the easy part.',
    tips: [
      'Come out of the turn early and STRAIGHT. Nothing can be corrected once you are in the gap.',
      'Set up so the tandems point at the middle of the mouth — the doors will follow them in.',
      'A pull-up before the containers costs seconds. Finding one costs the run.'
    ],
    bounds: { x0: -16, y0: -48, x1: 48, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 5.2, count: 1, wallX0: -9, wallX1: 9, depth: 18, firstDoor: 9 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.55, ang: 5, depth: 2.0 },
    start: { t: [-10, -30], h: 180 },
    guide: [{ t: 'line', len: 16 }, { t: 'arc', r: 13, turn: -90 }, { t: 'line', len: 10 }],
    extra: sc => [].concat(
      gate(sc.guide, 30, 4.6, 'crate'),                                      // flared mouth
      rails(sc.guide, { from: 33, to: -1.5, halfW: 3.6, kind: 'crate', step: 4.2 })
    ),
    par: { time: 180, pull: 2 }
  });

  /* 15 — stuck in the yard ------------------------------------------------ */
  level({
    id: 'stuck',
    name: 'Boxed In',
    sub: 'No room for one clean back',
    diff: 4,
    brief: 'Bad angle, a skip in your pull-up room and a container where you ' +
      'wanted to swing. Shuffle it out a bite at a time.',
    tips: [
      'When one clean back will not fit, take two. Back, pull up, back again.',
      'Every pull-up should leave you straighter than it found you.',
      'Use the whole street — but look at where the tractor nose is going.'
    ],
    bounds: { x0: -42, y0: -36, x1: 48, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.6, count: 7, occupied: [-1, 1], wallX0: -38, wallX1: 44, depth: 17, firstDoor: 21 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.65, ang: 6, depth: 2.0 },
    start: { t: [-6, -21], h: 150, art: -38 },
    guide: [{ t: 'line', len: 10 }, { t: 'arc', r: 13, turn: -90 }, { t: 'line', len: 11 }],
    extra: function () {
      return [
        crate(-24, -30, 6.2, 2.6, 0),       // skip bin
        crate(30, -19, 12.2, 2.9, 0),       // container
        cone(-13, -31), cone(-17, -31)
      ];
    },
    par: { time: 200, pull: 3 }
  });

  /* 16 — the horseshoe --------------------------------------------------- */
  level({
    id: 'horseshoe',
    name: 'The Horseshoe',
    sub: 'A full 180 in reverse, all the way round',
    diff: 5,
    brief: 'Door 7 is behind the row of parked units, and there is no way in ' +
      'forwards. Back down the far side of the row and keep turning — a ' +
      'complete half circle, in reverse, without letting the angle run away.',
    tips: [
      'One angle, held. Find the wheel position that holds about 40° of trailer and leave it alone.',
      'The tractor tracks OUTSIDE the trailer all the way round — the room you need is on the far side, not the near one.',
      'If the angle creeps past 50°, pull forward a truck length and give it back. Twice is normal here.'
    ],
    bounds: { x0: -16, y0: -44, x1: 48, y1: 20 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.6, count: 5, occupied: [-1, 1], wallX0: -14, wallX1: 14, depth: 17, firstDoor: 5 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.6, ang: 5, depth: 2.0 },
    start: { t: [30, -26], h: 270 },
    guide: [{ t: 'line', len: 8 }, { t: 'arc', r: 15, turn: -180 }, { t: 'line', len: 8 }],
    // the row you go round: parked well inside the turn, where only a driver
    // cutting the corner will ever reach them
    extra: function () {
      return [
        parked(11, -21.5, 90), parked(15, -21.5, 90), parked(19, -21.5, 90),
        cone(9, -23), cone(21, -23)
      ];
    },
    par: { time: 240, pull: 3 }
  });

  /* 17 — the gauntlet ---------------------------------------------------- */
  level({
    id: 'gauntlet',
    name: 'The Gauntlet',
    sub: 'Weave down the yard, then blind-side it home',
    diff: 5,
    night: true,
    brief: 'Everything at once, in the dark. Weave the trailer around the ' +
      'stacks, straighten it out, then take 90° of blind-side turn into door ' +
      '52 with a loaded trailer either side.',
    tips: [
      'Break it up. Weave, stop, look. Turn, stop, look. It is three manoeuvres, not one.',
      'Come out of the weave dead straight — you cannot start a blind-side 90 off a crooked trailer.',
      'You have three pull-ups in par. Spend them where the picture stops making sense.'
    ],
    bounds: { x0: -64, y0: -42, x1: 16, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.4, count: 5, occupied: [-1, 1], wallX0: -58, wallX1: 12, depth: 17, firstDoor: 50 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.55, ang: 5, depth: 2.0 },
    start: { t: [-34.9, -28.06], h: 0 },
    guide: [{ t: 'line', len: 8 }, { t: 'arc', r: 12, turn: 90 }, { t: 'line', len: 8 },
    { t: 'arc', r: 18, turn: -28 }, { t: 'arc', r: 18, turn: 28 }, { t: 'line', len: 5 }],
    extra: sc => [].concat(
      rails(sc.guide, { from: 8, to: 13, right: 4.0, left: null, kind: 'crate', step: 4.2 }),
      rails(sc.guide, { from: 28, to: 46, left: 2.6, right: null, step: 3.0 }),
      gate(sc.guide, -1.6, 2.6)
    ),
    par: { time: 260, pull: 3 }
  });

  /* 18 — final ----------------------------------------------------------- */
  level({
    id: 'final',
    name: 'Night Shift Final',
    sub: 'Blind side, tight street, no excuses',
    diff: 5,
    brief: 'Last one. Blind side, narrow doors, loaded trailers both sides and ' +
      'half a metre of tolerance. Take your time.',
    tips: [
      'Nothing new here — just less room. Set up carefully and go slow.',
      'Small bites. Pull up whenever the picture stops making sense.',
      'Straighten the wheel for the last few metres so the doors land square.'
    ],
    night: true,
    bounds: { x0: -46, y0: -34, x1: 40, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.2, count: 7, occupied: [-1, 1, 2], wallX0: -42, wallX1: 36, depth: 17, firstDoor: 60 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.45, ang: 4, depth: 1.8 },
    start: { t: [14, -24], h: 0 },
    guide: [{ t: 'line', len: 9 }, { t: 'arc', r: 11, turn: 90 }, { t: 'line', len: 9 }],
    par: { time: 200, pull: 3 }
  });

  /* free play ------------------------------------------------------------ */
  const FREE = {
    id: 'free', n: 0, free: true,
    name: 'Free Practice', sub: 'Empty yard, no clock', diff: 0,
    brief: 'Nothing is scored. Pick a door, try things, break stuff.',
    tips: ['Turn the projected path on and just watch how the trailer answers the wheel.'],
    bounds: { x0: -52, y0: -44, x1: 52, y1: 6 },
    dock: { x: 0, y: -0.4, h: 90, pitch: 4.8, count: 9, occupied: [-2, 2], wallX0: -48, wallX1: 48, depth: 17, firstDoor: 1 },
    target: { x: 0, y: -0.4, h: 90, lat: 0.7, ang: 6, depth: 2.0 },
    start: { t: [-18, -32], h: 180 },
    guide: [{ t: 'line', len: 10 }, { t: 'arc', r: 14, turn: -90 }, { t: 'line', len: 12 }],
    par: { time: 999, pull: 99 }
  };

  /* ------------------------------------------------------ instantiation */
  function prepare(sc) {
    if (sc._ready) return sc;

    // The line comes first, because half the scenery is described relative to
    // it: guide line ends 0.4 m short of the dock, measured at the tandems.
    const h = U.rad(sc.target.h);
    const back = R.trOver + 0.4;
    sc.guide = S.path.build(
      { x: sc.target.x - Math.cos(h) * back, y: sc.target.y - Math.sin(h) * back, h: h },
      sc.guide
    );
    sc.setupState = V.fromTandem(sc.guide[0].x, sc.guide[0].y, sc.guide[0].h);
    sc.setupPose = V.pose(sc.setupState);
    sc.startState = mkState(sc.start.t[0], sc.start.t[1], sc.start.h, sc.start.art);

    const obstacles = [], paint = [];
    if (sc.dock) {
      const d = dockFace(sc.dock);
      d.obstacles.forEach(o => obstacles.push(o));
      d.paint.forEach(p => paint.push(p));
    }
    if (sc.extra) sc.extra(sc).forEach(o => obstacles.push(o));
    if (sc.paintExtra) sc.paintExtra.forEach(p => paint.push(p));
    boundsWalls(sc.bounds).forEach(o => obstacles.push(o));

    sc.obstacles = obstacles;
    sc.paint = paint;
    sc._ready = true;
    return sc;
  }

  function get(id) {
    if (id === 'free') return prepare(FREE);
    for (let i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return prepare(LEVELS[i]);
    return null;
  }

  S.scen = {
    LEVELS, FREE, prepare, get, evaluate, measure, mkState,
    parked, cone, crate, kerb, ptAt, gate, rails
  };
})();
