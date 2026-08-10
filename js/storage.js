/* storage.js — progress + settings, with a memory fallback when localStorage
   is blocked (which happens on some browsers under file://). */
(function () {
  const S = window.STP;
  const KEY = 'rigTrainer.v1';

  const DEFAULTS = {
    progress: {},                  // id -> {stars, best:{time,pull,hit}}
    settings: {
      trajLine: true,              // projected path: the swept lines
      trajBox: true,               // projected path: the ghost trailer boxes
      guide: false,                // instructor's line
      hint: true,                  // recommended wheel position on the bar
      calls: true,                 // written steering / direction prompts
      readouts: true,              // distance / off centre / door angle panel
      setup: true,                 // ghost rig on the setup mark
      manualCam: false,            // never pan or zoom on its own
      northUp: false,              // orient to north instead of the cab's start
      driverView: false,           // out of the windscreen instead of top down
      mirrors: true,               // west-coast mirrors in the driver's view
      overlayCtl: false,           // float wheel + forward/reverse over the yard
      cabControls: false,          // wheel + gas + brake overlay
      swapCtl: false,              // wheel on the right, pedals on the left
      swapPedals: false,           // deck: reverse on the left, forward on the right
      feel: 'yard',                // control feel: 'student' | 'yard' | 'road'
      imperial: false,
      unlockAll: false
    }
  };

  let mem = null;
  function read() {
    if (mem) return mem;
    let raw = null;
    try { raw = window.localStorage.getItem(KEY); } catch (_) { }
    let d;
    try { d = raw ? JSON.parse(raw) : null; } catch (_) { d = null; }
    mem = Object.assign({}, DEFAULTS, d || {});
    mem.settings = Object.assign({}, DEFAULTS.settings, (d && d.settings) || {});
    mem.progress = (d && d.progress) || {};
    migrate(mem.settings, (d && d.settings) || {});
    return mem;
  }
  /** carry an older save forward: `traj` used to mean both halves at once */
  function migrate(s, saved) {
    if ('traj' in saved) {
      if (!('trajLine' in saved)) s.trajLine = !!saved.traj;
      if (!('trajBox' in saved)) s.trajBox = !!saved.traj;
      delete s.traj;
    }
  }
  function write() {
    try { window.localStorage.setItem(KEY, JSON.stringify(read())); } catch (_) { }
  }

  S.store = {
    get settings() { return read().settings; },
    get progress() { return read().progress; },
    save: write,
    record(id, stars, stats) {
      const p = read().progress;
      const cur = p[id] || { stars: 0, best: null };
      if (stars > cur.stars) cur.stars = stars;
      if (!cur.best || stats.time < cur.best.time) cur.best = stats;
      p[id] = cur;
      write();
      return cur;
    },
    stars(id) { const e = read().progress[id]; return e ? e.stars : 0; },
    unlocked(i) {                       // i is 0-based into LEVELS
      if (i === 0 || read().settings.unlockAll) return true;
      const lv = S.scen.LEVELS[i];
      if (lv && this.stars(lv.id) > 0) return true;      // already driven it
      const prev = S.scen.LEVELS[i - 1];
      return prev ? this.stars(prev.id) > 0 : false;
    },
    reset() { mem = null; try { window.localStorage.removeItem(KEY); } catch (_) { } read(); }
  };
})();
