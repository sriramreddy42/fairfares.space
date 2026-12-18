import base64
import os
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

import app


class QuietHandler(app.FairFaresHandler):
    suppress_operational_alerts = True

    def log_message(self, _format, *_args):
        return


class CarpoolDriverVerificationAdminTest(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.old_db_path = os.environ.get("FAIRFARES_DB_PATH")
        self.old_seed = os.environ.get("FAIRFARES_SEED_DEFAULTS")
        os.environ["FAIRFARES_DB_PATH"] = str(Path(self.temp_dir.name) / "fairfares.sqlite3")
        os.environ["FAIRFARES_SEED_DEFAULTS"] = "0"
        app.refresh_storage_paths()
        app.init_db()
        with app.db() as con:
            con.execute("INSERT INTO users (name, email, password_hash, is_verified, is_admin, role) VALUES ('Owner', 'owner@verification.test', 'x', 1, 1, 'ADMIN')")
            self.admin_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute("INSERT INTO users (name, email, password_hash, is_verified) VALUES ('Driver', 'driver@verification.test', 'x', 1)")
            self.driver_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute("INSERT INTO sessions (token, user_id) VALUES ('admin-verification-token', ?)", (self.admin_id,))
            con.execute(
                """INSERT INTO carpool_driver_verifications
                   (user_id, license_image_url, selfie_image_url, status)
                   VALUES (?, 'local://uploads/manual-driver-identity/license.png', 'local://uploads/manual-driver-identity/selfie.png', 'PENDING')""",
                (self.driver_id,),
            )
            self.verification_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])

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

    def test_owner_review_verifies_driver_and_notifies_member(self):
        handler = object.__new__(app.FairFaresHandler)
        handler.require_owner_admin = lambda _fallback="/admin/bookings": {"id": self.admin_id, "name": "Owner"}
        handler.read_form = lambda: {
            "verification_id": str(self.verification_id),
            "action": "VERIFY",
            "review_notes": "License and selfie reviewed.",
            "return_status": "PENDING",
        }
        redirected = []
        handler.redirect = redirected.append
        with patch.object(app, "send_mobile_push_for_users") as send_push:
            handler.review_admin_carpool_verification()
        with app.db() as con:
            row = con.execute("SELECT status, review_notes, reviewed_by, reviewed_at FROM carpool_driver_verifications WHERE id = ?", (self.verification_id,)).fetchone()
        self.assertEqual(row["status"], "VERIFIED")
        self.assertEqual(row["review_notes"], "License and selfie reviewed.")
        self.assertEqual(row["reviewed_by"], self.admin_id)
        self.assertTrue(row["reviewed_at"])
        self.assertEqual(send_push.call_args.args[0], [self.driver_id])
        self.assertEqual(send_push.call_args.args[3]["status"], "VERIFIED")
        self.assertEqual(redirected, ["/admin/carpool-verifications?status=PENDING"])

    def test_owner_queue_renders_pending_driver(self):
        handler = object.__new__(app.FairFaresHandler)
        handler.path = "/admin/carpool-verifications?status=PENDING"
        handler.require_owner_admin = lambda _fallback="/admin/bookings": {"id": self.admin_id, "name": "Owner"}
        handler.render_admin_nav = lambda _user, _section: ""
        rendered = []
        handler.send_html = rendered.append
        handler.admin_carpool_verifications_page()
        html = rendered[0].decode("utf-8")
        self.assertIn("Driver", html)
        self.assertIn("Open driver license", html)
        self.assertIn("Verify driver", html)


if __name__ == "__main__":
    unittest.main()
