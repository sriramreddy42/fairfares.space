import os
import tempfile
import unittest
import json
import sqlite3
import urllib.parse
import threading
import urllib.request
from unittest import mock
from pathlib import Path

import app


class HousingMoveTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old = {key: os.environ.get(key) for key in ("FAIRFARES_DB_PATH", "FAIRFARES_SEED_DEFAULTS")}
        os.environ["FAIRFARES_DB_PATH"] = str(Path(self.temp.name) / "test.sqlite3")
        os.environ["FAIRFARES_SEED_DEFAULTS"] = "0"
        app.refresh_storage_paths()
        app.init_db()
        with app.db() as con:
            con.execute("INSERT INTO users (name, email, password_hash, is_verified, local_city, relocation_company) VALUES ('Mover', 'mover@example.com', 'unused', 1, 'Houston, TX', 'Amazon')")
            self.uid = con.execute("SELECT last_insert_rowid()").fetchone()[0]

    def tearDown(self):
        for key, value in self.old.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        app.refresh_storage_paths()
        self.temp.cleanup()

    def intent(self, moving=True, visible=True):
        return app.housing_post_location_intent({"housingLocation": {
            "currentCity": "Houston, TX", "moving": moving,
            "showOnMap": visible, "moveMonth": "2027-01",
        }}, "NEED_PLACE", "Denver, CO")

    def test_confirmed_move_preserves_home_and_is_visible_automatically(self):
        with app.db() as con:
            app.apply_housing_post_location(con, self.uid, self.intent(visible=False))
        self.assertEqual(app.people_map_city_pool(0, "Denver, CO")["total"], 1)
        with app.db() as con:
            app.apply_housing_post_location(con, self.uid, self.intent())
            user = con.execute("SELECT * FROM users WHERE id = ?", (self.uid,)).fetchone()
        self.assertEqual(user["local_city"], "Houston, TX")
        pool = app.people_map_city_pool(0, "Denver, CO", "Amazon")
        self.assertEqual(pool["total"], 1)
        self.assertEqual(pool["companyMatches"], 1)
        self.assertTrue(pool["people"][0]["moving"])
        self.assertEqual(pool["people"][0]["fromCity"], "Houston, TX")

    def test_no_answer_and_old_clients_do_not_overwrite_move(self):
        with app.db() as con:
            app.apply_housing_post_location(con, self.uid, self.intent())
            app.apply_housing_post_location(con, self.uid, self.intent(moving=False))
            app.apply_housing_post_location(con, self.uid, None)
            self.assertEqual(con.execute("SELECT relocation_city FROM users WHERE id = ?", (self.uid,)).fetchone()[0], "Denver, CO")
        self.assertIsNone(app.housing_post_location_intent({}, "GENERAL", "Denver, CO"))

    def test_legacy_discovery_flags_do_not_hide_members_or_count_twice(self):
        with app.db() as con:
            app.apply_housing_post_location(con, self.uid, self.intent())
            con.execute("UPDATE users SET local_city = 'Denver, CO', local_connection_discoverable = 1 WHERE id = ?", (self.uid,))
        self.assertEqual(app.people_map_city_pool(0, "Denver, CO")["total"], 1)
        with app.db() as con:
            con.execute("UPDATE users SET people_discovery_configured = 1, people_discoverable = 0 WHERE id = ?", (self.uid,))
        self.assertEqual(app.people_map_city_pool(0, "Denver, CO")["total"], 1)

    def test_invalid_intent_rejected(self):
        with self.assertRaises(ValueError):
            app.housing_post_location_intent({"housingLocation": {"currentCity": "Houston, TX", "moving": "yes", "showOnMap": True}}, "NEED_PLACE", "Denver, CO")
        with self.assertRaises(ValueError):
            app.housing_post_location_intent({"housingLocation": {"currentCity": "Houston, TX", "moving": True, "showOnMap": True, "moveMonth": "2027-13"}}, "HAVE_PLACE", "Denver, CO")
        with self.assertRaises(ValueError):
            app.housing_post_location_intent({"housingLocation": {}}, "GENERAL", "Denver, CO")

    def test_housing_publish_saves_move_and_returns_updated_profile(self):
        class Handler(app.FairFaresHandler):
            suppress_operational_alerts = True
            def log_message(self, *_args):
                pass
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES ('move-test', ?)", (self.uid,))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        payload = {
            "postMode": "NEED_PLACE", "category": "single_room", "title": "Need a room",
            "description": "Looking near campus", "city": "Denver, CO", "zipCode": "80203",
            "area": "Capitol Hill", "moveInDate": "2099-09-15", "rentMin": "700",
            "rentPeriod": "MONTH", "accommodates": "1", "contactName": "Mover",
            "contactEmail": "mover@example.com", "contactPhone": "+13035550123",
            "housingLocation": {"currentCity": "Houston, TX", "moving": True, "moveMonth": "2027-01", "showOnMap": True},
        }
        try:
            with mock.patch.object(app, "refresh_accommodation_location_cache"), mock.patch.object(app, "accommodation_location_point", return_value={"lat": 39.7392, "lng": -104.9903, "label": "Denver, CO"}), mock.patch.object(app, "schedule_housing_community_projection_sync"):
                req = urllib.request.Request(
                    f"http://127.0.0.1:{server.server_port}/api/mobile/housing",
                    data=json.dumps(payload).encode(), headers={"Content-Type": "application/json", "Authorization": "Bearer move-test"}, method="POST")
                with urllib.request.urlopen(req) as response:
                    result = json.load(response)
                self.assertEqual(result["user"]["localCity"], "Houston, TX")
                self.assertEqual(result["user"]["relocationCity"], "Denver, CO")
                self.assertTrue(result["user"]["relocationDiscoverable"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_existing_listing_backfill_uses_latest_city_once_and_preserves_consent(self):
        with app.db() as con:
            con.execute("DELETE FROM app_data_migrations WHERE migration_key = 'existing_housing_member_cities_v1'")
            con.execute("UPDATE users SET local_city = '', relocation_city = '', relocation_discoverable = 0 WHERE id = ?", (self.uid,))
            for key, city, date in [("old", "Houston, TX", "2026-01-01"), ("latest", "Denver, CO", "2026-02-01")]:
                con.execute("INSERT INTO accommodation_posts (public_id, user_id, post_mode, city, created_at) VALUES (?, ?, 'NEED_PLACE', ?, ?)", (key, self.uid, city, date))
            self.assertEqual(app.backfill_existing_housing_member_cities(con), 1)
            user = con.execute("SELECT * FROM users WHERE id = ?", (self.uid,)).fetchone()
            self.assertEqual((user["local_city"], user["relocation_city"]), ("Denver, CO", "Denver, CO"))
            self.assertEqual(user["relocation_discoverable"], 0)
            con.execute("UPDATE users SET local_city = 'Austin, TX' WHERE id = ?", (self.uid,))
            self.assertEqual(app.backfill_existing_housing_member_cities(con), 0)
            self.assertEqual(con.execute("SELECT local_city FROM users WHERE id = ?", (self.uid,)).fetchone()[0], "Austin, TX")

    def test_existing_listing_backfill_preserves_known_origin(self):
        with app.db() as con:
            con.execute("DELETE FROM app_data_migrations WHERE migration_key = 'existing_housing_member_cities_v1'")
            con.execute("INSERT INTO ask_community_posts (public_id, author_id, title, body, category, city) VALUES ('move-ask', ?, 'Need a place', 'Looking for a home', 'NEED_ROOMMATE', 'Denver, CO')", (self.uid,))
            self.assertEqual(app.backfill_existing_housing_member_cities(con), 1)
            user = con.execute("SELECT * FROM users WHERE id = ?", (self.uid,)).fetchone()
            self.assertEqual((user["local_city"], user["relocation_city"]), ("Houston, TX", "Denver, CO"))
            audit = con.execute("SELECT * FROM housing_member_city_backfill_audit WHERE user_id = ?", (self.uid,)).fetchone()
            self.assertEqual(audit["old_current_city"], "Houston, TX")
            self.assertEqual(audit["source_kind"], "ASK")

    def test_existing_listing_activation_shows_author_at_latest_listing_city(self):
        with app.db() as con:
            con.execute("DELETE FROM app_data_migrations WHERE migration_key = 'existing_housing_member_map_activation_v1'")
            con.execute("UPDATE users SET local_city = 'Houston, TX', relocation_city = '', local_connection_discoverable = 0, relocation_discoverable = 1 WHERE id = ?", (self.uid,))
            con.execute("INSERT INTO accommodation_posts (public_id, user_id, post_mode, city, created_at) VALUES ('parker-home', ?, 'HAVE_PLACE', 'Parker, CO', '2026-03-01')", (self.uid,))
            self.assertEqual(app.activate_existing_housing_map_members(con), 1)
            user = con.execute("SELECT * FROM users WHERE id = ?", (self.uid,)).fetchone()
        self.assertEqual((user["local_city"], user["relocation_city"]), ("Parker, CO", "Parker, CO"))
        self.assertEqual((user["local_connection_discoverable"], user["relocation_discoverable"]), (1, 0))
        self.assertEqual(app.people_map_city_pool(0, "Parker, CO")["total"], 1)

    def test_map_normalizes_city_and_company_variants(self):
        with app.db() as con:
            con.execute("UPDATE users SET local_city = 'Denver, Colorado', local_connection_discoverable = 1, relocation_company = 'Amazon, Inc.' WHERE id = ?", (self.uid,))
        for city in ("Denver, CO", "Denver,CO", "denver, colorado", "Denver, CO, USA"):
            pool = app.people_map_city_pool(0, city, "Amazon")
            self.assertEqual(pool["total"], 1, city)
            self.assertEqual(pool["companyMatches"], 1, city)
            self.assertTrue(pool["people"][0]["companyMatch"])
            self.assertNotEqual(pool["latitude"], 0)
        self.assertEqual(app.people_map_company_key("Amazon Web Services"), "amazon web services")

    def test_map_overview_includes_each_opted_in_city(self):
        with app.db() as con:
            con.execute("UPDATE users SET local_city = 'Houston, TX', local_connection_discoverable = 1 WHERE id = ?", (self.uid,))
            con.execute("INSERT INTO users (name,email,password_hash,is_verified,local_city,local_connection_discoverable) VALUES ('Denver member','denver@example.com','unused',1,'Denver, CO',1)")
        points = {
            "Houston, TX": {"city": "Houston, TX", "latitude": 29.76, "longitude": -95.36},
            "Denver, CO": {"city": "Denver, CO", "latitude": 39.74, "longitude": -104.99},
        }
        with mock.patch.object(app, "member_city_map_location", side_effect=lambda city: points.get(city, {"city": "", "latitude": 0.0, "longitude": 0.0})):
            overview = app.people_map_overview_pool(0)
        self.assertEqual(overview["city"], "")
        self.assertEqual(overview["total"], 2)
        self.assertEqual({person["city"] for person in overview["people"]}, {"Houston, TX", "Denver, CO"})

    def test_active_housing_city_is_map_fallback_when_profile_has_no_city(self):
        """Existing listings remain discoverable before their owner completes a profile."""
        with app.db() as con:
            con.execute(
                "UPDATE users SET local_city = '', relocation_city = '', relocation_company = 'Acme' WHERE id = ?",
                (self.uid,),
            )
            con.execute(
                """INSERT INTO accommodation_posts
                   (public_id, user_id, post_mode, city, created_at, visibility_status)
                   VALUES ('indy-fallback', ?, 'HAVE_PLACE', 'Indianapolis, IN', '2026-12-05', 'ACTIVE')""",
                (self.uid,),
            )
        points = {
            "Indianapolis, IN": {"city": "Indianapolis, IN", "latitude": 39.7684, "longitude": -86.1581},
        }
        with mock.patch.object(app, "member_city_map_location", side_effect=lambda city: points.get(city, {"city": "", "latitude": 0.0, "longitude": 0.0})):
            city_pool = app.people_map_city_pool(0, "Indianapolis, IN", "Acme")
            overview = app.people_map_overview_pool(0)
            company_pool = app.people_map_company_pool(0, "Acme")
        self.assertEqual(city_pool["total"], 1)
        self.assertEqual(city_pool["people"][0]["housingIntent"], "HAVE_PLACE")
        self.assertEqual(overview["total"], 1)
        self.assertEqual(overview["people"][0]["city"], "Indianapolis, IN")
        self.assertEqual(company_pool["total"], 1)
        self.assertEqual(company_pool["people"][0]["city"], "Indianapolis, IN")

    def test_map_pages_are_unique_with_full_total(self):
        with app.db() as con:
            for i in range(30):
                con.execute("INSERT INTO users (name,email,password_hash,is_verified,local_city,local_connection_discoverable) VALUES (?,?,'unused',1,'Denver, CO',1)", (f"Person {i:02}", f"person{i}@example.com"))
        first = app.people_map_city_pool(0, "Denver, CO")
        second = app.people_map_city_pool(0, "Denver, CO", offset=first["nextOffset"])
        self.assertEqual(first["total"], 30)
        self.assertEqual(len(first["people"]), 24)
        self.assertEqual(len(second["people"]), 6)
        self.assertIsNone(second["nextOffset"])
        self.assertFalse({p["id"] for p in first["people"]} & {p["id"] for p in second["people"]})

    def test_map_database_failure_is_503_not_zero(self):
        handler = object.__new__(app.FairFaresHandler)
        handler.current_user = lambda: {"id": self.uid}
        sent = []
        handler.send_json = lambda payload, status=200: sent.append((status, payload))
        with mock.patch.object(app, "db", side_effect=sqlite3.OperationalError("busy")):
            handler.api_mobile_people_map(urllib.parse.urlparse("/api/mobile/people/map?city=Denver%2C%20CO"))
        self.assertEqual(sent[0][0], 503)
        self.assertFalse(sent[0][1]["ok"])
        self.assertNotIn("area", sent[0][1])

    def test_same_city_housing_opt_in_enables_local_map(self):
        intent = app.housing_post_location_intent({"housingLocation": {
            "currentCity": "Houston, TX", "moving": False, "showOnMap": False,
            "showCurrentOnMap": True,
        }}, "NEED_PLACE", "Houston, TX")
        with app.db() as con:
            app.apply_housing_post_location(con, self.uid, intent)
        self.assertEqual(app.people_map_city_pool(0, "Houston, TX")["total"], 1)

    def test_transaction_rollback_does_not_save_move(self):
        with self.assertRaises(RuntimeError):
            with app.db() as con:
                app.apply_housing_post_location(con, self.uid, self.intent())
                raise RuntimeError("Post failed")
        self.assertEqual(app.people_map_city_pool(0, "Denver, CO")["total"], 0)


if __name__ == "__main__":
    unittest.main()
