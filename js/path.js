/* path.js — the "ideal line" the trailer tandems should travel.
 *
 * A guide is built BACKWARDS from the dock, because the only pose we know
 * exactly is the finished one.  Segments are listed dock-first:
 *
 *   segs: [ {t:'line', len:12}, {t:'arc', r:16, turn:-90}, {t:'line', len:14} ]
 *
 * `turn` is the heading change in degrees seen while driving the path
 * FORWARD (i.e. while the driver is backing up): + = left, - = right.
 * The result is a dense polyline of {x, y, h, s} in travel order.
 */
(function () {
  const S = window.STP, U = S.U;

  function build(end, segs, stepM) {
    stepM = stepM || 0.6;
    let px = end.x, py = end.y, h = end.h;
    const chunks = [];

    for (let k = 0; k < segs.length; k++) {
      const sg = segs[k], pts = [];
      if (sg.t === 'line') {
        const x0 = px - Math.cos(h) * sg.len, y0 = py - Math.sin(h) * sg.len;
        const n = Math.max(2, Math.ceil(sg.len / stepM));
        for (let i = 0; i < n; i++) {
          const t = i / n;
          pts.push({ x: U.lerp(x0, px, t), y: U.lerp(y0, py, t), h: h });
        }
        px = x0; py = y0;
      } else {
        const turn = U.rad(sg.turn), r = sg.r, sgn = Math.sign(turn) || 1;
        // centre is on the inside of the turn, same side at both ends
        const cx = px + r * sgn * (-Math.sin(h)), cy = py + r * sgn * (Math.cos(h));
        const h0 = h - turn;
        const dx = px - cx, dy = py - cy;
        const ca = Math.cos(-turn), sa = Math.sin(-turn);
        const x0 = cx + dx * ca - dy * sa, y0 = cy + dx * sa + dy * ca;
        const n = Math.max(2, Math.ceil(Math.abs(turn) * r / stepM));
        const vx = x0 - cx, vy = y0 - cy;
        for (let i = 0; i < n; i++) {
          const ang = turn * (i / n), c = Math.cos(ang), s2 = Math.sin(ang);
          pts.push({ x: cx + vx * c - vy * s2, y: cy + vx * s2 + vy * c, h: U.wrap(h0 + ang) });
        }
        px = x0; py = y0; h = h0;
      }
      chunks.push(pts);
    }

    chunks.reverse();
    const out = [];
    for (let i = 0; i < chunks.length; i++)
      for (let j = 0; j < chunks[i].length; j++) out.push(chunks[i][j]);
    out.push({ x: end.x, y: end.y, h: end.h });

    let s = 0; out[0].s = 0;
    for (let i = 1; i < out.length; i++) {
      s += U.dist(out[i - 1].x, out[i - 1].y, out[i].x, out[i].y);
      out[i].s = s;
    }
    out.length_m = s;
    return out;
  }

  function nearest(path, x, y) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < path.length; i++) {
      const dx = path[i].x - x, dy = path[i].y - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return { i: best, d: Math.sqrt(bd) };
  }

  /** point `ld` metres further along the path (clamped to the end) */
  function lookahead(path, i, ld) {
    const target = path[i].s + ld;
    for (let k = i; k < path.length; k++) if (path[k].s >= target) return path[k];
    return path[path.length - 1];
  }

  function remaining(path, i) { return path[path.length - 1].s - path[i].s; }

  /** signed lateral offset (+ = left of travel) and heading error */
  function errors(path, i, x, y, travelH) {
    const p = path[i];
    const dx = x - p.x, dy = y - p.y;
    return {
      lat: -Math.sin(p.h) * dx + Math.cos(p.h) * dy,
      head: U.wrap(travelH - p.h)
    };
  }

  S.path = { build, nearest, lookahead, remaining, errors };
})();
