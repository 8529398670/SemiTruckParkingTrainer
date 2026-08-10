/* trajectory.js — "where will the trailer end up if I hold this wheel?"
 *
 * Rolls the same kinematics forward over a fixed DISTANCE (not time), so the
 * prediction looks identical whether you are creeping or rolling.  Returns the
 * swept paths of the trailer's rear door and the tractor, a few ghost
 * footprints, and the first predicted contact.
 */
(function () {
  const S = window.STP, U = S.U, V = S.veh;

  const GHOST_AT = [0.34, 0.67, 1.0];   // fractions of the horizon

  function project(src, opts) {
    const R = opts.rig || V.RIG;
    const dist = opts.dist || 16;                 // metres of travel to look ahead
    const steps = opts.steps || 44;
    const obstacles = opts.obstacles || null;

    let v = src.v;
    if (Math.abs(v) < 0.25) v = (opts.gear === 1 ? R.vFwd * 0.5 : -R.vRev);
    const ds = dist / steps;
    const dt = ds / Math.abs(v);

    const s = V.copy(src);
    s.v = v;                                      // assume the speed holds
    const steer = src.steer;

    const tail = [], drive = [], ghosts = [], railL = [], railR = [];
    let hitAt = -1, jackAt = -1;
    const ghostIdx = GHOST_AT.map(f => Math.round(f * steps));

    for (let i = 0; i <= steps; i++) {
      const p = V.pose(s, R);
      tail.push({ x: p.tail.x, y: p.tail.y });
      drive.push({ x: p.drive.x, y: p.drive.y });
      // the two rear corners sweep the rails a reversing camera would draw
      const nx = -Math.sin(s.th2) * (R.trW / 2), ny = Math.cos(s.th2) * (R.trW / 2);
      railL.push({ x: p.tail.x + nx, y: p.tail.y + ny });
      railR.push({ x: p.tail.x - nx, y: p.tail.y - ny });

      if (hitAt < 0 && obstacles && V.hitTest(p, obstacles)) hitAt = i;
      if (jackAt < 0 && Math.abs(p.art) > R.jack - U.rad(2)) jackAt = i;
      if (ghostIdx.indexOf(i) >= 0) ghosts.push({ trailer: p.trailer, tractor: p.tractor, bad: hitAt >= 0 });

      if (i === steps) break;
      // hold the wheel exactly where it is: feed the current angle as target
      V.step(s, dt, steer, v, R);
      s.v = v;
    }

    return {
      tail, drive, ghosts, railL, railR, hitAt, jackAt,
      end: V.pose(s, R),
      frac: hitAt < 0 ? 1 : hitAt / steps
    };
  }

  S.traj = { project };
})();
