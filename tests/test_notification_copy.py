import unittest

from notification_copy import localized_push, RENTALS, FESTIVALS, TRIP_TE, trip_te


class NotificationCopyTest(unittest.TestCase):
    def test_private_content(self):
        for words in ("Hi! Where are you?", "New Chitthi letter", "ఎక్కడున్నారు?"):
            self.assertEqual(localized_push("te", "Arjun", words, {"type":"CHITTHI_MESSAGE"}), ("Arjun", words))
        title, text = localized_push("te", "Ride found for your trip",
            "A ride is available for Kamareddy → Hyderabad. Open FairFares to view it.", {"type":"CARPOOL_MATCH"})
        self.assertIn("మీ రూట్‌లో", title)
        self.assertIn("Kamareddy → Hyderabad", text)
        self.assertIn("TS09AB1234", localized_push("te", "Your ride is here", "Vehicle: TS09AB1234.",
            {"type":"CARPOOL_STATUS","status":"ARRIVED"})[1])

    def test_unknown_system_copy(self):
        for kind in ("NEW_TYPE", "FAIRFARES_PROMO"):
            for value in localized_push("te", "New alert", "Details", {"type":kind}):
                self.assertRegex(value, "[ఀ-౿]")
        self.assertRegex(trip_te("New stage"), "[ఀ-౿]")
        self.assertEqual(trip_te(""), "")

    def test_categories(self):
        cases = [("RENTAL_BOOKING",dict(event=e)) for e in RENTALS]
        cases += [("FAIRFARES_PROMO",dict(campaign=e)) for e in FESTIVALS]
        cases += [(kind,{}) for kind in ["COMMUNITY_ACCEPTED","USER_RATING","CARPOOL_VERIFICATION","NOTIFICATION_TEST"]]
        for kind, fields in cases:
            data = {"type":kind, **fields}
            self.assertEqual(localized_push("en","Original","Text",data),("Original","Text"))
            for value in localized_push("te","Original","Text",data):
                self.assertRegex(value, "[ఀ-౿]")
        for stage in [*TRIP_TE, "1 stop before yours", "2 pickups before you"]:
            self.assertRegex(trip_te(stage), "[ఀ-౿]")
