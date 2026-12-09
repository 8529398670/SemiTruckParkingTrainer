# Rig Trainer — semi-trailer backing school

A mobile-first web app for learning to reverse a 53-foot tractor–semitrailer:
a real articulated-vehicle model, a live projection of where the trailer is
going, an instructor line you can switch on when you are lost, and eighteen yards
that get progressively meaner.

Each yard is drawn **the way you start out facing**: the cab points up the
screen, so screen-left is your left and screen-right is your right. A reverse
begins facing up and walks the trailer down. The orientation is fixed for the
whole level — the map never turns under you.

It runs inside a small web app: sign in with a link, and your stars and
settings are saved on your account, so they follow you from your phone to
your laptop. The game itself is still plain browser JavaScript with no build
step and no dependencies.

## Running it

```bash
scripts/run.sh            # sets up .venv, (re)starts the server, prints its URL
scripts/login.sh          # a one-time login link for the owner
```

On a fresh clone `config/config.yaml` does not exist yet: copy
`config/config.example.yaml` to it (the first `docker/run.sh` does this for
you, along with a new `config/secret.key`). For plain `http://` on your own
machine set `server.secure_cookies: false` in it, or the browser drops the
sign-in cookie. To play on a phone on the same wifi, set `server.host:
0.0.0.0` and open the machine's LAN address.

Accounts start from login links, never a signup form: the owner hands one to
each player from **Users**, or makes one invite link a whole group can join
through from **Invite links**. Everything is configured in
`config/config.yaml` (also editable live from **Settings**); nothing reads
environment variables.

### In Docker

```bash
docker/run.sh             # build, run, wait until healthy, print the URL
scripts/login.sh --docker # a login link from the container
docker/update.sh          # git pull, then docker/run.sh
```

The container runs read-only, non-root, with every capability dropped. Its
image name, ports, mounts and limits come from the `docker:` section of
`config/config.yaml`. The database (every record encrypted with
`config/secret.key`) lives in `~/.config/rig-trainer/` locally and in the
mounted data directory in Docker; back both up together.

## The view

Top-down, oriented once per level to the cab's starting direction and then left
alone. The camera pulls back for the long drive and closes in for the last few
metres, and leads the way you are travelling so the space you are backing into
is on screen rather than off the bottom of it.

That lead is eased rather than switched, and the direction it uses is held over
while the rig is stopped. Forward and reverse want it 12 m apart, so flipping it
the moment a button went down — or the moment one came *up* mid-back — threw the
whole yard across the screen.

- **Double-tap** pulls back to the whole yard, and again to zoom back in.
- **Manual camera** in settings stops all of that: the view never pans or
  zooms on its own, only when you drag or pinch it. Double-tap still toggles
  between the whole yard and the rig, which is how you get back to it after
  panning away.
- **North-up map** in settings orients to true north instead, if you would
  rather read the yard as a map.
- The **steer tyres are outlined in orange** and drawn a touch larger than the
  drives. Which way the front wheels are pointing is the thing you glance down
  at mid-back, and at map zoom two dark slivers on a dark truck were too easy
  to lose.
- The **readouts** in the top corner — distance to dock, off centre, door angle
  — are a training aid like any other. *Readouts* in settings, or **Data** in
  the **⚙** menu, clears them off the screen when you want to judge it by eye.

There is also an experimental **driver's view** behind the *Driver's view*
setting (or the **CAB** button): out of the windscreen from the seat, with both
west-coast mirrors and the projected path drawn on the ground as
reversing-camera rails. It is not the main way to play.

## Three control schemes

| | Steer | Move | Stop |
|---|---|---|---|
| **Deck** (default) | drag the wheel bar; it stays where you leave it | hold **▲** / **▼** | let go |
| **Float** | turn a real steering wheel — grab it anywhere and slide out for finer control | hold **▲** / **▼** | let go |
| **Cab** | the same wheel | shift **R**/**N**/**D**, then the **GAS** pedal | the **BRAKE** pedal |

Forward and reverse are **arrows, not labels**: ▲ blue drives out, ▼ amber backs
up. Words there are text a phone will happily try to select out from under the
thumb holding the button down, which is how you end up with a loupe and a copy
bubble halfway into an alley dock. (Every control also carries the *prefixed*
`-webkit-user-select: none` — iOS honours nothing else.)

The deck sits *below* the yard and eats the bottom third of a phone screen.
**Float** (⚙ menu, or *Overlay controls* in settings) lifts the wheel and the
two buttons off it and stands them **over** the view instead, so the yard runs
the full height of the display; the gaps between the controls still pan and
pinch the map. **Cab** does the same thing and goes further, swapping
forward/reverse for a gas pedal, a brake and a shifter — turn both on and Cab
wins. **Swap control sides** mirrors either overlay: wheel on the right,
forward and reverse on the left. **Reverse on the left** does the other axis for
the deck alone — the two buttons trade places, wider column and all, so the one
you live on lands under whichever thumb you back with.

