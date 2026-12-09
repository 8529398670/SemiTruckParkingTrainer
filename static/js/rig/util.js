/* util.js — math, geometry, oriented-box collision.
   Plain script (no ES modules) so the app runs straight off file:// too. */
(function () {
  const S = (window.STP = window.STP || {});
  const TAU = Math.PI * 2;

  const U = {
    TAU,
    clamp(v, a, b) { return v < a ? a : (v > b ? b : v); },
    lerp(a, b, t) { return a + (b - a) * t; },
    deg(r) { return r * 57.29577951308232; },
    rad(d) { return d * 0.017453292519943295; },
    /** wrap angle to (-PI, PI] */
    wrap(a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; },
    /** move cur toward tgt by at most max */
    toward(cur, tgt, max) {
      const d = tgt - cur;
      if (Math.abs(d) <= max) return tgt;
      return cur + Math.sign(d) * max;
    },
    dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); },

    /* ---- oriented bounding boxes -------------------------------------
       {cx, cy, a, hl, hw}: centre, heading, half-length along heading,
       half-width across it.  `r` caches the bounding radius.          */
    obb(cx, cy, aDeg, len, wid, kind, extra) {
      const o = {
        cx, cy, a: U.rad(aDeg || 0), hl: len / 2, hw: wid / 2,
        kind: kind || 'block', r: Math.hypot(len, wid) / 2
      };
      return extra ? Object.assign(o, extra) : o;
    },
    /** wall from a segment with thickness t */
    wall(x1, y1, x2, y2, t, kind) {
      const len = Math.hypot(x2 - x1, y2 - y1);
      return {
        cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, a: Math.atan2(y2 - y1, x2 - x1),
        hl: len / 2, hw: (t || 0.4) / 2, kind: kind || 'wall',
        r: Math.hypot(len, t || 0.4) / 2
      };
    },
    radius(o) { return o.r || (o.r = Math.hypot(o.hl, o.hw)); },

    corners(o, out) {
      const c = Math.cos(o.a), s = Math.sin(o.a);
      const fx = c * o.hl, fy = s * o.hl;
      const px = -s * o.hw, py = c * o.hw;
      out = out || [];
      out[0] = { x: o.cx + fx + px, y: o.cy + fy + py };
      out[1] = { x: o.cx + fx - px, y: o.cy + fy - py };
      out[2] = { x: o.cx - fx - px, y: o.cy - fy - py };
      out[3] = { x: o.cx - fx + px, y: o.cy - fy + py };
      return out;
    },

    /** separating-axis test between two OBBs */
    overlap(A, B) {
      const dx = B.cx - A.cx, dy = B.cy - A.cy;
      const rr = U.radius(A) + U.radius(B);
      if (dx * dx + dy * dy > rr * rr) return false;         // broad phase
      const ca = U.corners(A), cb = U.corners(B);
      const ax = [
        { x: Math.cos(A.a), y: Math.sin(A.a) }, { x: -Math.sin(A.a), y: Math.cos(A.a) },
        { x: Math.cos(B.a), y: Math.sin(B.a) }, { x: -Math.sin(B.a), y: Math.cos(B.a) }
      ];
      for (let k = 0; k < 4; k++) {
        const n = ax[k];
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (let i = 0; i < 4; i++) {
          const da = ca[i].x * n.x + ca[i].y * n.y;
          if (da < a0) a0 = da; if (da > a1) a1 = da;
          const db = cb[i].x * n.x + cb[i].y * n.y;
          if (db < b0) b0 = db; if (db > b1) b1 = db;
        }
        if (a1 < b0 || b1 < a0) return false;
      }
      return true;
    },

    /** transform world point into an OBB's local frame */
    toLocal(o, x, y) {
      const c = Math.cos(-o.a), s = Math.sin(-o.a);
      const dx = x - o.cx, dy = y - o.cy;
      return { x: dx * c - dy * s, y: dx * s + dy * c };
    },

    fmtTime(sec) {
      sec = Math.max(0, sec);
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return m + ':' + (s < 10 ? '0' : '') + s;
    },
    /** UI text from config/language.yaml, with {name} filled from vars */
    t(key, vars) {
      // I18n is a top-level const in i18n.js, not a property of window
      let s = typeof I18n !== 'undefined' ? I18n.get(key) : '';
      if (vars) Object.keys(vars).forEach(k => { s = s.split('{' + k + '}').join(String(vars[k])); });
      return s;
    },
    /** metres -> display string honouring the unit setting */
    fmtLen(m, imperial) {
      if (imperial) {
        const ft = m * 3.28084;
        return (Math.abs(ft) < 10 ? ft.toFixed(1) : Math.round(ft)) + '′';
      }
      return (Math.abs(m) < 10 ? m.toFixed(1) : m.toFixed(0)) + ' m';
    }
  };

  S.U = U;

  /** The game's keys belong to the Play screen alone: not while another
      screen is showing, not while typing into a field, and never a
      Ctrl/Cmd/Alt combination, which is the app's own shortcuts and undo. */
  S.keyOk = function (e) {
    const root = document.getElementById('rig-play');
    if (!root || !root.classList.contains('view-active')) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return false;
    return true;
  };
})();
