"""Rig Trainer's progress: each account's stars and best runs per yard, and
the game's settings (training aids, control scheme, units). One record per
account in BUCKET_GAME_PROGRESS, keyed by the user id, deleted with the
account (credentials.delete_user).

The yards themselves live in static/js/rig/scenarios.js; the server does not
know their ids, only checks their shape. A save is a merge, never a blind
overwrite, for the progress half: a yard keeps the most stars it was ever
given and its fastest run, so a phone and a laptop finishing the same yard
cannot undo each other, and an old copy sent late changes nothing. Settings
are a single choice the player makes, so the last one sent wins.

    {
      "progress": {"straight": {"stars": 3, "best": {"time": 41.2, "pull": 0, "hit": 0}}},
      "settings": {"trajLine": true, ..., "feel": "yard"},
      "updated_at": "2026-12-08T21:00:00+00:00"
    }
"""
from __future__ import annotations

import re
from typing import Any

import msgspec

from app.core.db import BUCKET_GAME_PROGRESS, Record, Store, Transaction
from app.models import to_iso, utc_now
from app.models.mirrors import MirrorFields, MirrorSync
from app.models.transfer import BadBundleError
from app.models.user_data import CopyOptions, IDMap, PartReport, register_user_data
from app.models.users import User

# More than there will ever be yards; the cap only stops a script filling the
# record with made-up ones.
MAX_LEVELS = 64

# A yard's id, as the save route's LevelID pattern has it.
_LEVEL_ID = re.compile(r"^[a-z0-9_-]{1,32}$")


def get(store: Store, user_id: int) -> Record | None:
    """The account's record, or None if it has never saved anything."""
    return store.get(BUCKET_GAME_PROGRESS, user_id)


def _better(old: dict[str, Any] | None, new: dict[str, Any]) -> dict[str, Any]:
    """One yard's entry: the most stars either has, and the faster best run."""
    if old is None:
        return {"stars": new["stars"], "best": new.get("best")}
    best_old, best_new = old.get("best"), new.get("best")
    if best_new is not None and (best_old is None or best_new["time"] < best_old["time"]):
        best = best_new
    else:
        best = best_old
    return {"stars": max(old["stars"], new["stars"]), "best": best}


class TooManyLevels(ValueError):
    """More yards than any version of the game has."""

    def __init__(self) -> None:
        super().__init__(f"at most {MAX_LEVELS} yards")


def save(store: Store, user_id: int, progress: dict[str, dict[str, Any]] | None,
         settings: dict[str, Any] | None) -> Record:
    """Merge progress into the account's record and, when given, replace its
    settings. Either may be None to leave that half alone. Answers the record
    as stored."""
    with store.transaction() as tx:
        record = tx.get(BUCKET_GAME_PROGRESS, user_id) or {"progress": {}, "settings": None}
        merged = dict(record.get("progress") or {})
        for level_id, entry in (progress or {}).items():
            merged[level_id] = _better(merged.get(level_id), entry)
        if len(merged) > MAX_LEVELS:
            raise TooManyLevels()
        record["progress"] = merged
        if settings is not None:
            record["settings"] = settings
        record["updated_at"] = to_iso(utc_now())
        tx.put(BUCKET_GAME_PROGRESS, user_id, record)
    return record


def reset(store: Store, user_id: int) -> bool:
    """Forget the account's stars and settings. False if there was nothing to
    forget. The game keeps the old copy for its Undo, which sends it back
    through save()."""
    with store.transaction() as tx:
        existed = tx.get(BUCKET_GAME_PROGRESS, user_id) is not None
        tx.delete(BUCKET_GAME_PROGRESS, user_id)
    return existed


def _merge_into(tx: Transaction, user_id: int, source: Record, replace_settings: bool) -> Record:
    """Folds source's yard results into the account's record (the most stars
    and the faster run per yard) and, when asked or when the account has none,
    takes its settings. Answers the record as stored."""
    record = tx.get(BUCKET_GAME_PROGRESS, user_id) or {"progress": {}, "settings": None}
    merged = dict(record.get("progress") or {})
    for level_id, entry in (source.get("progress") or {}).items():
        merged[level_id] = _better(merged.get(level_id), entry)
    record["progress"] = dict(list(merged.items())[:MAX_LEVELS])
    if source.get("settings") is not None and (replace_settings or record.get("settings") is None):
        record["settings"] = source["settings"]
    record["updated_at"] = source.get("updated_at") or to_iso(utc_now())
    tx.put(BUCKET_GAME_PROGRESS, user_id, record)
    return record


