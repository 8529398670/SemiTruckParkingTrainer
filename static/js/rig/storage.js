/* storage.js — stars and settings, kept on the account.
 *
 * The server holds one record per account (GET/POST /api/game/progress), so
 * progress follows a player from the phone to the laptop. The game reads and
 * writes S.store synchronously, as it always did; this keeps the copy in
 * memory and sends changes behind it. A run's stars go up at once; settings,
 * which change in bursts of taps, go up a moment after the last one.
 *
 * The server keeps the best of what it is sent (most stars, fastest time), so
 * two devices finishing the same yard never undo each other.
 *
 * The stand-alone game kept all this in localStorage under rigTrainer.v1. An
 * account that has nothing yet takes that browser's copy, once.
 */
(function () {
  const S = window.STP;
  const LEGACY_KEY = 'rigTrainer.v1';
  const IMPORTED_KEY = 'rigTrainer.v1.imported';
  const SETTINGS_DELAY_MS = 600;

  const DEFAULT_SETTINGS = {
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
  };

  let mem = fresh();
  let canWrite = true;           // a viewer account reads and changes nothing
  let settingsTimer = null;

  function fresh() {
    return { progress: {}, settings: Object.assign({}, DEFAULT_SETTINGS) };
  }
  function clone(d) { return JSON.parse(JSON.stringify(d)); }

  /** only the keys the server knows, with the defaults filling any gap */
  function settingsFrom(saved) {
    const s = Object.assign({}, DEFAULT_SETTINGS);
    Object.keys(DEFAULT_SETTINGS).forEach(k => {
      if (saved && k in saved && typeof saved[k] === typeof DEFAULT_SETTINGS[k]) s[k] = saved[k];
    });
    // an older save: `traj` used to mean both halves of the projection at once
    if (saved && 'traj' in saved) {
      if (!('trajLine' in saved)) s.trajLine = !!saved.traj;
      if (!('trajBox' in saved)) s.trajBox = !!saved.traj;
    }
    if (['student', 'yard', 'road'].indexOf(s.feel) < 0) s.feel = DEFAULT_SETTINGS.feel;
    return s;
  }

  /** a stored progress entry the server will take: known shape, sane numbers */
  function progressFrom(saved) {
    const out = {};
    Object.keys(saved || {}).forEach(id => {
      const e = saved[id];
      if (!e || typeof e.stars !== 'number') return;
      const best = e.best && typeof e.best.time === 'number'
        ? { time: e.best.time, pull: e.best.pull | 0, hit: e.best.hit | 0 } : null;
      out[id] = { stars: Math.max(0, Math.min(3, e.stars | 0)), best: best };
    });
    return out;
  }

  function legacy() {
    try {
      if (window.localStorage.getItem(IMPORTED_KEY)) return null;
      const raw = window.localStorage.getItem(LEGACY_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }
  function markImported() {
    try { window.localStorage.setItem(IMPORTED_KEY, '1'); } catch (_) { }
  }

  function post(path, body) {
    if (!canWrite) return Promise.resolve(null);
    return Api.post(path, body).catch(err => { App.showError(err.message); });
  }

  function sendSettings() {
    clearTimeout(settingsTimer);
    settingsTimer = null;
    return post('/api/game/progress', { settings: mem.settings });
  }

  S.store = {
    /** fetch the account's copy; called once, before the game starts */
    async load(me) {
      canWrite = me.role !== 'viewer' && !me.viewing;
      const server = await Api.request('/api/game/progress');
      mem = { progress: progressFrom(server.progress), settings: settingsFrom(server.settings) };
      const old = canWrite && !server.saved ? legacy() : null;
      if (old) {
        mem = { progress: progressFrom(old.progress), settings: settingsFrom(old.settings) };
        await post('/api/game/progress', { progress: mem.progress, settings: mem.settings });
      }
      markImported();
      // a change still waiting when the tab goes away goes now, not never
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && settingsTimer) sendSettings();
      });
    },

    get settings() { return mem.settings; },
    get progress() { return mem.progress; },

    save() {
      clearTimeout(settingsTimer);
      settingsTimer = setTimeout(sendSettings, SETTINGS_DELAY_MS);
    },

    record(id, stars, stats) {
      const p = mem.progress;
      const cur = p[id] || { stars: 0, best: null };
      if (stars > cur.stars) cur.stars = stars;
      if (!cur.best || stats.time < cur.best.time) cur.best = stats;
      p[id] = cur;
      post('/api/game/progress', { progress: { [id]: cur } });
      return cur;
    },

    stars(id) { const e = mem.progress[id]; return e ? e.stars : 0; },

    unlocked(i) {                       // i is 0-based into LEVELS
      if (i === 0 || mem.settings.unlockAll) return true;
      const lv = S.scen.LEVELS[i];
      if (lv && this.stars(lv.id) > 0) return true;      // already driven it
      const prev = S.scen.LEVELS[i - 1];
      return prev ? this.stars(prev.id) > 0 : false;
    },

    /** wipe stars and settings; undoable, so it asks nothing first */
    reset(after) {
      const before = clone(mem);
      return Undo.run({
        label: S.U.t('game.undo.reset'),
        toast: true,
        do: async () => {
          clearTimeout(settingsTimer);
          settingsTimer = null;
          await post('/api/game/progress/reset', {});
          mem = fresh();
          after();
        },
        undo: async () => {
          await post('/api/game/progress', { progress: before.progress, settings: before.settings });
          mem = clone(before);
          after();
        }
      });
    }
  };
})();
