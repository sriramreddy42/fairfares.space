import os
import tempfile
import unittest
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

import app


class HousingLocationSearchTest(unittest.TestCase):
    def test_only_selected_public_places_count(self):
        handler = Mock()
        handler.client_ip.return_value = "127.0.0.1"
        handler.current_user.return_value = {"id": self.user_id, "is_verified": 1}
        query = urllib.parse.urlparse("/api/mobile/ride-places?city=Kamareddy&q=priyatakies&more=1")
        place = {"id": "public_cinema", "formattedAddress": "Cinema, Test Town",
                 "location": {"latitude": 18.3, "longitude": 78.3}}
        with patch.object(app, "google_ride_places_enabled", return_value=True), patch.object(
                app, "reserve_ride_text_search", return_value=True), patch.object(
                app, "api_rate_limit_retry_after", return_value=0), patch.dict(
                os.environ, GOOGLE_PLACES_API_KEY="test"), patch.object(
                app, "google_api_post_json", return_value={"places": [place]}) as remote:
            for kind in ("street_address", "premise", "apartment_complex", None):
                place["primaryType"] = kind
                app.FairFaresHandler.api_mobile_ride_places(handler, query)
                self.assertNotIn("selectionToken", handler.send_json.call_args.args[0]["suggestions"][0])
            place["primaryType"] = "movie_theater"
            app.FairFaresHandler.api_mobile_ride_places(handler, query)
            token = handler.send_json.call_args.args[0]["suggestions"][0]["selectionToken"]
            with app.db() as con:
                self.assertEqual(con.execute("SELECT COUNT(*) FROM public_stop_votes").fetchone()[0], 0)
            handler.read_json_body.return_value = {"selectionToken": token}
            app.FairFaresHandler.api_mobile_stop_selection(handler)
            self.assertTrue(handler.send_json.call_args.args[0]["ok"])
            handler.current_user.return_value = None
            app.FairFaresHandler.api_mobile_stop_selection(handler)
            self.assertEqual(handler.send_json.call_args.args[1], 403)
            self.assertEqual(remote.call_count, 5)
            with app.db() as con:
                vote = con.execute("SELECT * FROM public_stop_votes").fetchone()
                self.assertEqual(set(vote.keys()), {"place_id", "voter", "selected_at"})
                self.assertNotIn("public_cinema", vote["place_id"])

    @patch.object(app, "google_ride_places_enabled", return_value=True)
    def test_public_stop_automatic_reuse(self, enabled):
        import time
        city, query = "Kamareddy", "PriyaTalkies"
        key = app.stop_search_key(city, query)
        def token(user, pid="Cinema", offset=900, scope=key):
            return app.stop_selection_token(pid, user, int(time.time())+offset, scope, 18.32, 78.34)
        self.assertFalse(app.record_stop_selection(token(1), 2))
        self.assertFalse(app.record_stop_selection(token(1).replace("Cinema", "Other"), 1))
        self.assertFalse(app.record_stop_selection(token(1, offset=-1), 1))
        for user in (1,1,1,2):
            self.assertTrue(app.record_stop_selection(token(user), user))
        self.assertIsNone(app.automatic_stop(city, query))
        self.assertTrue(app.record_stop_selection(token(3), 3))
        result = app.automatic_stop("kamareddy", "priyatalkies")
        self.assertEqual(result["lat"], 18.32)
        self.assertEqual(result["label"], "priyatalkies")
        self.assertIsNone(app.automatic_stop("Delhi", query))
        self.assertIsNone(app.automatic_stop(city, "Priya"))
        self.assertFalse(app.stop_search_key(city, "123 Home Street"))
        self.assertFalse(app.stop_search_key("", query))
        other = app.stop_search_key(city, "Other Cinema")
        app.record_stop_selection(token(4, scope=other), 4)
        self.assertIsNone(app.automatic_stop(city, "Other Cinema"))
        with patch.object(app.time, "time", return_value=time.time()+86401):
            self.assertIsNotNone(app.automatic_stop(city, query))
        app.record_stop_selection(token(4, "Different"), 4)
        app.record_stop_selection(token(1), 1)
        self.assertIsNone(app.automatic_stop(city, query))
        with patch.object(app.time, "time", return_value=time.time()+86401):
            self.assertIsNone(app.automatic_stop(city, query))

    @patch.object(app, "google_ride_places_enabled", return_value=True)
    def test_stop_restart_expiry_backup_and_refresh(self, enabled):
        import time, io, json, sqlite3
        city, query = "Kamareddy", "priyatakies"
        now = int(time.time())
        for user in (1, 2, 3):
            token = app.stop_selection_token("testCinema", user, now + 900, app.stop_search_key(city, query), 18.32, 78.34)
            self.assertTrue(app.record_stop_selection(token, user))
        app.init_db()
        self.assertEqual(app.automatic_stop(city, query)["lat"], 18.32)
        with patch.object(app, "BACKUP_DIR", Path(self.temp_dir.name)/"backups"):
            with sqlite3.connect(app.create_db_backup("test")) as backup:
                self.assertEqual(backup.execute("SELECT count(*) FROM popular_stop_cache").fetchone()[0], 0)
                self.assertEqual(backup.execute("SELECT google_id FROM popular_stop_ids").fetchone()[0], "testCinema")
        payload = {"id":"testCinema", "primaryType":"movie_theater", "formattedAddress":"Cinema, Town",
                   "location":{"latitude":18.33,"longitude":78.35}}
        with patch.object(app.time, "time", return_value=now+30*86400), patch.object(
                app.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps(payload).encode())) as remote, patch.object(
                app, "reserve_ride_text_search", return_value=True) as budget:
            self.assertIsNone(app.automatic_stop(city, query))
            app.expire_stop_points()
            remote.assert_not_called()
            with app.db() as con:
                self.assertEqual(con.execute("SELECT COUNT(*) FROM popular_stop_cache").fetchone()[0], 0)
                con.execute("DELETE FROM public_stop_votes")
            self.assertEqual(app.ride_extra_place(city, query)[0]["lat"], 18.33)
            self.assertEqual(app.automatic_stop(city, query)["lat"], 18.33)
            self.assertTrue(remote.call_args.args[0].full_url.endswith("/places/testCinema"))
            remote.assert_called_once()
            budget.assert_called_once()

    @patch.object(app, "google_ride_places_enabled", return_value=True)
    def test_stop_refresh_failure_and_concurrency(self, enabled):
        import time
        key = app.stop_search_key("Town", "Cinema") + ":test"
        with app.db() as con:
            con.execute("INSERT INTO popular_stop_ids(match_key,google_id) VALUES (?, 'Cinema')", (key,))
        with patch.object(app, "reserve_ride_text_search", return_value=True) as budget, patch.object(
                app.urllib.request, "urlopen", side_effect=TimeoutError()) as remote, patch.object(
                app, "google_ride_place_text_search") as fallback:
            with ThreadPoolExecutor(max_workers=4) as pool:
                self.assertFalse(any(pool.map(lambda _: app.ride_extra_place("Town", "Cinema"), range(6))))
            budget.assert_called_once()
            remote.assert_called_once()
            fallback.assert_not_called()
            self.assertIsNone(app.automatic_stop("Town", "Cinema"))
            with patch.object(app.time, "time", return_value=time.time()+65):
                budget.return_value = False
                self.assertFalse(app.ride_extra_place("Town", "Cinema"))
                remote.assert_called_once()
                fallback.assert_not_called()

    def test_private_address_not_in_public_ride_labels_or_suggestions(self):
        address = "5-8-330/3 Sriram Nagar Colony, Kamareddy"
        with app.db() as con:
            con.execute("""INSERT INTO ride_posts
                (public_id,user_id,title,origin_label,city_label,origin_lat,origin_lng,
                 destination_label,destination_lat,destination_lng)
                VALUES ('private-ride', ?, ?, ?, ?, 18.326, 78.334, 'JBS', 17.44, 78.49)""",
                (self.user_id, "Ride from " + address, address, address))
            row = con.execute("SELECT * FROM ride_posts WHERE public_id='private-ride'").fetchone()
        self.assertEqual(app.ride_active_route_places("Sriram Nagar"), [])
        with patch.object(app, "public_ride_area", return_value="Kamareddy"):
            public = app.mobile_ride_payload(row, allow_google_routes=False)
            self.assertEqual(public["privatePoints"], 1)
            self.assertNotIn("Sriram Nagar", str(public))
            self.assertEqual(public["originLat"], 18.33)
            self.assertEqual(public["destination"], "JBS")
            confirmed = app.mobile_ride_payload(row, allow_google_routes=False, share_points=True)
            self.assertEqual(confirmed["origin"], address)
            self.assertEqual(confirmed["originLat"], 18.326)

    def test_active_suggestions_exclude_each_private_endpoint(self):
        with app.db() as con:
            for mask in range(4):
                con.execute("""INSERT INTO ride_posts
                    (public_id,user_id,origin_label,origin_lat,origin_lng,
                     destination_label,destination_lat,destination_lng,private_points)
                    VALUES (?, ?, ?, 18.3, 78.3, ?, 17.4, 78.4, ?)""",
                    (f"route{mask}", self.user_id, f"Testhub pickup {mask}", f"Testhub drop {mask}", mask))
        labels = {p["label"] for p in app.ride_active_route_places("Testhub")}
        self.assertEqual(labels, {"Testhub pickup 0", "Testhub drop 0", "Testhub pickup 2", "Testhub drop 1"})

    def test_ride_exact_landmark_saves_request_but_prefix_does_not(self):
        with patch.object(app, "geoapify_place_autocomplete", return_value=[]) as geo:
            result = app.ride_place_suggestions("Denver, CO", "16th Street Mall")
            self.assertEqual(result[0]["main"], "16th Street Mall")
            geo.assert_not_called()
            app.ride_place_suggestions("Denver, CO", "16th Street Ma")
            geo.assert_not_called()

    def test_public_stop_reuse_and_submission_skip_providers(self):
        with patch.object(app, "geoapify_place_autocomplete") as geo, patch.object(
                app, "google_ride_place_text_search") as google:
            for query, expected in [
                    ("bustand kamareddy", "Kamareddy Bus Station"),
                    ("busstand kamaredy", "Kamareddy Bus Station"),
                    ("Bus Stand, Kamareddy", "Kamareddy Bus Station"),
                    ("కామారెడ్డి బస్టాండ్", "Kamareddy Bus Station"),
                    ("jbs busstation", "Jubilee Bus Station (JBS)"),
                    ("జేబీఎస్ బస్టాండ్", "Jubilee Bus Station (JBS)")]:
                first = app.ride_place_suggestions("", query)
                self.assertEqual(first[0]["main"], expected)
                self.assertEqual(first[0]["source"], "public-stop")
                self.assertEqual(first, app.ride_place_suggestions("Delhi", query))
                self.assertEqual(first, app.ride_place_suggestions("", first[0]["label"], resolve_exact=True))
                self.assertEqual(first, app.ride_place_suggestions("", query, resolve_exact=True))
            geo.assert_not_called()
            google.assert_not_called()

    def test_public_stop_prefix_keeps_alternatives(self):
        metro = {"label": "JBS Metro", "source": "geoapify-autocomplete"}
        with patch.object(app, "geoapify_place_autocomplete", return_value=[metro]) as geo:
            result = app.ride_place_suggestions("", "JBS", limit=2)
            self.assertEqual([r["source"] for r in result], ["geoapify-autocomplete", "public-stop"])
            geo.assert_called_once()
            self.assertFalse(app.public_ride_stops("JBS Metro", 2)[0])
            self.assertFalse(app.public_ride_stops("Kamareddy Bus Station Road", 2)[0])

    @patch.object(app, "public_ride_stops", return_value=([], False))
    def test_ride_weak_result_not_persisted(self, _catalogue):
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "location_geo_client") as client:
            client.return_value.return_value = {"results": [dict(result_type="station",
                city="Lingampet", formatted="Lingampet Stop, Lingampet, TG, India",
                rank={"confidence": 0.31}, country_code="in", lat=18.32, lon=78.34)]}
            result = app.ride_place_suggestions("Kamareddy, TS, IN", "busstand kamaredy")
            self.assertTrue(result[0]["lowConfidence"])
            self.assertFalse(app.cached_geo_location_suggestions("Lingampet Stop"))

    def test_extra_search_only_on_explicit_request(self):
        point = {"label": "Bus Stand, Kamareddy", "lat": 18.32, "lng": 78.34}
        with patch.object(app, "google_ride_place_text_search", return_value=point) as lookup:
            self.assertEqual(app.ride_extra_place("", " ab "), [])
            self.assertFalse(app.ride_place_suggestions("", "Unlisted Stop 891", resolve_exact=True, local_only=True))
            lookup.assert_not_called()
            result = app.ride_extra_place("", "bustand kamareddy")
            lookup.assert_called_once_with("", "bustand kamareddy", use_city_bias=True)
            self.assertEqual(result[0]["secondary"], "Kamareddy")
            self.assertEqual(result[0]["lat"], point["lat"])
            lookup.return_value = {}
            self.assertEqual(app.ride_extra_place("", "missing"), [])

    def test_ride_text_budget_is_atomic(self):
        with patch.dict(os.environ, FAIRFARES_RIDE_TEXT_SEARCH_DAILY_CAP="2"):
            with ThreadPoolExecutor(max_workers=4) as pool:
                self.assertEqual(sum(pool.map(lambda _: app.reserve_ride_text_search(), range(8))), 2)
        for cap in ("0", "-1", "invalid"):
            with patch.dict(os.environ, FAIRFARES_RIDE_TEXT_SEARCH_DAILY_CAP=cap):
                self.assertFalse(app.reserve_ride_text_search())

    def test_ride_text_budget_counts_failures_and_stops(self):
        with patch.dict(os.environ, FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK="1",
                        GOOGLE_PLACES_API_KEY="test", FAIRFARES_RIDE_TEXT_SEARCH_DAILY_CAP="1"), patch.object(
                app, "google_api_post_json", return_value={"places": []}) as remote:
            for _ in range(2):
                self.assertFalse(app.google_ride_place_text_search("", "Example Stop"))
            remote.assert_called_once()

    @patch.object(app, "public_ride_stops", return_value=([], False))
    def test_ride_direct_autocomplete_preserves_text_and_order(self, _catalogue):
        city = "Kamareddy, TS, IN"
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "location_geo_client") as client:
            api = client.return_value
            api.return_value = {"results": [dict(result_type="station", city=c,
                formatted=f"Patha Bus Stand, {c}, TG, India", state="Telangana",
                country_code="in", lat=18.32, lon=78.34) for c in ("Lingampet", "Kamareddy", "Nizamabad")]}
            for q in ("busstand kamaredy", "bustand kamareddy", "Kamareddy bustand",
                      "JBS", "jbs busstation", "NGO Colony", "Bus Stand, Kamareddy"):
                places = app.ride_place_suggestions(city, q)
                params = urllib.parse.parse_qs(urllib.parse.urlsplit(api.call_args.args[0]).query)
                self.assertEqual(params["text"], [q])
                self.assertNotIn("filter", params)
                self.assertNotIn("bias", params)
                self.assertEqual([p["label"].split(", ")[1] for p in places],
                                 ["Lingampet", "Kamareddy", "Nizamabad"])
                self.assertEqual(app.ride_place_suggestions(city, q), places)
            self.assertEqual(api.call_count, 7)

    def test_ride_direct_miss_cached(self):
        with patch.object(app, "geoapify_place_autocomplete", return_value=[]) as remote:
            for _ in range(2):
                self.assertEqual(app.ride_place_suggestions("Hyderabad, TS, IN", "Unknownville Station"), [])
            remote.assert_called_once()

    def test_bare_city_persists_after_committed_search(self):
        city = "Examplepur"
        result = dict(city=city, state="Andhra Pradesh", country_code="in",
                      result_type="city", lat=16.1, lon=80.2)
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(
            app, "location_geo_client") as client:
            client.return_value.return_value = {"results": [result]}
            app.accommodation_location_options(city, backend_only=True)
            client.assert_not_called()
            first = app.accommodation_location_options(city, enrich=True)
            self.assertTrue(first["cityResolved"], first)
            app._MOBILE_SEARCH_CACHE.clear()
            again = app.accommodation_location_options(city, enrich=True)
            self.assertEqual(again["metro"], "Examplepur, Andhra Pradesh, IN")
            client.return_value.assert_called_once()

    def test_unknown_city_rejects_unrelated_provider_result(self):
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(
            app, "location_geo_client") as client:
            client.return_value.return_value = {"results": [dict(city="Otherpur", state="Telangana",
                country_code="in", result_type="city", lat=17, lon=78)]}
            result = app.accommodation_location_options("Qazvupuram", enrich=True)
            self.assertFalse(result["cityResolved"], result)
            self.assertFalse(result["metro"])
            client.return_value.assert_called_once()

    def test_kamareddy_compact_area_with_state_code(self):
        for city, expected in (("Kamareddy", ["Varalaxmi Gardens"]), ("Nizamabad", [])):
            result = app.accommodation_location_options(f"{city}, TS, IN", "Varalaxmigardens")
            self.assertTrue(result["cityResolved"])
            self.assertEqual(result["suggested"], expected)

    def setUp(self):
        app.invalidate_mobile_search_cache("ride-geoapify-autocomplete")
        self.addCleanup(app.invalidate_mobile_search_cache, "ride-geoapify-autocomplete")
        self.temp_dir = tempfile.TemporaryDirectory()
        self.old_db_path = os.environ.get("FAIRFARES_DB_PATH")
        self.old_seed = os.environ.get("FAIRFARES_SEED_DEFAULTS")
        os.environ["FAIRFARES_DB_PATH"] = str(Path(self.temp_dir.name) / "fairfares.sqlite3")
        os.environ["FAIRFARES_SEED_DEFAULTS"] = "0"
        app.refresh_storage_paths()
        app.init_db()
        with app._POPULAR_CITY_CACHE_LOCK:
            app._POPULAR_CITY_CACHE.clear()
            app._POPULAR_CITY_KEY_LOCKS.clear()
        with app.db() as con:
            con.execute(
                "INSERT INTO users (name, email, password_hash, is_verified) VALUES (?, ?, ?, 1)",
                (app.SAMPLE_HOUSING_OWNER_NAME, app.SAMPLE_HOUSING_OWNER_EMAIL, app.hash_password("Password123!")),
            )
            self.sample_owner_id = int(con.execute("SELECT last_insert_rowid() AS id").fetchone()["id"])
            con.execute(
                "INSERT INTO users (name, email, password_hash, is_verified) VALUES ('Poster', 'poster@example.com', ?, 1)",
                (app.hash_password("Password123!"),),
            )
            self.user_id = int(con.execute("SELECT last_insert_rowid() AS id").fetchone()["id"])

    def tearDown(self):
        if self.old_db_path is None:
            os.environ.pop("FAIRFARES_DB_PATH", None)
        else:
            os.environ["FAIRFARES_DB_PATH"] = self.old_db_path
        if self.old_seed is None:
            os.environ.pop("FAIRFARES_SEED_DEFAULTS", None)
        else:
            os.environ["FAIRFARES_SEED_DEFAULTS"] = self.old_seed
        app.refresh_storage_paths()
        self.temp_dir.cleanup()

    def insert_post(self, public_id, title, city, area, lat, lng):
        country = app.accommodation_country_code(city)
        with app.db() as con:
            con.execute(
                """
                INSERT INTO accommodation_posts
                (public_id, user_id, post_mode, category, title, description, city, country, city_area_zip,
                 area_or_apartment, lat, lng, rent_min, contact_name, contact_phone, contact_email,
                 visibility_status)
                VALUES (?, ?, 'HAVE_PLACE', 'ROOM', ?, 'Test room', ?, ?, ?, ?, ?, ?, 900,
                        'Poster', '3035550100', 'poster@example.com', 'ACTIVE')
                """,
                (public_id, self.user_id, title, city, country, f"{city}, 45420", area, lat, lng),
            )

    def insert_filter_post(
        self,
        public_id,
        *,
        mode="HAVE_PLACE",
        category="single_room",
        city="Denver, CO",
        gender="open",
        rent_min=900,
        rent_max=0,
        roommate_intent=0,
        description="Housing listing",
        status="ACTIVE",
        expires_at="2099-12-31 23:59:59",
    ):
        country = app.accommodation_country_code(city)
        with app.db() as con:
            con.execute(
                """
                INSERT INTO accommodation_posts
                (public_id, user_id, post_mode, category, title, description, city, country, city_area_zip,
                 area_or_apartment, lat, lng, rent_min, rent_max, gender_preference,
                 roommate_intent, contact_name, contact_phone, contact_email, visibility_status, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Central', 39.7392, -104.9903, ?, ?, ?, ?,
                        'Poster', '3035550100', 'poster@example.com', ?, ?)
                """,
                (public_id, self.user_id, mode, category, public_id, description, city, country, city, rent_min, rent_max, gender, roommate_intent, status, expires_at),
            )

    def test_city_coordinate_repair_preserves_city_and_moves_denver_fallback(self):
        self.insert_post("AURORA-CENTER", "Aurora city request", "Aurora, CO", "Aurora", 39.7392, -104.9903)
        with app.db() as con:
            repaired = app.repair_active_housing_city_coordinates(con)
            row = con.execute(
                "SELECT city, lat, lng FROM accommodation_posts WHERE public_id = 'AURORA-CENTER'"
            ).fetchone()

        self.assertEqual(repaired, 1)
        self.assertEqual(row["city"], "Aurora, CO")
        self.assertAlmostEqual(float(row["lat"]), 39.72943, places=3)
        self.assertAlmostEqual(float(row["lng"]), -104.83192, places=3)

    def test_housing_payload_uses_posters_current_profile_photo(self):
        self.insert_post("PROFILE-PHOTO", "Room with poster avatar", "Denver, CO", "Capitol Hill", 39.7392, -104.9903)
        first_photo = "https://cdn.example.test/avatar-v1.jpg"
        updated_photo = "https://cdn.example.test/avatar-v2.jpg"
        with app.db() as con:
            con.execute("UPDATE users SET profile_photo_url = ? WHERE id = ?", (first_photo, self.user_id))

        first = app.mobile_housing_posts(city="Denver, CO", limit=10)
        first_listing = next(item for item in first if item["id"] == "PROFILE-PHOTO")
        self.assertEqual(first_listing["photoUrl"], first_photo)

        with app.db() as con:
            con.execute("UPDATE users SET profile_photo_url = ? WHERE id = ?", (updated_photo, self.user_id))

        refreshed = app.mobile_housing_posts(city="Denver, CO", limit=10)
        refreshed_listing = next(item for item in refreshed if item["id"] == "PROFILE-PHOTO")
        self.assertEqual(refreshed_listing["photoUrl"], updated_photo)

    def test_public_ask_have_place_offer_is_visible_in_housing(self):
        """A lightweight Ask offer must be discoverable without fake listing data."""
        with app.db() as con:
            con.execute(
                """
                INSERT INTO ask_community_posts
                (public_id, author_id, post_type, title, body, category, city, area,
                 details_json, fulfillment_status, status, expires_at)
                VALUES (?, ?, 'REQUEST', ?, ?, 'HAVE_PLACE', 'Denver, CO', 'Capitol Hill',
                        ?, 'OPEN', 'PUBLISHED', '2099-12-31 23:59:59')
                """,
                (
                    "FFC-ASK-OFFER",
                    self.user_id,
                    "Room available near downtown",
                    "Private room available in a shared apartment close to transit.",
                    '{"rent":"$950 per month","availableDate":"2026-11-01","roomType":"Private room"}',
                ),
            )

        posts = app.mobile_housing_posts(city="Denver, CO", need="need_place", limit=20)
        offer = next(item for item in posts if item["id"] == "ASK-FFC-ASK-OFFER")
        self.assertEqual(offer["sourceKind"], "ASK_COMMUNITY")
        self.assertEqual(offer["sourceId"], "FFC-ASK-OFFER")
        self.assertEqual(offer["rent"], "$950 per month")
        self.assertEqual(offer["moveIn"], "2026-11-01")
        self.assertEqual(offer["location"], "Capitol Hill, Denver, CO")
        self.assertNotIn("ASK-FFC-ASK-OFFER", {
            item["id"]
            for item in app.mobile_housing_posts(city="Denver, CO", need="have_place", limit=20)
        })
        with app.db() as con:
            con.execute("UPDATE ask_community_posts SET fulfillment_status = 'FILLED' WHERE public_id = 'FFC-ASK-OFFER'")
        self.assertNotIn("ASK-FFC-ASK-OFFER", {
            item["id"]
            for item in app.mobile_housing_posts(city="Denver, CO", need="need_place", limit=20)
        })

    def test_city_browse_includes_known_metro_listing_without_radius(self):
        """The normal Denver browse must include its known metro cities."""
        with app.db() as con:
            metro_id = app.upsert_accommodation_metro(
                con, "Denver Metro Area", country="US", state="CO", center_city="Denver"
            )
            app.upsert_accommodation_local_area(
                con, metro_id, "Denver, CO", city="Denver", state="CO"
            )
            app.upsert_accommodation_local_area(
                con, metro_id, "Parker, CO", city="Parker", state="CO"
            )
        self.insert_filter_post("PARKER-METRO-LISTING", city="Parker, CO")

        ids = {
            item["id"]
            for item in app.mobile_housing_posts(city="Denver, CO", need="need_place", limit=50)
        }
        self.assertIn("PARKER-METRO-LISTING", ids)

    def test_indianapolis_city_browse_includes_carmel_but_not_all_indiana(self):
        """Every city uses nearby same-state catalogue geography, not a manual list."""
        with app.db() as con:
            for external_id, name, lat, lng in (
                ("test-indy", "Indianapolis", 39.7684, -86.1581),
                ("test-carmel", "Carmel", 39.9784, -86.1180),
                ("test-fort-wayne", "Fort Wayne", 41.0793, -85.1394),
            ):
                con.execute(
                    """INSERT INTO location_catalog
                       (source, external_id, country_code, admin1_code, city_name, name, lat, lng, population, search_name)
                       VALUES ('TEST', ?, 'US', 'IN', ?, ?, ?, ?, 1000, ?)""",
                    (external_id, name, name, lat, lng, name.lower()),
                )
        self.insert_filter_post("CARMEL-METRO-LISTING", city="Carmel, IN")
        self.insert_filter_post("FORT-WAYNE-NOT-METRO", city="Fort Wayne, IN")

        ids = {
            item["id"]
            for item in app.mobile_housing_posts(city="Indianapolis, IN", need="need_place", limit=50)
        }
        self.assertIn("CARMEL-METRO-LISTING", ids)
        self.assertNotIn("FORT-WAYNE-NOT-METRO", ids)

        carmel_ids = {
            item["id"]
            for item in app.mobile_housing_posts(city="Carmel, IN", need="need_place", limit=50)
        }
        self.assertIn("CARMEL-METRO-LISTING", carmel_ids)

    def test_manual_unknown_city_is_added_to_the_location_pool(self):
        """A valid member-entered city becomes available to the next member."""
        city = app.add_user_entered_city_to_location_pool("FairFares Heights, CO", zip_code="80014")

        self.assertEqual(city, "FairFares Heights, CO")
        self.assertIn("FairFares Heights, CO", app.accommodation_city_suggestions("FairFares Hei"))
        with app.db() as con:
            row = con.execute(
                """
                SELECT area.city, area.state, area.source, metro.name AS metro_name
                FROM accommodation_local_areas area
                JOIN accommodation_metros metro ON metro.id = area.metro_id
                WHERE area.city = 'FairFares Heights' AND area.state = 'CO'
                """
            ).fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row["source"], "USER_ENTERED_CITY")
        self.assertEqual(row["metro_name"], "FairFares Heights, CO Metro Area")

    def test_indian_city_state_fallback_is_resolved_and_saved(self):
        """Indian state-qualified cities do not fall through the US-only parser."""
        self.assertEqual(app.resolve_accommodation_country("Hyderabad, Telangana, IN", allow_refresh=False), "IN")
        self.assertEqual(app.resolve_accommodation_country("Kamareddy, TS, IN", allow_refresh=False), "IN")
        self.assertEqual(app.resolve_accommodation_country("Carmel, IN", allow_refresh=False), "US")
        self.assertEqual(app.inferred_location_country("Carmel, IN"), "US")

        city = app.add_user_entered_city_to_location_pool(
            "Kamareddy, TS, IN",
            country="IN",
            zip_code="500001",
        )

        self.assertEqual(city, "Kamareddy, TS, IN")
        self.assertIn("Kamareddy, TS, IN", app.accommodation_city_suggestions("Kamar"))
        with app.db() as con:
            row = con.execute(
                """
                SELECT area.city, area.state, area.zip_code, area.source, metro.country
                FROM accommodation_local_areas area
                JOIN accommodation_metros metro ON metro.id = area.metro_id
                WHERE area.city = 'Kamareddy' AND area.state = 'TS'
                """
            ).fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row["zip_code"], "500001")
        self.assertEqual(row["source"], "USER_ENTERED_CITY")
        self.assertEqual(row["country"], "IN")

    def test_known_legacy_listing_zip_corrections_are_conditional(self):
        with app.db() as con:
            con.executemany(
                """
                INSERT INTO accommodation_posts
                (public_id, user_id, post_mode, category, title, description, city, country,
                 zip_code, city_area_zip, rent_min, contact_name, contact_phone, contact_email, visibility_status)
                VALUES (?, ?, 'HAVE_PLACE', 'single_room', 'Location repair', 'Test listing',
                        'Aurora, CO', 'US', ?, ?, 900, 'Poster', '3035550100',
                        'poster@example.com', 'ACTIVE')
                """,
                [
                    ("FFH-EFBE50D7", self.user_id, "12150", "Aurora, CO, 12150"),
                    ("FFH-16467C84", self.user_id, "80134", "Aurora, CO, 80134"),
                ],
            )
            app.repair_known_accommodation_zip_codes(con)
            rows = con.execute(
                "SELECT public_id, zip_code, city_area_zip FROM accommodation_posts WHERE public_id IN ('FFH-EFBE50D7', 'FFH-16467C84')"
            ).fetchall()
        corrected = {row["public_id"]: row["zip_code"] for row in rows}
        self.assertEqual(corrected["FFH-EFBE50D7"], "80014")
        repaired_location = next(row["city_area_zip"] for row in rows if row["public_id"] == "FFH-EFBE50D7")
        self.assertEqual(repaired_location, "Aurora, CO, 80014")
        # An owner-corrected value must remain untouched on the next run.
        self.assertEqual(corrected["FFH-16467C84"], "80134")

    def test_formatted_street_address_is_not_repeated_with_city_and_zip(self):
        self.assertEqual(
            app.accommodation_address_label({
                "street_address": "Dayton Street, Aurora, CO 80010",
                "city": "Aurora, CO",
                "zip_code": "80010",
            }),
            "Dayton Street, Aurora, CO 80010",
        )
        self.assertEqual(
            app.accommodation_address_label({
                "street_address": "2018 South Xenia Way",
                "city": "Denver, CO",
                "zip_code": "80231",
            }),
            "2018 South Xenia Way, Denver, CO, 80231",
        )
        self.assertEqual(
            app.accommodation_address_label({
                "street_address": "",
                "city": "Bridgeport, CT",
                "city_area_zip": "Bridgeport, CT",
                "area_or_apartment": "Downtown Bridgeport",
            }),
            "Downtown Bridgeport, Bridgeport, CT",
        )

    def test_plain_miami_does_not_resolve_to_miamisburg(self):
        options = app.accommodation_location_options("Miami")
        self.assertNotIn("Miamisburg", options["selectedLocation"])
        self.assertNotEqual(app.cached_accommodation_metro_for_place("Miami"), "Dayton Metro Area")

    def test_state_qualified_denver_never_uses_colorado_static_point(self):
        colorado = app.static_accommodation_point("Denver, CO")
        self.assertNotEqual(colorado, (0.0, 0.0))

        for selected in ("Denver, NC", "Denver, PA"):
            with self.subTest(selected=selected):
                self.assertEqual(app.static_accommodation_point(selected), (0.0, 0.0))
                point = app.accommodation_location_point(selected, allow_refresh=False)
                self.assertFalse(
                    point.get("lat") == colorado[0] and point.get("lng") == colorado[1],
                    f"{selected} incorrectly reused Denver, CO coordinates",
                )

    def test_denver_ne_search_never_returns_denver_colorado_listing(self):
        self.insert_post("DENVER-NE", "Nebraska room", "Denver, NE", "Central", 40.6572, -96.7056)
        # Deliberately place the Colorado row beside the Nebraska search point.
        # A coordinate match must not override its explicit conflicting state.
        self.insert_post("DENVER-CO", "Colorado room", "Denver, CO", "Central", 40.6573, -96.7055)

        text_results = app.mobile_housing_posts(city="Denver, NE", limit=50)
        text_ids = {item["id"] for item in text_results}
        self.assertIn("DENVER-NE", text_ids)
        self.assertNotIn("DENVER-CO", text_ids)

        radius_results = app.mobile_housing_posts(
            city="Denver, NE",
            radius=10,
            center_lat=40.6572,
            center_lng=-96.7056,
            limit=50,
        )
        radius_ids = {item["id"] for item in radius_results}
        self.assertIn("DENVER-NE", radius_ids)
        self.assertNotIn("DENVER-CO", radius_ids)

    def test_conflicting_stale_area_cannot_override_selected_city_state(self):
        self.insert_post("DENVER-NE-STALE-AREA", "Nebraska room", "Denver, NE", "Central", 40.6572, -96.7056)
        self.insert_post("DENVER-CO-STALE-AREA", "Colorado room", "Denver, CO", "Central", 39.7392, -104.9903)

        results = app.mobile_housing_posts(
            city="Denver, NE",
            area="Denver, CO",
            radius=10,
            center_lat=40.6572,
            center_lng=-96.7056,
            limit=50,
        )

        ids = {item["id"] for item in results}
        self.assertIn("DENVER-NE-STALE-AREA", ids)
        self.assertNotIn("DENVER-CO-STALE-AREA", ids)
        self.assertTrue(all(explicit.get("location") != "Denver, CO" for explicit in results))

    def test_area_only_and_contradictory_listing_states_are_rejected(self):
        self.insert_post("DENVER-NE-AREA-ONLY", "Nebraska room", "Denver, NE", "Central", 40.6572, -96.7056)
        self.insert_post("DENVER-CO-AREA-ONLY", "Colorado room", "Denver, CO", "Central", 40.6573, -96.7055)
        with app.db() as con:
            con.execute(
                "UPDATE accommodation_posts SET street_address = '2310 East Asbury Avenue, Denver, CO 80210' WHERE public_id = 'DENVER-NE-AREA-ONLY'"
            )

        results = app.mobile_housing_posts(
            city="",
            area="Denver, NE",
            radius=10,
            center_lat=40.6572,
            center_lng=-96.7056,
            limit=50,
        )

        ids = {item["id"] for item in results}
        self.assertNotIn("DENVER-CO-AREA-ONLY", ids)
        self.assertNotIn("DENVER-NE-AREA-ONLY", ids)

    def test_brookville_oh_static_point_wins_over_poisoned_cache(self):
        with app.db() as con:
            metro_id = app.upsert_accommodation_metro(
                con,
                "Wrong Brookville",
                country="US",
                state="IN",
                center_city="Brookville",
                lat=39.407,
                lng=-85.0187,
            )
            app.upsert_accommodation_local_area(
                con,
                metro_id,
                "Brookville, OH",
                city="Brookville",
                state="IN",
                lat=39.407,
                lng=-85.0187,
            )

        point = app.accommodation_location_point("Brookville, OH", allow_refresh=False)

        self.assertEqual(point["source"], "static")
        self.assertAlmostEqual(point["lat"], 39.8367, places=4)
        self.assertAlmostEqual(point["lng"], -84.4113, places=4)

    def test_state_mismatched_geocode_is_not_cached(self):
        wrong_geocode = {
            "formatted_address": "Brookville, IN, USA",
            "address_components": [
                {"long_name": "Brookville", "short_name": "Brookville", "types": ["locality"]},
                {"long_name": "Indiana", "short_name": "IN", "types": ["administrative_area_level_1"]},
                {"long_name": "United States", "short_name": "US", "types": ["country"]},
            ],
            "geometry": {"location": {"lat": 39.407, "lng": -85.0187}},
        }
        with patch.dict(os.environ, {"GOOGLE_MAPS_API_KEY": "test-key"}), patch.object(
            app, "google_accommodation_geocode", return_value=wrong_geocode
        ):
            metro = app.refresh_accommodation_location_cache("Brookville, OH", force=True)

        self.assertEqual(metro, "")
        with app.db() as con:
            poisoned = con.execute(
                "SELECT 1 FROM accommodation_local_areas WHERE lower(name) = lower('Brookville, OH')"
            ).fetchone()
        self.assertIsNone(poisoned)

    def test_exact_city_lookup_rejects_same_state_point_of_interest(self):
        wrong_same_state_result = {
            "formatted_address": "Big Apple Fun Center, Kearney, NE, USA",
            "address_components": [
                {"long_name": "Kearney", "short_name": "Kearney", "types": ["locality"]},
                {"long_name": "Nebraska", "short_name": "NE", "types": ["administrative_area_level_1"]},
                {"long_name": "United States", "short_name": "US", "types": ["country"]},
            ],
            "geometry": {"location": {"lat": 40.6993, "lng": -99.0817}},
        }
        with patch.dict(os.environ, {"GOOGLE_MAPS_API_KEY": "test-key"}), patch.object(
            app, "google_api_get", return_value={"status": "OK", "results": [wrong_same_state_result]}
        ):
            self.assertIsNone(app.google_accommodation_geocode("Denver, NE"))
            self.assertEqual(app.refresh_accommodation_location_cache("Denver, NE", force=True), "")

        with app.db() as con:
            poisoned = con.execute(
                "SELECT 1 FROM accommodation_local_areas WHERE lower(name) = lower('Kearney, NE')"
            ).fetchone()
        self.assertIsNone(poisoned)

    def test_unresolved_denver_ne_does_not_fall_back_to_colorado_metro(self):
        with app.db() as con:
            colorado_metro = app.upsert_accommodation_metro(
                con, "Denver Metro Area", country="US", state="CO", center_city="Denver",
                lat=39.7392, lng=-104.9903,
            )
            app.upsert_accommodation_local_area(
                con, colorado_metro, "Denver, CO", city="Denver", state="CO",
                lat=39.7392, lng=-104.9903,
            )

        self.assertEqual(app.accommodation_metro_name_from_place("Denver, NE"), "Denver, NE Metro Area")
        with patch.object(app, "google_accommodation_geocode", return_value=None):
            options = app.accommodation_location_options("Denver, NE")
            context = app.accommodation_metro_context("", "Denver, NE")

        self.assertEqual(options["selectedLocation"], "Denver, NE")
        self.assertNotEqual(options["metro"], "Denver Metro Area")
        self.assertNotIn("Denver, CO", options["suggested"])
        self.assertEqual(context["selected_location"], "Denver, NE")
        self.assertEqual(context["suggested_location"], "Denver, NE")
        self.assertEqual(context["suggested_areas"], [])

    def test_state_qualified_lookup_ignores_same_label_cached_for_another_state(self):
        with app.db() as con:
            wrong_metro_id = app.upsert_accommodation_metro(
                con, "Portland OR", country="US", state="OR", center_city="Portland"
            )
            app.upsert_accommodation_local_area(
                con,
                wrong_metro_id,
                "Portland, ME",
                city="Portland",
                state="OR",
                lat=45.5152,
                lng=-122.6784,
            )

        correct_geocode = {
            "formatted_address": "Portland, ME, USA",
            "address_components": [
                {"long_name": "Portland", "short_name": "Portland", "types": ["locality"]},
                {"long_name": "Maine", "short_name": "ME", "types": ["administrative_area_level_1"]},
                {"long_name": "United States", "short_name": "US", "types": ["country"]},
            ],
            "geometry": {"location": {"lat": 43.6591, "lng": -70.2568}},
        }
        with patch.object(app, "google_accommodation_geocode", return_value=correct_geocode), patch.object(
            app, "google_accommodation_nearby_areas", return_value=[]
        ):
            point = app.accommodation_location_point("Portland, ME")

        self.assertEqual(point["label"], "Portland, ME")
        self.assertAlmostEqual(point["lat"], 43.6591, places=4)
        self.assertAlmostEqual(point["lng"], -70.2568, places=4)
        self.assertEqual(app.cached_accommodation_country_for_place("Portland, ME"), "US")
        with app.db() as con:
            states = {
                row["state"]
                for row in con.execute(
                    "SELECT state FROM accommodation_local_areas WHERE lower(name) = lower('Portland, ME')"
                ).fetchall()
            }
        self.assertEqual(states, {"OR", "ME"})

    def test_location_cache_saves_state_matched_results_for_every_us_state_and_dc(self):
        state_codes = (
            "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
            "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
            "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
            "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
            "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC",
        )

        def matching_geocode(query):
            city, state = app.split_city_state(query)
            index = state_codes.index(state)
            return {
                "formatted_address": f"{city}, {state}, USA",
                "address_components": [
                    {"long_name": city, "short_name": city, "types": ["locality"]},
                    {"long_name": state, "short_name": state, "types": ["administrative_area_level_1"]},
                    {"long_name": "United States", "short_name": "US", "types": ["country"]},
                ],
                "geometry": {"location": {"lat": 25.0 + index * 0.4, "lng": -124.0 + index * 0.8}},
            }

        with patch.object(app, "google_accommodation_geocode", side_effect=matching_geocode), patch.object(
            app, "google_accommodation_nearby_areas", return_value=[]
        ):
            for state in state_codes:
                city = f"Regression{state}"
                self.assertTrue(app.refresh_accommodation_location_cache(f"{city}, {state}", force=True))

        with app.db() as con:
            saved = con.execute(
                """
                SELECT area.city, area.state, area.lat, area.lng, metro.country
                FROM accommodation_local_areas area
                JOIN accommodation_metros metro ON metro.id = area.metro_id
                WHERE area.city LIKE 'Regression%'
                """
            ).fetchall()

        self.assertEqual(len(saved), len(state_codes))
        self.assertEqual({row["state"] for row in saved}, set(state_codes))
        self.assertTrue(all(row["country"] == "US" for row in saved))
        self.assertTrue(all(float(row["lat"]) and float(row["lng"]) for row in saved))

    @patch.object(
        app,
        "accommodation_location_point",
        side_effect=lambda query, *args, **kwargs: (
            {"label": "Brookville, OH", "lat": 39.8367, "lng": -84.4113, "source": "test"}
            if "Brookville" in query
            else {"label": "Dayton, OH", "lat": 39.7589, "lng": -84.1916, "source": "test"}
        ),
    )
    def test_area_search_recovers_listing_with_foreign_stale_coordinates(self, _mock_point):
        self.insert_post(
            "STALE-DAYTON",
            "Dayton listing with bad geocode",
            "Dayton",
            "Brookville",
            51.4805847,
            -0.2655634,
        )

        results = app.mobile_housing_posts(
            city="Dayton, OH",
            area="Brookville, OH",
            need="need_place",
            radius=25,
            limit=30,
        )

        listing = next(item for item in results if item["id"] == "STALE-DAYTON")
        self.assertTrue(listing["locationApproximate"])
        self.assertAlmostEqual(listing["lat"], 39.7589, places=4)
        self.assertIsNone(listing["distanceMiles"])

    @patch.object(
        app,
        "accommodation_location_point",
        return_value={"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903, "source": "test"},
    )
    @patch.object(
        app,
        "precise_accommodation_location_point",
        return_value={"label": "2018 South Xenia Way, Denver, CO 80231", "lat": 39.6821, "lng": -104.8862, "source": "google-address"},
    )
    def test_stale_listing_coordinates_are_repaired_from_full_street_address(self, _mock_precise, _mock_city):
        self.insert_post(
            "STALE-STREET",
            "Room with exact address",
            "Denver, CO",
            "Indian Creek",
            51.4805847,
            -0.2655634,
        )
        with app.db() as con:
            con.execute(
                "UPDATE accommodation_posts SET street_address = '2018 South Xenia Way', zip_code = '80231' WHERE public_id = 'STALE-STREET'"
            )

        results = app.mobile_housing_posts(city="Denver, CO", need="need_place", limit=30)

        listing = next(item for item in results if item["id"] == "STALE-STREET")
        self.assertNotIn("locationApproximate", listing)
        self.assertAlmostEqual(listing["lat"], 39.6821, places=4)
        self.assertAlmostEqual(listing["lng"], -104.8862, places=4)
        self.assertGreater(listing["distanceMiles"], 0)
        with app.db() as con:
            saved = con.execute("SELECT lat, lng FROM accommodation_posts WHERE public_id = 'STALE-STREET'").fetchone()
        self.assertAlmostEqual(float(saved["lat"]), 39.6821, places=4)
        self.assertAlmostEqual(float(saved["lng"]), -104.8862, places=4)

    @patch.object(
        app,
        "accommodation_location_point",
        side_effect=lambda query, *args, **kwargs: (
            {"label": "Parker, CO", "lat": 39.5186, "lng": -104.7614, "source": "test"}
            if "Parker" in str(query)
            else {"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903, "source": "test"}
        ),
    )
    def test_metro_city_search_admits_selected_suburb_listing_with_missing_coordinates(self, _mock_point):
        self.insert_post(
            "FFH-B854C0F7",
            "PG Room is available",
            "Parker, CO",
            "Black Rose Circle",
            0,
            0,
        )

        results = app.mobile_housing_posts(
            city="Denver, CO",
            area="Parker, CO",
            need="need_place",
            radius=25,
            limit=30,
        )

        listing = next(item for item in results if item["id"] == "FFH-B854C0F7")
        self.assertTrue(listing["locationApproximate"])
        self.assertAlmostEqual(listing["lat"], 39.5186, places=4)
        self.assertIsNone(listing["distanceMiles"])

    @patch.object(
        app,
        "accommodation_location_point",
        side_effect=lambda query, *args, **kwargs: (
            {"label": "Parker, CO", "lat": 39.5186, "lng": -104.7614, "source": "test"}
            if "Parker" in str(query)
            else {"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903, "source": "test"}
        ),
    )
    def test_city_radius_search_includes_nearby_suburb_without_city_text_match(self, _mock_point):
        self.insert_post(
            "PARKER-IN-DENVER-RADIUS",
            "Parker room inside Denver radius",
            "Parker, CO",
            "Black Rose Circle",
            0,
            0,
        )

        results = app.mobile_housing_posts(
            city="Denver, CO",
            need="need_place",
            radius=60,
            limit=30,
            center_lat=39.7392,
            center_lng=-104.9903,
        )

        listing = next(item for item in results if item["id"] == "PARKER-IN-DENVER-RADIUS")
        self.assertTrue(listing["locationApproximate"])
        self.assertIsNone(listing["distanceMiles"])

    def test_geocoded_us_city_dynamically_feeds_group_suggestions(self):
        geocode = {
            "formatted_address": "Boise, ID, USA",
            "address_components": [
                {"long_name": "Boise", "short_name": "Boise", "types": ["locality"]},
                {"long_name": "Idaho", "short_name": "ID", "types": ["administrative_area_level_1"]},
                {"long_name": "United States", "short_name": "US", "types": ["country"]},
            ],
            "geometry": {"location": {"lat": 43.615, "lng": -116.2023}},
        }
        with patch.dict(os.environ, {"GOOGLE_MAPS_API_KEY": "test-key"}), patch.object(
            app, "google_accommodation_geocode", return_value=geocode
        ), patch.object(app, "google_accommodation_nearby_areas", return_value=[]):
            point = app.accommodation_location_point("Boise")

        self.assertEqual(point["label"], "Boise, ID")
        self.assertEqual(app.chat_suggestion_city("Boise"), "Boise, ID")
        names = {row["name"] for row in app.get_chat_communities_for_user(self.user_id, "Boise")}
        self.assertIn("Boise Community", names)

    def test_international_city_region_feeds_group_suggestions(self):
        self.assertEqual(app.chat_suggestion_city("Bengaluru, Karnataka"), "Bengaluru, Karnataka")
        names = {row["name"] for row in app.get_chat_communities_for_user(self.user_id, "Bengaluru, Karnataka")}
        self.assertIn("Bengaluru Housing & Roommates", names)
        self.assertIn("Bengaluru Ride Share", names)
        self.assertIn("Bengaluru Community", names)

    def test_city_autocomplete_uses_cached_city_without_google(self):
        with app.db() as con:
            metro_id = app.upsert_accommodation_metro(con, "St. Louis Metro Area", country="US", state="MO", center_city="St. Louis")
            app.upsert_accommodation_local_area(con, metro_id, "St. Louis, MO", city="St. Louis", state="MO")
        with patch.object(app, "google_api_get", side_effect=AssertionError("known cities must not call Google")):
            suggestions = app.accommodation_city_suggestions("St", limit=8)

        self.assertEqual(suggestions, ["St. Louis, MO"])

    def test_city_and_carpool_autocomplete_use_international_catalogue_without_google(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-bengaluru', 'IN', 'KA', 'Karnataka',
                        'Bengaluru', 'Bengaluru', 'Bengaluru', 'PPLA', 'CITY',
                        12.9716, 77.5946, 8443675, 'bengaluru karnataka india')
                """
            )
        with patch.object(app, "google_api_get", side_effect=AssertionError("catalogue hits must not call Google")):
            cities = app.accommodation_city_suggestions("Beng", limit=8)
            rides = app.ride_place_suggestions(
                "Bengaluru, Karnataka, India", "Beng", limit=8, cities_only=True
            )

        self.assertTrue(cities and cities[0].startswith("Bengaluru, Karnataka"))
        self.assertTrue(rides and str(rides[0]["label"]).startswith("Bengaluru, Karnataka"))

    def test_carpool_popular_places_follow_selected_country_without_google(self):
        with patch.object(app, "google_api_get", side_effect=AssertionError("Google must not be called")):
            places = app.google_ride_popular_places("Bengaluru, Karnataka, India", 12.9716, 77.5946)

        self.assertEqual(len(places), 8)
        self.assertTrue(all("India" in str(place["label"]) for place in places))
        self.assertEqual(places[0]["lat"], 12.9716)

    @patch.object(
        app,
        "accommodation_location_point",
        return_value={"label": "Wilmington Pike, Dayton, OH", "lat": 39.665, "lng": -84.195, "source": "test"},
    )
    def test_specific_place_search_enforces_radius_and_city(self, _mock_point):
        self.insert_post("NEAR-DAYTON", "Nearby Dayton room", "Dayton", "Near Wilmington Pike", 39.672, -84.198)
        self.insert_post("FAR-DAYTON", "Far Dayton room", "Dayton", "North Dayton", 40.05, -84.20)
        self.insert_post("BAD-DENVER", "Denver record with stale coordinates", "Denver", "Wilmington Avenue", 39.668, -84.196)

        results = app.mobile_housing_posts(
            city="Dayton, OH",
            area="Wilmington Pike, Dayton, OH",
            need="need_place",
            radius=10,
            limit=30,
        )

        self.assertEqual(results[0]["id"], "NEAR-DAYTON")
        self.assertFalse(results[0].get("sample", False))
        self.assertEqual(len(results), 1)
        self.assertTrue(all("posterEmail" not in item for item in results))
        self.assertLessEqual(results[0]["distanceMiles"], 10)

    @patch.object(
        app,
        "accommodation_location_point",
        return_value={"label": "Madison, WI", "lat": 43.0731, "lng": -89.4012, "source": "test"},
    )
    def test_empty_location_returns_no_generated_demo_posts(self, _mock_point):
        profile_photo = "https://cdn.example.test/sample-owner-current.jpg"
        with app.db() as con:
            con.execute("UPDATE users SET profile_photo_url = ? WHERE id = ?", (profile_photo, self.sample_owner_id))
        results = app.mobile_housing_posts(
            city="Madison, WI",
            area="University of Wisconsin–Madison",
            need="need_place",
            radius=5,
            limit=30,
        )

        self.assertEqual(results, [])

    @patch.object(
        app,
        "accommodation_location_point",
        return_value={"label": "Madison, WI", "lat": 43.0731, "lng": -89.4012, "source": "test"},
    )
    def test_selected_category_and_intent_do_not_generate_posts(self, _mock_point):
        results = app.mobile_housing_posts(
            city="Madison, WI",
            need="have_place",
            category="shared_room",
            budget="600",
            limit=30,
        )

        self.assertEqual(results, [])

    def test_housing_filter_matrix_returns_only_compatible_real_posts(self):
        self.insert_filter_post("OPEN-SINGLE", gender="open", rent_min=900)
        self.insert_filter_post("FEMALE-SHARED", category="shared_room", gender="female", rent_min=1100)
        self.insert_filter_post("MALE-SINGLE", gender="male", rent_min=850)
        self.insert_filter_post("OVER-BUDGET", gender="open", rent_min=1500, rent_max=1800)
        self.insert_filter_post("TENANT-REQUEST", mode="NEED_PLACE", gender="open", rent_min=800)
        self.insert_filter_post("ROOMMATE-REQUEST", mode="NEED_PLACE", gender="open", rent_min=800, roommate_intent=1)
        self.insert_filter_post("ROOMMATE-OFFER", mode="HAVE_PLACE", category="shared_room", gender="open", rent_min=950, roommate_intent=1)
        self.insert_filter_post("WRONG-CITY", city="Dayton, OH", description="Moving from Denver and looking locally")
        self.insert_filter_post("EXPIRED", expires_at="2020-01-01 00:00:00")

        female_single_results = app.mobile_housing_posts(
            city="Denver, CO",
            need="need_place",
            category="single_room",
            gender="female",
            budget="1000",
            limit=30,
        )
        controlled_ids = {"OPEN-SINGLE", "FEMALE-SHARED", "MALE-SINGLE", "OVER-BUDGET", "TENANT-REQUEST", "ROOMMATE-REQUEST", "ROOMMATE-OFFER", "WRONG-CITY", "EXPIRED"}
        real_ids = {item["id"] for item in female_single_results} & controlled_ids
        self.assertEqual(real_ids, {"OPEN-SINGLE"})
        self.assertTrue(all(item["mode"] == "HAVE_PLACE" for item in female_single_results))
        self.assertTrue(all(item["category"] == "single_room" for item in female_single_results))
        self.assertTrue(all(int(item["rentValue"]) <= 1000 for item in female_single_results))

        female_results = app.mobile_housing_posts(
            city="Denver, CO",
            need="need_place",
            gender="female",
            limit=30,
        )
        female_real_ids = {item["id"] for item in female_results} & controlled_ids
        self.assertIn("OPEN-SINGLE", female_real_ids)
        self.assertIn("FEMALE-SHARED", female_real_ids)
        self.assertNotIn("MALE-SINGLE", female_real_ids)
        self.assertNotIn("WRONG-CITY", female_real_ids)
        self.assertNotIn("EXPIRED", female_real_ids)

        tenant_requests = app.mobile_housing_posts(city="Denver, CO", need="have_place", limit=30)
        request_real_ids = {item["id"] for item in tenant_requests} & controlled_ids
        self.assertEqual(request_real_ids, {"TENANT-REQUEST", "ROOMMATE-REQUEST"})
        self.assertTrue(all(item["mode"] == "NEED_PLACE" for item in tenant_requests))

        roommate_requests = app.mobile_housing_posts(city="Denver, CO", need="need_roommates", limit=30)
        roommate_real_ids = {item["id"] for item in roommate_requests} & controlled_ids
        self.assertEqual(roommate_real_ids, {"ROOMMATE-REQUEST", "ROOMMATE-OFFER"})
        self.assertTrue(all(item["roommateIntent"] for item in roommate_requests))

    @patch.object(
        app,
        "accommodation_location_point",
        return_value={"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903, "source": "test"},
    )
    def test_large_area_search_does_not_lose_nearby_matches_behind_newer_far_rows(self, _mock_point):
        with app.db() as con:
            rows = []
            # Insert the valid nearby inventory first so it is older than the
            # hundreds of irrelevant rows that follow it.
            for index in range(180):
                rows.append((
                    f"NEAR-{index:03d}", self.user_id, "HAVE_PLACE", "single_room",
                    f"Near room {index}", "Capitol Hill", "Denver, CO", "Denver, CO",
                    "Capitol Hill", 39.7392 + (index % 12) * 0.001,
                    -104.9903 + (index // 12) * 0.001, 850 + (index % 6) * 20,
                    0, ("open", "female", "male")[index % 3], 0,
                ))
            for index in range(420):
                rows.append((
                    f"FAR-{index:03d}", self.user_id, "HAVE_PLACE", "single_room",
                    f"Far room {index}", "Colorado Springs", "Denver, CO", "Denver, CO",
                    "Far away", 38.8339, -104.8214, 700, 0, "open", 0,
                ))
            con.executemany(
                """
                INSERT INTO accommodation_posts
                (public_id, user_id, post_mode, category, title, description, city, city_area_zip,
                 area_or_apartment, lat, lng, rent_min, rent_max, gender_preference,
                 roommate_intent, contact_name, contact_phone, contact_email, visibility_status,
                 expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        'Poster', '3035550100', 'poster@example.com', 'ACTIVE', '2099-12-31 23:59:59')
                """,
                rows,
            )

        results = app.mobile_housing_posts(
            city="Denver, CO",
            area="Capitol Hill, Denver, CO",
            need="need_place",
            category="single_room",
            gender="female",
            budget="900",
            radius=5,
            limit=50,
        )
        real_results = [item for item in results if item["id"].startswith("NEAR-")]
        self.assertEqual(len(real_results), 50)
        self.assertTrue(all(item["mode"] == "HAVE_PLACE" for item in real_results))
        self.assertTrue(all(item["category"] == "single_room" for item in real_results))
        self.assertTrue(all(int(item["id"].rsplit("-", 1)[1]) % 3 != 2 for item in real_results))
        self.assertTrue(all(item["rentValue"] <= 900 for item in real_results))
        self.assertTrue(all(item["distanceMiles"] is not None and item["distanceMiles"] <= 5 for item in real_results))
        self.assertFalse(any(item["id"].startswith("FAR-") for item in results))
        distances = [float(item["distanceMiles"]) for item in real_results]
        self.assertEqual(distances, sorted(distances))
        expected_ids = [item["id"] for item in results]
        with ThreadPoolExecutor(max_workers=12) as executor:
            repeated = list(executor.map(
                lambda _: app.mobile_housing_posts(
                    city="Denver, CO",
                    area="Capitol Hill, Denver, CO",
                    need="need_place",
                    category="single_room",
                    gender="female",
                    budget="900",
                    radius=5,
                    limit=50,
                ),
                range(48),
            ))
        self.assertTrue(all([item["id"] for item in batch] == expected_ids for batch in repeated))

    def test_nationwide_city_state_zip_and_address_radius_matrix(self):
        metros = (
            ("Seattle, WA", "98101", 47.6062, -122.3321),
            ("Los Angeles, CA", "90012", 34.0522, -118.2437),
            ("Phoenix, AZ", "85004", 33.4484, -112.0740),
            ("Denver, CO", "80202", 39.7392, -104.9903),
            ("Austin, TX", "78701", 30.2672, -97.7431),
            ("Miami, FL", "33130", 25.7617, -80.1918),
            ("Chicago, IL", "60601", 41.8781, -87.6298),
            ("New York, NY", "10001", 40.7128, -74.0060),
            ("Boston, MA", "02108", 42.3601, -71.0589),
            ("Portland, OR", "97205", 45.5152, -122.6784),
            ("Portland, ME", "04101", 43.6591, -70.2568),
            ("Springfield, MO", "65806", 37.2090, -93.2923),
            ("Springfield, IL", "62701", 39.7817, -89.6501),
            ("Boise, ID", "83702", 43.6150, -116.2023),
            ("Minneapolis, MN", "55401", 44.9778, -93.2650),
            ("Atlanta, GA", "30303", 33.7490, -84.3880),
        )
        with app.db() as con:
            rows = []
            for index, (city_label, zip_code, lat, lng) in enumerate(metros):
                other_city = metros[(index + 1) % len(metros)][0]
                rows.extend((
                    (f"USA-NEAR-{index:02d}", self.user_id, city_label, zip_code, lat + 0.01, lng + 0.01),
                    (f"USA-EDGE-{index:02d}", self.user_id, city_label, zip_code, lat + 0.08, lng, ),
                    (f"USA-FAR-{index:02d}", self.user_id, city_label, zip_code, lat + 0.35, lng),
                    # Deliberately stale coordinates in the searched location,
                    # but a different saved city/state.
                    (f"USA-WRONG-{index:02d}", self.user_id, other_city, zip_code, lat + 0.005, lng),
                ))
            con.executemany(
                """
                INSERT INTO accommodation_posts
                (public_id, user_id, post_mode, category, title, description, city, zip_code,
                 city_area_zip, area_or_apartment, street_address, lat, lng, rent_min,
                 gender_preference, contact_name, contact_phone, contact_email,
                 visibility_status, expires_at)
                VALUES (?, ?, 'HAVE_PLACE', 'single_room', ?, 'Nationwide radius test', ?, ?,
                        ?, 'Downtown', '100 Main Street', ?, ?, 900, 'open', 'Poster',
                        '3035550100', 'poster@example.com', 'ACTIVE', '2099-12-31 23:59:59')
                """,
                [
                    (public_id, user_id, public_id, city_label, zip_code, f"{city_label} {zip_code}", lat, lng)
                    for public_id, user_id, city_label, zip_code, lat, lng in rows
                ],
            )

        points = {city_label.lower(): {"label": city_label, "lat": lat, "lng": lng, "source": "test"} for city_label, _, lat, lng in metros}

        def resolve_point(query, *_args, **_kwargs):
            clean_query = str(query or "").lower()
            for city_label, point in points.items():
                if city_label in clean_query:
                    return point
            return {"label": str(query or ""), "lat": 0, "lng": 0, "source": "test"}

        with patch.object(app, "accommodation_location_point", side_effect=resolve_point):
            for index, (city_label, zip_code, _lat, _lng) in enumerate(metros):
                results = app.mobile_housing_posts(
                    city=city_label,
                    area=f"100 Main Street, {city_label} {zip_code}",
                    need="need_place",
                    category="single_room",
                    budget="1000",
                    radius=10,
                    limit=20,
                )
                controlled_ids = {item["id"] for item in results if item["id"].startswith("USA-")}
                self.assertEqual(controlled_ids, {f"USA-NEAR-{index:02d}", f"USA-EDGE-{index:02d}"})
                controlled = [item for item in results if item["id"] in controlled_ids]
                self.assertEqual([item["id"] for item in controlled], [f"USA-NEAR-{index:02d}", f"USA-EDGE-{index:02d}"])
                self.assertTrue(all(item["distanceMiles"] is not None and item["distanceMiles"] <= 10 for item in controlled))

    def test_full_address_and_uploaded_photo_feed_website_map_and_cards(self):
        with app.db() as con:
            cursor = con.execute(
                """
                INSERT INTO accommodation_posts
                (public_id, user_id, post_mode, category, title, description, street_address,
                 city, zip_code, city_area_zip, lat, lng, rent_min, contact_name, contact_phone,
                 contact_email, visibility_status)
                VALUES ('PHOTO-PIN', ?, 'HAVE_PLACE', 'ROOM', 'Photo room', 'Room with photo',
                        '1665 Logan St', 'Denver, CO', '80203', 'Denver, CO, 80203', 1, 2, 950,
                        'Poster', '3035550100', 'poster@example.com', 'ACTIVE')
                """,
                (self.user_id,),
            )
            post_id = int(cursor.lastrowid)
            con.execute(
                """
                INSERT INTO accommodation_post_images (post_id, image_url, sort_order)
                VALUES (?, 'local://uploads/accommodations/room.webp', 1)
                """,
                (post_id,),
            )
            post = con.execute(
                """
                SELECT posts.*,
                       (SELECT image_url FROM accommodation_post_images
                        WHERE post_id = posts.id ORDER BY sort_order, id LIMIT 1) AS preview_image_url
                FROM accommodation_posts posts WHERE posts.id = ?
                """,
                (post_id,),
            ).fetchone()

        self.assertEqual(
            app.accommodation_form_location_query(
                {"street_address": "1665 Logan St", "city": "Denver, CO", "zip_code": "80203"}
            ),
            "1665 Logan St, Denver, CO, 80203",
        )
        with patch.dict(os.environ, {"GOOGLE_MAPS_API_KEY": "test-key"}), patch.object(
            app,
            "accommodation_location_point",
            return_value={"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903, "source": "test"},
        ):
            payload = app.accommodation_post_map_payload([post], "Denver, CO", "Denver Metro Area")

        mapped = payload["posts"][0]
        self.assertEqual(mapped["location"], "1665 Logan St, Denver, CO, 80203")
        self.assertEqual(mapped["images"], ["/uploads/accommodations/room.webp"])
        self.assertEqual((mapped["lat"], mapped["lng"]), (0, 0))
        self.assertEqual(mapped["source"], "full_address_geocode")
        self.assertIn('src="/uploads/accommodations/room.webp"', app.render_accommodation_posts([post]))
        self.assertIn("background-image:url('/uploads/accommodations/room.webp')", app.render_mobile_accommodation_cards([post]))

        post_without_image = dict(post)
        post_without_image["preview_image_url"] = ""
        desktop_without_image = app.render_accommodation_posts([post_without_image])
        mobile_without_image = app.render_mobile_accommodation_cards([post_without_image])
        self.assertIn("Photos coming soon", desktop_without_image)
        self.assertIn("housing-post-media-empty", desktop_without_image)
        self.assertIn("No image found", mobile_without_image)
        self.assertIn("housing-mobile-card-image-empty", mobile_without_image)
        self.assertNotIn("trivago.com", mobile_without_image)

    def test_unresolved_map_center_never_falls_back_to_denver(self):
        with patch.object(app, "accommodation_location_point", return_value={}):
            payload = app.accommodation_post_map_payload([], "", "")

        self.assertEqual(payload["center"]["label"], "Selected area")
        self.assertEqual((payload["center"]["lat"], payload["center"]["lng"]), (0.0, 0.0))

    def test_unresolved_map_center_uses_returned_listing_location(self):
        self.insert_post(
            "CINCINNATI-MAP-CENTER",
            "Cincinnati room",
            "Cincinnati, OH",
            "Downtown",
            39.1031,
            -84.5120,
        )
        with app.db() as con:
            post = con.execute(
                "SELECT * FROM accommodation_posts WHERE public_id = 'CINCINNATI-MAP-CENTER'"
            ).fetchone()
        with patch.object(app, "accommodation_location_point", return_value={}):
            payload = app.accommodation_post_map_payload([post], "Unknown selected area", "")

        self.assertIn("Cincinnati, OH", payload["center"]["label"])
        self.assertEqual(
            (payload["center"]["lat"], payload["center"]["lng"]),
            (39.1031, -84.5120),
        )

    def test_city_state_matrix_keeps_same_named_cities_isolated(self):
        locations = (
            ("MATRIX-DENVER-CO", "Denver, CO", 39.7392, -104.9903),
            ("MATRIX-DENVER-NE", "Denver, NE", 40.6572, -96.7056),
            ("MATRIX-DENVER-NC", "Denver, NC", 35.5312, -81.0298),
            ("MATRIX-CINCINNATI-OH", "Cincinnati, OH", 39.1031, -84.5120),
        )
        for public_id, city, lat, lng in locations:
            self.insert_post(public_id, f"Temporary test listing in {city}", city, "Central", lat, lng)

        for expected_id, city, lat, lng in locations:
            with self.subTest(city=city):
                results = app.mobile_housing_posts(
                    city=city,
                    radius=15,
                    center_lat=lat,
                    center_lng=lng,
                    limit=50,
                )
                result_ids = {item["id"] for item in results}
                self.assertIn(expected_id, result_ids)
                self.assertTrue(
                    result_ids.isdisjoint({item[0] for item in locations if item[0] != expected_id}),
                    f"{city} returned a listing from another city/state: {result_ids}",
                )

        # A mistyped/unknown region must fail closed instead of quietly being
        # interpreted as the best-known city with that name (Denver, CO).
        invalid_region_ids = {
            item["id"] for item in app.mobile_housing_posts(city="Denver, CE", limit=50)
        }
        self.assertNotIn("MATRIX-DENVER-CO", invalid_region_ids)

    def test_popular_ride_cities_stay_inside_selected_country_without_google(self):
        with patch.object(app, "google_api_get", side_effect=AssertionError("popular cities must be static")):
            results = app.google_ride_popular_cities("Mumbai, India")
        self.assertEqual(len(results), 8)
        self.assertTrue(all("India" in str(item["label"]) for item in results))
        self.assertTrue(all(item["imageUrl"] == "" for item in results))

    def test_popular_ride_cities_cache_country_result(self):
        origin = {
            "address_components": [
                {"long_name": "United States", "short_name": "US", "types": ["country"]}
            ]
        }
        denver = {
            "status": "OK",
            "results": [{
                "name": "Denver", "formatted_address": "Denver, CO, USA", "types": ["locality"],
                "geometry": {"location": {"lat": 39.7392, "lng": -104.9903}},
                "photos": [{"photo_reference": "denver-photo"}],
            }],
        }
        seattle = {
            "status": "OK",
            "results": [{
                "name": "Seattle", "formatted_address": "Seattle, WA, USA", "types": ["locality"],
                "geometry": {"location": {"lat": 47.6062, "lng": -122.3321}},
                "photos": [{"photo_reference": "seattle-photo"}],
            }],
        }

        def google_response(url, *args, **kwargs):
            if "countriesnow.space" in url:
                return {"error": False, "data": [{"city": "Seattle"}]}
            if "Seattle+city" in url:
                return seattle
            if "Denver+city" in url:
                return denver
            return {"status": "ZERO_RESULTS", "results": []}

        with patch.object(app, "google_api_get", side_effect=AssertionError("popular cities must be static")) as google_call:
            results = app.google_ride_popular_cities("Denver, CO")
            first_call_count = google_call.call_count
            cached_results = app.google_ride_popular_cities("Denver, CO")
        self.assertIn("Denver, CO, USA", [item["label"] for item in results])
        self.assertEqual(results, cached_results)
        self.assertEqual(google_call.call_count, first_call_count)

    def test_ride_place_suggestions_use_india_city_fallback_with_photos(self):
        origin = {
            "address_components": [
                {"long_name": "India", "short_name": "IN", "types": ["country"]}
            ]
        }
        bengaluru = {
            "status": "OK",
            "results": [{
                "name": "Bengaluru", "formatted_address": "Bengaluru, Karnataka, India", "types": ["locality"],
                "geometry": {"location": {"lat": 12.9716, "lng": 77.5946}},
                "photos": [{"photo_reference": "bengaluru-photo"}],
            }],
        }
        new_york = {
            "status": "OK",
            "results": [{
                "name": "New York", "formatted_address": "New York, NY, USA", "types": ["locality"],
                "geometry": {"location": {"lat": 40.7128, "lng": -74.0060}},
                "photos": [{"photo_reference": "new-york-photo"}],
            }],
        }

        def google_response(url, *args, **kwargs):
            if "countriesnow.space" in url:
                return {"error": False, "data": [{"city": "New York"}]}
            if "New+York+city" in url:
                return new_york
            if "Bengaluru+city" in url:
                return bengaluru
            return {"status": "ZERO_RESULTS", "results": []}

        with patch.dict(os.environ, {"GOOGLE_PLACES_API_KEY": "test"}), patch.object(
            app, "google_accommodation_geocode", return_value=origin
        ), patch.object(app, "google_api_get", side_effect=google_response):
            results = app.ride_place_suggestions("Hyderabad, Telangana, India", "", cities_only=True)
        self.assertGreaterEqual(len(results), 2)
        self.assertNotIn("New York, NY, USA", [item["label"] for item in results])
        self.assertEqual(results[0]["label"], "Bengaluru, Karnataka, India")
        self.assertEqual(results[0]["source"], "static-popular")
        self.assertEqual(results[0]["imageUrl"], "")

    def test_popular_ride_cities_prefer_population_ranked_dynamic_source(self):
        origin = {
            "address_components": [
                {"long_name": "United States", "short_name": "US", "types": ["country"]}
            ]
        }
        new_york = {
            "status": "OK",
            "results": [{
                "name": "New York", "formatted_address": "New York, NY, USA", "types": ["locality"],
                "geometry": {"location": {"lat": 40.7128, "lng": -74.006}},
                "photos": [{"photo_reference": "new-york-photo"}],
            }],
        }

        def google_response(url, *args, **kwargs):
            if "countriesnow.space" in url:
                return {"error": False, "data": [{"city": "New York (NY)"}]}
            if "New+York+city" in url:
                return new_york
            return {"status": "ZERO_RESULTS", "results": []}

        with patch.dict(os.environ, {"GOOGLE_PLACES_API_KEY": "test"}), patch.object(
            app, "google_accommodation_geocode", return_value=origin
        ), patch.object(app, "google_api_get", side_effect=google_response) as google_call:
            results = app.google_ride_popular_cities("Denver, CO")
        self.assertIn("New York, NY, USA", [item["label"] for item in results])
        self.assertFalse(any("/autocomplete/" in call.args[0] for call in google_call.call_args_list))

    def test_housing_rent_uses_location_country_currency(self):
        india = {"city_area_zip": "Mumbai, Maharashtra, India", "rent_min": 18000, "rent_max": 24000, "rent_period": "MONTH"}
        us = {"city_area_zip": "Denver, CO", "rent_min": 900, "rent_max": 1200, "rent_period": "MONTH"}
        self.assertEqual(app.format_accommodation_rent(india), "₹18,000-₹24,000 / monthly")
        self.assertEqual(app.format_accommodation_rent(us), "$900-$1,200 / monthly")

    def test_india_sample_housing_uses_rupees(self):
        result = app.mobile_sample_housing_posts(city="Bengaluru, India", limit=1)[0]
        self.assertTrue(str(result["rent"]).startswith("₹"))
        self.assertEqual(result["country"], "IN")
        self.assertEqual(result["currencyCode"], "INR")

    def test_housing_demo_fallback_is_limited_to_two_listings(self):
        results = app.mobile_sample_housing_posts(city="Denver, CO", limit=24)
        self.assertEqual(len(results), 2)
        self.assertEqual([str(result["id"])[-2:] for result in results], ["01", "02"])

    def test_listing_country_is_structured_and_drives_payload_currency(self):
        with app.db() as con:
            columns = {row["name"] for row in con.execute("PRAGMA table_info(accommodation_posts)").fetchall()}
        self.assertIn("country", columns)
        self.insert_filter_post("FFH-IN-COUNTRY", city="Mumbai, India", rent_min=18000)
        with app.db() as con:
            con.execute("UPDATE accommodation_posts SET country = 'IN' WHERE public_id = 'FFH-IN-COUNTRY'")
            row = con.execute(
                """
                SELECT accommodation_posts.*, users.name AS owner_name, '' AS preview_image_url
                FROM accommodation_posts LEFT JOIN users ON users.id = accommodation_posts.user_id
                WHERE public_id = 'FFH-IN-COUNTRY'
                """
            ).fetchone()
        payload = app.mobile_housing_post_payload(row)
        self.assertEqual(payload["country"], "IN")
        self.assertEqual(payload["currencySymbol"], "₹")
        self.assertIn("₹18,000", str(payload["rent"]))

    def test_housing_feed_is_isolated_by_stored_country(self):
        with app.db() as con:
            india_metro = app.upsert_accommodation_metro(con, "Kamareddy", country="IN", state="Telangana", center_city="Kamareddy")
            app.upsert_accommodation_local_area(con, india_metro, "Kamareddy, Telangana, India", city="Kamareddy", state="Telangana")
            us_metro = app.upsert_accommodation_metro(con, "Denver Metro Area", country="US", state="CO", center_city="Denver")
            app.upsert_accommodation_local_area(con, us_metro, "Denver, CO", city="Denver", state="CO")
        self.insert_filter_post("FFH-IN-ONLY", city="Kamareddy", rent_min=18000)
        self.insert_filter_post("FFH-US-ONLY", city="Denver", rent_min=900)
        with app.db() as con:
            con.execute("UPDATE accommodation_posts SET country = 'IN' WHERE public_id = 'FFH-IN-ONLY'")
            con.execute("UPDATE accommodation_posts SET country = 'US' WHERE public_id = 'FFH-US-ONLY'")
        india_ids = {item["id"] for item in app.mobile_housing_posts(city="Kamareddy", limit=30)}
        denver_ids = {item["id"] for item in app.mobile_housing_posts(city="Denver", limit=30)}
        self.assertIn("FFH-IN-ONLY", india_ids)
        self.assertNotIn("FFH-US-ONLY", india_ids)
        self.assertIn("FFH-US-ONLY", denver_ids)
        self.assertNotIn("FFH-IN-ONLY", denver_ids)

    def test_housing_country_isolation_supports_countries_without_hardcoded_hints(self):
        with app.db() as con:
            china_metro = app.upsert_accommodation_metro(con, "Shanghai", country="CN", center_city="Shanghai")
            app.upsert_accommodation_local_area(con, china_metro, "Shanghai, China", city="Shanghai")
            turkey_metro = app.upsert_accommodation_metro(con, "Istanbul", country="TR", center_city="Istanbul")
            app.upsert_accommodation_local_area(con, turkey_metro, "Istanbul, Turkey", city="Istanbul")
        self.insert_filter_post("FFH-CN-ONLY", city="Shanghai", rent_min=6000)
        self.insert_filter_post("FFH-TR-ONLY", city="Istanbul", rent_min=20000)
        with app.db() as con:
            con.execute("UPDATE accommodation_posts SET country = 'CN' WHERE public_id = 'FFH-CN-ONLY'")
            con.execute("UPDATE accommodation_posts SET country = 'TR' WHERE public_id = 'FFH-TR-ONLY'")
        china_ids = {item["id"] for item in app.mobile_housing_posts(city="Shanghai, China", limit=30)}
        turkey_ids = {item["id"] for item in app.mobile_housing_posts(city="Istanbul, Turkey", limit=30)}
        self.assertIn("FFH-CN-ONLY", china_ids)
        self.assertNotIn("FFH-TR-ONLY", china_ids)
        self.assertIn("FFH-TR-ONLY", turkey_ids)
        self.assertNotIn("FFH-CN-ONLY", turkey_ids)

    def test_unresolved_housing_country_fails_closed(self):
        self.insert_filter_post("FFH-STRUCTURED-US", city="Denver", rent_min=900)
        with app.db() as con:
            con.execute("UPDATE accommodation_posts SET country = 'US' WHERE public_id = 'FFH-STRUCTURED-US'")
        with patch.object(app, "cached_accommodation_country_for_place", return_value=""), patch.object(
            app, "google_accommodation_geocode", return_value=None
        ):
            self.assertEqual(app.mobile_housing_posts(city="Unknown place", limit=30), [])

    def test_city_only_ride_fallback_never_injects_denver_landmarks(self):
        with patch.object(app, "google_ride_popular_cities", return_value=[]), patch.object(
            app, "ride_point", return_value={"label": "Mumbai, India", "lat": 19.076, "lng": 72.8777}
        ):
            results = app.ride_place_suggestions("Mumbai, India", "", cities_only=True)
        self.assertTrue(results)
        self.assertNotIn("Denver", " ".join(str(item.get("label") or "") for item in results))
        self.assertTrue(all(str(item.get("secondary") or "").endswith("India") for item in results))
        self.assertTrue(all(not str(item.get("imageUrl") or "").startswith("/api/") for item in results))

    def test_us_popular_ride_cities_remain_visible_when_google_returns_none(self):
        with patch.object(app, "google_ride_popular_cities", return_value=[]), patch.object(
            app, "ride_point", return_value={"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903}
        ):
            results = app.ride_place_suggestions("Denver, CO", "", cities_only=True)
        self.assertEqual([item["main"] for item in results], ["New York", "Los Angeles", "Chicago", "Denver"])
        self.assertTrue(all(item["source"] == "country-fallback" for item in results))
        self.assertTrue(all(not str(item["imageUrl"]).startswith("/api/") for item in results))

    def test_us_popular_destination_labels_resolve_without_google(self):
        expected = {
            "New York, NY, USA": (40.7128, -74.0060),
            "Los Angeles, CA, USA": (34.0522, -118.2437),
            "Chicago, IL, USA": (41.8781, -87.6298),
            "Denver, CO, USA": (39.7392, -104.9903),
        }
        with patch.object(app, "google_accommodation_geocode", return_value=None):
            for label, coordinates in expected.items():
                with self.subTest(label=label):
                    suggestions = app.ride_place_suggestions("", label, resolve_exact=True)
                    self.assertEqual(len(suggestions), 1)
                    self.assertEqual((suggestions[0]["lat"], suggestions[0]["lng"]), coordinates)
                    self.assertEqual(suggestions[0]["label"], label)

    def test_known_city_ride_autocomplete_and_typed_search_survive_places_outage(self):
        with patch.object(app, "google_ride_place_text_search", return_value=[]), patch.object(
            app, "google_accommodation_geocode", return_value=None
        ):
            denver_suggestions = app.ride_place_suggestions("Denver, CO", "New York")
            india_suggestions = app.ride_place_suggestions("Hyderabad, Telangana, India", "Chennai")
            typed_new_york = app.ride_place_suggestions("Denver, CO", "New York", resolve_exact=True)
        self.assertEqual([item["label"] for item in denver_suggestions], ["New York, NY, USA"])
        self.assertEqual((denver_suggestions[0]["lat"], denver_suggestions[0]["lng"]), (40.7128, -74.0060))
        self.assertEqual([item["label"] for item in india_suggestions], ["Chennai, Tamil Nadu, India"])
        self.assertEqual(typed_new_york[0]["label"], "New York, NY, USA")
        self.assertFalse(app.ride_known_popular_cities("New York", "Hyderabad, Telangana, India"))

    def test_typed_house_address_uses_google_when_geoapify_has_no_prediction(self):
        address = "11554 Tyrolite Train, Denver, CO"
        google_result = {
            "label": address,
            "main": "11554 Tyrolite Train",
            "secondary": "Denver, CO",
            "lat": 39.7392,
            "lng": -104.9903,
            "source": "google-place-search",
            "placeId": "google-house-1",
        }
        with patch.object(app, "geoapify_place_autocomplete", return_value=[]), patch.object(
            app, "google_ride_place_text_search", return_value=google_result
        ) as google:
            suggestions = app.ride_place_suggestions("Denver, CO", address)
        google.assert_called_once_with("Denver, CO", address, use_city_bias=True)
        self.assertEqual(suggestions[0]["label"], address)
        self.assertEqual((suggestions[0]["lat"], suggestions[0]["lng"]), (39.7392, -104.9903))
        self.assertEqual(suggestions[0]["source"], "google-place-search")

    def test_housing_area_stats_use_only_active_live_property_listings(self):
        self.insert_filter_post("STATS-CAPITOL-1", city="Denver, CO", rent_min=1200, rent_max=1400)
        self.insert_filter_post("STATS-CAPITOL-2", city="Denver, CO", rent_min=1600, rent_max=0)
        self.insert_filter_post("STATS-NEED", mode="NEED_PLACE", city="Denver, CO", rent_min=50)
        self.insert_filter_post("STATS-HIDDEN", city="Denver, CO", rent_min=9999, status="INACTIVE")
        with app.db() as con:
            con.execute("UPDATE accommodation_posts SET primary_neighborhood = 'Capitol Hill' WHERE public_id LIKE 'STATS-%'")

        stats = app.mobile_housing_area_stats("Denver, CO")
        self.assertEqual(stats, [{"name": "Capitol Hill", "averageRent": 1450, "listingCount": 2, "currencySymbol": "$"}])

    def test_backend_only_housing_locations_do_not_call_google(self):
        with patch.object(app, "google_ride_place_text_search", side_effect=AssertionError("unexpected Google lookup")), patch.object(
            app, "refresh_accommodation_location_cache", side_effect=AssertionError("unexpected Google refresh")
        ), patch.object(app, "accommodation_city_suggestions", wraps=app.accommodation_city_suggestions) as cities:
            options = app.accommodation_location_options("Denver, CO", backend_only=True)
        self.assertFalse(options["googlePlacesEnabled"])
        self.assertTrue(options["selectedLocation"])
        self.assertFalse(cities.call_args.kwargs["include_google"])

    def test_mobile_location_options_endpoint_single_flights_repeated_queries(self):
        class ResponseRecorder:
            def __init__(self):
                self.responses = []

            def send_json(self, payload, status=200, headers=None):
                self.responses.append((payload, status, headers or {}))

        handler = ResponseRecorder()
        parsed = urllib.parse.urlparse("/api/mobile/location-options?city=Denver%2C%20CO&area=RiNo")
        with app._MOBILE_SEARCH_CACHE_LOCK:
            app._MOBILE_SEARCH_CACHE.clear()
            app._MOBILE_SEARCH_KEY_LOCKS.clear()
        with patch.object(app, "accommodation_location_options", return_value={"ok": True, "suggested": ["RiNo, Denver, CO"]}) as load:
            app.FairFaresHandler.api_mobile_location_options(handler, parsed)
            app.FairFaresHandler.api_mobile_location_options(handler, parsed)

        self.assertEqual(load.call_count, 1)
        self.assertEqual([response[2]["X-Cache"] for response in handler.responses], ["MISS", "HIT"])

    def test_mobile_housing_location_options_stay_local_when_google_fallback_is_disabled(self):
        self.insert_post("LOCATION-LIVE", "Live room", "Denver, CO", "Capitol Hill", 39.7392, -104.9903)
        self.insert_filter_post("LOCATION-NEED", mode="NEED_PLACE", city="Denver, CO", rent_min=900)
        with app.db() as con:
            con.execute("UPDATE accommodation_posts SET primary_neighborhood = 'LoDo' WHERE public_id = 'LOCATION-LIVE'")

        with patch.dict(os.environ, {"GOOGLE_PLACES_API_KEY": "test-key"}), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("disabled fallback must not call Google")
        ), patch.object(
            app, "refresh_accommodation_location_cache", side_effect=AssertionError("disabled fallback must not refresh Google")
        ):
            options = app.accommodation_location_options("Denver, CO")
        self.assertFalse(options["googlePlacesEnabled"])
        self.assertEqual(options["selectedLocation"], "Denver, CO")
        self.assertIn("Denver, CO", options["suggested"])

    def test_mobile_housing_typing_uses_static_options_without_google(self):
        with patch.dict(os.environ, {"GOOGLE_PLACES_API_KEY": "test-key"}), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("disabled fallback must not autocomplete with Google")
        ), patch.object(
            app, "refresh_accommodation_location_cache", side_effect=AssertionError("typing must not refresh locations")
        ):
            options = app.accommodation_location_options("Denver, CO", "RiNo")
        self.assertFalse(options["googlePlacesEnabled"])
        self.assertIn("Denver, CO", options["suggested"])

    def test_housing_never_reports_places_enabled_when_geocoding_is_configured(self):
        with patch.dict(
            os.environ,
            {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1", "GOOGLE_MAPS_API_KEY": "geocoding-key"},
        ), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("housing must not call Places")
        ):
            options = app.accommodation_location_options("Denver, CO", "RiNo")
        self.assertFalse(options["googlePlacesEnabled"])

    def test_mobile_housing_committed_search_skips_google_when_local_point_exists(self):
        with patch.dict(os.environ, {"GOOGLE_PLACES_API_KEY": "test-key"}), patch.object(
            app, "refresh_accommodation_location_cache", side_effect=AssertionError("local points must not refresh Google")
        ) as refresh:
            app.accommodation_location_options("Denver, CO", "RiNo", enrich=True)
        refresh.assert_not_called()

    def test_offline_catalogue_supplies_housing_neighborhood_and_coordinates(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-rino', 'US', 'CO', 'Colorado',
                        'Denver', 'RiNo', 'RiNo', 'PPLX', 'NEIGHBORHOOD',
                        39.769, -104.981, 0, 'rino denver co us')
                """
            )
        with patch.dict(os.environ, {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "0"}):
            options = app.accommodation_location_options("Denver, CO", "RiNo", backend_only=True)
            point = app.accommodation_location_point("RiNo, Denver, CO", allow_refresh=False)
        self.assertIn("RiNo, Denver, CO", options["suggested"])
        self.assertEqual(options["source"], "offline-catalogue")
        self.assertEqual(point["source"], "offline-catalogue")
        self.assertAlmostEqual(point["lat"], 39.769)

    def test_housing_catalogue_hit_never_calls_google_even_when_fallback_is_enabled(self):
        with app.db() as con:
            con.executemany(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', ?, 'US', 'CO', 'Colorado', 'Denver', ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ("test-denver-db-first", "Denver", "Denver", "PPLA2", "CITY", 39.7392, -104.9903, 715522, "denver co us"),
                    ("test-rino-db-first", "RiNo", "RiNo", "PPLX", "NEIGHBORHOOD", 39.769, -104.981, 0, "rino denver co us"),
                ),
            )
        enabled = {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1", "GOOGLE_PLACES_API_KEY": "test-key"}
        with patch.dict(os.environ, enabled), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google autocomplete must not run")
        ), patch.object(
            app, "refresh_accommodation_location_cache", side_effect=AssertionError("Google geocode must not run")
        ):
            typing = app.accommodation_location_options("Denver, CO", "RiNo")
            committed = app.accommodation_location_options("Denver, CO", "RiNo", enrich=True)
        self.assertEqual(typing["source"], "offline-catalogue")
        self.assertEqual(committed["source"], "offline-catalogue")
        self.assertAlmostEqual(committed["lat"], 39.769)

    def test_offline_reverse_city_precedes_google_fallback(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-denver-reverse', 'US', 'CO', 'Colorado',
                        'Denver', 'Denver', 'Denver', 'PPLA2', 'CITY',
                        39.7392, -104.9903, 715522, 'denver co us')
                """
            )
        with patch.dict(os.environ, {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1"}), patch.object(
            app, "google_reverse_location_label", side_effect=AssertionError("Google reverse geocode must not run")
        ):
            label, source = app.reverse_location_label(39.7393, -104.9902)
        self.assertEqual(label, "Denver, CO")
        self.assertEqual(source, "offline-catalogue")

    def test_housing_location_search_never_uses_carpool_places_after_local_miss(self):
        enabled = {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1", "GOOGLE_PLACES_API_KEY": "test-key"}
        with patch.dict(os.environ, enabled), patch.object(
            app, "location_catalog_suggestions", return_value=[]
        ), patch.object(
            app, "accommodation_location_point", return_value={"label": "Unknown", "lat": 0, "lng": 0, "source": "needs_geocode"}
        ), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("housing must not call carpool Places")
        ) as google_suggestions:
            options = app.accommodation_location_options("Denver, CO", "Unknown Place")
        google_suggestions.assert_not_called()
        self.assertNotIn("Unknown Place, Denver, CO", options["suggested"])

        with patch.dict(os.environ, enabled), patch.object(
            app, "offline_reverse_city_label", return_value=""
        ), patch.object(
            app, "google_reverse_location_label", return_value="Remote Place, CO"
        ) as google_reverse:
            label, source = app.reverse_location_label(39.0, -105.0)
        google_reverse.assert_called_once()
        self.assertEqual((label, source), ("Remote Place, CO", "google"))

    def test_carpool_exact_catalogue_result_precedes_google_geocode(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-dallas-exact', 'US', 'TX', 'Texas',
                        'Dallas', 'Dallas', 'Dallas', 'PPLA2', 'CITY',
                        32.7767, -96.7970, 1300000, 'dallas tx us')
                """
            )
        with patch.dict(os.environ, {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1"}), patch.object(
            app, "precise_accommodation_location_point", side_effect=AssertionError("Google geocode must not run")
        ):
            results = app.ride_place_suggestions("Denver, CO", "Dallas, TX", resolve_exact=True)
        self.assertEqual(results[0]["source"], "geocoded")
        self.assertAlmostEqual(results[0]["lat"], 32.7767)

    def test_denver_16th_street_aliases_resolve_locally_for_housing_and_carpool(self):
        enabled = {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1", "GOOGLE_PLACES_API_KEY": "test-key"}
        with patch.dict(os.environ, enabled), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google autocomplete must not run")
        ), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google suggestions must not run")
        ), patch.object(
            app, "google_accommodation_geocode", side_effect=AssertionError("Google geocode must not run")
        ):
            for query in ("16th", "16th Street", "16th St", "16th Street Mall", "16th St Mall"):
                with self.subTest(query=query):
                    housing = app.accommodation_location_options("Denver, CO", query)
                    rides = app.ride_place_suggestions("Denver, CO", query, limit=5)
                    self.assertEqual(housing["suggested"][0], "16th Street Mall, Denver, CO")
                    self.assertEqual(rides[0]["label"], "16th Street Mall, Denver, CO")
                    self.assertEqual(rides[0]["source"], "static-landmark")
                    self.assertAlmostEqual(rides[0]["lat"], 39.7477)
                    self.assertTrue(all("Florida" not in item["label"] and ", FL" not in item["label"] for item in rides))

    def test_denver_15th_and_17th_street_aliases_resolve_locally(self):
        enabled = {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "1", "GOOGLE_PLACES_API_KEY": "test-key"}
        expected = {
            "15th": "15th Street, Denver, CO",
            "15th St": "15th Street, Denver, CO",
            "15th Street": "15th Street, Denver, CO",
            "17th": "17th Street, Denver, CO",
            "17th St": "17th Street, Denver, CO",
            "17th Street": "17th Street, Denver, CO",
        }
        with patch.dict(os.environ, enabled), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google autocomplete must not run")
        ), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google suggestions must not run")
        ), patch.object(
            app, "google_accommodation_geocode", side_effect=AssertionError("Google geocode must not run")
        ):
            for query, label in expected.items():
                with self.subTest(query=query):
                    housing = app.accommodation_location_options("Denver, CO", query)
                    rides = app.ride_place_suggestions("Denver, CO", query, limit=5)
                    self.assertEqual(housing["suggested"][0], label)
                    self.assertEqual(rides[0]["label"], label)
                    self.assertEqual(rides[0]["source"], "static-landmark")

    def test_housing_search_scopes_ambiguous_neighborhood_to_selected_city(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-capitol-hill-denver', 'US', 'CO', 'Colorado',
                        'Denver', 'Capitol Hill', 'Capitol Hill', 'PPLX', 'NEIGHBORHOOD',
                        39.73435, -104.98162, 0, 'capitol hill denver co us')
                """
            )
        original_location_point = app.accommodation_location_point

        def ambiguous_location_point(value, *args, **kwargs):
            if value == "Capitol Hill":
                return {"label": "Capitol Hill, Washington, DC", "lat": 38.873, "lng": -77.00625, "source": "TEST"}
            return original_location_point(value, *args, **kwargs)

        with patch.object(app, "accommodation_location_point", side_effect=ambiguous_location_point):
            results = app.mobile_housing_posts(city="Denver, CO", area="Capitol Hill", radius=60, limit=2)
        self.assertEqual(results, [])

    def test_india_same_locality_name_does_not_cross_city_or_state(self):
        city = "Kamareddy, Telangana, IN"
        other = "Hyderabad, Telangana, IN"
        homonym = "Kamareddy, Karnataka, IN"
        with app.db() as con:
            rows = [app.locality.register(con, label, "Lake Colony", self.user_id)
                    for label in (city, other, homonym)]
            self.assertEqual(len({row["id"] for row in rows}), 3)
            app.locality.register(con, other, "Lake Extension", self.user_id)
            app.locality.register(con, homonym, "Lake Road", self.user_id)
            self.assertEqual(app.locality.options(con, city, "Lake", 10)[0], ["Lake Colony"])
            self.assertEqual(app.locality.options(con, "Kamareddy", "Lake", 10)[0], [])
            self.assertEqual(app.locality.options(con, homonym, "Varalaxmi", 10)[0], [])

    def test_vizag_suggestions_do_not_expand_nearby_results_recursively(self):
        city = "Visakhapatnam, Andhra Pradesh, IN"
        with app.db() as con:
            for name, aliases, pop in (("Visakhapatnam","Vizag,Vishakapatnam",1680000),
                                       ("Rasapudipalem","Visakhapatnam",1720000)):
                con.execute("""INSERT INTO location_catalog(source,external_id,country_code,admin1_name,
                    name,ascii_name,alternate_names,location_type,lat,lng,search_name,population)
                    VALUES ('test',?,'IN','Andhra Pradesh',?,?,?,'CITY',17.68,83.20,?,?)""",
                    (name,name,name,aliases,name.lower(),pop))
        with patch.object(app,"geoapify_routing_key",return_value="test"), patch.object(app,"google_api_get") as remote:
            for typo in ("vishakapatam","Visakhapatnma","Visakhaptnam"):
                result = app.accommodation_location_options(typo)
                self.assertEqual(result["cities"][0], city)
                self.assertFalse(result["lat"])
            self.assertEqual(app.accommodation_location_options("Vizag")["lat"],17.68)
            self.assertEqual(app.accommodation_location_options("విశాఖపట్నం")["lat"],17.68)
            remote.assert_not_called()
            for ident, area, lat in (("A","Madhurawada",17.80),("B","Nearby Colony",17.835),
                                     ("C","Further Colony",17.870)):
                self.insert_filter_post(ident, city=city)
                remote.return_value = {"results":[dict(country_code="in",city="Visakhapatnam",
                    state="Andhra Pradesh",result_type="suburb",suburb=area,lat=lat,lon=83.35)]}
                self.assertEqual(app.accommodation_location_options(city,area,enrich=True)["lat"],lat)
                with app.db() as con:
                    con.execute("""UPDATE accommodation_posts SET primary_neighborhood=?,country='IN',
                        locality_id=(SELECT id FROM housing_localities WHERE name=?),lat=?,lng=83.35
                        WHERE public_id=?""",(area,area,lat,ident))
            self.assertEqual(remote.call_count,3)
            app.invalidate_mobile_search_cache("housing-geoapify")
            for typo in ("Madhurawda","Madhuarwada","Madhurwada"):
                suggestion = app.accommodation_location_options(city,typo)
                self.assertEqual(suggestion["suggested"],["Madhurawada"])
                self.assertEqual(suggestion["lat"],0)
                self.assertFalse(app.accommodation_location_options("Vijayawada",typo)["suggested"])
            self.assertEqual(app.accommodation_location_options(city,"Madhurawada",enrich=True)["lat"],17.8)
            def results(area):
                return {r["id"]: r["localityMatch"] for r in app.mobile_housing_posts(city=city,area=area)}
            self.assertEqual(results("Madhurawada"), {"A":"exact","B":"nearby"})
            self.assertEqual(results("Further Colony"), {"C":"exact","B":"nearby"})
            self.assertEqual(results("Nearby Colony"), {"B":"exact","A":"nearby","C":"nearby"})
            self.assertEqual(remote.call_count,3)
        self.assertIsNone(app.locality.spelling_distance("sector11","sector12"))

    def test_provider_city_corrects_typing_without_lookup(self):
        city = "Examplepur, Andhra Pradesh, IN"
        with patch.object(app,"geoapify_routing_key",return_value="test"), patch.object(
                app,"google_api_get",side_effect=[
                    {"results":[dict(country_code="in",city="Examplepur",state="Andhra Pradesh",
                                     result_type="city",lat=17.8,lon=83.35)]},
                    {"features":[]}
                ]) as remote:
            app.invalidate_mobile_search_cache("housing-boundary")
            self.assertEqual(app.accommodation_location_options(city,enrich=True)["lat"],17.8)
            app.invalidate_mobile_search_cache("housing-boundary")
            self.assertEqual(app.accommodation_location_options("Exampelpur")["cities"],[city])
            self.assertEqual(remote.call_count,2)

    def test_india_catalog_city_names_and_boundaries(self):
        city = "Thane, Maharashtra, IN"
        with app.db() as con:
            for name, ascii_name, aliases, kind, lat, state, parent in [
                ("Thāne", "Thane", "Tanna", "CITY", 19.20, "Maharashtra", ""),
                ("Thane Railway Station", "", "", "TRANSIT", 19.18, "Maharashtra", ""),
                ("Mumbai", "Mumbai", "Bombay", "CITY", 19.07, "Maharashtra", ""),
                ("Bombay Central", "", "", "TRANSIT", 19.01, "Maharashtra", ""),
                ("Colony One", "", "", "NEIGHBORHOOD", 19.21, "Maharashtra", ""),
                ("Other State", "", "", "NEIGHBORHOOD", 19.21, "Gujarat", ""),
                ("Edge Colony", "", "", "NEIGHBORHOOD", 19.299, "Maharashtra", ""),
                ("Elsewhere", "", "", "NEIGHBORHOOD", 19.22, "Maharashtra", "Other City"),
                ("Beyond", "", "", "NEIGHBORHOOD", 19.31, "Maharashtra", ""),
                ("In Hole", "", "", "NEIGHBORHOOD", 19.25, "Maharashtra", ""),
            ]:
                con.execute("""INSERT INTO location_catalog(source,external_id,country_code,admin1_name,
                    city_name,name,ascii_name,alternate_names,location_type,lat,lng,search_name)
                    VALUES ('test',?,'IN',?,?,?,?,?,?,?,72.96,?)""",
                    (name,state,parent,name,ascii_name,aliases,kind,lat,name.lower()))
        self.assertEqual(app.housing_search_city("Bombay"), "Mumbai, Maharashtra, IN")
        self.assertEqual(app.housing_search_city("Tanna"), city)
        self.assertEqual(app.accommodation_location_options("Thane")["lat"], 19.20)
        outer = [[72.8,19.1],[73.1,19.1],[73.1,19.3],[72.8,19.3],[72.8,19.1]]
        hole = [[72.9,19.24],[73,19.24],[73,19.26],[72.9,19.26],[72.9,19.24]]
        feature = dict(properties=dict(name="Thane", state="Maharashtra", categories=["administrative.county_level"]),
                       geometry=dict(type="Polygon", coordinates=[outer,hole]))
        self.assertFalse(app.geography.city_shape([feature],city,19.2,72.96))
        feature["properties"]["categories"] = ["administrative.city_level"]
        with patch.object(app,"geoapify_routing_key",return_value="test"), patch.object(
                app,"google_api_get",return_value={"features":[feature]}) as provider:
            app.invalidate_mobile_search_cache("housing-boundary")
            app.accommodation_location_options(city,enrich=True)
            app.invalidate_mobile_search_cache("housing-boundary")
            self.assertEqual(app.accommodation_location_options(city)["suggested"], ["Colony One"])
            self.assertEqual(app.accommodation_location_options(city,"Colony One",enrich=True)["lat"],19.21)
            self.assertEqual(app.accommodation_location_options("Mumbai, Maharashtra, IN","Colony One")["lat"],0)
            self.assertEqual(provider.call_count,1)
        with app.db() as con:
            con.execute("UPDATE housing_area_parents SET expires_at=0")
            self.assertFalse(app.locality.options(con,city,"Colony One",8)[1])
            con.execute("UPDATE location_catalog SET alternate_names='Other Alias' WHERE name='Mumbai'")
            self.assertFalse(app.locality.exact_city(con,"Bombay"))
            self.assertTrue(app.locality.exact_city(con,"Other Alias"))

    def test_india_city_hint_requires_verification_then_reuses_boundary(self):
        with app.db() as con:
            con.execute("""INSERT INTO location_catalog(source,external_id,country_code,admin1_name,
                name,location_type,lat,lng,search_name,population) VALUES
                ('test','hint','IN','Maharashtra','Navi Mumbai','NEIGHBORHOOD',19.03,73.01,'navi mumbai',2600000)""")
        provider = unittest.mock.Mock(side_effect=[
            {"results": [
                dict(country_code="in",city="Mumbai",state="Maharashtra",result_type="city",lat=19.07,lon=72.88),
                dict(country_code="in",city="Navi Mumbai",state="Maharashtra",result_type="city",lat=19.04,lon=73.02)
            ]}, {"features":[]}
        ])
        with patch.object(app,"geoapify_routing_key",return_value="test"), patch.object(app,"google_api_get", provider):
            app.invalidate_mobile_search_cache("housing-boundary")
            self.assertEqual(app.accommodation_location_options("Navi Mumbai")["lat"],0)
            provider.assert_not_called()
            for label in ("Navi Mumbai","Navi Mumbai, Maharashtra, IN"):
                app.invalidate_mobile_search_cache("housing-boundary")
                result = app.accommodation_location_options(label,enrich=True)
                self.assertEqual((result["lat"],result["lng"]),(19.04,73.02))
            self.assertEqual(provider.call_count,2)

    def test_india_dynamic_city_lookup(self):
        candidate = dict(country="IN", name="Samplepur", state="Gujarat")
        with patch.object(app, "location_catalog_suggestions",return_value=[candidate]):
            self.assertEqual(app.housing_search_city("Samplepur"), "Samplepur, Gujarat, IN")
        with patch.object(app, "location_catalog_suggestions",return_value=[candidate,dict(candidate,state="Punjab")]):
            self.assertEqual(app.housing_search_city("Samplepur"), "Samplepur")
        city = "Samplepur, Gujarat, IN"
        api = unittest.mock.Mock(side_effect=[
            {"results":[dict(country_code="in",city="Samplepur",state="Gujarat",result_type="city",lat=22,lon=72)]},
            {"features":[]},
        ])
        result = app.geography.fetch(city, {}, "test", api)
        self.assertEqual(result, {"lat":22,"lng":72,"shape":[]})
        self.assertIn("boundaries/part-of",api.call_args.args[0])
        api = unittest.mock.Mock(side_effect=TimeoutError())
        self.assertEqual(app.geography.fetch(city, {}, "test", api), {})

    def test_india_dynamic_metro_and_cross_city_radius(self):
        city = "Fixture City, Telangana, IN"
        for ident, town, y, verified in (
            ("HOME", "Fixture City", 17.401, True), ("NEAR", "West City", 17.405, True),
            ("METRO", "South City", 17.52, True), ("OUT", "Remote City", 17.8, True),
            ("UNVERIFIED", "Other City", 17.401, False), ("HOLE", "Park City", 17.55, True),
        ):
            address = town + ", Telangana, IN"
            self.insert_filter_post(ident, city=address)
            with app.db() as con:
                loc = app.locality.register(con, address, "Lake Colony", self.user_id)
                if verified:
                    con.execute("UPDATE housing_localities SET geo_lat=?,geo_lng=78.4,status='VERIFIED' WHERE id=?", (y,loc["id"]))
                con.execute("""UPDATE accommodation_posts SET primary_neighborhood='Lake Colony',
                           country='IN',locality_id=?,lat=?,lng=78.4 WHERE public_id=?""",(loc["id"],y,ident))
        point = {"label":city,"lat":17.4,"lng":78.4}
        outer = [[78.2,17.2],[78.6,17.2],[78.6,17.6],[78.2,17.6],[78.2,17.2]]
        hole = [[78.3,17.54],[78.5,17.54],[78.5,17.56],[78.3,17.56],[78.3,17.54]]
        def feature(name):
            return {"properties":{"name":name},"geometry":{"type":"MultiPolygon","coordinates":[[outer,hole]]}}
        def search(**kw):
            return {r["id"]: r.get("localityMatch") for r in app.mobile_housing_posts(city=city, **kw)}
        with patch.object(app,"accommodation_location_point",return_value=point), patch.object(
            app,"geoapify_routing_key",return_value="test"), patch.object(app,"google_api_get") as lookup:
            app.invalidate_mobile_search_cache("housing-boundary")
            self.assertEqual(search(area="Lake Colony"), {"HOME":"exact","NEAR":"nearby"})
            self.assertEqual(set(search(radius=1/1.609344)), {"HOME","NEAR"})
            self.assertEqual(set(search()), {"HOME","NEAR"})
            self.assertFalse(app.geography.metro_shape([feature("Fixture District")],17.4,78.4))
            lookup.assert_not_called()
            lookup.return_value = {"features":[feature("Fixture Metropolitan Region")]}
            self.assertTrue(app.accommodation_location_options(city,enrich=True)["hasMetroBoundary"])
            self.assertEqual(set(search()), {"HOME","NEAR","METRO"})
            self.assertEqual(set(search(radius=1/1.609344)), {"HOME","NEAR"})
            self.assertEqual(set(search(area="Lake Colony")), {"HOME","NEAR"})
            self.assertTrue(app.accommodation_location_options(city,enrich=True)["hasMetroBoundary"])
            self.assertEqual(lookup.call_count,1)

    def test_india_hyderabad_aliases_and_prefixes(self):
        city = "Hyderabad, Telangana, IN"
        with app.db() as con:
            for name in ("A Nagar", "B Nagar", "C Nagar", "D Nagar", "E Nagar", "F Nagar",
                         "Nagaram", "Madhapur", "HITEC City"):
                app.locality.register(con, city, name, self.user_id)
            self.assertEqual(app.locality.register(con, city, "Langer House", self.user_id)["name"], "Langar Houz")
            self.assertIsNone(app.locality.register(con, city, "House 35", self.user_id))
            self.assertTrue(app.locality.public_name("కూకట్‌పల్లి"))
        for query in ("Hyderabad", "Hyderbad", "హైదరాబాద్", "Hyderabad, TS, IN"):
            self.assertEqual(app.accommodation_location_options(query, "Naga")["suggested"][0], "Nagaram")
            self.assertEqual(app.accommodation_location_options(query, "మాదాపూర్")["suggested"][0], "Madhapur")
            self.assertEqual(app.accommodation_location_options(query, "Hitech City")["suggested"][0], "HITEC City")
        self.assertEqual(app.accommodation_location_options(city, "గచ్చిబౌలి")["suggested"], [])
        self.assertEqual(app.accommodation_location_options("Kamareddy", "Madhapur")["suggested"], [])

    def test_india_committed_locality_lookup_and_reuse(self):
        city = "Hyderabad, Telangana, IN"
        area = "Test Colony"
        item = dict(country_code="in", city="Hyderabad", state="Telangana",
                    result_type="suburb", suburb=area, lat=17.39, lon=78.41)
        app.invalidate_mobile_search_cache("housing-geoapify")
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(app, "google_api_get") as lookup:
            lookup.return_value = {"results": [item]}
            app.accommodation_location_options(city, area)
            app.accommodation_location_options(city, area, enrich=True, backend_only=True)
            lookup.assert_not_called()
            result = app.accommodation_location_options(city, area, enrich=True)
            self.assertEqual((result["lat"], result["lng"]), (17.39, 78.41))
            self.assertEqual(result["source"], "geoapify")
            app.invalidate_mobile_search_cache("housing-geoapify")
            again = app.accommodation_location_options("Hyderabad, TS, IN", area, enrich=True)
            self.assertEqual(again["lat"], 17.39)
            self.assertEqual(lookup.call_count, 1)
            self.assertNotIn(area, app.accommodation_location_options("Kamareddy", area)["suggested"])
            lookup.side_effect = TimeoutError()
            missing = app.accommodation_location_options(city, "Unmapped Colony", enrich=True)
            self.assertEqual((missing["lat"], missing["lng"]), (0, 0))
            self.assertEqual(missing["selectedLocation"], "Unmapped Colony")
            self.assertEqual(lookup.call_count, 2)
            with app.db() as con:
                self.assertIsNone(con.execute("SELECT id FROM housing_localities WHERE name='Unmapped Colony'").fetchone())

    def test_delhi_durable_geo_reuse_without_cooldown(self):
        city, area = "Delhi, Delhi, IN", "Fixture Colony"
        station = "Fixture Metro Station"
        base = dict(country_code="in", city="Delhi", state="Delhi", lat=28.65, lon=77.23)
        with app.db() as con:
            for table in ("housing_localities", "housing_city_geography", "geo_location_cache"):
                self.assertEqual(con.execute("SELECT count(*) FROM " + table).fetchone()[0], 0)
        def cold():
            for scope in ("housing-geoapify", "housing-boundary", "ride-geoapify-autocomplete"):
                app.invalidate_mobile_search_cache(scope)
            with app.db() as con:
                con.execute("DELETE FROM housing_geo_requests")
        cold()
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "google_api_get") as remote:
            remote.return_value = {"results": [dict(base, result_type="suburb", suburb=area)]}
            first = app.accommodation_location_options(city, area, enrich=True)
            self.assertEqual(remote.call_count, 1)
            with app.db() as con:
                row = con.execute("SELECT name,city_key,state_key,status,geo_lat,geo_lng FROM housing_localities").fetchone()
                self.assertEqual(tuple(row), (area, app.locality.key(city), app.locality.region(city),
                                              "VERIFIED", 28.65, 77.23))
            cold()
            remote.reset_mock()
            again = app.accommodation_location_options(city, area, enrich=True)
            self.assertEqual((again["lat"], again["lng"]), (28.65, 77.23))
            self.assertEqual(first["lat"], again["lat"])
            remote.assert_not_called()

            remote.side_effect = [{"results": [dict(base, result_type="city")]}, {"features": []}]
            first = app.housing_city_geography(city, {}, enrich=True)
            self.assertEqual(remote.call_count, 2)
            cold()
            remote.reset_mock()
            self.assertEqual(app.housing_city_geography(city, {}, enrich=True), first)
            self.assertEqual(first["lat"], 28.65)
            remote.assert_not_called()

            remote.side_effect = None
            remote.return_value = {"results": [dict(base, result_type="station", formatted=station + ", Delhi, India")]}
            first = app.ride_place_suggestions(city, station)
            self.assertEqual(remote.call_count, 1)
            cold()
            remote.reset_mock()
            again = app.ride_place_suggestions(city, station)
            remote.assert_not_called()
            self.assertEqual(again[0]["source"], "geoapify-cache")
            self.assertEqual(again[0]["label"], first[0]["label"])

    def test_geo_reuse_between_housing_and_carpool(self):
        city = "Delhi, Delhi, IN"
        other = "Hyderabad, Telangana, IN"
        def result(name, kind="suburb"):
            return {"results": [dict(country_code="in", city="Delhi", state="Delhi",
                result_type=kind, name=name, formatted=f"{name}, Delhi, Delhi, India",
                lat=28.65, lon=77.23)]}
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "google_api_get") as remote:
            remote.return_value = result("Example Nagar")
            app.ride_place_suggestions(city, "Example Nagar")
            self.assertEqual(remote.call_count, 1)
            app.invalidate_mobile_search_cache("ride-geoapify-autocomplete")
            with patch.object(app, "geoapify_routing_key", return_value=""):
                hit = app.accommodation_location_options(city, "Example Nagar", enrich=True)
            self.assertEqual(hit["lat"], 28.65)
            self.assertEqual(remote.call_count, 1)
            remote.return_value = result("Sample Enclave")
            app.accommodation_location_options(city, "Sample Enclave", enrich=True)
            self.assertEqual(remote.call_count, 2)
            app.invalidate_mobile_search_cache("housing-geoapify")
            self.assertEqual(app.ride_place_suggestions(city, "Sample Enclave")[0]["lat"], 28.65)
            self.assertEqual(remote.call_count, 2)
            remote.return_value = result("Example Nagar")
            self.assertEqual(app.ride_place_suggestions(other, "Example Nagar")[0]["lat"], 28.65)
            self.assertEqual(remote.call_count, 3)
            self.assertFalse(app.cached_geo_location_point("Example Nagar", city=other))
            self.assertTrue(app.ride_place_suggestions(other, "Example Nagar, Delhi, Delhi, India"))
            self.assertEqual(remote.call_count, 3)
            remote.return_value = result("Sample Terminal", "station")
            app.ride_place_suggestions(city, "Sample Terminal")
            with app.db() as con:
                con.execute("UPDATE geo_location_cache SET cached_at=datetime('now','-100 days')")
            remote.reset_mock()
            for _ in range(2):
                app.invalidate_mobile_search_cache("ride-geoapify-autocomplete")
                self.assertTrue(app.ride_place_suggestions(city, "Sample Terminal"))
            self.assertEqual(remote.call_count, 1)
            self.assertFalse(app.accommodation_location_options(city, "Sample Terminal", enrich=True)["lat"])

    def test_location_budget_includes_ride_and_housing(self):
        city = "Delhi, Delhi, IN"
        with patch.dict(os.environ, LOCATION_GEOAPIFY_REQUESTS_24H="2"), patch.object(
                app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "google_api_get", return_value={"results": []}) as remote:
            app.geoapify_place_autocomplete(city, "Example Terminal")
            app.housing_area_lookup(city, "Example Enclave")
            app.geoapify_place_autocomplete(city, "Other Terminal")
            app.housing_area_lookup(city, "Another Colony")
            self.assertEqual(remote.call_count, 2)

    def test_boundary_sublimit_and_center_reuse(self):
        city = "Fixturepur, Maharashtra, IN"
        with patch.dict(os.environ, HOUSING_GEOAPIFY_BOUNDARIES_24H="1"), patch.object(
                app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "google_api_get", return_value={"features":[]}) as remote:
            with app.db() as con:
                app.geography.save(con,city,dict(lat=18.55,lng=73.8,shape=[]))
                con.execute("UPDATE housing_city_geography SET expires_at=0")
            app.invalidate_mobile_search_cache("housing-boundary")
            self.assertEqual(app.housing_city_geography(city,{},enrich=True)["lat"],18.55)
            self.assertEqual(remote.call_count,1)
            self.assertIn("boundaries/part-of",remote.call_args.args[0])
            app.invalidate_mobile_search_cache("housing-boundary")
            other = "Other City, Maharashtra, IN"
            point = dict(label=other,lat=18.7,lng=73.9)
            self.assertEqual(app.housing_city_geography(other,point,enrich=True)["lat"],18.7)
            self.assertEqual(remote.call_count,1)
            app.housing_area_lookup(other,"Example Colony")
            self.assertEqual(remote.call_count,2)
            with app.db() as con:
                con.execute("UPDATE housing_geo_requests SET requested_at=requested_at-86401,retry_at=0")
                con.execute("UPDATE housing_city_geography SET expires_at=0")
            app.invalidate_mobile_search_cache("housing-boundary")
            app.housing_city_geography(other,{},enrich=True)
            self.assertEqual(remote.call_count,3)

    def test_housing_geo_shared_budget(self):
        city = "Delhi, Delhi, IN"
        with patch.dict(os.environ, HOUSING_GEOAPIFY_REQUESTS_24H="2"), patch.object(
                app, "geoapify_routing_key", return_value="test"), patch.object(
                app, "google_api_get", return_value={"results": []}) as remote:
            with ThreadPoolExecutor(max_workers=6) as pool:
                list(pool.map(lambda _: app.housing_area_lookup(city, "Test Colony"), range(12)))
            app.housing_area_lookup(city, "test colony")
            self.assertEqual(remote.call_count, 1)
            remote.return_value = {"results": [dict(result_type="city", country_code="in",
                city="Delhi", state="Delhi", lat=28.65, lon=77.23)]}
            app.geography.fetch(city, {}, "test", app.location_geo_client(city))
            app.housing_area_lookup(city, "Other Colony")
            self.assertEqual(remote.call_count, 2)
            with app.db() as con:
                con.execute("UPDATE housing_geo_requests SET requested_at=requested_at-86401,retry_at=0")
            app.housing_area_lookup(city, "Other Colony")
            self.assertEqual(remote.call_count, 3)
            os.environ["HOUSING_GEOAPIFY_REQUESTS_24H"] = "0"
            app.housing_area_lookup(city, "Third Colony")
            self.assertEqual(remote.call_count, 3)

    def test_india_locality_provider_filters(self):
        match = {"country_code": "in", "city": "Kamareddy", "state": "Telangana",
                 "result_type": "suburb", "name": "Lotus Colony", "lat": 18.32, "lon": 78.34}
        city = "Kamareddy, Telangana, IN"
        with patch.object(app, "geoapify_routing_key", return_value="test"), patch.object(app, "google_api_get") as lookup:
            self.assertEqual(app.housing_area_lookup(city, "Flat 4"), {})
            lookup.assert_not_called()
            lookup.return_value = {"results": [dict(match, city="Hyderabad"), dict(match, result_type="building")]}
            self.assertEqual(app.housing_area_lookup(city, "Lotus Colony"), {})
            with app.db() as con:
                con.execute("UPDATE housing_geo_requests SET retry_at=0")
            lookup.return_value = {"results": [match]}
            self.assertEqual(app.housing_area_lookup(city, "Lotus Colony")["lat"], 18.32)

    def test_india_neighborhood_catalogue_is_scoped(self):
        with app.db() as con:
            for ident, parent, name, latitude in (
                ("one", "Kamareddy", "Green Colony", 18.33),
                ("two", "Hyderabad", "Green Park", 18.32),
                ("three", "", "Green Hills", 18.321),
                ("four", "Kamareddy", "Green Town", 18.322),
            ):
                con.execute("""INSERT INTO location_catalog
                    (source, external_id, country_code, city_name, name, alternate_names, admin1_name,
                     location_type, lat, lng, search_name)
                    VALUES ('GEONAMES', ?, 'IN', ?, ?, 'గ్రీన్ కాలనీ', ?, 'NEIGHBORHOOD', ?, 78.34, ?)""",
                    (ident, parent, name, "Karnataka" if ident == "four" else "Telangana", latitude, name.lower()))
        with patch.object(app, "accommodation_location_point", return_value={"lat":18.32,"lng":78.34}):
            for text in ("Green", "Green Colny", "గ్రీన్ కాలనీ"):
                options = app.accommodation_location_options("Kamareddy", text)
                self.assertEqual(options["suggested"], ["Green Colony"])
                self.assertEqual(options["lat"], 18.33 if text == "గ్రీన్ కాలనీ" else 0)

    def test_india_housing_localities(self):
        city = "Kamareddy, Telangana, India"
        for ident, name, location, lat in (
            ("FF-SRI", "Sriramnagar", city, 18.321),
            ("FF-NEAR", "Varalakshmi Gardens", city, 18.34),
            ("FF-FAR", "Other Colony", city, 18.42),
            ("FF-WRONG", "Sri Ram Nagar", "Hyderabad, Telangana, India", 18.32),
        ):
            self.insert_filter_post(ident, city=location)
            with app.db() as con:
                con.execute("UPDATE accommodation_posts SET primary_neighborhood=?, lat=?, lng=78.34 WHERE public_id=?", (name, lat, ident))
        with patch.object(app, "accommodation_location_point", return_value={"lat":18.32,"lng":78.34}), patch.object(app, "location_catalog_suggestions", return_value=[]):
            options = app.accommodation_location_options("కామారెడ్డి", "వరలక్ష్మి")
            self.assertEqual(options["suggested"], ["Varalaxmi Gardens"])
            self.assertEqual(options["lat"], 0)
            self.assertIn("Other Colony", app.accommodation_location_options("Kamaredy")["suggested"])
            def results(**kwargs):
                return [(item["id"], item.get("localityMatch")) for item in app.mobile_housing_posts(city="Kamaredy", area="శ్రీరామ్ నగర్", **kwargs)]
            self.assertEqual(results(), [("FF-SRI","exact")])
            self.assertEqual(results(center_lat=18.32, center_lng=78.34), [("FF-SRI","exact"),("FF-NEAR","nearby")])
            self.assertEqual(results(center_lat=18.32, center_lng=78.34, radius=1/1.609344), [("FF-SRI","exact")])
            self.assertEqual(results(radius=1), [])
            self.assertEqual({p["id"] for p in app.mobile_housing_posts(city="కామారెడ్డి")}, {"FF-SRI","FF-NEAR","FF-FAR"})

    def test_india_housing_search_uses_explicit_country_without_google(self):
        with patch.dict(os.environ, {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "0"}), patch.object(
            app, "google_accommodation_geocode", side_effect=AssertionError("Google must not be called")
        ):
            results = app.mobile_housing_posts(
                city="Hyderabad, Telangana, India",
                area="airport",
                radius=60,
                center_lat=17.23132,
                center_lng=78.42986,
                limit=2,
            )
        self.assertEqual(results, [])

    def test_offline_catalogue_supplies_city_autocomplete(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-bengaluru', 'IN', '19', 'Karnataka',
                        'Bengaluru', 'Bengaluru', 'PPLA', 'CITY',
                        12.9716, 77.5946, 8443675, 'bengaluru karnataka in')
                """
            )
        suggestions = app.accommodation_city_suggestions("Beng", include_google=False)
        self.assertIn("Bengaluru, Karnataka, IN", suggestions)

    def test_carpool_city_autocomplete_uses_offline_catalogue(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, feature_code, location_type,
                     lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-dallas', 'US', 'TX', 'Texas',
                        'Dallas', 'Dallas', 'Dallas', 'PPLA2', 'CITY',
                        32.7767, -96.7970, 1300000, 'dallas tx us')
                """
            )
        with patch.dict(os.environ, {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "0"}), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google must not be called")
        ):
            suggestions = app.ride_place_suggestions("Denver, CO", "Dallas", limit=5)
        self.assertEqual(suggestions[0]["label"], "Dallas, TX")
        self.assertEqual(suggestions[0]["source"], "offline-catalogue")
        self.assertAlmostEqual(suggestions[0]["lat"], 32.7767)

    def test_carpool_airport_name_and_code_use_offline_catalogue(self):
        with app.db() as con:
            con.execute(
                """
                INSERT INTO location_catalog
                    (source, external_id, country_code, admin1_code, admin1_name,
                     city_name, name, ascii_name, alternate_names, feature_code,
                     location_type, lat, lng, population, search_name)
                VALUES ('GEONAMES', 'test-dfw', 'US', 'TX', 'Texas', 'Dallas',
                        'Dallas/Fort Worth International Airport',
                        'Dallas/Fort Worth International Airport', 'DFW,KDFW',
                        'AIRP', 'AIRPORT', 32.8998, -97.0403, 0,
                        'dallas fort worth international airport tx us')
                """
            )
            airport_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute(
                "INSERT INTO location_catalog_aliases (location_id, alias_search, alias_label) VALUES (?, 'dfw', 'DFW')",
                (airport_id,),
            )
        with patch.dict(os.environ, {"FAIRFARES_ENABLE_GOOGLE_LOCATION_FALLBACK": "0"}), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Google must not be called")
        ):
            code_results = app.ride_place_suggestions("Dallas, TX", "DFW", limit=5)
            name_results = app.ride_place_suggestions("Dallas, TX", "Dallas airport", limit=5)
        self.assertEqual(code_results[0]["label"], "Dallas/Fort Worth International Airport, Dallas, TX")
        self.assertEqual(name_results[0]["source"], "offline-catalogue")


if __name__ == "__main__":
    unittest.main()
