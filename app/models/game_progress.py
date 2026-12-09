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

from typing import Any

from app.core.db import BUCKET_GAME_PROGRESS, Record, Store
from app.models import to_iso, utc_now

# More than there will ever be yards; the cap only stops a script filling the
# record with made-up ones.
MAX_LEVELS = 64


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