Both overlays are opaque to touch across their whole width, gaps included. The
yard is still drawn underneath, but it does not take a finger there — the band
is where your thumbs live, and a touch falling through it reads as the view
sliding out from under you. Pan and pinch the map above the controls. Nothing
you do to the rig itself ever moves the camera by hand: while a wheel or a
button is held, the yard ignores drags, pinches and double-taps outright.

Cab controls behave like the real thing: in gear with your foot off the gas the
truck **idles forward at walking pace**, so you feather the brake instead of
letting go. The guidance is distance-based, so the calls and the wheel marker
are identical whether you creep or roll.

| Action | Touch | Keyboard |
|---|---|---|
| Steer | wheel bar, or the wheel | `A` / `D` or `←` / `→` |
| Reverse / Forward (deck, float) | hold a button | hold `S` / `W` |
| Gas / brake (cab) | the pedals | `W` / `S` |
| Shift R / N / D (cab) | the shifter | `1` / `2` / `3` |
| Centre the wheel | **CENTRE**, or double-tap the wheel | `Space` |
| Pan / zoom | drag / pinch the view | scroll wheel |
| Whole yard, north-up | double-tap, again to go back | — |
| Training aids on/off | the **⚙** in the top bar | — |
| Restart | pause menu | `R` |

## The training aids

All six live behind the **⚙** in the top bar, so they are one tap away mid-back
without a row of buttons parked across the controls.

The projection rolls the vehicle model forward over the next ~17 m *holding the
wheel exactly where it is now*. It is the aid that actually teaches — you learn
to predict what it will draw — so it comes apart into two halves you can retire
one at a time:

- **Path** — the swept line of the rear doors and the tractor's own track,
  turning **red** at the point you would hit something and flagging where the
  rig would fold into a **jackknife**.
- **Box** — ghost footprints of the trailer at three points along that
  projection, red if that is where the contact happens. Drop the lines first
  and read the boxes alone; then drop those too.

The rest:

- **Line** — the ideal path the tandems should follow into the hole, plus a
  ghost rig on the setup mark showing where to begin the back.
- **Hint** — a green marker showing where the wheel wants to be: on the bar in
  the deck scheme, on the rim of the wheel in the other two.
- **Talk** — the instructor's written calls across the bottom of the screen
  ("More RIGHT wheel", "Angle is running away — pull FORWARD"), and the
  head-turn reminder in the driver's view. Off, you back on the gauges alone.
- **Data** — the distance-to-dock, off-centre and door-angle readouts in the
  top corner. The last numbers to give up, and the ones a real yard does not
  hand you.

Each brief also has a **Watch it done** button that replays the whole manoeuvre
driven by the same controller.

Turn them off as you improve. That is the point of the exercise.

The game's keys work on the Play screen only, never while typing into a
field, and leave Ctrl/Cmd combinations to the app (Ctrl+Z undoes a settings
change).

## Levels

| # | Yard | Teaches |
|---|---|---|
| 1 | Straight Line Back | tiny corrections; catching a drift |
| 2 | Off Line, Off Angle | recovering a skewed start between barriers |
| 3 | Offset Back — Left | straight, one lane over, straight again |
| 4 | 45° Dock | your first swing, with room |
| 5 | 90° Alley Dock, sight side | the classic; setup discipline |
| 6 | 45° Dock, blind side | half a corner you cannot watch |
| 7 | Serpentine | weaving a trailer backwards between two stacks |
| 8 | 90° Alley Dock, blind side | the same hole with the wrong mirror |
| 9 | Dogleg Alley | a kerbed lane that bends part way down |
| 10 | Tight Street | narrower doors, sharper angle |
| 11 | Parallel Park | S-ing a trailer into a marked box |
| 12 | Parallel Park, blind side | the same box over your right shoulder |
| 13 | Jackknife Recovery | you cannot fix it in reverse — pull forward |
| 14 | Threading the Needle | 90° off the street into a 5 m container gap |
| 15 | Boxed In | multi-pull-up shuffling out of a bad spot |
| 16 | The Horseshoe | a continuous 180° back around a parked row |
| 17 | The Gauntlet | weave, straighten, then blind-side it home, at night |
| 18 | Night Shift Final | blind side, narrow, 0.45 m of tolerance |

Plus a free practice yard with nothing scored.

Three stars needs a clean run inside par time and par pull-ups. Progress and
settings are saved on your account (`GET`/`POST /api/game/progress`). Each
yard keeps the most stars it was ever given and its fastest run, so two
devices never undo each other. A browser that played the stand-alone version
hands its `localStorage` progress to the account the first time it signs in.
**Reset progress** asks nothing first: Ctrl+Z, or the toast's Undo, brings it
all back.