def copy_game_progress(tx: Transaction, from_user: User, to_user: User, ids: IDMap, options: CopyOptions) -> PartReport:
    """Gives to_user from_user's stars and best runs, merged with their own
    (a yard keeps the most stars and the faster run), and the settings only
    when to_user has none. Counted by yard."""
    report = PartReport()
    source = tx.get(BUCKET_GAME_PROGRESS, from_user.id)
    if source is None:
        return report
    _merge_into(tx, to_user.id, source, replace_settings=False)
    report.copied = len(source.get("progress") or {})
    return report


def export_game_progress(tx: Transaction, user: User, out: Any) -> None:
    """One line, the account's record as stored ({progress, settings,
    updated_at}), when it has one. The account owns it alone, so it moves."""
    record = tx.get(BUCKET_GAME_PROGRESS, user.id)
    if record is not None:
        out.write({
            "progress": record.get("progress") or {},
            "settings": record.get("settings"),
            "updated_at": record.get("updated_at"),
        })


def _checked_line(line: dict[str, Any]) -> Record:
    """One exported line, held to the shapes the save route takes (a yard id,
    stars 0 to 3, a best run, the full settings set). Anything else is a bad
    bundle. Settings are read back whole, so a field the exporter's game did
    not know takes its default."""
    from app.routes.game import GameSettings, LevelProgress

    progress = line.get("progress")
    if not isinstance(progress, dict):
        raise BadBundleError("game_progress: progress is not an object")
    if len(progress) > MAX_LEVELS:
        raise BadBundleError(f"game_progress: more than {MAX_LEVELS} yards")
    try:
        for level_id, entry in progress.items():
            if not _LEVEL_ID.fullmatch(str(level_id)):
                raise BadBundleError(f"game_progress: {level_id!r} is not a yard id")
            progress[level_id] = msgspec.to_builtins(msgspec.convert(entry, LevelProgress))
        settings = line.get("settings")
        if settings is not None:
            settings = msgspec.to_builtins(msgspec.convert(settings, GameSettings))
    except (msgspec.ValidationError, TypeError) as fault:
        raise BadBundleError(f"game_progress: {fault}") from None
    updated_at = line.get("updated_at")
    if updated_at is not None and not isinstance(updated_at, str):
        raise BadBundleError("game_progress: updated_at is not text")
    return {"progress": progress, "settings": settings, "updated_at": updated_at}


def import_game_progress(tx: Transaction, user: User, reader: Any, ids: IDMap, options: CopyOptions) -> PartReport:
    """export_game_progress' line merged into user's own record, as
    copy_game_progress does: a yard keeps the most stars and the faster run,
    and the settings come only when user has none. Counted by yard."""
    report = PartReport()
    for line in reader:
        source = _checked_line(line)
        _merge_into(tx, user.id, source, replace_settings=False)
        report.copied += len(source["progress"])
    return report


class GameProgressMirror:
    """Keeps one account's record in step with another's. An account has one
    record, so it is mirrored as a single item (id "progress") that merges
    into the other account's and never makes a second."""

    RECORD_ID = "progress"

    def fields(self) -> MirrorFields:
        return MirrorFields(name_field="-")  # one record per account, no name

    def list(self, tx: Transaction, user: User) -> dict[str, Record]:
        record = tx.get(BUCKET_GAME_PROGRESS, user.id)
        return {} if record is None else {self.RECORD_ID: record}

    def write(self, tx: Transaction, user: User, record_id: str, record: Record, sync: MirrorSync) -> tuple[str, Record]:
        return self.RECORD_ID, _merge_into(tx, user.id, record, replace_settings=True)

    def delete(self, tx: Transaction, user: User, record: Record, sync: MirrorSync) -> None:
        tx.delete(BUCKET_GAME_PROGRESS, user.id)


# No left: the account's delete removes the record itself (credentials.delete_user),
# so a moved account leaves nothing behind.
register_user_data("game_progress", copy_game_progress, export=export_game_progress,
                   import_=import_game_progress, mirror=GameProgressMirror())
