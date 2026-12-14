"""Moving an account's Rig Trainer progress to another instance: the
game_progress part's export and import (spec AUTH-79..89), through the
transfer routes and the move within one container (INST-42..46)."""
from __future__ import annotations

import io
import json
import tarfile
from typing import Any

from app.core.db import BUCKET_GAME_PROGRESS
from app.models import game_progress, transfer, users
from app.tests.route_support import RoutesTestCase

PROGRESS = {
    "straight": {"stars": 3, "best": {"time": 41.2, "pull": 0, "hit": 0}},
    "offset": {"stars": 1, "best": None},
}
SETTINGS = {"trajLine": False, "feel": "road", "imperial": True}


def unpack(bundle: bytes) -> dict[str, bytes]:
    found: dict[str, bytes] = {}
    with tarfile.open(fileobj=io.BytesIO(bundle), mode="r:gz") as tar:
        for member in tar:
            stream = tar.extractfile(member)
            found[member.name] = stream.read() if stream is not None else b""
    return found


def pack(lines: list[dict[str, Any]], name: str = "Alice") -> bytes:
    """A bundle with only a game_progress part: the manifest, then its lines."""
    from app.core import config

    manifest = {
        "format": 1, "app": config.APP_SLUG, "account": {"display_name": name},
        "parts": [{"name": "game_progress", "records": len(lines)}], "not_transferred": [],
    }
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz", format=tarfile.PAX_FORMAT) as tar:
        for path, data in (
            ("manifest.json", json.dumps(manifest).encode()),
            ("parts/game_progress.jsonl", "".join(json.dumps(line) + "\n" for line in lines).encode()),
        ):
            info = tarfile.TarInfo(path)
            info.mode, info.size = 0o600, len(data)
            tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


class RigTransfer(RoutesTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.alice = users.create_user(self.store, "Alice", users.ROLE_USER)
        game_progress.save(self.store, self.alice.id, PROGRESS, {**{"trajBox": True}, **SETTINGS})
        other, self.target, _ = self.second_instance()
        self.to_iid = other.iid
        self.receiver = users.create_user(self.target, "Alice", users.ROLE_USER)
        self.target_cookie = self.session(users.get_owner_id(self.target), self.target)

    def exported(self) -> bytes:
        cookie = self.owner_cookie
        response = self.client.post(
            f"/api/admin/users/{self.alice.id}/export",
            headers={"content-type": "application/json", "cookie": cookie},
            content=json.dumps({"csrf_token": self.csrf(cookie)}),
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.content

    def import_(self, bundle: bytes, query: str = "") -> tuple[int, Any]:
        headers = {"content-type": transfer.MEDIA_TYPE, "cookie": self.target_cookie,
                   "x-csrf-token": self.csrf(self.target_cookie)}
        path = f"/api/admin/users/{self.receiver.id}/import" + (f"?{query}" if query else "")
        response = self.client.post(path, headers=headers, content=bundle)
        self.check_reply("POST", path, response)
        return response.status_code, response.json()

    def test_the_progress_goes_in_the_bundle_and_comes_out_in_the_target(self) -> None:
        bundle = self.exported()
        [line] = unpack(bundle)["parts/game_progress.jsonl"].splitlines()
        self.assertEqual(set(json.loads(line)), {"progress", "settings", "updated_at"})
        status, reply = self.import_(bundle)
        self.assertEqual(status, 200, reply)
        [part] = [each for each in reply["parts"] if each["name"] == "game_progress"]
        self.assertEqual(part["imported"], 2)
        moved = game_progress.get(self.target, self.receiver.id)
        self.assertEqual(moved["progress"], PROGRESS)
        self.assertEqual(moved["settings"]["feel"], "road")
        # The source still has it: only the move deletes.
        self.assertIsNotNone(game_progress.get(self.store, self.alice.id))

    def test_an_account_with_progress_keeps_its_best_and_its_settings(self) -> None:
        game_progress.save(self.target, self.receiver.id,
                           {"straight": {"stars": 2, "best": {"time": 30.0, "pull": 1, "hit": 0}}},
                           {"feel": "student"})
        status, reply = self.import_(self.exported())
        self.assertEqual(status, 200, reply)
        merged = game_progress.get(self.target, self.receiver.id)
        self.assertEqual(merged["progress"]["straight"], {"stars": 3, "best": {"time": 30.0, "pull": 1, "hit": 0}})
        self.assertEqual(merged["progress"]["offset"], {"stars": 1, "best": None})
        self.assertEqual(merged["settings"]["feel"], "student")

    def test_a_dry_run_writes_nothing(self) -> None:
        status, reply = self.import_(self.exported(), "dry_run=true")
        self.assertEqual((status, reply["dry_run"]), (200, True), reply)
        self.assertIsNone(game_progress.get(self.target, self.receiver.id))

    def test_an_account_with_no_progress_exports_no_line(self) -> None:
        game_progress.reset(self.store, self.alice.id)
        entries = unpack(self.exported())
        self.assertEqual(entries.get("parts/game_progress.jsonl", b""), b"")

    def test_a_malformed_line_is_a_bad_bundle(self) -> None:
        good = {"progress": {"straight": {"stars": 1, "best": None}}, "settings": None, "updated_at": None}
        for broken in (
            {**good, "progress": []},
            {**good, "progress": {"Straight!": {"stars": 1, "best": None}}},
            {**good, "progress": {"straight": {"stars": 9, "best": None}}},
            {**good, "progress": {"straight": {"stars": 1, "best": {"time": -1, "pull": 0, "hit": 0}}}},
            {**good, "progress": {f"y{number}": {"stars": 1, "best": None} for number in range(65)}},
            {**good, "settings": {"feel": "warp"}},
            {**good, "updated_at": 5},
        ):
            status, reply = self.import_(pack([broken]))
            self.assertEqual((status, reply.get("code")), (400, "bad_bundle"), broken)
        self.assertIsNone(game_progress.get(self.target, self.receiver.id))

    def test_a_move_takes_the_progress_and_deletes_the_source(self) -> None:
        cookie = self.control_cookie
        body = {"to_iid": self.to_iid, "csrf_token": self.csrf(cookie)}
        status, reply = self.call("POST", f"/api/owner/instances/{self.iid}/users/{self.alice.id}/move",
                                  cookie=cookie, body=body)
        self.assertEqual(status, 200, reply)
        self.assertTrue(reply["source_deleted"])
        self.assertIsNone(self.store.get(BUCKET_GAME_PROGRESS, self.alice.id))
        [made] = [each for each in users.list_users(self.target)
                  if each.id == reply["user_id"]]
        self.assertEqual(game_progress.get(self.target, made.id)["progress"], PROGRESS)