## How the vehicle model works

`static/js/rig/vehicle.js`. Standard kinematic tractor/semitrailer, state referenced to
the centre of the drive axle group:

```
  x' = v·cos θ₁                    L₁ = 5.20 m   drive axle → steer axle
  y' = v·sin θ₁                    L₂ = 12.20 m  kingpin → trailer tandems
 θ₁' = v·tan δ / L₁                M  = −0.55 m  fifth wheel offset
 θ₂' = ( v·sin(θ₁−θ₂) − M·θ₁'·cos(θ₁−θ₂) ) / L₂
```

`M` is negative because the fifth wheel sits slightly *ahead* of the drive
axles, which is what produces the small "wrong way first" kick when you start
a back — the trailer twitches toward the wheel before it swings away from it.
Backing is open-loop unstable: hold a constant wheel angle and the
articulation grows until the trailer is against the cab at 75°, which is
exactly why the projected path is so often red.

## Guidance maths

`static/js/rig/pilot.js`. For a reversing trailer the tandem path curvature is
`κ = −tan(art)/L₂`, so a desired curvature becomes a desired articulation
angle, and a first-order controller on the articulation error becomes a
steering angle:

```
 tan δ = L₁·[ g·(art_des − art)/v + sin(art)/L₂ ] / (1 + M·cos(art)/L₂)
```

`v` is negative in reverse, which is what flips the wheel the "wrong" way.
The gain `g` is **per metre travelled, not per second** — backing is a geometry
problem, and a time-based gain makes the wheel twice as busy at half the speed
(which folded the rig up at idle-creep speed until it was fixed). Pure pursuit
picks the desired curvature out in the yard; inside the last few metres it
blends into a heading/offset law, because chasing a lookahead point you have
already passed slams the wheel to the stop.

The driver's view is the same yard seen through a pinhole camera: every
obstacle is already an oriented box, so it only needs a height, near-plane
clipping and a painter's sort. A mirror is that same routine with the camera
turned around and the image flipped.

## Layout

```
static/index.html          the app shell; the Play screen is <section data-view="play">
static/css/rig.css         the game's mobile-first dark UI, scoped under .rig
static/js/rig.js           starts the game once the account's progress has loaded
static/js/rig/util.js      angles, oriented boxes, SAT collision, UI text lookup
static/js/rig/vehicle.js   the tractor/trailer model and its geometry
static/js/rig/path.js      guide lines, built backwards from the finished pose
static/js/rig/trajectory.js the projected path + predicted contact
static/js/rig/scenarios.js yards, levels, the pass/fail test
static/js/rig/pilot.js     path following, the demo run, the instructor's calls
static/js/rig/renderer.js  top-down canvas, fixed per-level orientation
static/js/rig/view3d.js    the view out of the windscreen, and the mirrors
static/js/rig/controls.js  wheel bar, pedals, gauges, pan/pinch
static/js/rig/cab.js       steering wheel, gas, brake and shifter overlay
static/js/rig/storage.js   stars and settings, saved on the account
static/js/rig/game.js      screens, run loop, scoring
config/language.yaml       every word on screen: game.* is the game, yard
                           names and briefs under game.levels.<id>
app/models/game_progress.py one record per account, merged best-of
app/routes/game.py         GET/POST /api/game/progress, /api/game/progress/reset
                           (also MCP tools for an agent with an API key)
config/api.md              every route; scripts/api_docs.sh rewrites it
```

The rest is the python-webserver template: sign-in links, accounts, API
keys, logs, settings, backups. `_old/` (not committed) is the stand-alone
version this replaced.

Each level is defined by its *finished* pose plus a few guide segments walked
back out of the hole; the setup mark, the painted lines and the neighbouring
trailers are all derived from that. The path-following yards go one step
further and hang their scenery off the guide line itself (`rails`, `gate`),
so a container wall is "3.6 m to the left, from 10 m in to 18 m in" rather
than a list of coordinates that stops being right the moment a radius
changes. Every yard is verified solvable — the guidance controller drives all
nineteen from the setup mark into the hole without touching anything, at both
the pedal-held crawl and the cab's idle-creep speed.

One piece of geometry decides how those yards are laid out. **Reversing, the
tractor off-tracks to the *outside* of a bend** — the opposite of what it does
going forward — by roughly `L₂·sin(art)`, which at a working 40° of
articulation is about eight metres. So a reverse weave or a bending alley can
only ever be tight on one side; walling in both would make it unbackable by
anything, including the controller. The cones and containers therefore sit
where the swept envelope says they can, and where they will still catch a
driver who cuts it.
