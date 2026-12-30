import threading
import unittest
from unittest.mock import patch

import app
from tests.test_ride_carpool_matching import QuietHandler, RideCarpoolMatchingTest


class ActivityApiTest(RideCarpoolMatchingTest):
    def setUp(self):
        super().setUp()
        self.server = app.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)
        super().tearDown()

    def test_activity_summary_paginates_without_duplicate_rows(self):
        with app.db() as con:
            con.executemany("INSERT INTO sessions(token,user_id) VALUES (?,?)", [
                ("summary-driver", self.driver_id),
            ])
            for index in range(3):
                self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO")
        first_status, first = self.request_json(self.server, "GET", "/api/mobile/rides/activity/summary?limit=2&offset=0", "summary-driver")
        second_status, second = self.request_json(self.server, "GET", "/api/mobile/rides/activity/summary?limit=2&offset=2", "summary-driver")
        self.assertEqual(first_status, 200)
        self.assertEqual(second_status, 200)
        self.assertEqual(len(first["rides"]), 2)
        self.assertEqual(len(second["rides"]), 1)
        self.assertTrue(first["pagination"]["hasMore"])
        self.assertEqual(second["pagination"]["nextOffset"], 4)
        self.assertTrue(set(row["id"] for row in first["rides"]).isdisjoint(row["id"] for row in second["rides"]))

    @patch.object(app, "send_mobile_push_for_users")
    def test_detail_requires_matched_participant_and_returns_dispatch_state(self, _push):
        with app.db() as con:
            con.executemany("INSERT INTO sessions(token,user_id) VALUES (?,?)", [
                ("detail-driver", self.driver_id), ("detail-rider", self.rider_id),
                ("detail-outsider", self.insert_user(con, "Outsider", "detail-outsider@example.com")),
            ])
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Boulder, CO")
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")[0], 200)
        rider_status, rider = self.request_json(self.server, "GET", f"/api/mobile/rides/activity/detail?rideId={request['public_id']}", "detail-rider")
        driver_status, driver = self.request_json(self.server, "GET", f"/api/mobile/rides/activity/detail?rideId={request['public_id']}", "detail-driver")
        outsider_status, _ = self.request_json(self.server, "GET", f"/api/mobile/rides/activity/detail?rideId={request['public_id']}", "detail-outsider")
        self.assertEqual(rider_status, 200)
        self.assertEqual(driver_status, 200)
        self.assertEqual(outsider_status, 404)
        self.assertEqual(rider["ride"]["dispatchStatus"], "ACCEPTED")
        self.assertEqual(driver["ride"]["dispatchStatus"], "ACCEPTED")

    def test_rider_activity_summary_exposes_accepted_driver_name(self):
        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES (?,?)", ("summary-rider", self.rider_id))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Boulder, CO")
            app.create_ride_dispatch_notifications(con, request, self.rider_id)
        self.assertEqual(app.apply_ride_dispatch_action(self.driver_id, request["public_id"], "ACCEPT")[0], 200)
        status, payload = self.request_json(self.server, "GET", "/api/mobile/rides/activity/summary", "summary-rider")
        self.assertEqual(status, 200)
        ride = next(row for row in payload["rides"] if row["id"] == request["public_id"])
        self.assertEqual(ride["acceptedDriverName"], "Driver One")
        self.assertEqual(ride["dispatchStatus"], "ACCEPTED")
        self.assertEqual(ride["dispatchPhase"], "PICKUP")
        self.assertIsNotNone(ride["originLat"])
        self.assertIsNotNone(ride["destinationLng"])

    def test_active_state_returns_only_active_dispatches(self):
        with app.db() as con:
            con.execute("INSERT INTO sessions(token,user_id) VALUES (?,?)", ("active-driver", self.driver_id))
            offer = self.insert_ride(con, self.driver_id, "CARPOOL_OFFER", "Denver, CO", "Boulder, CO")
            request = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Littleton, CO", "Boulder, CO")
            con.execute("""INSERT INTO ride_dispatch_notifications
                (request_ride_post_id, driver_ride_post_id, driver_user_id, status, journey_phase)
                VALUES (?, ?, ?, 'EN_ROUTE', 'PICKUP')""", (request["id"], offer["id"], self.driver_id))
            completed = self.insert_ride(con, self.rider_id, "CARPOOL_REQUEST", "Denver, CO", "Aurora, CO")
            con.execute("""INSERT INTO ride_dispatch_notifications
                (request_ride_post_id, driver_ride_post_id, driver_user_id, status, journey_phase)
                VALUES (?, ?, ?, 'COMPLETED', 'DROPOFF')""", (completed["id"], offer["id"], self.driver_id))
        status, payload = self.request_json(self.server, "GET", "/api/mobile/rides/active-state", "active-driver")
        self.assertEqual(status, 200)
        self.assertEqual([row["rideId"] for row in payload["rides"]], [request["public_id"]])
        self.assertEqual(payload["rides"][0]["status"], "EN_ROUTE")


def load_tests(loader, _standard_tests, _pattern):
    """Run only the focused API contract tests, not inherited ride tests."""
    suite = unittest.TestSuite()
    for name in (
        "test_activity_summary_paginates_without_duplicate_rows",
        "test_detail_requires_matched_participant_and_returns_dispatch_state",
        "test_rider_activity_summary_exposes_accepted_driver_name",
        "test_active_state_returns_only_active_dispatches",
    ):
        suite.addTest(ActivityApiTest(name))
    return suite


if __name__ == "__main__":
    unittest.main()
