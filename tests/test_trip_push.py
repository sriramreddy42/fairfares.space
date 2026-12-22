import sqlite3
import time
import unittest
from unittest.mock import Mock, patch

import app
import trip_push


class TripPushTest(unittest.TestCase):
    def setUp(self):
        self.con = sqlite3.connect(":memory:")
        self.addCleanup(self.con.close)
        self.con.row_factory = sqlite3.Row
        self.con.executescript("""
            CREATE TABLE trip_push_devices(token TEXT PRIMARY KEY,user_id,dispatch_id,platform,environment,
                registered,push_language DEFAULT 'en',last_state DEFAULT '',sent DEFAULT 0);
            CREATE TABLE mobile_push_tokens(id,user_id,platform,token,enabled);
            CREATE TABLE mobile_notification_preferences(user_id,carpool_enabled);
            CREATE TABLE ride_posts(id,public_id,user_id,origin_lat,origin_lng,destination_lat,destination_lng);
            CREATE TABLE ride_dispatch_notifications(id,request_ride_post_id,driver_user_id,status,
                journey_phase,driver_location_updated_at);
            INSERT INTO ride_posts VALUES (10,'ride',1,40,-104,39,-105);
            INSERT INTO ride_dispatch_notifications VALUES (20,10,2,'EN_ROUTE','PICKUP',CURRENT_TIMESTAMP);
        """)
        for field in ("driver_ride_post_id","stop_order","dropoff_order","driver_lat","driver_lng"):
            self.con.execute("ALTER TABLE ride_dispatch_notifications ADD COLUMN " + field)
        self.client = Mock()
        self.client.post.return_value.status_code = 200
        self.client.post.return_value.json.return_value = {"data": [{"status": "ok"}]}
        self.now = int(time.time())

    def tick(self, seconds=0):
        with patch.object(trip_push, "bearer", return_value="mock"):
            trip_push.process(lambda: self.con, self.client, app.cached_push_eta, self.now + seconds)

    @patch.object(app, "_RIDE_LIVE_ROUTE_CACHE", {})
    @patch.object(app, "road_route_totals", return_value=(10, 19, "ROUTED"))
    def test_shared_progress(self, route):
        self.con.executescript("""
            UPDATE ride_dispatch_notifications SET driver_ride_post_id=50, stop_order=1,
                dropoff_order=3, driver_lat=41,driver_lng=-104;
            INSERT INTO ride_posts VALUES (11,'second',3,41,-106,39,-107),(12,'third',4,42,-106,38,-107);
            INSERT INTO ride_dispatch_notifications VALUES
                (21,11,2,'ACCEPTED','PICKUP',CURRENT_TIMESTAMP,50,2,1,41,-104),
                (22,12,2,'ACCEPTED','PICKUP',CURRENT_TIMESTAMP,50,3,2,41,-104);
        """)
        plan = lambda i: trip_push.rider_plan(self.con, i)
        self.assertEqual(plan(22)["before"], 2)
        self.assertTrue(trip_push.subscribe(self.con, 4, "third", "ios", "aa"*32, "production"))
        self.tick()
        state = self.client.post.call_args.kwargs["json"]["aps"]["content-state"]
        self.assertEqual(state["stage"], "2 pickups before you")
        self.assertEqual(state["etaMinutes"], 19)
        self.assertEqual(len(route.call_args.args[0]), 4)
        self.con.execute("UPDATE ride_dispatch_notifications SET status='IN_PROGRESS',journey_phase='ONBOARD' WHERE id=20")
        self.con.execute("UPDATE ride_dispatch_notifications SET status='EN_ROUTE' WHERE id=21")
        self.assertEqual(plan(22)["before"], 1)
        self.assertEqual(plan(20)["before"], 4)
        self.con.execute("UPDATE ride_dispatch_notifications SET dropoff_order=4-dropoff_order")
        self.assertEqual(plan(20)["points"], ((41,-106),(42,-106),(39,-105)))
        self.con.execute("UPDATE ride_dispatch_notifications SET dropoff_order=4-dropoff_order")
        self.tick(6)
        self.assertEqual(len(route.call_args.args[0]), 3)
        self.con.execute("UPDATE ride_dispatch_notifications SET status='IN_PROGRESS',journey_phase='ONBOARD' WHERE id=22")
        self.con.execute("UPDATE ride_dispatch_notifications SET journey_phase='DROPOFF' WHERE id=21")
        self.assertEqual([plan(i)["before"] for i in (21,22,20)], [0,1,2])
        self.assertEqual(plan(20)["points"], ((39,-107),(38,-107),(39,-105)))
        self.con.execute("UPDATE ride_dispatch_notifications SET status='COMPLETED' WHERE id=21")
        self.con.execute("UPDATE ride_dispatch_notifications SET status='EN_ROUTE',journey_phase='DROPOFF' WHERE id=22")
        self.assertEqual([plan(i)["before"] for i in (22,20)], [0,1])
        self.tick(12)
        self.assertEqual(self.client.post.call_args.kwargs["json"]["aps"]["content-state"]["stage"], "Your stop is next")

    def test_language_switch_for_live_trip(self):
        for index, (language, expected) in enumerate([("te", "డ్రైవర్ మీ దగ్గరికి వస్తున్నారు"), ("en", "Driver is on the way")]):
            self.assertTrue(trip_push.subscribe(self.con, 1, "ride", "ios", "aa"*32, "sandbox", language))
            self.tick(index*5)
            state = self.client.post.call_args.kwargs["json"]["aps"]["content-state"]
            self.assertEqual(state["stage"], expected)

    def test_both_directions(self):
        for android, ios in [(1, 2), (2, 1)]:
            with self.subTest(android_user=android):
                self.con.execute("DELETE FROM mobile_push_tokens")
                self.con.execute("INSERT INTO mobile_push_tokens VALUES (1,?,'android','expo',1)", (android,))
                self.con.execute("UPDATE ride_dispatch_notifications SET status='EN_ROUTE',journey_phase='PICKUP'")
                self.assertTrue(trip_push.subscribe(self.con, android, "ride", "android", "expo", ""))
                self.assertTrue(trip_push.subscribe(self.con, ios, "ride", "ios", "aa"*32, "sandbox"))
                for i, (status, phase, label) in enumerate([
                    ("EN_ROUTE", "PICKUP", "Heading to pickup"),
                    ("ARRIVED", "PICKUP", "Arrived at pickup"),
                    ("IN_PROGRESS", "ONBOARD", "Ride in progress"),
                    ("EN_ROUTE", "DROPOFF", "Heading to destination"),
                    ("ARRIVED", "DROPOFF", "Arrived at destination"),
                    ("COMPLETED", "DROPOFF", "Trip ended"),
                ]):
                    self.con.execute("UPDATE ride_dispatch_notifications SET status=?, journey_phase=?", (status, phase))
                    self.client.reset_mock()
                    eta = (time.monotonic()+45, 0, 0, {"source":"ROUTED","etaMinutes":9})
                    with patch.dict(app._RIDE_LIVE_ROUTE_CACHE, {(20,40,-104):eta,(20,39,-105):eta}):
                        self.tick(i*5)
                        self.tick(i*5+1)
                    self.assertEqual(self.client.post.call_count, 2)
                    calls = self.client.post.call_args_list
                    apple = next(c for c in calls if "apple.com" in c.args[0])
                    aps = apple.kwargs["json"]["aps"]
                    self.assertEqual(apple.kwargs["headers"]["apns-push-type"], "liveactivity")
                    def expected(user):
                        return "Driver is on the way" if user == 1 and label == "Heading to pickup" else label
                    self.assertEqual(aps["content-state"]["stage"], expected(ios))
                    android_data = next(c for c in calls if "exp.host" in c.args[0]).kwargs["json"][0]["data"]
                    self.assertEqual(android_data["stage"] or "Trip ended", expected(android))
                    self.assertEqual(android_data["ended"], status == "COMPLETED")
                    self.assertEqual(aps["event"], "end" if status == "COMPLETED" else "update")
                    self.assertEqual(android_data["etaMinutes"], 9 if status == "EN_ROUTE" else 0)
                    self.assertEqual(aps["content-state"]["etaMinutes"], 9 if status == "EN_ROUTE" else None)
                self.assertEqual(self.con.execute("SELECT COUNT(*) FROM trip_push_devices").fetchone()[0], 0)

    def test_unrelated_user_and_wrong_device(self):
        self.assertFalse(trip_push.subscribe(self.con, 3, "ride", "ios", "aa"*32, "production"))
        self.assertFalse(trip_push.subscribe(self.con, 1, "ride", "android", "unknown", ""))
        self.assertFalse(trip_push.subscribe(self.con, 1, "ride", "ios", "bad", "sandbox"))

    def test_retry_then_cancel(self):
        trip_push.subscribe(self.con, 1, "ride", "ios", "aa"*32, "production")
        self.client.post.return_value.status_code = 503
        self.tick()
        self.client.post.return_value.status_code = 200
        self.tick(5)
        self.assertEqual(self.client.post.call_count, 2)
        self.con.execute("UPDATE ride_dispatch_notifications SET status='CANCELLED'")
        self.tick(10)
        self.assertEqual(self.client.post.call_args.kwargs["json"]["aps"]["event"], "end")

    def test_stale_gps_and_disabled_device(self):
        self.con.execute("INSERT INTO mobile_push_tokens VALUES (1,1,'android','expo',1)")
        trip_push.subscribe(self.con, 1, "ride", "android", "expo", "")
        self.con.execute("UPDATE ride_dispatch_notifications SET driver_location_updated_at='2001-01-01'")
        with patch.dict(app._RIDE_LIVE_ROUTE_CACHE, {(20,40,-104):(time.monotonic()+45,0,0,{"etaMinutes":5})}):
            self.tick()
        self.assertEqual(self.client.post.call_args.kwargs["json"][0]["data"]["etaMinutes"], 0)
        self.con.execute("UPDATE mobile_push_tokens SET enabled=0")
        self.tick(10)
        self.assertEqual(self.client.post.call_count, 1)
        self.assertFalse(self.con.execute("SELECT * FROM trip_push_devices").fetchall())

    def test_provider_signing_and_http2_request_without_network(self):
        import httpx
        import jwt
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        key = ec.generate_private_key(ec.SECP256R1())
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption()).decode()
        def respond(request):
            self.assertEqual(request.url.host, "api.push.apple.com")
            self.assertEqual(request.headers["apns-topic"], "com.fairfares.mobile.push-type.liveactivity")
            token = request.headers["authorization"].split()[1]
            self.assertEqual(jwt.decode(token, key.public_key(), algorithms=["ES256"])["iss"], "TESTTEAM")
            return httpx.Response(200)
        trip_push.bearer.cache_clear()
        self.addCleanup(trip_push.bearer.cache_clear)
        with patch.dict("os.environ", APNS_TEAM_ID="TESTTEAM", APNS_KEY_ID="TESTKEY", APNS_PRIVATE_KEY=pem):
            with httpx.Client(http2=True, transport=httpx.MockTransport(respond)) as client:
                row = dict(platform="ios", token="aa"*32, environment="production")
                self.assertEqual(trip_push.deliver(client, row, "Heading to pickup", 6,
                                                   self.now + 45, self.now), "done")
