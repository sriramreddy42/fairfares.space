"""Regression coverage for the housing-match push notification policy."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app


class HousingMatchPushPolicyTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.previous_db_path = os.environ.get("FAIRFARES_DB_PATH")
        self.previous_seed = os.environ.get("FAIRFARES_SEED_DEFAULTS")
        os.environ["FAIRFARES_DB_PATH"] = str(Path(self.temp_dir.name) / "fairfares.sqlite3")
        os.environ["FAIRFARES_SEED_DEFAULTS"] = "0"
        app.refresh_storage_paths()
        app.init_db()

        with app.db() as con:
            con.execute(
                "INSERT INTO users (name, email, password_hash, is_verified) VALUES (?, ?, ?, 1)",
                ("Seeker", "seeker@example.com", app.hash_password("Password123!")),
            )
            self.seeker_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute(
                "INSERT INTO users (name, email, password_hash, is_verified) VALUES (?, ?, ?, 1)",
                ("Host", "host@example.com", app.hash_password("Password123!")),
            )
            self.host_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute(
                """INSERT INTO ask_community_posts
                   (public_id, author_id, title, body, category, city, details_json)
                   VALUES ('need-denver', ?, 'Need a place', 'Looking for a place', 'NEED_PLACE', 'Denver, CO', ?)""",
                (self.seeker_id, json.dumps({"budget": "1400"})),
            )

    def tearDown(self):
        if self.previous_db_path is None:
            os.environ.pop("FAIRFARES_DB_PATH", None)
        else:
            os.environ["FAIRFARES_DB_PATH"] = self.previous_db_path
        if self.previous_seed is None:
            os.environ.pop("FAIRFARES_SEED_DEFAULTS", None)
        else:
            os.environ["FAIRFARES_SEED_DEFAULTS"] = self.previous_seed
        app.refresh_storage_paths()
        self.temp_dir.cleanup()

    def add_listing(self, public_id: str):
        with app.db() as con:
            con.execute(
                """INSERT INTO accommodation_posts
                   (public_id, user_id, post_mode, category, title, city, rent_min)
                   VALUES (?, ?, 'HAVE_PLACE', 'HAVE_PLACE', ?, 'Denver, CO', 1200)""",
                (public_id, self.host_id, f"Place {public_id}"),
            )
            return con.execute("SELECT * FROM accommodation_posts WHERE public_id = ?", (public_id,)).fetchone()

    @patch.object(app, "send_mobile_push_for_users")
    def test_dedupes_and_caps_housing_match_pushes_at_two_per_day(self, send_push):
        first = self.add_listing("place-one")
        second = self.add_listing("place-two")
        third = self.add_listing("place-three")

        app.notify_housing_request_matches(first)
        app.notify_housing_request_matches(first)  # Same listing must not repeat.
        app.notify_housing_request_matches(second)
        app.notify_housing_request_matches(third)  # Daily cap suppresses this one.

        self.assertEqual(send_push.call_count, 2)
        with app.db() as con:
            sent = con.execute(
                "SELECT COUNT(*) AS total FROM housing_match_pushes WHERE requester_user_id = ?",
                (self.seeker_id,),
            ).fetchone()
        self.assertEqual(int(sent["total"]), 2)


if __name__ == "__main__":
    unittest.main()
