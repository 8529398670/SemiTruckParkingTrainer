"""Rig Trainer's routes: the caller's own stars and settings, which the Play
screen (static/js/rig/storage.js) loads once and saves behind the player.
See app/models/game_progress.py for how a save merges.

Any signed-in account, by a browser or an API key, reads and saves its own;
a viewer reads only (the template's view_only middleware refuses the POSTs).
Nobody reaches anyone else's."""
from __future__ import annotations

from typing import Annotated, ClassVar, Literal

import msgspec
from msgspec import Meta
from starlette.requests import Request

from app.apidocs import Reply, route
from app.apidocs import Request as RequestType
from app.core.logs import KIND_AUTH
from app.core.security import actor_from
from app.models import game_progress
from app.routes.helpers import Refused, get_store
from app.routes.logs import audit

LevelID = Annotated[str, Meta(pattern=r"^[a-z0-9_-]{1,32}$", description="A yard's id, as scenarios.js names it: straight, offset, alley90 ...")]


class BestRun(Reply, kw_only=True, forbid_unknown_fields=True):
    """A yard's fastest finished run."""

    api_name: ClassVar[str] = "BestRun"
    time: Annotated[float, Meta(ge=0, le=86400, description="Seconds from first moving to parked.")]
    pull: Annotated[int, Meta(ge=0, le=100000, description="Pull-ups: times it went forward after backing.")]
    hit: Annotated[int, Meta(ge=0, le=100000, description="Contacts with anything in the yard.")]


class LevelProgress(Reply, kw_only=True, forbid_unknown_fields=True):
    """One yard's result."""

    api_name: ClassVar[str] = "LevelProgress"
    stars: Annotated[int, Meta(ge=0, le=3, description="0 to 3. One for parking, two with no contact, three with no contact inside par time and par pull-ups.")]
    best: BestRun | None = None


class GameSettings(Reply, kw_only=True, forbid_unknown_fields=True):
    """The game's settings, the whole set. A field left out takes its default."""

    api_name: ClassVar[str] = "GameSettings"
    trajLine: Annotated[bool, Meta(description="Projected path: the swept lines.")] = True
    trajBox: Annotated[bool, Meta(description="Projected path: ghost trailer boxes along it.")] = True
    guide: Annotated[bool, Meta(description="The instructor's ideal line into the hole.")] = False
    hint: Annotated[bool, Meta(description="Marker showing where the wheel wants to be.")] = True
    calls: Annotated[bool, Meta(description="The instructor's written calls.")] = True
    readouts: Annotated[bool, Meta(description="Distance, off centre and door angle in the corner.")] = True
    setup: Annotated[bool, Meta(description="Ghost rig on the setup mark.")] = True
    manualCam: Annotated[bool, Meta(description="The camera moves only when dragged or pinched.")] = False
    northUp: Annotated[bool, Meta(description="Orient the yard to north instead of the cab's start.")] = False
    driverView: Annotated[bool, Meta(description="Out of the windscreen instead of top down.")] = False
    mirrors: Annotated[bool, Meta(description="West-coast mirrors in the driver's view.")] = True
    overlayCtl: Annotated[bool, Meta(description="Float the wheel and pedals over the yard.")] = False
    cabControls: Annotated[bool, Meta(description="Wheel, gas, brake and shifter.")] = False
    swapCtl: Annotated[bool, Meta(description="Wheel on the right, pedals on the left.")] = False
    swapPedals: Annotated[bool, Meta(description="Deck: reverse on the left.")] = False
    feel: Annotated[Literal["student", "yard", "road"], Meta(description="Wheel speed and crawl speed.")] = "yard"
    imperial: Annotated[bool, Meta(description="Distances in feet.")] = False
    unlockAll: Annotated[bool, Meta(description="Every yard open, whatever the stars.")] = False


Progress = Annotated[dict[LevelID, LevelProgress], Meta(max_length=game_progress.MAX_LEVELS)]


class GameProgressReply(Reply):
    saved: Annotated[bool, Meta(description="False until the account has saved anything; the game then offers to bring in a browser's old copy.")]
    progress: Annotated[dict[str, LevelProgress], Meta(description="Each yard's result, by yard id. A yard never driven is left out.")]
    settings: Annotated[GameSettings | None, Meta(description="The settings, or null before the first save (the game's defaults).")]
    updated_at: Annotated[str | None, Meta(description="When it last changed, RFC 3339; null before the first save.")]


class SaveGameProgress(RequestType):
    progress: Annotated[Progress | None, Meta(description="Yard results to merge in. Each yard keeps the most stars it was ever given and its fastest run, so sending an old result changes nothing.")] = None
    settings: Annotated[GameSettings | None, Meta(description="The whole settings set, replacing the stored one. Left out: unchanged.")] = None


class ResetGameProgressReply(Reply):
    ok: bool
    removed: Annotated[bool, Meta(description="Whether there was anything to forget.")]


def _reply(record: dict | None) -> GameProgressReply:
    if record is None:
        return GameProgressReply(saved=False, progress={}, settings=None, updated_at=None)
    stored = record.get("settings")
    return GameProgressReply(
        saved=True,
        progress=msgspec.convert(record.get("progress") or {}, dict[str, LevelProgress]),
        settings=None if stored is None else msgspec.convert(stored, GameSettings),
        updated_at=record.get("updated_at"),
    )


@route(
    "GET /api/game/progress", summary="Your game progress",
    tag="Game",
    description="Your stars and best run on each yard, and your game settings.",
    mcp="get_game_progress", read_only=True,
)
def get_progress(request: Request) -> GameProgressReply:
    """The caller's own record, over HTTP and as the MCP get_game_progress tool."""
    return _reply(game_progress.get(get_store(request), actor_from(request).user.id))


@route(
    "POST /api/game/progress", summary="Save game progress",
    tag="Game",
    description="Merge yard results into your progress (most stars and fastest run win), and replace your "
    "settings when given. Answers the progress as stored.",
    mcp_note="get_game_progress shows what is stored now.",
    mcp="save_game_progress",
)
def save_progress(request: Request, body: SaveGameProgress) -> GameProgressReply:
    """Merges the caller's results and settings, over HTTP and as the MCP
    save_game_progress tool. The game's Undo of a reset is this call with the
    copy from before."""
    progress = None if body.progress is None else msgspec.to_builtins(body.progress)
    settings = None if body.settings is None else msgspec.to_builtins(body.settings)
    try:
        record = game_progress.save(get_store(request), actor_from(request).user.id, progress, settings)
    except game_progress.TooManyLevels as invalid:
        raise Refused(400, str(invalid)) from None
    return _reply(record)


@route(
    "POST /api/game/progress/reset", summary="Reset game progress",
    tag="Game",
    description="Forget your stars, best runs and game settings. save_game_progress with the old copy puts "
    "them back.",
    mcp="reset_game_progress", destructive=True,
)
def reset_progress(request: Request) -> ResetGameProgressReply:
    """Wipes the caller's record, over HTTP and as the MCP reset_game_progress tool."""
    removed = game_progress.reset(get_store(request), actor_from(request).user.id)
    audit(request, KIND_AUTH, "reset own game progress", {"removed": removed})
    return ResetGameProgressReply(ok=True, removed=removed)
