import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

import app


class QuietHandler(app.FairFaresHandler):
    suppress_operational_alerts = True

    def log_message(self, _format, *_args):
        return


POINTS = {
    "Pueblo, CO": {"label": "Pueblo, CO", "lat": 38.2544, "lng": -104.6091},
    "Denver, CO": {"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903},
    "300 East 17th Ave, Denver, CO": {"label": "300 East 17th Ave, Denver, CO", "lat": 39.7430, "lng": -104.9847},
    "Littleton, CO": {"label": "Littleton, CO", "lat": 39.6133, "lng": -105.0166},
    "Englewood, CO": {"label": "Englewood, CO", "lat": 39.6478, "lng": -104.9878},
    "Aurora, CO": {"label": "Aurora, CO", "lat": 39.7294, "lng": -104.8319},
    "Colorado Springs, CO": {"label": "Colorado Springs, CO", "lat": 38.8339, "lng": -104.8214},
    "Boulder, CO": {"label": "Boulder, CO", "lat": 40.0150, "lng": -105.2705},
    "Fort Collins, CO": {"label": "Fort Collins, CO", "lat": 40.5853, "lng": -105.0844},
    "Cincinnati, OH": {"label": "Cincinnati, OH", "lat": 39.1031, "lng": -84.5120},
    "Miamisburg, OH": {"label": "Miamisburg, OH", "lat": 39.6428, "lng": -84.2866},
    "Miami, Florida": {"label": "Miami, Florida", "lat": 25.7617, "lng": -80.1918},
    "Hyderabad, Telangana, India": {"label": "Hyderabad, Telangana, India", "lat": 17.3850, "lng": 78.4867},
    "Guntur, Andhra Pradesh, India": {"label": "Guntur, Andhra Pradesh, India", "lat": 16.3067, "lng": 80.4365},
    "Nellore, Andhra Pradesh, India": {"label": "Nellore, Andhra Pradesh, India", "lat": 14.4426, "lng": 79.9865},
    "Chennai, Tamil Nadu, India": {"label": "Chennai, Tamil Nadu, India", "lat": 13.0827, "lng": 80.2707},
}


def fake_ride_point(query: str, city: str = "", **_kwargs):
    key = (query or city or "Denver, CO").strip()
    return POINTS.get(key, POINTS.get(city, POINTS["Denver, CO"]))


class RideCarpoolMatchingTest(unittest.TestCase):
    @patch.object(app, "geoapify_route_geometry", return_value=[{"latitude": 1, "longitude": 2}, {"latitude": 3, "longitude": 4}])
    def test_ride_route_geometry_cache_is_scoped_to_ride(self, provider):
        with app._RIDE_ROUTE_GEOMETRY_CACHE_LOCK:
            app._RIDE_ROUTE_GEOMETRY_CACHE.clear()
            app._RIDE_ROUTE_GEOMETRY_KEY_LOCKS.clear()
        points = [{"lat": 39.7, "lng": -104.9}, {"lat": 39.8, "lng": -105.0}]
        self.assertIsNotNone(app.cached_ride_route_geometry("ride-a", "PICKUP", points))
        self.assertIsNotNone(app.cached_ride_route_geometry("ride-a", "PICKUP", points))
        self.assertIsNotNone(app.cached_ride_route_geometry("ride-b", "PICKUP", points))

    def test_concurrent_map_geometry_requests_single_flight_provider_call(self):
        points = [{"lat": 39.7, "lng": -104.9}, {"lat": 39.8, "lng": -105.0}]
        calls = []

        def provider(_points):
            calls.append(1)
            app.time.sleep(0.03)
            return [{"latitude": 39.7, "longitude": -104.9}, {"latitude": 39.8, "longitude": -105.0}]

        with app._RIDE_ROUTE_GEOMETRY_CACHE_LOCK:
            app._RIDE_ROUTE_GEOMETRY_CACHE.clear()
            app._RIDE_ROUTE_GEOMETRY_KEY_LOCKS.clear()
        with patch.object(app, "geoapify_route_geometry", side_effect=provider):
            with ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(
                    lambda _index: app.cached_ride_route_geometry("single-flight", "PICKUP", points),
                    range(8),
                ))
        self.assertEqual(len(calls), 1)
        self.assertTrue(all(result == results[0] for result in results))

    def test_map_geometry_warm_cache_is_faster_than_provider_miss(self):
        points = [{"lat": 39.7, "lng": -104.9}, {"lat": 39.8, "lng": -105.0}]
        provider_calls = []

        def provider(_points):
            provider_calls.append(1)
            app.time.sleep(0.02)
            return [{"latitude": 39.7, "longitude": -104.9}, {"latitude": 39.8, "longitude": -105.0}]

        with app._RIDE_ROUTE_GEOMETRY_CACHE_LOCK:
            app._RIDE_ROUTE_GEOMETRY_CACHE.clear()
            app._RIDE_ROUTE_GEOMETRY_KEY_LOCKS.clear()
        with patch.object(app, "geoapify_route_geometry", side_effect=provider):
            cold_started = app.time.perf_counter()
            self.assertIsNotNone(app.cached_ride_route_geometry("latency", "PICKUP", points))
            cold_elapsed = app.time.perf_counter() - cold_started
            warm_started = app.time.perf_counter()
            self.assertIsNotNone(app.cached_ride_route_geometry("latency", "PICKUP", points))
            warm_elapsed = app.time.perf_counter() - warm_started
        self.assertEqual(len(provider_calls), 1)
        self.assertLess(warm_elapsed, cold_elapsed)

    @patch.object(app, "geoapify_route_geometry", return_value=[{"latitude": 39.7, "longitude": -104.9}, {"latitude": 39.8, "longitude": -105.0}])
    def test_active_ride_route_allows_only_matched_participants_and_hides_other_targets(self, route):
        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('route-rider',?),('route-driver',?),('route-outsider',?)", (self.rider_id, self.driver_id, self.insert_user(con, "Outsider", "route-outsider@example.com")))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO", vehicle_make_model="Toyota")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Aurora, CO")
            con.execute("INSERT INTO ride_dispatch_notifications (request_ride_post_id,driver_ride_post_id,driver_user_id,status,journey_phase) VALUES (?,?,?,'EN_ROUTE','PICKUP')", (request["id"], offer["id"], self.driver_id))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        try:
            payload = {"rideId": request["public_id"], "phase": "PICKUP", "targetStop": {"latitude": 39.6133, "longitude": -105.0166}, "driverLatitude": 39.7, "driverLongitude": -104.9}
            self.assertEqual(self.request_json(server, "POST", "/api/mobile/ride-route", "route-rider", payload)[0], 200)
            self.assertEqual(self.request_json(server, "POST", "/api/mobile/ride-route", "route-outsider", payload)[0], 403)
            private_payload = {**payload, "targetStop": {"latitude": 39.7294, "longitude": -104.8319}}
            self.assertEqual(self.request_json(server, "POST", "/api/mobile/ride-route", "route-rider", private_payload)[0], 403)
            route.assert_called_once()
        finally:
            server.shutdown(); server.server_close(); thread.join(timeout=3)

    @patch.object(app, "road_route_totals", side_effect=[(2, 5, "ROAD"), (20, 35, "ROAD")])
    def test_live_eta_follows_next_stop(self, route):
        with patch.object(app, "_RIDE_LIVE_ROUTE_CACHE", {}):
            for _ in range(2):
                self.assertEqual(app.live_ride_route_summary(7, 39, -105, 39.1, -105)["etaMinutes"], 5)
            self.assertEqual(app.live_ride_route_summary(7, 39, -105, 39.3, -105)["etaMinutes"], 35)
            self.assertEqual(route.call_count, 2)

    @patch.object(app, "_RIDE_LIVE_ROUTE_CACHE", {})
    @patch.object(app, "road_route_totals", return_value=(6, 17, "ROUTED"))
    def test_waiting_rider_gets_progress_without_other_stops_or_gps(self, route):
        with app.db() as con:
            other = self.insert_user(con, "Other", "other@example.com")
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('waiting',?)", (self.rider_id,))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO")
            first = self.insert_ride(con, other, "CARPOOL_REQUEST", "Littleton, CO", "Aurora, CO")
            mine = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Englewood, CO", "Boulder, CO")
            for order, request in enumerate((first, mine), 1):
                con.execute("""INSERT INTO ride_dispatch_notifications
                    (request_ride_post_id, driver_ride_post_id, driver_user_id, status, stop_order, dropoff_order,
                     driver_lat, driver_lng, driver_location_updated_at)
                    VALUES (?,?,?,?,?,?,39.7,-104.9,CURRENT_TIMESTAMP)""",
                    (request["id"], offer["id"], self.driver_id, "EN_ROUTE" if order == 1 else "ACCEPTED", order, order))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = "/api/mobile/rides/driver-location?rideId=" + mine["public_id"]
            status, result = self.request_json(server, "GET", url, "waiting")
            self.assertEqual(status, 200)
            self.assertEqual(result["stopsBefore"], 1)
            self.assertFalse(result["available"])
            self.assertNotIn("location", result)
            self.assertEqual(result["trip"], {"etaMinutes":17, "source":"ROUTED"})
            self.assertEqual(len(route.call_args.args[0]), 3)
            rows = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", "waiting")[1]["rides"]
            self.assertEqual(next(r for r in rows if r["id"] == mine["public_id"])["stopsBefore"], 1)
            with app.db() as con:
                con.execute("UPDATE ride_dispatch_notifications SET driver_location_updated_at=datetime('now','-5 minutes')")
            self.assertIsNone(self.request_json(server, "GET", url, "waiting")[1]["trip"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

    def setUp(self):
        app.invalidate_mobile_search_cache("rides")
        self.temp_dir = tempfile.TemporaryDirectory()
        self.old_db_path = os.environ.get("FAIRFARES_DB_PATH")
        self.old_seed = os.environ.get("FAIRFARES_SEED_DEFAULTS")
        self.old_google_routing_fallback = os.environ.get("FAIRFARES_ALLOW_GOOGLE_ROUTING_FALLBACK")
        os.environ["FAIRFARES_DB_PATH"] = str(Path(self.temp_dir.name) / "fairfares.sqlite3")
        os.environ["FAIRFARES_SEED_DEFAULTS"] = "0"
        # Legacy expectations remain testable without making production's
        # paid-provider fallback the default.
        os.environ["FAIRFARES_ALLOW_GOOGLE_ROUTING_FALLBACK"] = "1"
        app.refresh_storage_paths()
        app.init_db()
        with app.db() as con:
            self.driver_id = self.insert_user(con, "Driver One", "driver-one@example.com")
            self.rider_id = self.insert_user(con, "Rider One", "rider-one@example.com")

    def tearDown(self):
        if self.old_db_path is None:
            os.environ.pop("FAIRFARES_DB_PATH", None)
        else:
            os.environ["FAIRFARES_DB_PATH"] = self.old_db_path
        if self.old_seed is None:
            os.environ.pop("FAIRFARES_SEED_DEFAULTS", None)
        else:
            os.environ["FAIRFARES_SEED_DEFAULTS"] = self.old_seed
        if self.old_google_routing_fallback is None:
            os.environ.pop("FAIRFARES_ALLOW_GOOGLE_ROUTING_FALLBACK", None)
        else:
            os.environ["FAIRFARES_ALLOW_GOOGLE_ROUTING_FALLBACK"] = self.old_google_routing_fallback
        app.refresh_storage_paths()
        self.temp_dir.cleanup()

    def insert_user(self, con, name, email):
        con.execute(
            """
            INSERT INTO users (name, email, password_hash, is_verified)
            VALUES (?, ?, ?, 1)
            """,
            (name, email, app.hash_password("Password123!")),
        )
        return int(con.execute("SELECT last_insert_rowid() AS id").fetchone()["id"])

    def request_json(self, server, method, path, token="", payload=None):
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        request = urllib.request.Request(
            f"http://127.0.0.1:{server.server_port}{path}",
            data=data,
            headers=headers,
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                result = json.loads(response.read().decode("utf-8"))
                if (method == "GET" and "/activity/summary" in path
                        and isinstance(result, dict) and isinstance(result.get("rides"), list)):
                    for ride in result["rides"]:
                        ride_id = ride.get("id") if isinstance(ride, dict) else ""
                        if not ride_id:
                            continue
                        detail_status, detail = self.request_json(
                            server, "GET", f"/api/mobile/rides/activity/detail?rideId={urllib.parse.quote(str(ride_id))}", token)
                        if detail_status == 200 and isinstance(detail, dict) and isinstance(detail.get("ride"), dict):
                            ride.update(detail["ride"])
                return response.status, result
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read().decode("utf-8"))

    def test_specific_ride_label_is_not_replaced_by_country_fallback(self):
        self.assertEqual(
            app.ride_display_label(
                "Hyderabad, Telangana, India",
                {"label": "United States", "lat": 17.3850, "lng": 78.4867},
                "Dayton, OH",
            ),
            "Hyderabad, Telangana, India",
        )
        self.assertEqual(
            app.ride_display_label(
                "Chennai, Tamil Nadu, India",
                {"label": "United States", "lat": 13.0827, "lng": 80.2707},
                "Dayton, OH",
            ),
            "Chennai, Tamil Nadu, India",
        )

    def test_ride_expires_at_pickup_time(self):
        ride = {"pickup_date": "2026-12-17", "pickup_time": "8:00 AM", "status": "ACTIVE"}
        timezone = app.FAIRFARES_TZ
        self.assertFalse(app.ride_post_expired(ride, datetime(2026, 12, 17, 7, 59, tzinfo=timezone)))
        self.assertTrue(app.ride_post_expired(ride, datetime(2026, 12, 17, 8, 0, tzinfo=timezone)))
        self.assertTrue(app.ride_post_expired(ride, datetime(2026, 12, 18, 0, 0, tzinfo=timezone)))

    def test_india_ride_expires_in_india_time_not_server_time(self):
        ride = {
            "pickup_date": "2026-12-17",
            "pickup_time": "8:00 AM",
            "origin_label": "Kamareddy, Telangana, India",
            "destination_label": "Hyderabad, Telangana, India",
            "status": "ACTIVE",
        }
        # 17:59 UTC is 23:29 in India, well after the 8:00 AM pickup.
        self.assertTrue(app.ride_post_expired(ride, datetime(2026, 12, 17, 17, 59, tzinfo=app.UTC)))
        self.assertTrue(app.ride_post_expired(ride, datetime(2026, 12, 17, 18, 30, tzinfo=app.UTC)))

    def test_expired_pickup_does_not_close_arrived_dispatch(self):
        """Search expiry must not replace an active trip lifecycle state."""
        with app.db() as con:
            request_id = con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, origin_label, destination_label,
                    pickup_date, pickup_time, status)
                   VALUES (?, ?, 'CARPOOL_REQUEST', 'RIDER', 'Denver, CO', 'Boulder, CO', '2020-01-01', '8:00 AM', 'ACTIVE')""",
                ("REQ-EXPIRED-ARRIVAL", self.rider_id),
            ).lastrowid
            offer_id = con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, origin_label, destination_label,
                    pickup_date, pickup_time, status)
                   VALUES (?, ?, 'CARPOOL_OFFER', 'DRIVER', 'Denver, CO', 'Boulder, CO', '2020-01-01', '8:00 AM', 'ACTIVE')""",
                ("OFFER-EXPIRED-ARRIVAL", self.driver_id),
            ).lastrowid
            dispatch_id = con.execute(
                """INSERT INTO ride_dispatch_notifications
                   (request_ride_post_id, driver_ride_post_id, driver_user_id, status)
                   VALUES (?, ?, ?, 'ARRIVED')""",
                (request_id, offer_id, self.driver_id),
            ).lastrowid
            self.assertEqual(app.expire_stale_ride_dispatches(con), 0)
            status = con.execute("SELECT status FROM ride_dispatch_notifications WHERE id = ?", (dispatch_id,)).fetchone()["status"]
        self.assertEqual(status, "ARRIVED")

    def test_expired_india_dispatch_does_not_close_accepted_trip(self):
        """An accepted India trip remains actionable after listing expiry."""
        with app.db() as con:
            request_id = con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, origin_label, destination_label,
                    pickup_date, pickup_time, status)
                   VALUES (?, ?, 'CARPOOL_REQUEST', 'RIDER', 'Kamareddy, Telangana, India', 'Hyderabad, Telangana, India', '2026-12-17', '8:00 AM', 'ACTIVE')""",
                ("REQ-INDIA-EXPIRED", self.rider_id),
            ).lastrowid
            offer_id = con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, origin_label, destination_label,
                    pickup_date, pickup_time, status)
                   VALUES (?, ?, 'CARPOOL_OFFER', 'DRIVER', 'Kamareddy, Telangana, India', 'Hyderabad, Telangana, India', '2026-12-17', '8:00 AM', 'ACTIVE')""",
                ("OFFER-INDIA-EXPIRED", self.driver_id),
            ).lastrowid
            dispatch_id = con.execute(
                """INSERT INTO ride_dispatch_notifications
                   (request_ride_post_id, driver_ride_post_id, driver_user_id, status)
                   VALUES (?, ?, ?, 'ACCEPTED')""",
                (request_id, offer_id, self.driver_id),
            ).lastrowid
            self.assertEqual(
                app.expire_stale_ride_dispatches(con, datetime(2026, 12, 17, 3, 1, tzinfo=app.UTC)),
                0,
            )
            status = con.execute("SELECT status FROM ride_dispatch_notifications WHERE id = ?", (dispatch_id,)).fetchone()["status"]
        self.assertEqual(status, "ACCEPTED")

    @patch.object(app, "send_mobile_push_for_users")
    @patch.object(app, "live_ride_route_summary")
    def test_driver_proximity_pushes_are_one_time_and_skip_stale_ten_minute_alert(self, mock_summary, mock_push):
        """GPS pings must produce only meaningful, non-duplicated milestones."""
        with app.db() as con:
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Denver, CO", "Boulder, CO")
            dispatch_id = con.execute(
                """INSERT INTO ride_dispatch_notifications
                   (request_ride_post_id, driver_ride_post_id, driver_user_id, status)
                   VALUES (?, ?, ?, 'EN_ROUTE')""",
                (request["id"], offer["id"], self.driver_id),
            ).lastrowid

        mock_summary.return_value = {"distanceMiles": 4.1, "etaMinutes": 9, "source": "TEST"}
        app.notify_ride_driver_proximity(dispatch_id, 39.75, -104.99)
        app.notify_ride_driver_proximity(dispatch_id, 39.75, -104.99)
        self.assertEqual(mock_push.call_count, 1)
        self.assertEqual(mock_push.call_args.args[0], [self.rider_id])
        self.assertEqual(mock_push.call_args.args[1], "Your driver is about 10 minutes away")
        self.assertEqual(mock_push.call_args.args[3]["event"], "DRIVER_10_MINUTES_AWAY")

        mock_summary.return_value = {"distanceMiles": 1.8, "etaMinutes": 5, "source": "TEST"}
        app.notify_ride_driver_proximity(dispatch_id, 39.76, -104.98)
        app.notify_ride_driver_proximity(dispatch_id, 39.76, -104.98)
        self.assertEqual(mock_push.call_count, 2)
        self.assertEqual(mock_push.call_args.args[1], "Your driver is about 5 minutes away")
        self.assertEqual(mock_push.call_args.args[3]["event"], "DRIVER_5_MINUTES_AWAY")

        with app.db() as con:
            row = con.execute(
                "SELECT driver_eta_10_notified_at, driver_eta_5_notified_at FROM ride_dispatch_notifications WHERE id = ?",
                (dispatch_id,),
            ).fetchone()
        self.assertTrue(row["driver_eta_10_notified_at"])
        self.assertTrue(row["driver_eta_5_notified_at"])

    def test_airport_selection_keeps_its_name_when_geocoder_returns_denver(self):
        airport = "Denver International Airport (DEN), 8500 Peña Blvd, Denver, CO"
        point = {"label": "Denver", "lat": 39.8563486, "lng": -104.6764061}
        self.assertEqual(app.ride_display_label(airport, point, "Denver, CO"), airport)
        with patch.object(app, "google_ride_place_text_search", return_value=point):
            suggestions = app.ride_place_suggestions("Denver, CO", airport, resolve_exact=True)
        self.assertEqual(suggestions[0]["label"], airport)
        self.assertAlmostEqual(suggestions[0]["lat"], 39.8563486)

    def test_typed_locations_never_call_google_before_submit(self):
        with patch.object(app, "google_ride_place_text_search", side_effect=AssertionError("typing must not call Places")):
            results = app.ride_place_suggestions("Denver, CO", "Union Station")
        self.assertTrue(all(item["source"] != "google" for item in results))

    def test_local_catalogue_resolves_without_google_on_submit(self):
        local_point = {"label": "Union Station, Denver, CO", "lat": 39.7527, "lng": -105.0002}
        with patch.object(app, "ride_point", return_value=local_point), patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("saved point must not call Places")
        ):
            resolved = app.ride_place_suggestions("Denver, CO", "Union Station, Denver, CO", resolve_exact=True)
        self.assertEqual((resolved[0]["lat"], resolved[0]["lng"]), (39.7527, -105.0002))

    def test_submitted_unknown_location_uses_one_places_new_text_search(self):
        resolved_point = {"label": "Ent Credit Union, Parker, CO", "lat": 39.5181, "lng": -104.7614}
        with patch.object(app, "ride_point", return_value={}), patch.object(
            app, "ride_known_popular_cities", return_value=[]
        ), patch.object(app, "google_ride_place_text_search", return_value=resolved_point) as search:
            resolved = app.ride_place_suggestions("The Pinery, CO", "Ent Credit Union Parker CO", resolve_exact=True)
        search.assert_called_once_with("The Pinery, CO", "Ent Credit Union Parker CO", use_city_bias=True)
        self.assertEqual((resolved[0]["lat"], resolved[0]["lng"]), (39.5181, -104.7614))

    def test_numbered_apartment_address_uses_geoapify_exact_fallback(self):
        geo_point = {
            "label": "300 E 17th Ave, Denver, CO",
            "lat": 39.7436,
            "lng": -104.9814,
        }
        with patch.object(app, "ride_point", return_value={}), patch.object(
            app, "ride_known_popular_cities", return_value=[]
        ), patch.object(app, "geoapify_place_autocomplete", return_value=[geo_point]) as geo, patch.object(
            app, "google_ride_place_text_search", side_effect=AssertionError("Geoapify should resolve residential addresses first")
        ):
            resolved = app.ride_place_suggestions(
                "Denver, CO", "300 East 17th Apartments", resolve_exact=True
            )
        geo.assert_called_once_with(
            "Denver, CO", "300 East 17th Apartments, Denver, CO", limit=3
        )
        self.assertEqual((resolved[0]["lat"], resolved[0]["lng"]), (39.7436, -104.9814))

    @patch.object(app, "send_mobile_push_for_users")
    def test_first_time_driver_can_list_without_profile_or_insurance(self, _mock_push):
        token = "first-time-driver-token"
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, self.driver_id))
        self.assertFalse(app.get_ride_driver_profile(self.driver_id)["exists"])
        self.assertNotIn("Insurance provider", app.get_ride_driver_profile(self.driver_id)["missing"])
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base = {
                "rideType": "CARPOOL_OFFER", "city": "Denver, CO",
                "origin": "Denver, CO", "originLat": 39.7392, "originLng": -104.9903,
                "destination": "Boulder, CO", "destinationLat": 40.0150, "destinationLng": -105.2705,
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM",
            }
            status, missing_car = self.request_json(server, "POST", "/api/mobile/rides", token, base)
            self.assertEqual(status, 400, missing_car)
            self.assertIn("Vehicle make/model", missing_car["error"])
            status, posted = self.request_json(server, "POST", "/api/mobile/rides", token, {
                **base, "vehicleMakeModel": "Toyota Camry", "licensePlate": "TEST123", "licenseState": "CO",
            })
            self.assertEqual(status, 201, posted)
            self.assertEqual(posted["ride"]["role"], "DRIVER")
            self.assertFalse(app.get_ride_driver_profile(self.driver_id)["exists"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    @patch.object(app, "send_mobile_push_for_users")
    def test_ride_post_and_activity_keep_selected_place_name_and_point(self, _mock_push):
        token = "selected-place-ride-token"
        destination = "Coors Field, 2001 Blake St, Denver, CO"
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, self.rider_id))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with patch.object(app, "ride_point") as geocode:
                status, posted = self.request_json(server, "POST", "/api/mobile/rides", token, {
                    "rideType": "CARPOOL_REQUEST",
                    "city": "Denver, CO",
                    "origin": "Denver Union Station, 1701 Wynkoop St, Denver, CO",
                    "originLat": 39.7527,
                    "originLng": -105.0002,
                    "destination": destination,
                    "destinationLat": 39.7559,
                    "destinationLng": -104.9942,
                    "pickupDate": "2099-08-02",
                    "pickupTime": "8:00 AM",
                })
                geocode.assert_not_called()
            self.assertEqual(status, 201, posted)
            self.assertEqual(posted["ride"]["destination"], destination)
            status, activity = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)
            self.assertEqual(status, 200, activity)
            saved = next(ride for ride in activity["rides"] if ride["id"] == posted["ride"]["id"])
            self.assertEqual(saved["destination"], destination)
            with app.db() as con:
                row = con.execute("SELECT destination_label, destination_lat, destination_lng FROM ride_posts WHERE public_id = ?", (saved["id"],)).fetchone()
            self.assertEqual(row["destination_label"], destination)
            self.assertAlmostEqual(float(row["destination_lat"]), 39.7559)
            self.assertAlmostEqual(float(row["destination_lng"]), -104.9942)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    @patch.object(app, "send_mobile_push_for_users")
    def test_selected_carpool_labels_survive_current_to_past_activity(self, _mock_push):
        token = "selected-label-current-past-token"
        origin = "Denver Union Station, 1701 Wynkoop St, Denver, CO"
        destination = "Coors Field, 2001 Blake St, Denver, CO"
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, self.rider_id))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, posted = self.request_json(server, "POST", "/api/mobile/rides", token, {
                "rideType": "CARPOOL_REQUEST", "city": "Denver, CO",
                "origin": origin, "originLat": 39.7527, "originLng": -105.0002,
                "destination": destination, "destinationLat": 39.7559, "destinationLng": -104.9942,
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM",
            })
            self.assertEqual(status, 201, posted)
            ride_id = posted["ride"]["id"]

            current = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)[1]
            current_ride = next(ride for ride in current["rides"] if ride["id"] == ride_id)
            self.assertEqual((current_ride["origin"], current_ride["destination"]), (origin, destination))

            with app.db() as con:
                con.execute("UPDATE ride_posts SET status='COMPLETED' WHERE public_id=?", (ride_id,))
            past = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)[1]
            past_ride = next(ride for ride in past["rides"] if ride["id"] == ride_id)
            self.assertEqual((past_ride["origin"], past_ride["destination"]), (origin, destination))

            # The same persisted labels are used when the driver advances to
            # the rider's drop-off.  This guards the handoff path separately
            # from Activity: coordinates are routing data, never display text.
            with app.db() as con:
                offer = self.insert_ride(
                    con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO",
                    vehicle_make_model="Toyota",
                )
                con.execute(
                    """
                    INSERT INTO ride_dispatch_notifications
                    (request_ride_post_id, driver_ride_post_id, driver_user_id, status, journey_phase)
                    VALUES (?, ?, ?, 'IN_PROGRESS', 'DROPOFF')
                    """,
                    (int(con.execute("SELECT id FROM ride_posts WHERE public_id=?", (ride_id,)).fetchone()["id"]),
                     int(offer["id"]), self.driver_id),
                )
                dispatch_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
                next_stop = app.promote_planned_stop(con, dispatch_id)
            self.assertEqual(next_stop["pickupLabel"], destination)
            self.assertNotEqual(next_stop["pickupLabel"], "Coors Field")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    @patch.object(app, "send_mobile_push_for_users")
    def test_india_ride_post_and_activity_keep_both_selected_endpoints(self, _mock_push):
        token = "india-selected-ride-token"
        origin = "Hyderabad, Telangana, India"
        destination = "Chennai, Tamil Nadu, India"
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, self.rider_id))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with patch.object(app, "ride_point") as geocode:
                status, posted = self.request_json(server, "POST", "/api/mobile/rides", token, {
                    "rideType": "CARPOOL_REQUEST", "city": origin,
                    "origin": origin, "originLat": POINTS[origin]["lat"], "originLng": POINTS[origin]["lng"],
                    "destination": destination, "destinationLat": POINTS[destination]["lat"],
                    "destinationLng": POINTS[destination]["lng"],
                    "pickupDate": "2099-08-02", "pickupTime": "8:00 AM",
                })
                geocode.assert_not_called()
            self.assertEqual(status, 201, posted)
            self.assertEqual((posted["ride"]["origin"], posted["ride"]["destination"]), (origin, destination))
            self.assertEqual(posted["ride"]["currencyCode"], "INR")
            status, activity = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)
            self.assertEqual(status, 200, activity)
            saved = next(ride for ride in activity["rides"] if ride["id"] == posted["ride"]["id"])
            self.assertEqual((saved["origin"], saved["destination"]), (origin, destination))
            self.assertEqual((saved["originLat"], saved["destinationLng"]), (POINTS[origin]["lat"], POINTS[destination]["lng"]))
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_typed_denver_airport_uses_airport_point_not_city_center(self):
        city_point = {"label": "Denver, CO", "lat": 39.7392, "lng": -104.9903}
        with patch.object(app, "precise_accommodation_location_point", return_value=city_point):
            suggestions = app.ride_place_suggestions("Denver, CO", "Denver Airport", resolve_exact=True)
        self.assertEqual(suggestions[0]["label"], "Denver Airport")
        self.assertLess(app.distance_miles_between(suggestions[0]["lat"], suggestions[0]["lng"], 39.8561, -104.6737), 0.1)

        with patch.object(app, "precise_accommodation_location_point", return_value=city_point), patch.object(app, "ride_point", return_value=city_point):
            self.assertEqual(app.ride_place_suggestions("Denver, CO", "Unknown Airport", resolve_exact=True), [])

    def test_existing_den_airport_ride_labels_are_repaired_by_coordinate_only(self):
        with app.db() as con:
            con.execute("DELETE FROM app_data_migrations WHERE migration_key = 'restore_den_airport_ride_labels_v1'")
            con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, title, origin_label,
                    origin_lat, origin_lng, destination_label, destination_lat, destination_lng)
                   VALUES (?, ?, 'CARPOOL_OFFER', 'DRIVER', ?, ?, 39.7425, -104.9830,
                           'Denver', 39.8563486, -104.6764061)""",
                ("FRD-DEN-AIRPORT", self.driver_id, "Ride offered from 300 E 17th Ave to Denver", "300 E 17th Ave"),
            )
            con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, title, origin_label,
                    origin_lat, origin_lng, destination_label, destination_lat, destination_lng)
                   VALUES (?, ?, 'CARPOOL_OFFER', 'DRIVER', ?, ?, 39.7425, -104.9830,
                           'Denver', 39.7392, -104.9903)""",
                ("FRD-DEN-CENTER", self.driver_id, "Ride offered from 300 E 17th Ave to Denver", "300 E 17th Ave"),
            )
            con.execute(
                """INSERT INTO ride_posts
                   (public_id, user_id, ride_type, rider_role, title, origin_label,
                    origin_lat, origin_lng, destination_label, destination_lat, destination_lng)
                   VALUES (?, ?, 'CARPOOL_OFFER', 'DRIVER', ?, ?, 39.7425, -104.9830,
                           'Denver', 39.8640, -104.6737)""",
                ("FRD-DEN-NEAR-AIRPORT", self.driver_id, "Ride offered from 300 E 17th Ave to Denver", "300 E 17th Ave"),
            )
        app.init_db()
        with app.db() as con:
            airport = con.execute("SELECT title, destination_label, destination_lat, destination_lng FROM ride_posts WHERE public_id = 'FRD-DEN-AIRPORT'").fetchone()
            downtown = con.execute("SELECT title, destination_label FROM ride_posts WHERE public_id = 'FRD-DEN-CENTER'").fetchone()
            near_airport = con.execute("SELECT title, destination_label FROM ride_posts WHERE public_id = 'FRD-DEN-NEAR-AIRPORT'").fetchone()
        self.assertEqual(airport["destination_label"], "Denver International Airport (DEN)")
        self.assertEqual(airport["title"], "Ride offered from 300 E 17th Ave to Denver International Airport (DEN)")
        self.assertAlmostEqual(float(airport["destination_lat"]), 39.8563486)
        self.assertAlmostEqual(float(airport["destination_lng"]), -104.6764061)
        self.assertEqual(downtown["destination_label"], "Denver")
        self.assertEqual(downtown["title"], "Ride offered from 300 E 17th Ave to Denver")
        self.assertEqual(near_airport["destination_label"], "Denver")
        self.assertEqual(near_airport["title"], "Ride offered from 300 E 17th Ave to Denver")

    def insert_ride(
        self,
        con,
        user_id,
        ride_type,
        origin,
        destination,
        *,
        max_detour=35,
        pickup_distance=20,
        seats=3,
        pickup_date="2099-08-02",
        vehicle_make_model="",
        vehicle_year="",
        vehicle_color="",
        license_plate="",
        license_state="",
        city_label="Denver, CO",
    ):
        public_id = app.ride_public_id()
        origin_point = POINTS[origin]
        destination_point = POINTS[destination]
        con.execute(
            """
            INSERT INTO ride_posts
            (public_id, user_id, ride_type, rider_role, title, origin_label, origin_lat, origin_lng,
             destination_label, destination_lat, destination_lng, city_label, pickup_date, pickup_time,
             start_date, end_date, days_of_week, seats, luggage, accessibility, max_detour_minutes,
             max_pickup_distance_miles, departure_flex_minutes, contribution_per_seat, approval_required,
             vehicle_make_model, vehicle_year, vehicle_color, license_plate, license_state,
             preferences, notes, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '8:00 AM',
                    '', '', '', ?, '1 small bag', '', ?, ?, 30, 25, 1, ?, ?, ?, ?, ?, '', '', 'ACTIVE')
            """,
            (
                public_id,
                user_id,
                ride_type,
                app.ride_role_for_type(ride_type),
                f"{origin} to {destination}",
                origin,
                origin_point["lat"],
                origin_point["lng"],
                destination,
                destination_point["lat"],
                destination_point["lng"],
                city_label,
                pickup_date,
                seats,
                max_detour,
                pickup_distance,
                vehicle_make_model,
                vehicle_year,
                vehicle_color,
                license_plate,
                license_state,
            ),
        )
        return con.execute("SELECT * FROM ride_posts WHERE public_id = ?", (public_id,)).fetchone()

    @patch.object(app, "google_route_totals", return_value=None)
    def test_driver_activity_hides_pending_match_when_offer_is_no_longer_active(self, _mock_routes):
        token = "inactive-offer-driver-token"
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, self.driver_id))
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO"
            )
            request = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO"
            )
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
            con.execute("UPDATE ride_posts SET status = 'INACTIVE' WHERE id = ?", (offer["id"],))

        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, activity = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)
            self.assertEqual(status, 200, activity)
            stale = [ride for ride in activity["rides"] if ride["id"] == request["public_id"] and ride.get("activityRole") == "DRIVER_NOTIFICATION"]
            self.assertEqual(stale, [])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    @patch.object(app, "google_route_totals", return_value=None)
    def test_delete_offer_persists_and_is_removed_from_owner_activity(self, _mock_routes):
        token = "delete-offer-driver-token"
        with app.db() as con:
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (token, self.driver_id))
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", ("search-rider", self.rider_id))
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO"
            )

        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def rider_search():
                query = urllib.parse.urlencode({
                    "city": "Denver, CO", "type": "CARPOOL_OFFER",
                    "origin": "Littleton, CO", "destination": "Colorado Springs, CO",
                    "originLat": POINTS["Littleton, CO"]["lat"], "originLng": POINTS["Littleton, CO"]["lng"],
                    "destinationLat": POINTS["Colorado Springs, CO"]["lat"],
                    "destinationLng": POINTS["Colorado Springs, CO"]["lng"],
                })
                status, result = self.request_json(server, "GET", "/api/mobile/rides?" + query, "search-rider")
                self.assertEqual(status, 200, result)
                return [ride["id"] for ride in result["rides"]]

            self.assertIn(offer["public_id"], rider_search())
            status, deleted = self.request_json(
                server,
                "POST",
                "/api/mobile/rides/delete",
                token,
                {"rideId": offer["public_id"]},
            )
            self.assertEqual(status, 200, deleted)
            self.assertTrue(deleted["ok"])
            self.assertEqual(deleted["deletedRideId"], offer["public_id"])

            with app.db() as con:
                row = con.execute("SELECT status FROM ride_posts WHERE id = ?", (offer["id"],)).fetchone()
            self.assertEqual(row["status"], "DELETED")

            status, activity = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)
            self.assertEqual(status, 200, activity)
            self.assertNotIn(offer["public_id"], [ride["id"] for ride in activity["rides"]])
            self.assertNotIn(offer["public_id"], rider_search())
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_nearby_same_direction_carpool_offer_matches_with_detour(self, _mock_point):
        with app.db() as con:
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")

        results = app.mobile_ride_posts(
            city="Denver, CO",
            ride_type="CARPOOL_OFFER",
            origin="Littleton, CO",
            destination="Colorado Springs, CO",
            limit=10,
            origin_lat=POINTS["Littleton, CO"]["lat"],
            origin_lng=POINTS["Littleton, CO"]["lng"],
            destination_lat=POINTS["Colorado Springs, CO"]["lat"],
            destination_lng=POINTS["Colorado Springs, CO"]["lng"],
        )

        self.assertEqual(len(results), 1)
        self.assertGreater(results[0]["pickupDistanceMiles"], 0)
        self.assertGreaterEqual(results[0]["routeDeviationMiles"], 0)
        self.assertLessEqual(results[0]["routeDeviationMiles"], app.ride_allowed_detour_miles(results[0]))

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_mid_route_search_is_not_discarded_by_city_text(self, _mock_point):
        with app.db() as con:
            self.insert_ride(
                con,
                self.driver_id,
                "CARPOOL_OFFER",
                "300 East 17th Ave, Denver, CO",
                "Colorado Springs, CO",
                max_detour=100,
                pickup_distance=50,
            )

        with patch.object(app, "google_route_totals", return_value=None):
            results = app.mobile_ride_posts(
                city="Littleton, CO",
                ride_type="CARPOOL_OFFER",
                origin="Littleton, CO",
                destination="Colorado Springs, CO",
                limit=10,
                origin_lat=POINTS["Littleton, CO"]["lat"],
                origin_lng=POINTS["Littleton, CO"]["lng"],
                destination_lat=POINTS["Colorado Springs, CO"]["lat"],
                destination_lng=POINTS["Colorado Springs, CO"]["lng"],
            )

        self.assertEqual(len(results), 1)
        self.assertLessEqual(float(results[0]["routeDeviationMiles"]), 50.0)

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_expired_carpool_offer_stays_visible_but_marked_expired(self, _mock_point):
        with app.db() as con:
            self.insert_ride(
                con,
                self.driver_id,
                "CARPOOL_OFFER",
                "300 East 17th Ave, Denver, CO",
                "Colorado Springs, CO",
                pickup_date="2026-07-01",
            )

        results = app.mobile_ride_posts(
            city="Denver, CO",
            ride_type="CARPOOL_OFFER",
            origin="Littleton, CO",
            destination="Colorado Springs, CO",
            limit=10,
            origin_lat=POINTS["Littleton, CO"]["lat"],
            origin_lng=POINTS["Littleton, CO"]["lng"],
            destination_lat=POINTS["Colorado Springs, CO"]["lat"],
            destination_lng=POINTS["Colorado Springs, CO"]["lng"],
        )

        self.assertEqual(len(results), 1)
        self.assertTrue(results[0]["isExpired"])
        self.assertEqual(results[0]["status"], "EXPIRED")

    def test_combined_detour_limit_is_capped_at_fifty_miles(self):
        self.assertEqual(
            app.ride_allowed_detour_miles({"maxDetourMinutes": 500, "maxPickupDistanceMiles": 200}),
            50.0,
        )

    def test_nearby_alternate_city_selection_matches_same_direction_offer(self):
        """A nearby geocoder result must not require identical endpoint pins."""
        kamareddy_to_secunderabad = {
            "origin_lat": 18.3209,
            "origin_lng": 78.3508,
            "destination_lat": 17.4399,
            "destination_lng": 78.4983,
            "max_detour_minutes": 15,
            "max_pickup_distance_miles": 50,
        }
        # This is a second Kamareddy-area result rather than the precise point
        # used in the driver's listing. Hyderabad is on the same direction.
        alternate_kamareddy = {"lat": 18.4900, "lng": 78.3400}
        hyderabad = {"lat": 17.3850, "lng": 78.4867}

        metrics = app.ride_route_match_metrics(
            kamareddy_to_secunderabad,
            alternate_kamareddy,
            hyderabad,
            allow_google=False,
        )

        self.assertTrue(metrics["directionCompatible"], metrics)
        self.assertTrue(metrics["routeCorridor"]["withinCorridor"], metrics)
        self.assertTrue(app.ride_route_match_is_valid(kamareddy_to_secunderabad, metrics), metrics)

        reversed_metrics = app.ride_route_match_metrics(
            kamareddy_to_secunderabad,
            hyderabad,
            alternate_kamareddy,
            allow_google=False,
        )
        self.assertFalse(app.ride_route_match_is_valid(kamareddy_to_secunderabad, reversed_metrics), reversed_metrics)

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_unrelated_destination_does_not_match_carpool_offer(self, _mock_point):
        with app.db() as con:
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")

        results = app.mobile_ride_posts(
            city="Denver, CO",
            ride_type="CARPOOL_OFFER",
            origin="Denver, CO",
            destination="Boulder, CO",
            limit=10,
            origin_lat=POINTS["Denver, CO"]["lat"],
            origin_lng=POINTS["Denver, CO"]["lng"],
            destination_lat=POINTS["Boulder, CO"]["lat"],
            destination_lng=POINTS["Boulder, CO"]["lng"],
        )

        self.assertEqual(results, [])

    def test_miami_is_not_resolved_as_miamisburg_or_matched_to_ohio_offer(self):
        miami = app.accommodation_location_point("Miami, Florida", allow_refresh=False)
        miamisburg = app.accommodation_location_point("Miamisburg, OH", allow_refresh=False)
        self.assertGreater(
            app.distance_miles_between(miami["lat"], miami["lng"], miamisburg["lat"], miamisburg["lng"]),
            900,
        )

        with app.db() as con:
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Miamisburg, OH")

        # Reproduce the bad client coordinate shown in the UI: the label says
        # Miami, Florida, while the supplied coordinate points to Miamisburg.
        results = app.mobile_ride_posts(
            city="Denver, CO",
            ride_type="CARPOOL_OFFER",
            origin="Littleton, CO",
            destination="Miami, Florida",
            limit=10,
            origin_lat=POINTS["Littleton, CO"]["lat"],
            origin_lng=POINTS["Littleton, CO"]["lng"],
            destination_lat=POINTS["Miamisburg, OH"]["lat"],
            destination_lng=POINTS["Miamisburg, OH"]["lng"],
        )

        self.assertEqual(results, [])

    def test_dispatch_notification_stores_pickup_and_detour_metrics(self):
        with app.db() as con:
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")

            with patch.object(app, "google_route_totals", return_value=None):
                dispatch = app.create_ride_dispatch_notifications(con, request, self.rider_id)
            notification = con.execute("SELECT * FROM ride_dispatch_notifications").fetchone()

        self.assertEqual(dispatch["notifiedCount"], 1)
        self.assertEqual(dispatch["nearestRadius"], 10)
        self.assertIsNotNone(notification)
        self.assertGreater(notification["distance_miles"], 0)
        self.assertGreaterEqual(notification["route_deviation_miles"], 0)
        self.assertGreaterEqual(notification["route_deviation_minutes"], 0)

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_ten_dummy_carpool_listings_match_visible_routes_without_private_vehicle_leaks(self, _mock_point):
        with app.db() as con:
            driver_ids = [
                self.insert_user(con, f"Dummy Driver {index}", f"dummy-driver-{index}@example.com")
                for index in range(10)
            ]
            route_pairs = [
                ("300 East 17th Ave, Denver, CO", "Colorado Springs, CO"),
                ("Denver, CO", "Colorado Springs, CO"),
                ("Littleton, CO", "Colorado Springs, CO"),
                ("Englewood, CO", "Colorado Springs, CO"),
                ("Aurora, CO", "Colorado Springs, CO"),
                ("Denver, CO", "Boulder, CO"),
                ("Denver, CO", "Fort Collins, CO"),
                ("Boulder, CO", "Fort Collins, CO"),
                ("Colorado Springs, CO", "Denver, CO"),
                ("Denver, CO", "Miamisburg, OH"),
            ]
            for index, (origin, destination) in enumerate(route_pairs):
                self.insert_ride(
                    con,
                    driver_ids[index],
                    "CARPOOL_OFFER",
                    origin,
                    destination,
                    max_detour=45,
                    pickup_distance=35,
                    vehicle_make_model=f"Test Vehicle {index}",
                    vehicle_year="2024",
                    vehicle_color="Blue",
                    license_plate=f"LEAK{index:02d}",
                    license_state="CO",
                )

        with patch.object(app, "google_route_totals", return_value=None):
            results = app.mobile_ride_posts(
                city="Denver, CO",
                ride_type="CARPOOL_OFFER",
                origin="Littleton, CO",
                destination="Colorado Springs, CO",
                limit=20,
                origin_lat=POINTS["Littleton, CO"]["lat"],
                origin_lng=POINTS["Littleton, CO"]["lng"],
                destination_lat=POINTS["Colorado Springs, CO"]["lat"],
                destination_lng=POINTS["Colorado Springs, CO"]["lng"],
            )

        visible_routes = {(item["origin"], item["destination"]) for item in results}
        self.assertGreaterEqual(len(results), 4)
        private_offer = next(item for item in results if item["ownerUserId"] == driver_ids[0])
        self.assertEqual(private_offer["destination"], "Colorado Springs, CO")
        self.assertTrue(private_offer["privatePoints"] & 1)
        self.assertNotIn("300 East 17th Ave", str(private_offer))
        self.assertNotEqual(private_offer["originLat"], POINTS[route_pairs[0][0]]["lat"])
        self.assertIn(("Denver, CO", "Colorado Springs, CO"), visible_routes)
        self.assertIn(("Littleton, CO", "Colorado Springs, CO"), visible_routes)
        self.assertIn(("Englewood, CO", "Colorado Springs, CO"), visible_routes)
        self.assertNotIn(("Denver, CO", "Boulder, CO"), visible_routes)
        self.assertNotIn(("Denver, CO", "Fort Collins, CO"), visible_routes)
        self.assertTrue(all(item["id"] for item in results))
        self.assertTrue(all(item["ownerName"] for item in results))
        self.assertTrue(all("licensePlate" not in item for item in results))
        self.assertTrue(all("licenseState" not in item for item in results))
        self.assertTrue(all(str(item).find("LEAK") == -1 for item in results))
        self.assertTrue(all(float(item["pickupDistanceMiles"]) >= 0 for item in results))

    @patch.object(app, "google_route_totals")
    def test_route_metrics_use_google_driving_detour_when_available(self, mock_route):
        mock_route.side_effect = [(100.0, 100), (108.0, 116)]
        row = {
            "originLat": POINTS["Denver, CO"]["lat"],
            "originLng": POINTS["Denver, CO"]["lng"],
            "destinationLat": POINTS["Colorado Springs, CO"]["lat"],
            "destinationLng": POINTS["Colorado Springs, CO"]["lng"],
        }

        metrics = app.ride_route_match_metrics(
            row,
            POINTS["Littleton, CO"],
            POINTS["Colorado Springs, CO"],
        )

        self.assertEqual(metrics["routeDeviationMiles"], 8.0)
        self.assertEqual(metrics["routeDeviationMinutes"], 16)
        self.assertEqual(metrics["routeDeviationSource"], "GOOGLE_DIRECTIONS")

    @patch.object(app, "google_route_totals")
    @patch.object(app, "google_api_get")
    def test_route_metrics_prefer_geoapify_and_cache_free_tier_result(self, mock_get, mock_google):
        app._RIDE_ROUTE_PROVIDER_CACHE.clear()
        mock_get.return_value = {
            "features": [{"properties": {"distance": 16093.44, "time": 900}}],
        }
        row = {
            "originLat": POINTS["Denver, CO"]["lat"],
            "originLng": POINTS["Denver, CO"]["lng"],
            "destinationLat": POINTS["Colorado Springs, CO"]["lat"],
            "destinationLng": POINTS["Colorado Springs, CO"]["lng"],
        }
        with patch.dict(os.environ, {"GEOAPIFY_API_KEY": "test-key"}, clear=False):
            metrics = app.ride_route_match_metrics(
                row,
                POINTS["Littleton, CO"],
                POINTS["Colorado Springs, CO"],
            )
            # Identical route calculations use the provider cache rather than
            # creating another paid/free-tier provider request.
            again = app.ride_route_match_metrics(
                row,
                POINTS["Littleton, CO"],
                POINTS["Colorado Springs, CO"],
            )

        self.assertEqual(metrics["routeDeviationSource"], "GEOAPIFY")
        self.assertEqual(again["routeDeviationSource"], "GEOAPIFY")
        self.assertEqual(mock_get.call_count, 2)
        self.assertFalse(mock_google.called)

    @patch.object(app, "google_route_totals")
    def test_routing_never_uses_google_without_explicit_fallback_opt_in(self, mock_google):
        with patch.dict(os.environ, {
            "GEOAPIFY_API_KEY": "",
            "FAIRFARES_ALLOW_GOOGLE_ROUTING_FALLBACK": "0",
        }, clear=False):
            result = app.road_route_totals([POINTS["Denver, CO"], POINTS["Littleton, CO"]])

        self.assertIsNone(result)
        self.assertFalse(mock_google.called)

    @patch.object(app, "google_route_totals", return_value=(8.0, 16))
    @patch.object(app, "geoapify_route_response", return_value=(None, "quota"))
    def test_geoapify_quota_falls_back_to_google_only_within_monthly_cap(self, _mock_geoapify, mock_google):
        with patch.dict(os.environ, {
            "FAIRFARES_ALLOW_GOOGLE_ROUTING_FALLBACK": "1",
            "FAIRFARES_GOOGLE_ROUTING_MONTHLY_CAP": "1",
        }, clear=False):
            first = app.road_route_totals([POINTS["Denver, CO"], POINTS["Littleton, CO"]])
            second = app.road_route_totals([POINTS["Denver, CO"], POINTS["Aurora, CO"]])

        self.assertEqual(first, (8.0, 16, "GOOGLE_DIRECTIONS"))
        self.assertIsNone(second)
        self.assertEqual(mock_google.call_count, 1)

    @patch.object(app, "google_api_get")
    def test_unknown_typed_city_uses_geoapify_autocomplete_after_local_catalogue(self, mock_get):
        app._MOBILE_SEARCH_CACHE.clear()
        mock_get.return_value = {
            "results": [{
                "formatted": "Kamareddy, Telangana, India",
                "lat": 18.3209,
                "lon": 78.3508,
                "place_id": "geoapify-kamareddy",
                "result_type": "city",
            }],
        }
        with patch.dict(os.environ, {"GEOAPIFY_API_KEY": "test-key"}, clear=False):
            places = app.ride_place_suggestions("Denver, CO", "Kamareddy", limit=5)

        self.assertEqual(len(places), 1)
        self.assertEqual(places[0]["label"], "Kamareddy, Telangana, India")
        self.assertEqual(places[0]["source"], "geoapify-autocomplete")
        self.assertEqual(places[0]["lat"], 18.3209)
        self.assertEqual(mock_get.call_count, 1)

        # The public city remains available after the short in-memory cache is
        # cleared and without an API key/provider call.
        app._MOBILE_SEARCH_CACHE.clear()
        with patch.dict(os.environ, {"GEOAPIFY_API_KEY": ""}, clear=False):
            durable_places = app.ride_place_suggestions("Denver, CO", "Kamareddy", limit=5)

        self.assertEqual(durable_places[0]["label"], "Kamareddy, Telangana, India")
        self.assertEqual(durable_places[0]["source"], "geoapify-cache")
        self.assertEqual(mock_get.call_count, 1)

        exact_place = app.ride_place_suggestions(
            "Denver, CO", "Kamareddy, Telangana, India", limit=1, resolve_exact=True,
        )
        self.assertEqual(exact_place[0]["lat"], 18.3209)
        self.assertEqual(exact_place[0]["lng"], 78.3508)
        self.assertEqual(mock_get.call_count, 1)

    def test_long_interstate_search_keeps_valid_intermediate_city_corridor(self):
        denver = {"lat": 39.7392, "lng": -104.9903}
        nashville = {"lat": 36.1627, "lng": -86.7816}
        denver_to_huntsville = {
            "origin_lat": denver["lat"],
            "origin_lng": denver["lng"],
            "destination_lat": 34.7304,
            "destination_lng": -86.5861,
            "max_detour_minutes": 35,
            "max_pickup_distance_miles": 20,
        }

        metrics = app.ride_route_match_metrics(
            denver_to_huntsville,
            denver,
            nashville,
            allow_google=False,
        )

        self.assertGreater(metrics["routeDeviationMiles"], app.ride_allowed_detour_miles(denver_to_huntsville))
        self.assertTrue(app.ride_route_match_is_valid(denver_to_huntsville, metrics))

    def test_hyderabad_chennai_search_keeps_mid_route_towns_for_road_verification(self):
        hyderabad_to_chennai = {
            "origin_lat": 17.3850,
            "origin_lng": 78.4867,
            "destination_lat": 13.0827,
            "destination_lng": 80.2707,
            "max_detour_minutes": 100,
            "max_pickup_distance_miles": 50,
        }

        # Guntur -> Nellore is a same-direction, midway request. Its fast
        # straight-line detour is slightly above the driver's configured limit
        # because the intercity corridor bends, so search must retain it for
        # road-route verification instead of hiding it.
        midway_metrics = app.ride_route_match_metrics(
            hyderabad_to_chennai,
            {"lat": 16.3067, "lng": 80.4365},
            {"lat": 14.4426, "lng": 79.9865},
            allow_google=False,
        )
        self.assertGreater(midway_metrics["routeDeviationMiles"], app.ride_allowed_detour_miles(hyderabad_to_chennai))
        self.assertTrue(app.ride_route_match_is_valid(hyderabad_to_chennai, midway_metrics))

        # Warangal -> Chennai is well outside the provisional corridor and must
        # not be admitted merely because it travels in a similar direction.
        off_corridor_metrics = app.ride_route_match_metrics(
            hyderabad_to_chennai,
            {"lat": 17.9689, "lng": 79.5941},
            {"lat": 13.0827, "lng": 80.2707},
            allow_google=False,
        )
        self.assertFalse(app.ride_route_match_is_valid(hyderabad_to_chennai, off_corridor_metrics))

    def test_hyderabad_chennai_database_search_returns_midway_request(self):
        with app.db() as con:
            offer = self.insert_ride(
                con,
                self.driver_id,
                "CARPOOL_OFFER",
                "Hyderabad, Telangana, India",
                "Chennai, Tamil Nadu, India",
                max_detour=100,
                pickup_distance=50,
                city_label="Hyderabad, Telangana, India",
            )

        def india_point(query, _city="", **_kwargs):
            return POINTS.get(query, {})

        with patch.object(app, "accommodation_location_point", side_effect=india_point):
            results = app.mobile_ride_posts(
                city="Hyderabad, Telangana, India",
                ride_type="CARPOOL_OFFER",
                origin="Guntur, Andhra Pradesh, India",
                destination="Nellore, Andhra Pradesh, India",
                origin_lat=POINTS["Guntur, Andhra Pradesh, India"]["lat"],
                origin_lng=POINTS["Guntur, Andhra Pradesh, India"]["lng"],
                destination_lat=POINTS["Nellore, Andhra Pradesh, India"]["lat"],
                destination_lng=POINTS["Nellore, Andhra Pradesh, India"]["lng"],
            )

        self.assertEqual([item["id"] for item in results], [offer["public_id"]])
        self.assertEqual(results[0]["routeDeviationSource"], "ROAD_ROUTE_PENDING")
        self.assertEqual(results[0]["currencyCode"], "INR")

    def test_us_and_india_selected_endpoints_show_and_match_correct_routes(self):
        routes = (
            ("Denver, CO", "Colorado Springs, CO", "USD"),
            ("Hyderabad, Telangana, India", "Chennai, Tamil Nadu, India", "INR"),
        )
        with app.db() as con:
            offered = {
                origin: self.insert_ride(
                    con, self.driver_id, "CARPOOL_OFFER", origin, destination,
                    city_label=origin, max_detour=100, pickup_distance=50,
                )["public_id"]
                for origin, destination, _currency in routes
            }

        # A stale geocode cache previously overrode selected India coordinates
        # when it disagreed by more than 75 miles, hiding the correct offer.
        with patch.object(app, "accommodation_location_point", return_value=POINTS["Denver, CO"]) as geocode:
            for origin, destination, currency in routes:
                with self.subTest(origin=origin):
                    results = app.mobile_ride_posts(
                        city=origin, ride_type="CARPOOL_OFFER", origin=origin,
                        destination=destination, pickup_date="2099-08-02",
                        origin_lat=POINTS[origin]["lat"], origin_lng=POINTS[origin]["lng"],
                        destination_lat=POINTS[destination]["lat"], destination_lng=POINTS[destination]["lng"],
                    )
                    self.assertEqual([ride["id"] for ride in results], [offered[origin]])
                    self.assertEqual(results[0]["origin"], origin)
                    self.assertEqual(results[0]["destination"], destination)
                    self.assertEqual(results[0]["city"], origin)
                    self.assertEqual(results[0]["currencyCode"], currency)
                    self.assertEqual(results[0]["originLat"], POINTS[origin]["lat"])
                    self.assertEqual(results[0]["destinationLng"], POINTS[destination]["lng"])
            geocode.assert_not_called()

    def test_public_ride_api_returns_correct_us_and_india_routes(self):
        routes = (
            ("Denver, CO", "Colorado Springs, CO"),
            ("Hyderabad, Telangana, India", "Chennai, Tamil Nadu, India"),
        )
        with app.db() as con:
            offered = {
                origin: self.insert_ride(
                    con, self.driver_id, "CARPOOL_OFFER", origin, destination,
                    city_label=origin, max_detour=100, pickup_distance=50,
                )["public_id"]
                for origin, destination in routes
            }
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            for origin, destination in routes:
                with self.subTest(origin=origin):
                    params = urllib.parse.urlencode({
                        "city": origin, "origin": origin, "destination": destination,
                        "type": "CARPOOL_OFFER", "pickupDate": "2099-08-02",
                        "originLat": POINTS[origin]["lat"], "originLng": POINTS[origin]["lng"],
                        "destinationLat": POINTS[destination]["lat"],
                        "destinationLng": POINTS[destination]["lng"],
                    })
                    status, payload = self.request_json(server, "GET", f"/api/mobile/rides?{params}")
                    self.assertEqual(status, 200, payload)
                    self.assertEqual([ride["id"] for ride in payload["rides"]], [offered[origin]])
                    self.assertEqual(payload["rides"][0]["origin"], origin)
                    self.assertEqual(payload["rides"][0]["destination"], destination)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_hyderabad_chennai_dispatch_uses_real_road_detour(self):
        with app.db() as con:
            self.insert_ride(
                con,
                self.driver_id,
                "CARPOOL_OFFER",
                "Hyderabad, Telangana, India",
                "Chennai, Tamil Nadu, India",
                max_detour=100,
                pickup_distance=50,
            )
            request = self.insert_ride(
                con,
                self.rider_id,
                "CARPOOL_REQUEST",
                "Guntur, Andhra Pradesh, India",
                "Nellore, Andhra Pradesh, India",
                max_detour=50,
                pickup_distance=50,
            )

            def road_totals(points):
                return (390.0, 480) if len(points) == 2 else (405.0, 510)

            with patch.object(app, "google_route_totals", side_effect=road_totals):
                dispatch = app.create_ride_dispatch_notifications(con, request, self.rider_id)

        self.assertEqual(dispatch["notifiedCount"], 1)
        self.assertEqual(dispatch["nearestRadius"], 20)
        self.assertEqual(dispatch["driverDetours"][self.driver_id]["miles"], 15.0)
        self.assertEqual(dispatch["driverDetours"][self.driver_id]["minutes"], 30)

    def test_us_interstate_midway_search_and_safety_filters_remain_correct(self):
        denver_to_dayton = {
            "origin_lat": 39.7392,
            "origin_lng": -104.9903,
            "destination_lat": 39.7589,
            "destination_lng": -84.1916,
            "max_detour_minutes": 35,
            "max_pickup_distance_miles": 20,
        }
        cases = (
            ("Kansas City to St Louis", (39.0997, -94.5786), (38.6270, -90.1994), True),
            ("St Louis to Indianapolis", (38.6270, -90.1994), (39.7684, -86.1581), True),
            ("Indianapolis to Dayton", (39.7684, -86.1581), (39.7589, -84.1916), True),
            ("reverse Dayton to Denver", (39.7589, -84.1916), (39.7392, -104.9903), False),
            ("Nashville to Dayton", (36.1627, -86.7816), (39.7589, -84.1916), False),
            ("Denver to Dallas", (39.7392, -104.9903), (32.7767, -96.7970), False),
        )

        for name, origin, destination, expected in cases:
            with self.subTest(name=name):
                metrics = app.ride_route_match_metrics(
                    denver_to_dayton,
                    {"lat": origin[0], "lng": origin[1]},
                    {"lat": destination[0], "lng": destination[1]},
                    allow_google=False,
                )
                self.assertEqual(app.ride_route_match_is_valid(denver_to_dayton, metrics), expected, metrics)

    @patch.object(app, "google_route_totals")
    def test_us_interstate_final_match_still_obeys_road_detour(self, mock_routes):
        denver_to_dayton = {
            "origin_lat": 39.7392,
            "origin_lng": -104.9903,
            "destination_lat": 39.7589,
            "destination_lng": -84.1916,
            "max_detour_minutes": 35,
            "max_pickup_distance_miles": 20,
        }
        kansas_city = {"lat": 39.0997, "lng": -94.5786}
        st_louis = {"lat": 38.6270, "lng": -90.1994}

        mock_routes.side_effect = [(1150.0, 1000), (1162.0, 1024)]
        valid_metrics = app.ride_route_match_metrics(denver_to_dayton, kansas_city, st_louis)
        self.assertEqual(valid_metrics["routeDeviationSource"], "GOOGLE_DIRECTIONS")
        self.assertEqual(valid_metrics["routeDeviationMiles"], 12.0)
        self.assertTrue(app.ride_route_match_is_valid(denver_to_dayton, valid_metrics))

        mock_routes.side_effect = [(1150.0, 1000), (1195.0, 1090)]
        excessive_metrics = app.ride_route_match_metrics(denver_to_dayton, kansas_city, st_louis)
        self.assertEqual(excessive_metrics["routeDeviationMiles"], 45.0)
        self.assertFalse(app.ride_route_match_is_valid(denver_to_dayton, excessive_metrics))

    @patch.object(app, "google_route_totals")
    def test_ride_search_does_not_call_google_directions_per_candidate(self, mock_route):
        with app.db() as con:
            for _ in range(12):
                self.insert_ride(
                    con,
                    self.driver_id,
                    "CARPOOL_OFFER",
                    "Denver, CO",
                    "Colorado Springs, CO",
                    max_detour=50,
                    pickup_distance=50,
                )

        results = app.mobile_ride_posts(
            city="Denver, CO",
            ride_type="CARPOOL_OFFER",
            origin="Littleton, CO",
            destination="Colorado Springs, CO",
            limit=30,
            origin_lat=POINTS["Littleton, CO"]["lat"],
            origin_lng=POINTS["Littleton, CO"]["lng"],
            destination_lat=POINTS["Colorado Springs, CO"]["lat"],
            destination_lng=POINTS["Colorado Springs, CO"]["lng"],
        )

        self.assertTrue(results)
        mock_route.assert_not_called()
        self.assertTrue(all(item["routeDeviationSource"] == "ESTIMATE" for item in results))

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_bulk_matching_keeps_same_route_and_filters_false_routes(self, _mock_point):
        with app.db() as con:
            for index in range(50):
                destination = "Colorado Springs, CO" if index < 35 else "Boulder, CO"
                self.insert_ride(
                    con,
                    self.driver_id,
                    "CARPOOL_OFFER",
                    "300 East 17th Ave, Denver, CO",
                    destination,
                    max_detour=40,
                    pickup_distance=25,
                )

        same_route_queries = ["Littleton, CO", "Englewood, CO", "Denver, CO"]
        with patch.object(app, "google_route_totals", return_value=None):
            for origin in same_route_queries:
                results = app.mobile_ride_posts(
                    city="Denver, CO",
                    ride_type="CARPOOL_OFFER",
                    origin=origin,
                    destination="Colorado Springs, CO",
                    limit=50,
                    origin_lat=POINTS[origin]["lat"],
                    origin_lng=POINTS[origin]["lng"],
                    destination_lat=POINTS["Colorado Springs, CO"]["lat"],
                    destination_lng=POINTS["Colorado Springs, CO"]["lng"],
                )
                self.assertTrue(results)
                self.assertTrue(all("Colorado Springs" in item["destination"] for item in results))

            false_results = app.mobile_ride_posts(
                city="Denver, CO",
                ride_type="CARPOOL_OFFER",
                origin="Denver, CO",
                destination="Fort Collins, CO",
                limit=50,
                origin_lat=POINTS["Denver, CO"]["lat"],
                origin_lng=POINTS["Denver, CO"]["lng"],
                destination_lat=POINTS["Fort Collins, CO"]["lat"],
                destination_lng=POINTS["Fort Collins, CO"]["lng"],
            )
        self.assertTrue(all("Colorado Springs" not in item["destination"] for item in false_results))

    @patch.object(app, "ride_point", side_effect=fake_ride_point)
    def test_fifty_driver_listings_and_fifty_rider_searches_respect_route_detour(self, _mock_point):
        with app.db() as con:
            driver_ids = [
                self.insert_user(con, f"Driver {index}", f"driver-{index}@example.com")
                for index in range(50)
            ]
            rider_ids = [
                self.insert_user(con, f"Rider {index}", f"rider-{index}@example.com")
                for index in range(50)
            ]
            for index, driver_id in enumerate(driver_ids):
                if index < 30:
                    origin, destination = "300 East 17th Ave, Denver, CO", "Colorado Springs, CO"
                elif index < 40:
                    origin, destination = "Englewood, CO", "Colorado Springs, CO"
                elif index < 45:
                    origin, destination = "Denver, CO", "Boulder, CO"
                else:
                    origin, destination = "Denver, CO", "Fort Collins, CO"
                self.insert_ride(
                    con,
                    driver_id,
                    "CARPOOL_OFFER",
                    origin,
                    destination,
                    max_detour=45,
                    pickup_distance=30,
                )

        same_route_origins = ["Denver, CO", "Littleton, CO", "Englewood, CO"]
        false_route_destinations = ["Boulder, CO", "Fort Collins, CO"]
        with patch.object(app, "google_route_totals", return_value=None):
            for index in range(50):
                rider_origin = same_route_origins[index % len(same_route_origins)]
                if index < 40:
                    rider_destination = "Colorado Springs, CO"
                    results = app.mobile_ride_posts(
                        city="Denver, CO",
                        ride_type="CARPOOL_OFFER",
                        origin=rider_origin,
                        destination=rider_destination,
                        limit=80,
                        origin_lat=POINTS[rider_origin]["lat"],
                        origin_lng=POINTS[rider_origin]["lng"],
                        destination_lat=POINTS[rider_destination]["lat"],
                        destination_lng=POINTS[rider_destination]["lng"],
                    )
                    self.assertTrue(results, f"expected matches for rider {rider_ids[index]} from {rider_origin}")
                    self.assertTrue(all("Colorado Springs" in item["destination"] for item in results))
                    self.assertTrue(all(float(item["routeDeviationMiles"]) <= app.ride_allowed_detour_miles(item) for item in results))
                else:
                    rider_destination = false_route_destinations[index % len(false_route_destinations)]
                    results = app.mobile_ride_posts(
                        city="Denver, CO",
                        ride_type="CARPOOL_OFFER",
                        origin=rider_origin,
                        destination=rider_destination,
                        limit=80,
                        origin_lat=POINTS[rider_origin]["lat"],
                        origin_lng=POINTS[rider_origin]["lng"],
                        destination_lat=POINTS[rider_destination]["lat"],
                        destination_lng=POINTS[rider_destination]["lng"],
                    )
                    self.assertTrue(all("Colorado Springs" not in item["destination"] for item in results))

    @patch.object(app, "google_route_totals", return_value=None)
    def test_large_route_search_keeps_older_valid_offers_and_excludes_unavailable_routes(self, _mock_routes):
        with app.db() as con:
            valid_ids = []
            for _ in range(40):
                valid_ids.append(str(self.insert_ride(
                    con,
                    self.driver_id,
                    "CARPOOL_OFFER",
                    "300 East 17th Ave, Denver, CO",
                    "Colorado Springs, CO",
                    max_detour=50,
                    pickup_distance=50,
                    seats=3,
                    pickup_date="2099-08-02",
                )["public_id"]))
            # These newer rows previously filled the 250-candidate window and
            # prevented every valid older offer from being evaluated.
            for _ in range(320):
                self.insert_ride(
                    con,
                    self.driver_id,
                    "CARPOOL_OFFER",
                    "Denver, CO",
                    "Boulder, CO",
                    max_detour=10,
                    pickup_distance=10,
                    seats=3,
                    pickup_date="2099-08-02",
                )
            zero_seat_id = str(self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO",
                max_detour=50, pickup_distance=50, seats=0, pickup_date="2099-08-02",
            )["public_id"])
            wrong_date_id = str(self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO",
                max_detour=50, pickup_distance=50, seats=3, pickup_date="2099-08-03",
            )["public_id"])
            reverse_id = str(self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "Colorado Springs, CO", "Denver, CO",
                max_detour=50, pickup_distance=50, seats=3, pickup_date="2099-08-02",
            )["public_id"])

        query = {
            "city": "Denver, CO",
            "ride_type": "CARPOOL_OFFER",
            "origin": "Littleton, CO",
            "destination": "Colorado Springs, CO",
            "pickup_date": "2099-08-02",
            "limit": 20,
            "origin_lat": POINTS["Littleton, CO"]["lat"],
            "origin_lng": POINTS["Littleton, CO"]["lng"],
            "destination_lat": POINTS["Colorado Springs, CO"]["lat"],
            "destination_lng": POINTS["Colorado Springs, CO"]["lng"],
        }
        first_page = app.mobile_ride_posts(**query)
        second_page = app.mobile_ride_posts(**query, offset=20)
        first_ids = [item["id"] for item in first_page]
        second_ids = [item["id"] for item in second_page]
        returned_ids = set(first_ids + second_ids)

        self.assertEqual(returned_ids, set(valid_ids))
        self.assertFalse(set(first_ids) & set(second_ids))
        self.assertNotIn(zero_seat_id, returned_ids)
        self.assertNotIn(wrong_date_id, returned_ids)
        self.assertNotIn(reverse_id, returned_ids)
        self.assertTrue(all(item["seats"] > 0 for item in first_page + second_page))
        self.assertTrue(all(item["pickupDate"] == "2099-08-02" for item in first_page + second_page))
        self.assertTrue(all(item["directionCompatible"] for item in first_page + second_page))

        expected_first_ids = first_ids
        with ThreadPoolExecutor(max_workers=12) as executor:
            repeated = list(executor.map(lambda _: app.mobile_ride_posts(**query), range(36)))
        self.assertTrue(all([item["id"] for item in batch] == expected_first_ids for batch in repeated))

    def test_vehicle_visibility_by_stage(self):
        driver = {"driver_license_state": "N/A", "driver_license_plate": "ABC8078",
                  "driver_make_model": "Honda Civic", "driver_color": "Blue"}
        self.assertEqual(app.rider_vehicle_details(driver, "ACCEPTED")["acceptedVehicleNumber"], "•••8078")
        self.assertEqual(app.rider_vehicle_details(driver, "EN_ROUTE")["acceptedVehicleNumber"], "ABC8078")
        for status in ("PENDING", "CANCELLED", "DECLINED", "COMPLETED", "NO_SHOW"):
            self.assertEqual(app.rider_vehicle_details(driver, status), {})
        driver["driver_license_plate"] = "1234"
        self.assertEqual(app.rider_vehicle_details(driver, "ACCEPTED")["acceptedVehicleNumber"], "•••")

    @patch.object(app, "send_mobile_push_for_users")
    def test_accept_decline_status_and_pickup_pin_flow(self, mock_push):
        with app.db() as con:
            second_driver_id = self.insert_user(con, "Driver Two", "driver-two@example.com")
            driver_photo = f"r2://{app.R2_BUCKET_NAME}/avatars/driver-two.jpg"
            con.execute("UPDATE users SET profile_photo_url = ? WHERE id = ?", (driver_photo, second_driver_id))
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            accepted_driver_offer = self.insert_ride(
                con, second_driver_id, "CARPOOL_OFFER",
                "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                license_plate="LOAD02", license_state="CO", vehicle_make_model="Honda Civic", vehicle_color="Blue",
            )
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            with patch.object(app, "google_route_totals", return_value=None):
                dispatch = app.create_ride_dispatch_notifications(con, request, self.rider_id)
            request_public_id = request["public_id"]
            notifications = con.execute(
                "SELECT * FROM ride_dispatch_notifications ORDER BY driver_user_id"
            ).fetchall()

        self.assertEqual(dispatch["notifiedCount"], 2)
        self.assertEqual(set(dispatch["driverUserIds"]), {self.driver_id, second_driver_id})
        self.assertEqual(len(notifications), 2)
        first_driver = int(notifications[0]["driver_user_id"])
        second_driver = int(notifications[1]["driver_user_id"])

        status_code, declined = app.apply_ride_dispatch_action(first_driver, request_public_id, "DECLINE")
        self.assertEqual(status_code, 200)
        self.assertEqual(declined["ride"]["dispatchStatus"], "DECLINED")
        self.assertEqual(mock_push.call_args.args[0], [self.rider_id])
        self.assertEqual(mock_push.call_args.args[3]["status"], "DECLINED")

        status_code, accepted = app.apply_ride_dispatch_action(second_driver, request_public_id, "ACCEPT")
        self.assertEqual(status_code, 200)
        self.assertEqual(accepted["ride"]["dispatchStatus"], "ACCEPTED")
        self.assertNotIn("pickupPin", accepted["ride"])
        with app.db() as con:
            con.executemany("INSERT INTO sessions (token, user_id) VALUES (?, ?)",
                            [("privacy-rider", self.rider_id), ("privacy-driver", second_driver)])
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def activity(token):
            code, result = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)
            self.assertEqual(code, 200, result)
            return next(item for item in result["rides"] if item["id"] == request_public_id)

        initial = activity("privacy-rider")
        self.assertEqual(initial["ownerPhotoUrl"], app.avatar_delivery_path(driver_photo, second_driver_id))
        self.assertTrue(initial["ownerPhotoUrl"].startswith(f"/api/chat/notification-avatar?user={second_driver_id}&v="))
        self.assertNotIn(driver_photo, json.dumps(initial))
        self.assertEqual(initial["acceptedVehicleNumber"], "•••AD02")
        self.assertEqual(initial["acceptedVehicleMakeModel"], "Honda Civic")
        self.assertEqual(initial["acceptedVehicleColor"], "Blue")
        self.assertNotIn("LOAD02", json.dumps(initial))
        self.assertNotIn("acceptedVehiclePlate", initial)
        self.assertNotIn("pickupPin", initial)
        self.assertNotIn("pickupPin", activity("privacy-driver"))
        self.assertGreaterEqual(accepted["ride"]["routeDeviationMinutes"], 0)
        self.assertEqual(accepted["ride"]["origin"], "Littleton, CO")
        self.assertEqual(accepted["ride"]["destination"], "Colorado Springs, CO")
        self.assertAlmostEqual(accepted["ride"]["originLat"], POINTS["Littleton, CO"]["lat"], places=4)
        self.assertAlmostEqual(accepted["ride"]["originLng"], POINTS["Littleton, CO"]["lng"], places=4)
        self.assertAlmostEqual(accepted["ride"]["destinationLat"], POINTS["Colorado Springs, CO"]["lat"], places=4)
        self.assertAlmostEqual(accepted["ride"]["destinationLng"], POINTS["Colorado Springs, CO"]["lng"], places=4)
        self.assertEqual(accepted["ride"]["matchedRideId"], accepted_driver_offer["public_id"])
        self.assertEqual(accepted["ride"]["matchedRouteOrigin"], "300 East 17th Ave, Denver, CO")
        self.assertEqual(accepted["ride"]["matchedRouteDestination"], "Colorado Springs, CO")
        self.assertAlmostEqual(accepted["ride"]["matchedRouteOriginLat"], POINTS["300 East 17th Ave, Denver, CO"]["lat"], places=4)
        self.assertAlmostEqual(accepted["ride"]["matchedRouteOriginLng"], POINTS["300 East 17th Ave, Denver, CO"]["lng"], places=4)
        self.assertAlmostEqual(accepted["ride"]["matchedRouteDestinationLat"], POINTS["Colorado Springs, CO"]["lat"], places=4)
        self.assertAlmostEqual(accepted["ride"]["matchedRouteDestinationLng"], POINTS["Colorado Springs, CO"]["lng"], places=4)
        self.assertEqual(mock_push.call_args.args[3]["status"], "ACCEPTED")

        with app.db() as con:
            statuses = {
                int(row["driver_user_id"]): row["status"]
                for row in con.execute("SELECT driver_user_id, status FROM ride_dispatch_notifications").fetchall()
            }
            request_status = con.execute("SELECT status FROM ride_posts WHERE public_id = ?", (request_public_id,)).fetchone()["status"]
        self.assertEqual(statuses[first_driver], "DECLINED")
        self.assertEqual(statuses[second_driver], "ACCEPTED")
        self.assertEqual(request_status, "ACCEPTED")

        with app.db() as con:
            con.execute(
                """
                UPDATE ride_dispatch_notifications
                SET driver_lat = ?, driver_lng = ?, driver_location_updated_at = CURRENT_TIMESTAMP
                WHERE request_ride_post_id = (SELECT id FROM ride_posts WHERE public_id = ?)
                  AND driver_user_id = ?
                """,
                (39.7001, -104.9002, request_public_id, second_driver),
            )

        code, result = self.request_json(server, "POST", "/api/mobile/rides", "privacy-driver", {
            "rideId": accepted_driver_offer["public_id"], "rideType": "CARPOOL_OFFER",
            "origin": "Denver, CO", "originLat": 39.7392, "originLng": -104.9903,
            "destination": "Boulder, CO", "destinationLat": 40.015, "destinationLng": -105.2705,
            "pickupDate": "2099-08-02", "pickupTime": "8:00 AM", "vehicleMakeModel": "Toyota Camry",
            "licensePlate": "TEST123", "licenseState": "CO", "seats": 4,
        })
        self.assertEqual(code, 409, result)
        self.assertIn("confirmed", result["error"])
        pickup_pin = ""
        for action, expected in (
            ("EN_ROUTE", "EN_ROUTE"),
            ("ARRIVED", "ARRIVED"),
            ("START_RIDE", "IN_PROGRESS"),
            # After boarding, the active rider completes directly. ARRIVED
            # and a second EN_ROUTE are pickup-only transitions.
            ("COMPLETED", "COMPLETED"),
        ):
            status_code, response = self.request_json(
                server, "POST", "/api/mobile/rides/dispatch", "privacy-driver",
                {"rideId": request_public_id, "action": action,
                 "pickupPin": pickup_pin if action == "START_RIDE" else ""},
            )
            self.assertEqual(status_code, 200, response)
            self.assertEqual(response["ride"]["dispatchStatus"], expected)
            rider = activity("privacy-rider")
            driver = activity("privacy-driver")
            if expected == "ARRIVED" and rider["dispatchPhase"] == "PICKUP":
                pickup_pin = rider["pickupPin"]
                self.assertEqual(pickup_pin, app.ride_pickup_pin(request_public_id, second_driver))
                wrong_pin = "0000" if pickup_pin != "0000" else "1111"
                code, _ = self.request_json(server, "POST", "/api/mobile/rides/dispatch", "privacy-driver",
                    {"rideId": request_public_id, "action": "START_RIDE", "pickupPin": wrong_pin})
                self.assertEqual(code, 400)
            else:
                self.assertNotIn("pickupPin", rider)
            self.assertNotIn("pickupPin", response["ride"])
            self.assertNotIn("pickupPin", driver)
            if expected == "COMPLETED":
                self.assertFalse(any(key.startswith("acceptedVehicle") for key in rider))
            else:
                self.assertEqual(rider["acceptedVehicleNumber"], "CO LOAD02")
            self.assertEqual(response["ride"]["origin"], "Littleton, CO")
            self.assertEqual(response["ride"]["destination"], "Colorado Springs, CO")
            self.assertEqual(mock_push.call_args.args[3]["status"], expected)
            if expected == "EN_ROUTE":
                self.assertIn("Driver is ", mock_push.call_args.args[2])

                self.assertIn(" from pickup.", mock_push.call_args.args[2])
            if expected == "ARRIVED":
                self.assertIn("Vehicle: CO LOAD02.", mock_push.call_args.args[2])
                self.assertNotIn("Destination is ", mock_push.call_args.args[2])
            with app.db() as con:
                active_location_row = con.execute(
                    """
                    SELECT driver_lat, driver_lng, driver_location_updated_at
                    FROM ride_dispatch_notifications notifications
                    JOIN ride_posts requests ON requests.id = notifications.request_ride_post_id
                    WHERE requests.public_id = ?
                      AND notifications.driver_user_id = ?
                      AND notifications.status IN ('ACCEPTED', 'EN_ROUTE', 'ARRIVED')
                      AND requests.user_id = ?
                    LIMIT 1
                    """,
                    (request_public_id, second_driver, self.rider_id),
                ).fetchone()
            # After the pickup handoff, a single-rider trip immediately
            # enters its fixed drop-off leg.  The API response remains
            # IN_PROGRESS for the handoff action, while the dispatch itself
            # is EN_ROUTE to the agreed destination and keeps location
            # sharing active until COMPLETED.
            if expected in {"EN_ROUTE", "ARRIVED", "IN_PROGRESS"}:
                self.assertIsNotNone(active_location_row)
                with app.db() as con:
                    con.execute(
                        """
                        UPDATE ride_dispatch_notifications
                        SET driver_lat = ?, driver_lng = ?, driver_location_updated_at = CURRENT_TIMESTAMP
                        WHERE request_ride_post_id = (SELECT id FROM ride_posts WHERE public_id = ?)
                          AND driver_user_id = ?
                        """,
                        (39.7001, -104.9002, request_public_id, second_driver),
                    )
                    rider_visible_location = con.execute(
                        """
                        SELECT driver_lat, driver_lng, driver_location_updated_at
                        FROM ride_dispatch_notifications notifications
                        JOIN ride_posts requests ON requests.id = notifications.request_ride_post_id
                        WHERE requests.public_id = ?
                          AND notifications.status IN ('ACCEPTED', 'EN_ROUTE', 'ARRIVED')
                          AND requests.user_id = ?
                        LIMIT 1
                        """,
                        (request_public_id, self.rider_id),
                    ).fetchone()
                self.assertIsNotNone(rider_visible_location)
                self.assertAlmostEqual(float(rider_visible_location["driver_lat"]), 39.7001, places=4)
                self.assertAlmostEqual(float(rider_visible_location["driver_lng"]), -104.9002, places=4)
                self.assertTrue(rider_visible_location["driver_location_updated_at"])
            else:
                self.assertIsNone(active_location_row)

        status_code, response = app.apply_ride_dispatch_action(second_driver, request_public_id, "DECLINE")
        self.assertEqual(status_code, 409)
        self.assertIn("Cannot change ride request", response["error"])
        self.assertGreaterEqual(mock_push.call_count, 7)

    @patch.object(app, "send_mobile_push_for_users")
    @patch.object(app, "google_route_totals", return_value=None)
    def test_driver_cancellation_redispatches_to_previously_expired_matches(self, _mock_routes, mock_push):
        """A driver withdrawal must reopen alternatives hidden by acceptance."""
        with app.db() as con:
            alternate_driver = self.insert_user(con, "Driver Alternate", "driver-alternate@example.com")
            first_offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO")
            second_offer = self.insert_ride(con, alternate_driver, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            app.create_ride_dispatch_notifications(con, request, self.rider_id)

        status_code, _accepted = app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")
        self.assertEqual(status_code, 200)
        with app.db() as con:
            alternate_status = con.execute(
                "SELECT status FROM ride_dispatch_notifications WHERE request_ride_post_id = ? AND driver_ride_post_id = ?",
                (request["id"], second_offer["id"]),
            ).fetchone()["status"]
        self.assertEqual(alternate_status, "EXPIRED")

        status_code, _cancelled = app.apply_ride_dispatch_action(
            self.driver_id, request["public_id"], "CANCELLED", cancellation_reason="Vehicle issue"
        )
        self.assertEqual(status_code, 200)
        with app.db() as con:
            statuses = {
                int(row["driver_user_id"]): row["status"]
                for row in con.execute(
                    "SELECT driver_user_id, status FROM ride_dispatch_notifications WHERE request_ride_post_id = ?",
                    (request["id"],),
                )
            }
            request_status = con.execute("SELECT status FROM ride_posts WHERE id = ?", (request["id"],)).fetchone()["status"]
        self.assertEqual(statuses[self.driver_id], "CANCELLED")
        self.assertEqual(statuses[alternate_driver], "PENDING")
        self.assertEqual(request_status, "ACTIVE")
        self.assertIn([alternate_driver], [call.args[0] for call in mock_push.call_args_list])

    @patch.object(app, "send_mobile_push_for_users")
    def test_rider_can_fetch_live_driver_location_through_mobile_api(self, _mock_push):
        driver_token = "driver-location-token"
        rider_token = "rider-location-token"
        outsider_token = "outsider-location-token"
        with app.db() as con:
            outsider_id = self.insert_user(con, "Outsider", "outsider-location@example.com")
            con.executemany(
                "INSERT INTO sessions (token, user_id) VALUES (?, ?)",
                ((driver_token, self.driver_id), (rider_token, self.rider_id), (outsider_token, outsider_id)),
            )
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            with patch.object(app, "google_route_totals", return_value=None):
                app.create_ride_dispatch_notifications(con, request, self.rider_id)
            request_public_id = request["public_id"]

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_public_id, "ACCEPT")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_public_id, "EN_ROUTE")[0], 200)

        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, pending = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)
            self.assertEqual(status, 200)
            self.assertFalse(pending["available"])
            self.assertEqual(pending["status"], "EN_ROUTE")

            status, updated = self.request_json(
                server,
                "POST",
                "/api/mobile/rides/driver-location",
                driver_token,
                {"rideId": request_public_id, "latitude": 39.7001, "longitude": -104.9002},
            )
            self.assertEqual(status, 200)
            self.assertEqual(updated["location"]["status"], "EN_ROUTE")
            def upload_fix(age):
                return self.request_json(server, "POST", "/api/mobile/rides/driver-location", driver_token, {
                    "rideId": request_public_id, "latitude": 39.7001, "longitude": -104.9002,
                    "capturedAtMs": int((app.time.time() - age) * 1000),
                })
            self.assertTrue(upload_fix(20)[1]["ignored"])
            self.assertEqual(upload_fix(120)[0], 400)
            self.assertEqual(upload_fix(-120)[0], 400)
            with app.db() as con:
                con.execute("UPDATE ride_dispatch_notifications SET driver_location_updated_at = datetime('now', '-5 minutes')")
            self.assertEqual(upload_fix(25)[0], 200)
            fix = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)[1]
            self.assertGreaterEqual(fix["location"]["ageSeconds"], 25)
            self.assertEqual(upload_fix(0)[0], 200)
            with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/follow-trip") as page:
                self.assertIn(b"/api/trip-status", page.read())
                self.assertEqual(page.headers["Referrer-Policy"], "no-referrer")
            share_path = "/api/mobile/rides/share"
            def share(token, stop=False):
                return self.request_json(server, "POST", share_path, token, {"rideId": request_public_id, "stop": stop})
            def follow(token):
                return self.request_json(server, "POST", "/api/trip-status", "", {"token": token})
            self.assertEqual(share(outsider_token)[0], 404)
            self.assertEqual(follow("invalid")[0], 404)
            rider_link = share(rider_token)[1]["token"]
            self.assertEqual(follow(rider_link)[1], {"ok": True, "status": "Heading to pickup"})
            driver_link = share(driver_token)[1]["token"]
            self.assertEqual(follow(driver_link)[1]["point"], [39.7, -104.9])
            new_link = share(driver_token)[1]["token"]
            self.assertEqual(follow(driver_link)[0], 404)
            self.assertEqual(share(driver_token, True)[0], 200)
            self.assertEqual(follow(new_link)[0], 404)
            self.assertEqual(follow(rider_link)[0], 200)

            # Neither device has refreshed Activity yet. Both pickup deadlines
            # must still apply to sharing and to the underlying location feed.
            for kind in ("CARPOOL_OFFER", "CARPOOL_REQUEST"):
                with app.db() as con:
                    post = con.execute("SELECT id,pickup_date,start_date FROM ride_posts WHERE ride_type=?", (kind,)).fetchone()
                    con.execute("UPDATE ride_posts SET pickup_date='2020-01-01',start_date='2020-01-01' WHERE id=?", (post["id"],))
                self.assertEqual(follow(rider_link)[0], 404)
                self.assertEqual(share(driver_token)[0], 404)
                self.assertEqual(self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)[0], 404)
                self.assertEqual(self.request_json(server, "POST", "/api/mobile/rides/driver-location", driver_token,
                                                  {"rideId": request_public_id, "latitude": 39.7, "longitude": -104.9})[0], 409)
                with app.db() as con:
                    con.execute("UPDATE ride_posts SET pickup_date=?, start_date=? WHERE id=?",
                                (post["pickup_date"], post["start_date"], post["id"]))

            status, visible = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)
            self.assertEqual(status, 200)
            self.assertTrue(visible["available"])
            self.assertAlmostEqual(visible["location"]["latitude"], 39.7001, places=4)
            self.assertAlmostEqual(visible["location"]["longitude"], -104.9002, places=4)
            self.assertIn("ageSeconds", visible["location"])
            self.assertIn("trip", visible)
            self.assertIsNotNone(visible["trip"])
            self.assertGreater(float(visible["trip"]["distanceMiles"]), 0)
            # A route provider may be unavailable; the API may expose a
            # direct distance in that case but must not fabricate an ETA.
            if visible["trip"]["source"] == "STRAIGHT_LINE":
                self.assertIsNone(visible["trip"]["etaMinutes"])
            else:
                self.assertGreaterEqual(int(visible["trip"]["etaMinutes"]), 1)

            with app.db() as con:
                con.execute("UPDATE ride_dispatch_notifications SET driver_location_updated_at = datetime('now', '-5 minutes')")
            status, stale = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)
            self.assertTrue(stale["stale"])
            self.assertIsNone(stale["trip"])
            expired_link = share(driver_token)[1]["token"]
            last_known = follow(expired_link)[1]
            self.assertEqual(last_known["point"], [39.7, -104.9])
            self.assertGreaterEqual(last_known["age"], 300)
            with app.db() as con:
                con.execute("UPDATE trip_shares SET expires_at=0 WHERE owner_id=?", (self.driver_id,))
            self.assertEqual(follow(expired_link)[0], 404)

            status, blocked = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", outsider_token)
            self.assertEqual(status, 404)
            self.assertFalse(blocked["ok"])

            self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_public_id, "ARRIVED")[0], 200)
            status, arrived_visible = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)
            self.assertEqual(status, 200)
            self.assertTrue(arrived_visible["available"])
            self.assertEqual(arrived_visible["status"], "ARRIVED")

            pickup_pin = app.ride_pickup_pin(request_public_id, self.driver_id)
            # The driver owns the physical handoff after arrival. A rider can
            # read the pickup PIN, but cannot advance the trip themselves.
            self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_public_id, "START_RIDE", pickup_pin=pickup_pin)[0], 200)
            with app.db() as con:
                con.execute("UPDATE ride_dispatch_notifications SET driver_location_updated_at=datetime('now')")
            shared = follow(rider_link)[1]
            self.assertRegex(shared["status"], r"^Your stop is next( · [0-9]+ min)?$")
            self.assertEqual(set(shared), {"ok", "status", "point", "age"})
            # Simulate a long drive, including a refresh after the pickup grace period.
            with app.db() as con:
                con.execute("UPDATE ride_posts SET pickup_date='2020-01-01', start_date='2020-01-01'")
                self.assertEqual(app.expire_stale_ride_dispatches(con), 0)
            for token in (driver_token, rider_token):
                status, result = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", token)
                self.assertIn(request_public_id, [item["id"] for item in result["rides"]])
                item = next(item for item in result["rides"] if item["id"] == request_public_id)
                self.assertEqual(item["dispatchPhase"], "DROPOFF")
                self.assertFalse(item["isExpired"])
                self.assertNotIn("pickupPin", item)
            # A boarded rider is routed through the fixed destination stop
            # before completion. This is the same state machine used for a
            # multi-rider run; a single rider simply has one drop-off.
            self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_public_id, "COMPLETED")[0], 200)
            self.assertEqual(follow(rider_link)[0], 404)
            status, completed = self.request_json(server, "GET", f"/api/mobile/rides/driver-location?rideId={request_public_id}", rider_token)
            self.assertEqual(status, 404)
            self.assertFalse(completed["ok"])
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

    @patch.object(app, "notify_driver_arrival_check")
    @patch.object(app, "notify_ride_driver_proximity")
    @patch.object(app, "send_mobile_push_for_users")
    def test_starting_pickup_promotes_only_next_rider_and_tracks_that_eta(self, mock_push, mock_proximity, mock_arrival_check):
        """A multi-passenger offer has one active pickup, never many ARRIVED cards."""
        driver_token = "driver-sequence-token"
        with app.db() as con:
            rider_two_id = self.insert_user(con, "Rider Two", "rider-two@example.com")
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (driver_token, self.driver_id))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=3)
            # Keep the fixture explicit: this flow needs capacity for both
            # riders regardless of defaults used by older seed helpers.
            con.execute("UPDATE ride_posts SET seats = 3 WHERE id = ?", (int(offer["id"]),))
            first_request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            second_request = self.insert_ride(con, rider_two_id, "CARPOOL_REQUEST", "Englewood, CO", "Colorado Springs, CO")
            con.execute("UPDATE ride_posts SET seats = 1 WHERE id IN (?, ?)", (int(first_request["id"]), int(second_request["id"])))
            for request in (first_request, second_request):
                con.execute(
                    """
                    INSERT INTO ride_dispatch_notifications
                    (request_ride_post_id, driver_ride_post_id, driver_user_id, status)
                    VALUES (?, ?, ?, 'PENDING')
                    """,
                    (int(request["id"]), int(offer["id"]), self.driver_id),
                )

        for request in (first_request, second_request):
            accepted = app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")
            self.assertEqual(accepted[0], 200, accepted)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first_request["public_id"], "EN_ROUTE")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first_request["public_id"], "ARRIVED")[0], 200)
        first_pin = app.ride_pickup_pin(first_request["public_id"], self.driver_id)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first_request["public_id"], "START_RIDE", pickup_pin=first_pin)[0], 200)

        with app.db() as con:
            dispatches = {
                row["request_ride_post_id"]: row
                for row in con.execute(
                    "SELECT id, request_ride_post_id, status FROM ride_dispatch_notifications WHERE driver_ride_post_id = ?",
                    (int(offer["id"]),),
                ).fetchall()
            }
        first_dispatch = dispatches[int(first_request["id"])]
        second_dispatch = dispatches[int(second_request["id"])]
        self.assertEqual(first_dispatch["status"], "IN_PROGRESS")
        self.assertEqual(second_dispatch["status"], "EN_ROUTE")
        self.assertTrue(any(
            call.args[0] == [rider_two_id] and call.args[1] == "Your carpool driver is on the way"
            for call in mock_push.call_args_list
        ))

        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, updated = self.request_json(
                server, "POST", "/api/mobile/rides/driver-location", driver_token,
                {"rideId": first_request["public_id"], "latitude": 39.64, "longitude": -104.99},
            )
            self.assertEqual(status, 200, updated)
            self.assertEqual(updated["location"]["status"], "IN_PROGRESS")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

        # Reporting through the just-boarded ride must evaluate ETA alerts for
        # rider two, who is now the only active EN_ROUTE pickup.
        mock_proximity.assert_called_once_with(int(second_dispatch["id"]), 39.64, -104.99)
        mock_arrival_check.assert_called_once_with(int(second_dispatch["id"]), 39.64, -104.99)

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_repeat_booking_dates(self, push, routes):
        with app.db() as con:
            con.executemany("INSERT INTO sessions(token,user_id) VALUES (?,?)",
                            [("rd", self.driver_id), ("rr", self.rider_id)])
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        path = "/api/mobile/rides"
        trip = {"city":"Denver, CO", "pickupTime":"8:00 AM", "pickupDate":"2099-08-02"}
        for field, city in (("origin","Denver, CO"),("destination","Colorado Springs, CO")):
            trip.update({field:city,field+"Lat":POINTS[city]["lat"],field+"Lng":POINTS[city]["lng"]})
        def post(who, body, suffix="", expected=200):
            code, data = self.request_json(server, "POST", path+suffix, who, body)
            self.assertEqual(code, expected, data)
            return data
        listing = dict(trip,rideType="CARPOOL_OFFER", seats=1, approvalRequired=True,
                       vehicleMakeModel="Test Car", licensePlate="TEST123", roundTrip=True,
                       returnDate="2099-08-02", returnTime="5:00 PM",
                       recurrenceDates=["2099-08-03","2099-08-04","2099-08-05"])
        post("rd", listing, expected=201)
        def dates():
            query = urllib.parse.urlencode(dict(trip,type="CARPOOL_OFFER"))
            return self.request_json(server,"GET",path+"?"+query,"rr")[1]["rides"][0]["repeatDates"]
        ids = [r["id"] for r in dates()]
        self.assertEqual(len(ids),4)
        booking = dict(trip, rideType="CARPOOL_REQUEST", seats=1, selectedDriverOfferId=ids[0])
        post("rr",dict(booking,repeatOfferIds=[ids[0],"fake"]),expected=409)
        with app.db() as con:
            self.assertEqual(con.execute("SELECT count(*) FROM ride_posts WHERE ride_type='CARPOOL_REQUEST'").fetchone()[0],0)
        push.reset_mock()
        post("rr",dict(booking,repeatOfferIds=ids),expected=201)
        push.assert_called_once()
        def grouped(who):
            return sorted([r for r in self.request_json(server,"GET",path+"/activity/summary?limit=80&offset=0",who)[1]["rides"]
                           if r.get("requestGroup")],key=lambda r:r["pickupDate"])
        items = grouped("rd")
        self.assertEqual(len(items),4)
        group = items[0]["requestGroup"]
        keys = [r["id"] for r in items]
        def decide(who, action, chosen, expected=200):
            return post(who,dict(requestGroup=group,rideIds=chosen,action=action),"/dispatch",expected)
        decide("rr","ACCEPT",keys,403)
        push.reset_mock()
        self.assertEqual(decide("rd","ACCEPT",keys[:3])["updated"],keys[:3])
        push.assert_called_once()
        self.assertEqual([r["availableSeats"] for r in dates()],[0,0,0,1])
        self.assertEqual(len(grouped("rr")),4)
        decide("rd","DECLINE",keys[3:])
        decide("rr","RIDER_CANCELLED",keys[:2])
        self.assertEqual([r["availableSeats"] for r in dates()],[1,1,0,1])

        # A stale selection must roll back earlier instant bookings when a later day is full.
        with app.db() as con:
            other = self.insert_user(con,"Other rider","other-repeat@example.com")
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('other-repeat',?)",(other,))
            con.execute("UPDATE ride_posts SET approval_required=0 WHERE ride_type='CARPOOL_OFFER'")
        push.reset_mock()
        post("other-repeat",dict(booking,repeatOfferIds=ids[:3]),expected=409)
        push.assert_not_called()
        self.assertEqual([r["availableSeats"] for r in dates()],[1,1,0,1])
        result = post("other-repeat",dict(booking,repeatOfferIds=[ids[0],ids[3]]),expected=201)
        self.assertTrue(result["dispatch"]["instantAccepted"])
        push.assert_called_once()
        self.assertEqual([r["availableSeats"] for r in dates()],[0,1,0,0])
        other_items = grouped("other-repeat")
        self.assertEqual(len(other_items),2)
        group = other_items[0]["requestGroup"]
        other_keys = [r["id"] for r in other_items]
        self.assertEqual(decide("rd","CANCELLED",other_keys)["updated"],other_keys)
        self.assertEqual([r["availableSeats"] for r in dates()],[1,1,0,1])

    def segment_fixture(self, capacity=1):
        a, b, c = "Denver, CO", "Colorado Springs, CO", "Pueblo, CO"
        with app.db() as con:
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", a, c, seats=capacity)
            requests = []
            for index, (start, end) in enumerate(((a, b), (b, c), (a, c), (b, c))):
                user = self.insert_user(con, f"Passenger {index}", f"leg-{index}@example.com")
                trip = self.insert_ride(con, user, "CARPOOL_REQUEST", start, end, seats=1)
                con.execute("""INSERT INTO ride_dispatch_notifications
                    (request_ride_post_id, driver_ride_post_id, driver_user_id, status, booking_kind)
                    VALUES (?, ?, ?, 'PENDING', 'REQUEST')""", (trip["id"], offer["id"], self.driver_id))
                requests.append(trip)
        return offer, requests

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_segment_match_and_instant_booking(self, _push, _routes):
        offer, (first, second, through, _) = self.segment_fixture()
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "ACCEPT")[0], 200)
        with app.db() as con:
            con.execute("UPDATE ride_posts SET approval_required=0 WHERE id=?", (offer["id"],))
            con.execute("UPDATE ride_dispatch_notifications SET booking_kind='MATCH' WHERE status='PENDING'")
            def stale(row):
                return app.queued_carpool_status_is_stale(con, {
                    "type": "CARPOOL_MATCH", "rideId": offer["public_id"], "requestId": row["public_id"]})
            self.assertTrue(stale(through))
            self.assertFalse(stale(second))
            result = app.create_ride_dispatch_notifications(con, second, second["user_id"], offer["id"], allow_instant_accept=True)
            self.assertTrue(result["instantAccepted"], result)
            self.assertTrue(stale(second))
            plan = con.execute("""SELECT request_ride_post_id,stop_order FROM ride_dispatch_notifications
                WHERE status='ACCEPTED' ORDER BY stop_order""").fetchall()
            self.assertEqual([tuple(r) for r in plan], [(first["id"], 1), (second["id"], 2)])

    @patch.object(app, "send_mobile_push_for_users")
    def test_segment_handoff(self, _push):
        offer, (first, second, through, duplicate) = self.segment_fixture()

        def act(row, action, expected=200):
            code, body = app.apply_ride_dispatch_action(self.driver_id, row["public_id"], action,
                pickup_pin=app.ride_pickup_pin(row["public_id"], self.driver_id))
            self.assertEqual(code, expected, body)
            return body

        act(first, "ACCEPT")
        act(through, "ACCEPT", 409)
        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(lambda r: app.apply_ride_dispatch_action(
                self.driver_id, r["public_id"], "ACCEPT")[0], [second, duplicate]))
        self.assertEqual(sorted(codes), [200, 409])
        if codes[0] != 200:
            second = duplicate
        act(second, "EN_ROUTE", 409)
        act(first, "EN_ROUTE")
        act(first, "ARRIVED")
        act(first, "START_RIDE")
        with app.db() as con:
            con.execute("UPDATE ride_posts SET pickup_date='2020-01-01'")
            app.expire_stale_ride_dispatches(con)
            waiting = con.execute("SELECT * FROM ride_dispatch_notifications WHERE request_ride_post_id=?", (second["id"],)).fetchone()
            self.assertEqual(waiting["status"], "ACCEPTED")
            self.assertTrue(app.live_dispatch_current(con, waiting))
            self.assertEqual(app.trip_push.rider_plan(con, waiting["id"])["before"], 1)
        self.assertFalse(act(first, "COMPLETED")["ride"]["tripCompleted"])
        with app.db() as con:
            self.assertTrue(app.carpool_availability(con, [offer["public_id"]])[offer["public_id"]]["bookingClosed"])
        act(second, "ARRIVED")
        act(second, "START_RIDE")
        self.assertTrue(act(second, "COMPLETED")["ride"]["tripCompleted"])

    @patch.object(app, "send_mobile_push_for_users")
    def test_segment_search_and_refresh(self, _push):
        offer, (first, second, through, extra) = self.segment_fixture(4)
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def check(row, expected):
            coords = {k: row[k] for k in ("origin_lat", "origin_lng", "destination_lat", "destination_lng")}
            path = "/api/mobile/rides"
            query = dict(coords, origin=row["origin_label"], destination=row["destination_label"],
                         pickupDate=row["pickup_date"], type="CARPOOL_OFFER")
            result = self.request_json(server, "GET", path + "?" + urllib.parse.urlencode(query))[1]
            self.assertEqual(result["rides"][0]["availableSeats"], expected)
            poll = path + "/availability?" + urllib.parse.urlencode(dict(coords, id=offer["public_id"]))
            self.assertEqual(self.request_json(server, "GET", poll)[1]["offers"][offer["public_id"]]["availableSeats"], expected)

        def change(row, action="ACCEPT"):
            status, body = app.apply_ride_dispatch_action(self.driver_id, row["public_id"], action)
            self.assertEqual(status, 200, body)

        change(first)
        check(second, 4)
        change(second)
        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('legs-driver',?)", (self.driver_id,))
        activity = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", "legs-driver")[1]
        stops = {r["id"]: (r.get("itineraryPickup"), r.get("itineraryDropoff")) for r in activity["rides"]}
        self.assertEqual(stops[first["public_id"]], (1, 2))
        self.assertEqual(stops[second["public_id"]], (2, 3))
        check(through, 3)
        change(through)
        check(through, 2)
        with app.db() as con:
            con.execute("UPDATE ride_posts SET seats=2 WHERE id=?", (extra["id"],))
        change(extra)
        check(first, 2)
        check(second, 0)
        check(through, 0)
        change(extra, "CANCELLED")
        check(second, 2)
        check(first, 2)

    @patch.object(app, "send_mobile_push_for_users")
    def test_final_pickup_starts_ordered_dropoff_loop(self, mock_push):
        """After pickup N, the next operational stop becomes destination 1."""
        with app.db() as con:
            rider_two_id = self.insert_user(con, "Dropoff Rider", "dropoff-rider@example.com")
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=3)
            con.execute("UPDATE ride_posts SET seats = 3 WHERE id = ?", (int(offer["id"]),))
            first = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Aurora, CO")
            second = self.insert_ride(con, rider_two_id, "CARPOOL_REQUEST", "Englewood, CO", "Boulder, CO")
            con.execute("UPDATE ride_posts SET seats = 1 WHERE id IN (?, ?)", (int(first["id"]), int(second["id"])))
            for request in (first, second):
                con.execute(
                    "INSERT INTO ride_dispatch_notifications (request_ride_post_id, driver_ride_post_id, driver_user_id, status) VALUES (?, ?, ?, 'PENDING')",
                    (int(request["id"]), int(offer["id"]), self.driver_id),
                )
        for request in (first, second):
            accept_status, accept_response = app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")
            self.assertEqual(accept_status, 200, accept_response)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "EN_ROUTE")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "ARRIVED")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "START_RIDE", pickup_pin=app.ride_pickup_pin(first["public_id"], self.driver_id))[0], 200)
        # The first handoff automatically promoted this passenger; no second
        # EN_ROUTE action is permitted or needed.
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, second["public_id"], "ARRIVED")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, second["public_id"], "START_RIDE", pickup_pin=app.ride_pickup_pin(second["public_id"], self.driver_id))[0], 200)

        with app.db() as con:
            active = con.execute(
                "SELECT request_ride_post_id, status, journey_phase, stop_order, dropoff_order FROM ride_dispatch_notifications WHERE driver_ride_post_id = ? ORDER BY id",
                (int(offer["id"]),),
            ).fetchall()
        dropoff = next(row for row in active if row["status"] == "EN_ROUTE")
        onboard = next(row for row in active if row["status"] == "IN_PROGRESS")
        self.assertEqual(dropoff["journey_phase"], "DROPOFF")
        self.assertEqual(dropoff["dropoff_order"], 1)
        self.assertEqual(onboard["journey_phase"], "ONBOARD")
        completed_request = first if int(dropoff["request_ride_post_id"]) == int(first["id"]) else second
        remaining_request = second if completed_request is first else first

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, completed_request["public_id"], "COMPLETED")[0], 200)
        with app.db() as con:
            self.assertEqual(con.execute("SELECT status FROM ride_posts WHERE id=?", (offer["id"],)).fetchone()[0], "ACTIVE")
            self.assertEqual(con.execute("SELECT status FROM ride_posts WHERE id=?", (completed_request["id"],)).fetchone()[0], "COMPLETED")
            second_active = con.execute(
                "SELECT status, journey_phase, stop_order, dropoff_order FROM ride_dispatch_notifications WHERE request_ride_post_id = ?",
                (int(remaining_request["id"]),),
            ).fetchone()
        self.assertEqual(second_active["status"], "EN_ROUTE")
        self.assertEqual(second_active["journey_phase"], "DROPOFF")
        # The completed stop is removed from the remaining itinerary, so the
        # next destination is renumbered as the first remaining drop-off.
        self.assertEqual(second_active["dropoff_order"], 1)
        self.assertTrue(any(call.args[1] == "Your destination is next" for call in mock_push.call_args_list))

        final_status, final_payload = app.apply_ride_dispatch_action(self.driver_id, remaining_request["public_id"], "COMPLETED")
        self.assertEqual(final_status, 200, final_payload)
        self.assertTrue(final_payload["ride"]["tripCompleted"])
        self.assertEqual(final_payload["ride"]["tripPassengerCount"], 2)
        self.assertEqual(final_payload["ride"]["tripExpectedContribution"], 50.0)
        with app.db() as con:
            self.assertEqual(con.execute("SELECT status FROM ride_posts WHERE id=?", (offer["id"],)).fetchone()[0], "COMPLETED")
            self.assertFalse(app.carpool_availability(con, [offer["public_id"]]))
            remaining_active = con.execute(
                "SELECT COUNT(*) AS count FROM ride_dispatch_notifications WHERE driver_ride_post_id = ? AND status IN ('ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS')",
                (int(offer["id"]),),
            ).fetchone()
        self.assertEqual(remaining_active["count"], 0)
        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('feedback-rider', ?)", (self.rider_id,))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def rider_activity():
            rows = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", "feedback-rider")[1]["rides"]
            return next(row for row in rows if row["id"] == first["public_id"])

        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('feedback-driver', ?)", (self.driver_id,))
        finished = rider_activity()
        self.assertEqual(finished["reviewViewerId"], self.rider_id)
        self.assertEqual(finished["activityRole"], "MINE")
        self.assertEqual(finished["ownerUserId"], self.driver_id)
        self.assertEqual(finished["acceptedDriverRideId"], offer["public_id"])
        driver_rows = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", "feedback-driver")[1]["rides"]
        driver_copy = next(row for row in driver_rows if row["id"] == first["public_id"])
        self.assertEqual(driver_copy["reviewViewerId"], self.driver_id)
        self.assertEqual(driver_copy["activityRole"], "DRIVER_NOTIFICATION")
        self.assertEqual(driver_copy["ownerUserId"], self.rider_id)
        for row in (driver_copy, finished):
            self.assertEqual(row["role"], "RIDER")
            self.assertEqual(row["type"], "CARPOOL_REQUEST")
        rating_path = "/api/mobile/rides/rating"
        driver_rating = {"rideId": first["public_id"], "score": 4, "reviewedUserId": self.driver_id}
        self.assertEqual(self.request_json(server, "POST", rating_path, "feedback-driver", driver_rating)[0], 409)
        driver_rating["reviewedUserId"] = self.rider_id
        self.assertEqual(self.request_json(server, "POST", rating_path, "feedback-driver", driver_rating)[0], 200)
        finished = rider_activity()
        self.assertEqual(finished["dispatchStatus"], "COMPLETED")
        self.assertTrue(finished["dispatchRespondedAt"])
        self.assertFalse(finished["myRating"])
        payload = {"rideId": first["public_id"], "score": 5, "comment": "Private trip note", "reviewedUserId": self.driver_id}
        self.assertEqual(self.request_json(server, "POST", "/api/mobile/rides/rating", "feedback-rider", payload)[0], 200)
        self.assertEqual(rider_activity()["myRating"], 5)
        self.assertEqual(self.request_json(server, "POST", "/api/mobile/rides/rating", "feedback-rider", payload)[0], 409)


        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('second-rider', ?)", (rider_two_id,))
            note = con.execute("SELECT comment, public_comment FROM ride_ratings WHERE rater_user_id=? AND rated_user_id=?",
                               (self.rider_id, self.driver_id)).fetchone()
            self.assertEqual((note["comment"], note["public_comment"]), ("Private trip note", 0))
            chat = con.execute("INSERT INTO chat_conversations(public_id) VALUES ('conversation')").lastrowid
            for member in (self.rider_id, self.driver_id):
                con.execute("INSERT INTO chat_participants(conversation_id,user_id) VALUES (?,?)", (chat, member))
                con.execute("INSERT INTO chat_messages(conversation_id,sender_id,message_text) VALUES (?,?,'Hello')", (chat, member))
        chat_rating = {"reviewedUserId": self.driver_id, "contextType": "CHAT", "contextId": "conversation",
                       "score": 3, "comment": "Helpful reply"}
        code, result = self.request_json(server, "POST", "/api/mobile/user-rating", "feedback-rider", chat_rating)
        self.assertEqual(code, 200, result)
        self.assertEqual(result["summary"]["count"], 2)
        self.assertEqual(self.request_json(server, "POST", "/api/mobile/user-rating", "feedback-rider", chat_rating)[0], 409)
        rider_profile = self.request_json(server, "GET", f"/api/mobile/member-ratings?user_id={self.rider_id}")[1]
        self.assertEqual(rider_profile["summary"]["count"], 1)
        self.assertEqual(rider_profile["reviews"][0]["score"], 4)
        second_rating = {"rideId": second["public_id"], "score": 4, "comment": "Smooth ride", "publicComment": True}
        self.assertEqual(self.request_json(server, "POST", "/api/mobile/rides/rating", "second-rider", second_rating)[0], 200)
        path = f"/api/mobile/member-ratings?user_id={self.driver_id}"
        code, details = self.request_json(server, "GET", path)
        self.assertEqual(code, 200, details)
        self.assertEqual(details["summary"]["count"], 3)
        self.assertEqual(details["summary"]["average"], 4)
        self.assertEqual(details["breakdown"]["5"], 1)
        self.assertNotIn("Private trip note", str(details))
        self.assertCountEqual([(r["context"], r["comment"]) for r in details["reviews"]],
                              [("Chitthi", "Helpful reply"), ("Carpool ride", "Smooth ride"), ("Carpool ride", "")])
        with app.db() as con:
            con.executemany("""INSERT INTO user_ratings
                (reviewer_user_id, reviewed_user_id, context_type, context_public_id, score, comment)
                VALUES (?, ?, 'CHAT', ?, 5, ?)""",
                [(self.rider_id, self.driver_id, str(n), f"Review {n}") for n in range(30)])
        page1 = self.request_json(server, "GET", path)[1]["reviews"]
        page2 = self.request_json(server, "GET", path + "&offset=30")[1]["reviews"]
        self.assertEqual((len(page1), len(page2)), (30, 3))
        self.assertEqual(len({row["comment"] for row in page1 + page2}), 33)

    @patch.object(app, "send_mobile_push_for_users")
    def test_cancelling_future_rider_replans_without_moving_active_pickup(self, _mock_push):
        """Late cancellation removes only a future stop, never the locked one."""
        with app.db() as con:
            rider_two_id = self.insert_user(con, "Future Rider", "future-rider@example.com")
            rider_three_id = self.insert_user(con, "Later Rider", "later-rider@example.com")
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=4)
            con.execute("UPDATE ride_posts SET seats = 4 WHERE id = ?", (int(offer["id"]),))
            first = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            second = self.insert_ride(con, rider_two_id, "CARPOOL_REQUEST", "Englewood, CO", "Colorado Springs, CO")
            third = self.insert_ride(con, rider_three_id, "CARPOOL_REQUEST", "Aurora, CO", "Colorado Springs, CO")
            for request in (first, second, third):
                con.execute("UPDATE ride_posts SET seats = 1 WHERE id = ?", (int(request["id"]),))
                con.execute(
                    "INSERT INTO ride_dispatch_notifications (request_ride_post_id, driver_ride_post_id, driver_user_id, status) VALUES (?, ?, ?, 'PENDING')",
                    (int(request["id"]), int(offer["id"]), self.driver_id),
                )
        for request in (first, second, third):
            self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "EN_ROUTE")[0], 200)

        with app.db() as con:
            before = con.execute(
                "SELECT stop_order FROM ride_dispatch_notifications WHERE request_ride_post_id = ?",
                (int(first["id"]),),
            ).fetchone()
        self.assertEqual(before["stop_order"], 1)

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, second["public_id"], "CANCELLED")[0], 200)
        with app.db() as con:
            rows = {
                row["request_ride_post_id"]: row
                for row in con.execute(
                    "SELECT request_ride_post_id, status, stop_order FROM ride_dispatch_notifications WHERE driver_ride_post_id = ?",
                    (int(offer["id"]),),
                ).fetchall()
            }
        self.assertEqual(rows[int(first["id"])]["status"], "EN_ROUTE")
        self.assertEqual(rows[int(first["id"])]["stop_order"], 1)
        self.assertEqual(rows[int(second["id"])]["status"], "CANCELLED")
        self.assertEqual(rows[int(third["id"])]["status"], "ACCEPTED")
        self.assertEqual(rows[int(third["id"])]["stop_order"], 2)

    @patch.object(app, "send_mobile_push_for_users")
    def test_cancelling_active_pickup_promotes_next_persisted_pickup(self, mock_push):
        """Cancelling pickup one must promote pickup two without a dead end."""
        with app.db() as con:
            rider_two_id = self.insert_user(con, "Next Rider", "next-rider@example.com")
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=3)
            first = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            second = self.insert_ride(con, rider_two_id, "CARPOOL_REQUEST", "Englewood, CO", "Colorado Springs, CO")
            for request in (first, second):
                con.execute("UPDATE ride_posts SET seats = 1 WHERE id = ?", (int(request["id"]),))
                con.execute(
                    "INSERT INTO ride_dispatch_notifications (request_ride_post_id, driver_ride_post_id, driver_user_id, status) VALUES (?, ?, ?, 'PENDING')",
                    (int(request["id"]), int(offer["id"]), self.driver_id),
                )
        for request in (first, second):
            accept_status, accept_response = app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")
            self.assertEqual(accept_status, 200, accept_response)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "EN_ROUTE")[0], 200)

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "CANCELLED")[0], 200)
        with app.db() as con:
            rows = {
                row["request_ride_post_id"]: row
                for row in con.execute(
                    "SELECT request_ride_post_id, status, stop_order FROM ride_dispatch_notifications WHERE driver_ride_post_id = ?",
                    (int(offer["id"]),),
                ).fetchall()
            }
        self.assertEqual(rows[int(first["id"])]["status"], "CANCELLED")
        self.assertEqual(rows[int(second["id"])]["status"], "EN_ROUTE")
        self.assertEqual(rows[int(second["id"])]["stop_order"], 1)
        self.assertTrue(any(
            call.args[0] == [rider_two_id] and call.args[1] == "Your carpool driver is on the way"
            for call in mock_push.call_args_list
        ))

    @patch.object(app, "send_mobile_push_for_users")
    def test_onboard_rider_cannot_use_normal_cancellation(self, _mock_push):
        """A rider in the car must use the safety/report path, not cancel."""
        with app.db() as con:
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=2)
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            con.execute("UPDATE ride_posts SET seats = 1 WHERE id = ?", (int(request["id"]),))
            con.execute(
                "INSERT INTO ride_dispatch_notifications (request_ride_post_id, driver_ride_post_id, driver_user_id, status) VALUES (?, ?, ?, 'PENDING')",
                (int(request["id"]), int(offer["id"]), self.driver_id),
            )
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "EN_ROUTE")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ARRIVED")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "START_RIDE", pickup_pin=app.ride_pickup_pin(request["public_id"], self.driver_id))[0], 200)
        status, response = app.apply_ride_dispatch_action(self.rider_id, request["public_id"], "RIDER_CANCELLED")
        self.assertEqual(status, 409)
        self.assertIn("already onboard", str(response.get("error") or ""))

    @patch.object(app, "send_mobile_push_for_users")
    def test_driver_cannot_accept_a_new_rider_after_first_pickup(self, _mock_push):
        """A confirmed itinerary freezes once any passenger is onboard."""
        with app.db() as con:
            later_rider_id = self.insert_user(con, "Late Rider", "late-rider@example.com")
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=3)
            first = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            later = self.insert_ride(con, later_rider_id, "CARPOOL_REQUEST", "Englewood, CO", "Colorado Springs, CO")
            for request in (first, later):
                con.execute(
                    "INSERT INTO ride_dispatch_notifications (request_ride_post_id, driver_ride_post_id, driver_user_id, status) VALUES (?, ?, ?, 'PENDING')",
                    (int(request["id"]), int(offer["id"]), self.driver_id),
                )
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "ACCEPT")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "EN_ROUTE")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "ARRIVED")[0], 200)
        self.assertEqual(
            app.apply_ride_dispatch_action(
                self.driver_id, first["public_id"], "START_RIDE",
                pickup_pin=app.ride_pickup_pin(first["public_id"], self.driver_id),
            )[0],
            200,
        )
        status, response = app.apply_ride_dispatch_action(self.driver_id, later["public_id"], "ACCEPT")
        self.assertEqual(status, 409)
        self.assertIn("already started", str(response.get("error") or ""))

    @patch.object(app, "send_mobile_push_for_users")
    def test_rider_can_save_a_ride_safety_report_through_mobile_api(self, _mock_push):
        """The Activity "Report a problem" action must persist, not open email."""
        driver_token = "driver-report-token"
        rider_token = "rider-report-token"
        with app.db() as con:
            con.executemany(
                "INSERT INTO sessions (token, user_id) VALUES (?, ?)",
                ((driver_token, self.driver_id), (rider_token, self.rider_id)),
            )
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            with patch.object(app, "google_route_totals", return_value=None):
                app.create_ride_dispatch_notifications(con, request, self.rider_id)
            request_public_id = request["public_id"]

        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, saved = self.request_json(
                server,
                "POST",
                "/api/mobile/rides/report",
                rider_token,
                {"rideId": request_public_id, "category": "PICKUP", "details": "The pickup point was not safe."},
            )
            self.assertEqual(status, 200)
            self.assertTrue(saved["ok"])
            with app.db() as con:
                report = con.execute(
                    "SELECT category, details, reporter_user_id FROM ride_safety_reports"
                ).fetchone()
            self.assertEqual(report["category"], "PICKUP")
            self.assertEqual(report["details"], "The pickup point was not safe.")
            self.assertEqual(report["reporter_user_id"], self.rider_id)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)

    @patch.object(app, "send_mobile_push_for_users")
    def test_calls_are_pair_scoped_from_acceptance_until_each_dropoff(self, _push):
        with app.db() as con:
            second = self.insert_user(con, "Rider Two", "pair2@example.com")
            for uid, token, phone in [(self.rider_id, "one", "+12025550101"),
                                      (second, "two", "+12025550102"),
                                      (self.driver_id, "driver", "+12025550103")]:
                con.execute("UPDATE users SET phone=? WHERE id=?", (phone, uid))
                con.execute("INSERT INTO sessions(token,user_id) VALUES (?,?)", (token, uid))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO", seats=4)
            ids = []
            for uid in (self.rider_id, second):
                ride = self.insert_ride(con, uid, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO", seats=1)
                app.create_ride_dispatch_notifications(con, ride, uid)
                ids.append(ride["public_id"])
            rider = con.execute("SELECT * FROM users WHERE id=?", (self.rider_id,)).fetchone()
            thread, error = app.get_or_create_ride_conversation(con, offer["public_id"], rider)
            self.assertFalse(error)
            for uid in (self.rider_id, self.driver_id):
                row = app.get_chat_conversation_for_user(con, thread["id"], uid)
                payload = app.chat_row_payload(row, uid)
                self.assertTrue(payload["rideContactOnly"])
                self.assertEqual(payload["otherPhone"], "")
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def contact(token, idx, peer=""):
            url = f"/api/mobile/rides/pickup-contact?rideId={ids[idx]}&peerId={peer}"
            code, result = self.request_json(server, "GET", url, token)
            return code, result.get("phone")

        self.assertEqual(contact("one", 0), (403, None))
        self.assertEqual(contact("driver", 0), (403, None))
        for rid in ids:
            code, result = app.apply_ride_dispatch_action(self.driver_id, rid, "ACCEPT")
            self.assertEqual(code, 200, result)
        with app.db() as con:
            # Reopening the same person thread outside the ride cannot expose their number.
            con.execute("UPDATE chat_conversations SET ride_post_id=NULL WHERE id=?", (thread["id"],))
            row = app.get_chat_conversation_for_user(con, thread["id"], self.rider_id)
            self.assertEqual(app.chat_row_payload(row, self.rider_id)["otherPhone"], "")
        self.assertEqual(contact("", 0), (401, None))
        self.assertEqual(contact("driver", 1, second), (200, "+12025550102"))
        self.assertEqual(contact("two", 1), (200, "+12025550103"))
        self.assertEqual(contact("two", 0), (403, None))
        self.assertEqual(contact("one", 1), (403, None))
        self.assertEqual(contact("driver", 0, second), (403, None))
        for status in ("ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "NO_SHOW", "EXPIRED"):
            with app.db() as con:
                con.execute("UPDATE ride_dispatch_notifications SET status=? WHERE request_ride_post_id=(SELECT id FROM ride_posts WHERE public_id=?)", (status, ids[0]))
            active = status in ("ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS")
            self.assertEqual(contact("one", 0, self.driver_id), (200, "+12025550103") if active else (403, None))
            self.assertEqual(contact("driver", 0), (200, "+12025550101") if active else (403, None))
            self.assertEqual(contact("driver", 1), (200, "+12025550102"))

    def test_no_show_deadline_depends_on_pickup_progress(self):
        with app.db() as con:
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            pickup = app.ride_post_pickup_at(request)
            self.assertIsNotNone(pickup)
            def deadline(status, phase="PICKUP"):
                return app.driver_no_show_deadline(con, request, offer["id"], status, phase)
            self.assertEqual(deadline("ACCEPTED"), pickup + timedelta(minutes=10))
            later_eta = (pickup + timedelta(minutes=40)).strftime("%Y-%m-%d %H:%M:%S")
            fresh_location = (pickup + timedelta(minutes=1)).strftime("%Y-%m-%d %H:%M:%S")
            notification = {"pickup_eta_at": later_eta, "driver_location_updated_at": fresh_location}
            self.assertEqual(
                app.driver_no_show_deadline(con, request, offer["id"], "EN_ROUTE", "PICKUP", notification),
                pickup + timedelta(minutes=10),
            )
            for status in ("EN_ROUTE", "ARRIVED"):
                self.assertEqual(deadline(status), pickup + timedelta(minutes=10))
                self.assertIsNone(deadline(status, "DROPOFF"))
            for status in ("PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"):
                self.assertIsNone(deadline(status))
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
            con.execute("UPDATE ride_dispatch_notifications SET status='EN_ROUTE' WHERE driver_ride_post_id=?", (offer["id"],))
            self.assertEqual(deadline("ACCEPTED"), pickup + timedelta(minutes=10))

    @patch.object(app, "send_mobile_push_for_users")
    def test_started_driver_no_show_grace_on_activity_and_dispatch(self, _mock_push):
        pickup = datetime.now(app.FAIRFARES_TZ).replace(second=0, microsecond=0)
        with app.db() as con:
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO", pickup_date=pickup.date().isoformat())
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO", pickup_date=pickup.date().isoformat())
            con.execute("UPDATE ride_posts SET pickup_time=?", (pickup.strftime("%I:%M %p"),))
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('pickup-test',?)", (self.rider_id,))
            con.execute("INSERT INTO sessions(token,user_id) VALUES ('pickup-driver',?)", (self.driver_id,))
        rid = request["public_id"]
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, rid, "ACCEPT")[0], 200)
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def activity():
            code, result = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", "pickup-test")
            self.assertEqual(code, 200, result)
            return next(item for item in result["rides"] if item["id"] == rid)

        self.assertFalse(activity()["canReportDriverNoShow"])
        code, result = self.request_json(server, "POST", "/api/mobile/rides/dispatch", "pickup-driver", {"rideId": rid, "action": "EN_ROUTE"})
        self.assertEqual(code, 200, result)
        item = activity()
        self.assertFalse(item["canReportDriverNoShow"])
        self.assertEqual(datetime.fromisoformat(item["driverNoShowAt"]), pickup + timedelta(minutes=10))
        self.assertEqual(app.apply_ride_dispatch_action(self.rider_id, rid, "RIDER_NO_SHOW")[0], 409)
        earlier = pickup - timedelta(minutes=10)
        with app.db() as con:
            con.execute("UPDATE ride_posts SET pickup_date=?, pickup_time=?", (earlier.date().isoformat(), earlier.strftime("%I:%M %p")))
            con.execute("UPDATE ride_dispatch_notifications SET status='ARRIVED' WHERE driver_ride_post_id=?", (offer["id"],))
        app.invalidate_mobile_search_cache("rides")
        self.assertTrue(activity()["canReportDriverNoShow"])
        code, result = self.request_json(server, "POST", "/api/mobile/rides/dispatch", "pickup-test", {"rideId": rid, "action": "RIDER_NO_SHOW"})
        self.assertEqual(code, 200, result)

    @patch.object(app, "send_mobile_push_for_users")
    def test_rider_can_report_unstarted_driver_after_ten_minute_grace(self, _mock_push):
        pickup = datetime.now(app.FAIRFARES_TZ) - timedelta(minutes=10)
        pickup_date = pickup.date().isoformat()
        pickup_time = pickup.strftime("%I:%M %p").lstrip("0")
        with app.db() as con:
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                pickup_date=pickup_date,
            )
            request = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO",
                pickup_date=pickup_date,
            )
            con.execute(
                "UPDATE ride_posts SET pickup_time = ? WHERE id IN (?, ?)",
                (pickup_time, offer["id"], request["id"]),
            )
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
            request_id = request["public_id"]

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ACCEPT")[0], 200)
        status, response = app.apply_ride_dispatch_action(self.rider_id, request_id, "RIDER_NO_SHOW")
        self.assertEqual(status, 200, response)
        with app.db() as con:
            dispatch = con.execute(
                "SELECT status, cancelled_by_user_id FROM ride_dispatch_notifications WHERE request_ride_post_id = (SELECT id FROM ride_posts WHERE public_id = ?)",
                (request_id,),
            ).fetchone()
        self.assertEqual(dispatch["status"], "NO_SHOW")
        self.assertEqual(dispatch["cancelled_by_user_id"], self.rider_id)
        self.assertEqual(app.driver_trust_summary(self.driver_id)["missedPickups"], 1)

    @patch.object(app, "send_mobile_push_for_users")
    def test_rider_no_show_promotes_next_pickup_without_touching_other_riders(self, mock_push):
        """One rider's missed pickup advances only that rider's dispatch."""
        pickup = datetime.now(app.FAIRFARES_TZ) + timedelta(minutes=20)
        with app.db() as con:
            rider_two_id = self.insert_user(con, "Rider Two", "rider-two-noshow@example.com")
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=3, pickup_date=pickup.date().isoformat())
            first = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Englewood, CO", "Colorado Springs, CO", pickup_date=pickup.date().isoformat())
            second = self.insert_ride(con, rider_two_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO", pickup_date=pickup.date().isoformat())
            con.execute("UPDATE ride_posts SET pickup_time=? WHERE id IN (?, ?, ?)", (pickup.strftime("%I:%M %p").lstrip("0"), offer["id"], first["id"], second["id"]))
            con.execute("UPDATE ride_posts SET seats=1 WHERE id IN (?, ?)", (first["id"], second["id"]))
            for request in (first, second):
                con.execute(
                    "INSERT INTO ride_dispatch_notifications (request_ride_post_id, driver_ride_post_id, driver_user_id, status) VALUES (?, ?, ?, 'PENDING')",
                    (request["id"], offer["id"], self.driver_id),
                )

        for request in (first, second):
            self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")[0], 200)
        expired_pickup = datetime.now(app.FAIRFARES_TZ) - timedelta(minutes=11)
        with app.db() as con:
            con.execute("UPDATE ride_posts SET pickup_date=?, pickup_time=? WHERE id IN (?, ?, ?)", (expired_pickup.date().isoformat(), expired_pickup.strftime("%I:%M %p").lstrip("0"), offer["id"], first["id"], second["id"]))
        status, response = app.apply_ride_dispatch_action(self.rider_id, first["public_id"], "RIDER_NO_SHOW")
        self.assertEqual(status, 200, response)
        with app.db() as con:
            rows = {
                row["request_ride_post_id"]: row
                for row in con.execute(
                    "SELECT request_ride_post_id, status, journey_phase, stop_order FROM ride_dispatch_notifications WHERE driver_ride_post_id=?",
                    (offer["id"],),
                )
            }
        self.assertEqual(rows[first["id"]]["status"], "NO_SHOW")
        self.assertEqual(rows[second["id"]]["status"], "EN_ROUTE")
        self.assertEqual(rows[second["id"]]["journey_phase"], "PICKUP")
        self.assertEqual(rows[second["id"]]["stop_order"], 1)
        self.assertTrue(any(call.args[0] == [rider_two_id] and call.args[1] == "Your carpool driver is on the way" for call in mock_push.call_args_list))

    @patch.object(app, "send_mobile_push_for_users")
    def test_rider_cannot_report_missing_driver_before_pickup_grace(self, _mock_push):
        pickup = datetime.now(app.FAIRFARES_TZ) + timedelta(minutes=20)
        pickup_date = pickup.date().isoformat()
        pickup_time = pickup.strftime("%I:%M %p").lstrip("0")
        with app.db() as con:
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                pickup_date=pickup_date,
            )
            request = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO",
                pickup_date=pickup_date,
            )
            con.execute(
                "UPDATE ride_posts SET pickup_time = ? WHERE id IN (?, ?)",
                (pickup_time, offer["id"], request["id"]),
            )
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
            request_id = request["public_id"]

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ACCEPT")[0], 200)
        status, response = app.apply_ride_dispatch_action(self.rider_id, request_id, "RIDER_NO_SHOW")
        self.assertEqual(status, 409)
        self.assertIn("10 minutes after", response["error"])

    @patch.object(app, "send_mobile_push_for_users")
    def test_scheduler_prompts_once_then_auto_reports_and_advances_queue(self, mock_push):
        """The 10-minute prompt and 5-minute fallback are durable and queue-safe."""
        pickup = datetime.now(app.FAIRFARES_TZ) + timedelta(minutes=20)
        with app.db() as con:
            second_rider_id = self.insert_user(con, "Rider Two", "scheduler-two@example.com")
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO",
                seats=3, pickup_date=pickup.date().isoformat(),
            )
            first = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Englewood, CO", "Colorado Springs, CO",
                seats=1, pickup_date=pickup.date().isoformat(),
            )
            second = self.insert_ride(
                con, second_rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO",
                seats=1, pickup_date=pickup.date().isoformat(),
            )
            con.execute(
                "UPDATE ride_posts SET pickup_time=? WHERE id IN (?, ?, ?)",
                (pickup.strftime("%I:%M %p").lstrip("0"), offer["id"], first["id"], second["id"]),
            )
            for request, rider_id in ((first, self.rider_id), (second, second_rider_id)):
                app.create_ride_dispatch_notifications(con, request, rider_id)

        for request in (first, second):
            accept_status, accept_response = app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")
            self.assertEqual(accept_status, 200, accept_response)

        expired_pickup = datetime.now(app.FAIRFARES_TZ) - timedelta(minutes=16)
        with app.db() as con:
            con.execute(
                "UPDATE ride_posts SET pickup_date=?, pickup_time=? WHERE id IN (?, ?, ?)",
                (expired_pickup.date().isoformat(), expired_pickup.strftime("%I:%M %p").lstrip("0"), offer["id"], first["id"], second["id"]),
            )

        app.notify_rider_no_show_prompts()
        prompt_calls = [call for call in mock_push.call_args_list if call.args[3].get("status") == "NO_SHOW_PROMPT"]
        self.assertEqual(len(prompt_calls), 2)
        self.assertTrue(all(call.args[3]["status"] == "NO_SHOW_PROMPT" for call in prompt_calls))

        # A scheduler tick immediately afterward must not send a duplicate prompt.
        mock_push.reset_mock()
        app.notify_rider_no_show_prompts()
        self.assertFalse(mock_push.called)

        with app.db() as con:
            con.execute(
                "UPDATE ride_dispatch_notifications SET rider_no_show_prompt_notified_at=? "
                "WHERE request_ride_post_id=?",
                ((datetime.now(app.UTC) - timedelta(minutes=6)).strftime("%Y-%m-%d %H:%M:%S"), first["id"]),
            )

        app.notify_rider_no_show_prompts()
        with app.db() as con:
            rows = {
                row["request_ride_post_id"]: row
                for row in con.execute(
                    "SELECT request_ride_post_id, status, journey_phase, stop_order "
                    "FROM ride_dispatch_notifications WHERE driver_ride_post_id=?",
                    (offer["id"],),
                )
            }
        self.assertEqual(rows[first["id"]]["status"], "NO_SHOW")
        self.assertEqual(rows[second["id"]]["status"], "EN_ROUTE")
        self.assertEqual(rows[second["id"]]["journey_phase"], "PICKUP")
        self.assertEqual(rows[second["id"]]["stop_order"], 1)
        self.assertTrue(any(
            call.args[0] == [second_rider_id]
            and call.args[1] == "Your carpool driver is on the way"
            for call in mock_push.call_args_list
        ))

    @patch.object(app, "send_mobile_push_for_users")
    def test_scheduler_does_not_auto_report_driver_arrived_rider(self, mock_push):
        """The scheduler only handles the rider-reporting flow; driver reporting stays manual."""
        pickup = datetime.now(app.FAIRFARES_TZ) + timedelta(minutes=20)
        with app.db() as con:
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO",
                pickup_date=pickup.date().isoformat(),
            )
            request = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO",
                pickup_date=pickup.date().isoformat(),
            )
            con.execute(
                "UPDATE ride_posts SET pickup_time=? WHERE id IN (?, ?)",
                (pickup.strftime("%I:%M %p").lstrip("0"), offer["id"], request["id"]),
            )
            app.create_ride_dispatch_notifications(con, request, self.rider_id)

        request_id = request["public_id"]
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ACCEPT")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "EN_ROUTE")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ARRIVED")[0], 200)
        expired_pickup = datetime.now(app.FAIRFARES_TZ) - timedelta(minutes=20)
        with app.db() as con:
            con.execute(
                "UPDATE ride_posts SET pickup_date=?, pickup_time=? WHERE id IN (?, ?)",
                (expired_pickup.date().isoformat(), expired_pickup.strftime("%I:%M %p").lstrip("0"), offer["id"], request["id"]),
            )
        app.notify_rider_no_show_prompts()
        with app.db() as con:
            dispatch = con.execute(
                "SELECT status, rider_no_show_prompt_notified_at FROM ride_dispatch_notifications "
                "WHERE request_ride_post_id=?",
                (request["id"],),
            ).fetchone()
        self.assertEqual(dispatch["status"], "ARRIVED")
        self.assertIsNone(dispatch["rider_no_show_prompt_notified_at"])
        self.assertFalse(any(
            call.args[3].get("status") == "NO_SHOW_PROMPT" for call in mock_push.call_args_list
        ))

    @patch.object(app, "send_mobile_push_for_users")
    def test_driver_can_report_missing_rider_only_after_arrival_and_rider_trust_updates(self, _mock_push):
        """A driver cannot label a rider a no-show before actually arriving."""
        with app.db() as con:
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO",
                license_plate="NOSHOW1", license_state="CO",
            )
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
            request_id = request["public_id"]

        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ACCEPT")[0], 200)
        blocked_status, blocked = app.apply_ride_dispatch_action(self.driver_id, request_id, "DRIVER_NO_SHOW")
        self.assertEqual(blocked_status, 409)
        self.assertIn("Mark yourself arrived", blocked["error"])
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "EN_ROUTE")[0], 200)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ARRIVED")[0], 200)
        # The rider no-show window begins ten minutes after the driver's
        # recorded arrival, not merely when the scheduled pickup time passed.
        with app.db() as con:
            con.execute(
                "UPDATE ride_dispatch_notifications SET responded_at = ? WHERE request_ride_post_id = (SELECT id FROM ride_posts WHERE public_id = ?)",
                ((datetime.now(app.UTC) - timedelta(minutes=10)).strftime("%Y-%m-%d %H:%M:%S"), request_id),
            )
        status, response = app.apply_ride_dispatch_action(self.driver_id, request_id, "DRIVER_NO_SHOW")
        self.assertEqual(status, 200, response)
        self.assertEqual(response["ride"]["dispatchStatus"], "NO_SHOW")
        with app.db() as con:
            dispatch = con.execute(
                "SELECT status, cancelled_by_user_id FROM ride_dispatch_notifications WHERE request_ride_post_id = (SELECT id FROM ride_posts WHERE public_id = ?)",
                (request_id,),
            ).fetchone()
        self.assertEqual(dispatch["status"], "NO_SHOW")
        self.assertEqual(dispatch["cancelled_by_user_id"], self.driver_id)
        self.assertEqual(app.rider_trust_summary(self.rider_id)["missedPickups"], 1)
        self.assertEqual(app.driver_trust_summary(self.driver_id)["missedPickups"], 0)

    @patch.object(app, "google_route_totals", return_value=None)
    def test_dispatch_notifies_only_drivers_travelling_on_request_date(self, _mock_routes):
        with app.db() as con:
            matching_driver = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                pickup_date="2099-08-02",
            )
            other_driver_id = self.insert_user(con, "Other Date Driver", "other-date@example.com")
            self.insert_ride(
                con, other_driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                pickup_date="2099-08-03",
            )
            request = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO",
                pickup_date="2099-08-02",
            )
            dispatch = app.create_ride_dispatch_notifications(con, request, self.rider_id)
            notified_offer_ids = {
                int(row["driver_ride_post_id"])
                for row in con.execute("SELECT driver_ride_post_id FROM ride_dispatch_notifications").fetchall()
            }

        self.assertEqual(dispatch["driverUserIds"], [self.driver_id])
        self.assertEqual(notified_offer_ids, {int(matching_driver["id"])})

    @patch.object(app, "google_route_totals", return_value=None)
    def test_new_offer_back_matches_existing_request(self, _mock_routes):
        with app.db() as con:
            request = self.insert_ride(
                con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO",
                pickup_date="2099-08-02",
            )
            wrong_date_offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                pickup_date="2099-08-03",
            )
            wrong_date_riders = []
            wrong_date_matched = app.create_dispatch_for_ride_offer(con, wrong_date_offer, wrong_date_riders)
            offer = self.insert_ride(
                con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO",
                pickup_date="2099-08-02",
            )
            matched_riders = []
            matched = app.create_dispatch_for_ride_offer(con, offer, matched_riders)
            repeat_riders = []
            repeat_matched = app.create_dispatch_for_ride_offer(con, offer, repeat_riders)
            notification = con.execute(
                "SELECT * FROM ride_dispatch_notifications WHERE request_ride_post_id = ? AND driver_ride_post_id = ?",
                (int(request["id"]), int(offer["id"])),
            ).fetchone()

        self.assertEqual(wrong_date_matched, 0)
        self.assertEqual(wrong_date_riders, [])
        self.assertEqual(matched, 1)
        self.assertEqual(repeat_matched, 0)
        self.assertEqual(repeat_riders, [])
        self.assertEqual(matched_riders[0]["userId"], self.rider_id)
        self.assertIsNotNone(notification)
        self.assertEqual(int(notification["driver_user_id"]), self.driver_id)

    @patch.object(app, "send_mobile_push_for_users")
    @patch.object(app, "google_route_totals", return_value=None)
    def test_saved_unmatched_request_gets_rider_push_when_offer_is_listed(self, _mock_routes, mock_push):
        rider_token = "unmatched-rider-token"
        driver_token = "matching-driver-token"
        with app.db() as con:
            con.executemany(
                "INSERT INTO sessions (token, user_id) VALUES (?, ?)",
                ((rider_token, self.rider_id), (driver_token, self.driver_id)),
            )
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            status, requested = self.request_json(server, "POST", "/api/mobile/rides", rider_token, {
                "rideType": "CARPOOL_REQUEST", "city": "Littleton, CO",
                "origin": "Littleton, CO", "originLat": POINTS["Littleton, CO"]["lat"],
                "originLng": POINTS["Littleton, CO"]["lng"],
                "destination": "Colorado Springs, CO",
                "destinationLat": POINTS["Colorado Springs, CO"]["lat"],
                "destinationLng": POINTS["Colorado Springs, CO"]["lng"],
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM",
            })
            self.assertEqual(status, 201, requested)
            self.assertEqual(requested["dispatch"]["notifiedCount"], 0)
            mock_push.assert_not_called()

            status, offered = self.request_json(server, "POST", "/api/mobile/rides", driver_token, {
                "rideType": "CARPOOL_OFFER", "city": "Denver, CO",
                "origin": "300 East 17th Ave, Denver, CO",
                "originLat": POINTS["300 East 17th Ave, Denver, CO"]["lat"],
                "originLng": POINTS["300 East 17th Ave, Denver, CO"]["lng"],
                "destination": "Colorado Springs, CO",
                "destinationLat": POINTS["Colorado Springs, CO"]["lat"],
                "destinationLng": POINTS["Colorado Springs, CO"]["lng"],
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM",
                "maxDetourMinutes": 100, "maxPickupDistanceMiles": 50,
                "vehicleMakeModel": "Test Car", "licensePlate": "TEST123", "licenseState": "CO",
            })
            self.assertEqual(status, 201, offered)
            self.assertEqual(offered["dispatch"]["matchedRequestCount"], 1)
            mock_push.assert_called_once()
            user_ids, title, body, data = mock_push.call_args.args
            self.assertEqual(user_ids, [self.rider_id])
            self.assertEqual(title, "Ride found for your trip")
            self.assertIn("Littleton, CO → Colorado Springs, CO", body)
            self.assertEqual(data["type"], "CARPOOL_MATCH")
            self.assertEqual(data["rideId"], offered["ride"]["id"])
            self.assertEqual(data["requestId"], requested["ride"]["id"])
            def incoming():
                code, data = self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", driver_token)
                self.assertEqual(code, 200)
                return [r["id"] for r in data["rides"] if r["activityRole"] == "DRIVER_NOTIFICATION"]

            self.assertEqual(incoming(), [])
            self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, requested["ride"]["id"], "ACCEPT")[0], 403)
            # Matching alerts the rider. Explicit booking must notify the driver once.
            booking = {
                "rideType": "CARPOOL_REQUEST", "city": "Littleton, CO",
                "origin": "Littleton, CO", "originLat": POINTS["Littleton, CO"]["lat"],
                "originLng": POINTS["Littleton, CO"]["lng"],
                "destination": "Colorado Springs, CO",
                "destinationLat": POINTS["Colorado Springs, CO"]["lat"],
                "destinationLng": POINTS["Colorado Springs, CO"]["lng"],
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM",
                "selectedDriverOfferId": offered["ride"]["id"],
            }
            mock_push.reset_mock()
            status, booked = self.request_json(server, "POST", "/api/mobile/rides", rider_token, booking)
            self.assertIn(status, (200, 201), booked)
            self.assertEqual(booked["ride"]["id"], requested["ride"]["id"])
            self.assertEqual(booked["dispatch"]["notifiedCount"], 1)
            status, retried = self.request_json(server, "POST", "/api/mobile/rides", rider_token, booking)
            self.assertTrue(retried["dispatch"]["alreadyRequested"])
            mock_push.assert_called_once()
            self.assertEqual(mock_push.call_args.args[0], [self.driver_id])
            # An earlier saved search can still coexist with the explicit booking.
            with app.db() as con:
                saved = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO", seats=1)
                offer = con.execute("SELECT * FROM ride_posts WHERE public_id=?", (offered["ride"]["id"],)).fetchone()
                self.assertEqual(app.create_dispatch_for_ride_offer(con, offer), 1)
            self.assertEqual(incoming(), [booked["ride"]["id"]])
            mock_push.reset_mock()
            self.assertEqual(app.apply_ride_dispatch_action(self.rider_id, saved["public_id"], "RIDER_CANCELLED")[0], 200)
            mock_push.assert_not_called()
            self.assertEqual(incoming(), [booked["ride"]["id"]])

        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_selected_booking_retries_and_capacity(self, push, _routes):
        with app.db() as con:
            con.execute("INSERT INTO sessions (token,user_id) VALUES ('book-rider',?)", (self.rider_id,))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", seats=2)
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        trip = {"rideType": "CARPOOL_REQUEST", "city": "Denver, CO",
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM", "seats": 1}
        for field, city in (("origin", "Denver, CO"), ("destination", "Colorado Springs, CO")):
            trip.update({field: city, field + "Lat": POINTS[city]["lat"], field + "Lng": POINTS[city]["lng"]})

        def book(**kwargs):
            body = dict(trip, selectedDriverOfferId=offer["public_id"])
            body.update(kwargs)
            return self.request_json(server, "POST", "/api/mobile/rides", "book-rider", body)

        def activity():
            return next(item for item in self.request_json(server, "GET", "/api/mobile/rides/activity/summary?limit=80&offset=0", "book-rider")[1]["rides"] if item["type"] == "CARPOOL_REQUEST")

        def inventory():
            path = "/api/mobile/rides?rideId=" + offer["public_id"]
            return self.request_json(server, "GET", path, "book-rider")[1]["rides"][0]["availableSeats"]

        self.assertEqual(inventory(), 2)
        self.assertEqual(book(seats=3)[0], 409)
        with app.db() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM ride_posts WHERE user_id=?", (self.rider_id,)).fetchone()[0], 0)
        # A driver's listing and their request to another driver are different actions.
        listing = dict(trip, rideType="CARPOOL_OFFER", vehicleMakeModel="Test Car", licensePlate="TEST234")
        self.assertEqual(self.request_json(server, "POST", "/api/mobile/rides", "book-rider", listing)[0], 201)
        self.assertEqual(self.request_json(server, "POST", "/api/mobile/rides", "book-rider", listing)[0], 409)
        _routes.reset_mock()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: book(), range(2)))
        _routes.assert_not_called()
        self.assertEqual(sorted(code for code, _ in results), [200, 201], results)
        self.assertEqual(len({result["ride"]["id"] for _, result in results}), 1)
        self.assertEqual(push.call_count, 1)
        self.assertEqual(activity()["pendingOfferIds"], [offer["public_id"]])
        self.assertTrue(book()[1]["dispatch"]["alreadyRequested"])
        self.assertEqual(book(seats=2)[0], 409)
        request_id = results[0][1]["ride"]["id"]
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request_id, "ACCEPT")[0], 200)
        push.reset_mock()
        code, replay = book()
        self.assertEqual(code, 200)
        self.assertTrue(replay["dispatch"]["instantAccepted"])
        self.assertTrue(replay["dispatch"]["alreadyRequested"])
        push.assert_not_called()
        with app.db() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM ride_dispatch_notifications").fetchone()[0], 1)

        self.assertEqual(inventory(), 1)
        self.assertEqual(app.apply_ride_dispatch_action(self.rider_id, request_id, "RIDER_CANCELLED")[0], 200)
        self.assertEqual(inventory(), 2)

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_full_offer_blocks_pending_and_reopens_after_cancellation(self, push, routes):
        with app.db() as con:
            other = self.insert_user(con, "Other", "other-seat@example.com")
            late = self.insert_user(con, "Late", "late-seat@example.com")
            con.execute("INSERT INTO sessions (token,user_id) VALUES ('late-rider',?)", (late,))
            route = ("Denver, CO", "Colorado Springs, CO")
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", *route, seats=2)
            first = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", *route, seats=2)
            second = self.insert_ride(con, other, "CARPOOL_REQUEST", *route, seats=1)
            watcher = self.insert_user(con, "Watcher", "watch-seat@example.com")
            saved = self.insert_ride(con, watcher, "CARPOOL_REQUEST", *route, seats=1)
            self.assertEqual(app.create_dispatch_for_ride_offer(con, offer), 3)
            # Only the first two riders explicitly book. The third is awaiting a match alert.
            for row in (first, second):
                app.create_ride_dispatch_notifications(con, row, row["user_id"], offer["id"], allow_instant_accept=True)
            event = {"type": "CARPOOL_MATCH", "rideId": offer["public_id"], "requestId": saved["public_id"]}
            self.assertFalse(app.queued_carpool_status_is_stale(con, event))
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, first["public_id"], "ACCEPT")[0], 200)
        with app.db() as con:
            self.assertTrue(app.queued_carpool_status_is_stale(con, event))
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        def check_seats(expected):
            path = "/api/mobile/rides/availability?id=" + offer["public_id"]
            data = self.request_json(server, "GET", path)[1]
            self.assertEqual(data["offers"][offer["public_id"]]["availableSeats"], expected)
            path = "/api/mobile/rides?rideId=" + offer["public_id"]
            self.assertEqual(self.request_json(server, "GET", path)[1]["rides"][0]["availableSeats"], expected)
        check_seats(0)
        trip = {"rideType": "CARPOOL_REQUEST", "city": route[0], "selectedDriverOfferId": offer["public_id"],
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM", "seats": 1}
        for field, city in zip(("origin", "destination"), route):
            trip.update({field: city, field + "Lat": POINTS[city]["lat"], field + "Lng": POINTS[city]["lng"]})
        for negotiation in (True, False):
            code, response = self.request_json(server, "POST", "/api/mobile/rides", "late-rider",
                                               dict(trip, isNegotiation=negotiation))
            self.assertEqual(code, 409, response)
            self.assertIn("Seats full", response["error"])
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, second["public_id"], "ACCEPT")[0], 409)
        self.assertEqual(app.apply_ride_dispatch_action(self.rider_id, first["public_id"], "RIDER_CANCELLED")[0], 200)
        check_seats(2)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, second["public_id"], "ACCEPT")[0], 200)
        check_seats(1)

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_repeat_return_alert_uses_matching_occurrence(self, push, routes):
        with app.db() as con:
            con.execute("INSERT INTO sessions (token,user_id) VALUES ('repeat-driver',?)", (self.driver_id,))
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Colorado Springs, CO",
                                       "Denver, CO", pickup_date="2099-08-03", seats=1)
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        trip = {"rideType": "CARPOOL_OFFER", "city": "Denver, CO", "roundTrip": True,
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM", "returnTime": "5:00 PM",
                "recurrenceDates": ["2099-08-03"], "vehicleMakeModel": "Test Car", "licensePlate": "TEST123"}
        for field, city in (("origin", "Denver, CO"), ("destination", "Colorado Springs, CO")):
            trip.update({field: city, field + "Lat": POINTS[city]["lat"], field + "Lng": POINTS[city]["lng"]})
        code, result = self.request_json(server, "POST", "/api/mobile/rides", "repeat-driver", trip)
        self.assertEqual(code, 201, result)
        push.assert_called_once()
        event = push.call_args.args[3]
        self.assertEqual(event["requestId"], request["public_id"])
        with app.db() as con:
            row = con.execute("SELECT * FROM ride_posts WHERE public_id=?", (event["rideId"],)).fetchone()
            self.assertEqual(row["pickup_date"], "2099-08-03")
            self.assertEqual(row["pickup_time"], "5:00 PM")
            self.assertEqual(row["origin_label"], "Colorado Springs, CO")

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_four_seat_offer_uses_pickup_day_for_search_and_booking(self, push, routes):
        with app.db() as con:
            con.executemany("INSERT INTO sessions(token,user_id) VALUES (?,?)",
                            [("driver-date", self.driver_id), ("rider-date", self.rider_id)])
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        path = "/api/mobile/rides"
        trip = {"city": "Denver, CO", "pickupTime": "8:00 AM", "pickupDate": "2099-08-04"}
        for field, city in (("origin", "Denver, CO"), ("destination", "Colorado Springs, CO")):
            trip.update({field: city, field + "Lat": POINTS[city]["lat"], field + "Lng": POINTS[city]["lng"]})
        listing = dict(trip, rideType="CARPOOL_OFFER", seats=4, startDate="2099-08-02",
                       vehicleMakeModel="Test Car", licensePlate="TEST123")
        code, body = self.request_json(server, "POST", path, "driver-date", listing)
        self.assertEqual(code, 201, body)
        offer_id = body["ride"]["id"]
        with app.db() as con:
            # Existing listings may contain the form's original default day.
            con.execute("UPDATE ride_posts SET start_date='2099-08-02' WHERE public_id=?", (offer_id,))
        def search(day):
            query = urllib.parse.urlencode(dict(trip, pickupDate=day, type="CARPOOL_OFFER"))
            return self.request_json(server, "GET", path + "?" + query, "rider-date")[1]["rides"]
        booking = dict(trip, rideType="CARPOOL_REQUEST", selectedDriverOfferId=offer_id, seats=1)
        wrong = search("2099-08-02")
        code, body = self.request_json(server, "POST", path, "rider-date", dict(booking, pickupDate="2099-08-02"))
        self.assertEqual(code, 409)
        self.assertEqual((len(wrong), body["error"]), (0, "This ride departs on 2099-08-04. Search for that date to book it."))
        self.assertEqual(search("2099-08-04")[0]["availableSeats"], 4)
        code, body = self.request_json(server, "POST", path, "rider-date", booking)
        self.assertEqual(code, 201, body)
        self.assertEqual(body["dispatch"]["notifiedCount"], 1)

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_device_pickup_is_private_until_confirmation(self, push, routes):
        with app.db() as con:
            con.executemany("INSERT INTO sessions(token,user_id) VALUES (?,?)",
                            [("gps-driver", self.driver_id), ("gps-rider", self.rider_id)])
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        path = "/api/mobile/rides"
        trip = {"city": "Denver, CO", "pickupTime": "8:00 AM", "pickupDate": "2099-08-04",
                "privatePoints": 1, "origin": "Denver, CO", "originLat": 39.73921, "originLng": -104.99031,
                "destination": "Colorado Springs, CO", "destinationLat": 38.8339, "destinationLng": -104.8214}
        listing = dict(trip, rideType="CARPOOL_OFFER", seats=4, approvalRequired=True,
                       roundTrip=True, returnTime="5:00 PM", vehicleMakeModel="Test Car", licensePlate="TEST123")
        code, body = self.request_json(server, "POST", path, "gps-driver", listing)
        self.assertEqual(code, 201, body)
        self.assertEqual(body["ride"]["originLat"], trip["originLat"])
        offers = self.request_json(server, "GET", path + "?type=CARPOOL_OFFER")[1]["rides"]
        outbound = next(row for row in offers if row["id"] == body["ride"]["id"])
        inbound = next(row for row in offers if row["id"] != outbound["id"])
        self.assertEqual(outbound["originLat"], 39.74)
        self.assertEqual(inbound["destinationLng"], -104.99)
        request = dict(trip, rideType="CARPOOL_REQUEST", seats=1, selectedDriverOfferId=outbound["id"])
        code, result = self.request_json(server, "POST", path, "gps-rider", request)
        self.assertEqual(code, 201, result)
        request_id = result["ride"]["id"]
        def driver_view():
            rows = self.request_json(server, "GET", path + "/activity/summary?limit=80&offset=0", "gps-driver")[1]["rides"]
            return next(row for row in rows if row["id"] == request_id)
        self.assertAlmostEqual(driver_view()["originLat"], trip["originLat"], places=5)
        code, response = self.request_json(server, "POST", path + "/dispatch", "gps-driver",
                                           {"rideId": request_id, "action": "ACCEPT"})
        self.assertEqual(code, 200, response)
        self.assertAlmostEqual(driver_view()["originLat"], trip["originLat"], places=4)

    def test_saved_search_must_fit_forward_segment(self):
        with app.db() as con:
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO")
            for start, end, expected in [
                ("Denver, CO", "Colorado Springs, CO", True),
                ("Littleton, CO", "Colorado Springs, CO", True),
                ("Colorado Springs, CO", "Littleton, CO", False),
                ("300 East 17th Ave, Denver, CO", "Littleton, CO", False),
            ]:
                ride = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", start, end)
                self.assertEqual(app.saved_route_fits_offer(ride, offer), expected, start)

    @patch.object(app, "road_route_totals", return_value=None)
    @patch.object(app, "send_mobile_push_for_users")
    def test_selected_booking_reuses_saved_search_and_preserves_negotiation(self, push, _routes):
        with app.db() as con:
            con.execute("INSERT INTO sessions (token,user_id) VALUES ('saved-rider',?)", (self.rider_id,))
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Denver, CO", "Colorado Springs, CO", seats=1)
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO")
            con.execute("UPDATE ride_posts SET approval_required=0 WHERE id=?", (offer["id"],))
            self.assertEqual(app.create_dispatch_for_ride_offer(con, offer), 1)
        server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        body = {"rideType": "CARPOOL_REQUEST", "city": "Denver, CO",
                "pickupDate": "2099-08-02", "pickupTime": "8:00 AM", "seats": 1,
                "selectedDriverOfferId": offer["public_id"]}
        for field, city in (("origin", "Denver, CO"), ("destination", "Colorado Springs, CO")):
            body.update({field: city, field + "Lat": POINTS[city]["lat"], field + "Lng": POINTS[city]["lng"]})

        def book(**changes):
            return self.request_json(server, "POST", "/api/mobile/rides", "saved-rider", dict(body, **changes))

        code, result = book()
        self.assertIn(code, (200, 201), result)
        self.assertEqual(result["ride"]["id"], request["public_id"])
        self.assertTrue(result["dispatch"]["instantAccepted"])
        self.assertTrue(book()[1]["dispatch"]["alreadyRequested"])
        push.assert_called_once()
        with app.db() as con:
            second = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Colorado Springs, CO", pickup_date="2099-08-03")
            con.execute("UPDATE ride_posts SET approval_required=0 WHERE id=?", (second["id"],))
        body.update(pickupDate="2099-08-03", selectedDriverOfferId=second["public_id"])
        _routes.reset_mock()
        self.assertEqual(book(isNegotiation=True)[1]["dispatch"]["notifiedCount"], 1)
        _routes.assert_not_called()
        replay = book()[1]["dispatch"]
        self.assertTrue(replay["alreadyRequested"])
        self.assertFalse(replay["instantAccepted"])

    def test_missing_carpool_city_does_not_fall_back_to_denver(self):
        suggestions = app.ride_place_suggestions("", "unin", limit=10)
        self.assertFalse(any("denver" in str(item.get("label") or "").lower() for item in suggestions))

    def test_short_ride_location_query_never_calls_google_places(self):
        with patch.object(app, "google_ride_place_text_search", side_effect=AssertionError("typing must stay local")):
            suggestions = app.ride_place_suggestions("Denver, CO", "De")
        self.assertTrue(all("denver" in str(item.get("label") or "").lower() for item in suggestions))

    def test_ride_exact_resolve_prefers_typed_address_over_stale_city_bias(self):
        typed_address = "12480 Ardwick Ln, St. Louis, MO"
        resolved_address = {
            "label": "12480 Ardwick Ln, Bridgeton, MO 63044, USA",
            "lat": 38.7479,
            "lng": -90.4232,
        }
        with patch.object(app, "ride_point", return_value={}), patch.object(
            app, "ride_known_popular_cities", return_value=[]
        ), patch.object(app, "google_ride_place_text_search", return_value=resolved_address) as search:
            suggestions = app.ride_place_suggestions(
                "825 Logan St, Denver, CO 80203, USA",
                typed_address,
                resolve_exact=True,
            )
        search.assert_called_once_with("825 Logan St, Denver, CO 80203, USA", typed_address, use_city_bias=True)
        self.assertEqual(len(suggestions), 1)
        self.assertEqual(suggestions[0]["label"], "12480 Ardwick Ln, Bridgeton, MO 63044, USA")
        self.assertAlmostEqual(suggestions[0]["lat"], 38.7479)
        self.assertAlmostEqual(suggestions[0]["lng"], -90.4232)


    @patch.object(app, "send_mobile_push_for_users")
    def test_concurrent_driver_acceptance_has_exactly_one_winner(self, _mock_push):
        with app.db() as con:
            second_driver_id = self.insert_user(con, "Driver Two", "driver-two-race@example.com")
            self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            self.insert_ride(con, second_driver_id, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO", "Colorado Springs, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Colorado Springs, CO")
            with patch.object(app, "google_route_totals", return_value=None):
                app.create_ride_dispatch_notifications(con, request, self.rider_id)
            public_id = str(request["public_id"])

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(
                lambda driver_id: app.apply_ride_dispatch_action(driver_id, public_id, "ACCEPT"),
                (self.driver_id, second_driver_id),
            ))

        self.assertEqual([status for status, _ in results].count(200), 1)
        self.assertEqual([status for status, _ in results].count(409), 1)
        with app.db() as con:
            accepted = con.execute(
                "SELECT COUNT(*) FROM ride_dispatch_notifications WHERE request_ride_post_id = ? AND status = 'ACCEPTED'",
                (int(request["id"]),),
            ).fetchone()[0]
        self.assertEqual(accepted, 1)

    def test_loaded_blank_activity_avatar_does_not_trigger_per_ride_database_lookup(self):
        row = {
            "public_id": "FFR-ACTIVITY-AVATAR", "ride_type": "CARPOOL_REQUEST", "rider_role": "RIDER",
            "user_id": 77, "owner_name": "No Avatar", "owner_photo": "", "title": "Ride request",
            "origin_label": "Denver, CO", "destination_label": "Aurora, CO", "city_label": "Denver, CO",
            "status": "ACTIVE", "seats": 1,
        }
        with patch.object(app, "db", side_effect=AssertionError("activity payload reopened the database")):
            payload = app.mobile_ride_payload(
                row, allow_google_routes=False,
                owner_rating_summary={"average": 0, "count": 0, "label": "New member"},
                owner_profile_loaded=True,
                ride_currency=("USD", "$"),
            )
        self.assertEqual(payload["ownerName"], "No Avatar")


if __name__ == "__main__":
    unittest.main()
