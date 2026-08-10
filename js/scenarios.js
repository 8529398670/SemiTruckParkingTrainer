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

  /* 3 — 45 degree dock ------------------------------------------------- */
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

  /* 5 — 90 blind side --------------------------------------------------- */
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

  /* 6 — tight street ---------------------------------------------------- */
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

  /* 8 — jackknife recovery ---------------------------------------------- */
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

  /* 9 — stuck in the yard ------------------------------------------------ */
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

  /* 10 — final ----------------------------------------------------------- */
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
    const obstacles = [], paint = [];

    if (sc.dock) {
      const d = dockFace(sc.dock);
      d.obstacles.forEach(o => obstacles.push(o));
      d.paint.forEach(p => paint.push(p));
    }
    if (sc.extra) sc.extra().forEach(o => obstacles.push(o));
    if (sc.paintExtra) sc.paintExtra.forEach(p => paint.push(p));
    boundsWalls(sc.bounds).forEach(o => obstacles.push(o));

    sc.obstacles = obstacles;
    sc.paint = paint;

    // guide line: ends 0.4 m short of the dock, measured at the tandems
    const h = U.rad(sc.target.h);
    const back = R.trOver + 0.4;
    sc.guide = S.path.build(
      { x: sc.target.x - Math.cos(h) * back, y: sc.target.y - Math.sin(h) * back, h: h },
      sc.guide
    );
    sc.setupState = V.fromTandem(sc.guide[0].x, sc.guide[0].y, sc.guide[0].h);
    sc.setupPose = V.pose(sc.setupState);
    sc.startState = mkState(sc.start.t[0], sc.start.t[1], sc.start.h, sc.start.art);
    sc._ready = true;
    return sc;
  }

  function get(id) {
    if (id === 'free') return prepare(FREE);
    for (let i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return prepare(LEVELS[i]);
    return null;
  }

  S.scen = { LEVELS, FREE, prepare, get, evaluate, measure, mkState, parked, cone, crate };
})();
