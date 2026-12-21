"""Regression tests for the HTTP worker pool and live-trip connection lifetime."""
import os
import json
import socket
import tempfile
import threading
import unittest
import urllib.request
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import app


class CapacityTests(unittest.TestCase):
    def test_chat_returns_immediately_when_wait_slots_are_full(self):
        class ChatHandler(app.FairFaresHandler):
            def api_chat_events(self, parsed, *, allow_wait=True):
                self.send_json({"wait": allow_wait})

            def log_message(self, *args):
                pass

        with patch.dict(os.environ, FAIRFARES_HTTP_WORKERS="2"):
            server = app.FairFaresHTTPServer(("127.0.0.1", 0), ChatHandler)
        with server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                url = f"http://127.0.0.1:{server.server_port}/api/chat/events?wait=7"
                with server.chat_wait_slots, urllib.request.urlopen(url, timeout=2) as response:
                    self.assertFalse(json.load(response)["wait"])
                with urllib.request.urlopen(url, timeout=2) as response:
                    self.assertTrue(json.load(response)["wait"])
            finally:
                server.shutdown()
                thread.join()

    def test_location_credit_only_affects_shared_ip(self):
        scope, capacity, window = app.API_WRITE_RATE_LIMITS["/api/mobile/rides/driver-location"]
        ip = "192.0.2.1"
        buckets = OrderedDict()
        with patch.object(app, "_API_RATE_LIMIT_BUCKETS", buckets):
            app.api_rate_limit_retry_after(scope, "session:test", capacity, window, now=1)
            for _ in range(2):
                app.api_rate_limit_retry_after(scope + ":ip", "ip:" + ip, capacity * 8, window, now=1)
            app.credit_verified_driver_fix(ip)
            self.assertEqual(buckets[scope + ":ip", "ip:" + ip], (capacity * 8 - 1.5, 1))
            self.assertEqual(buckets[scope, "session:test"], (capacity - 1, 1))

    def test_tracking_connection_reused_with_independent_transactions(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(
            app, "DB_PATH", Path(directory) / "tracking.sqlite3"
        ), ThreadPoolExecutor(max_workers=1, initializer=app.init_http_worker) as pool:
            def insert():
                with app.tracking_db() as con:
                    con.execute("CREATE TABLE fixes (id INTEGER)")
                    con.execute("INSERT INTO fixes VALUES (1)")
                with self.assertRaises(ValueError), app.tracking_db() as retry:
                    retry.execute("INSERT INTO fixes VALUES (2)")
                    raise ValueError("rollback")
                return id(con)

            def read():
                with app.tracking_db() as con:
                    return id(con), [r[0] for r in con.execute("SELECT id FROM fixes")]

            first = pool.submit(insert).result()
            self.assertEqual(pool.submit(read).result(), (first, [1]))

    def test_pending_limit_and_recovery(self):
        started = threading.Event()
        release = threading.Event()

        def handler(sock, address, server):
            started.set()
            release.wait(3)
            sock.sendall(b"done")

        with patch.dict(os.environ, FAIRFARES_HTTP_WORKERS="1", FAIRFARES_HTTP_PENDING="1"):
            server = app.FairFaresHTTPServer(("127.0.0.1", 0), handler)
        with server:
            clients = []
            try:
                for _ in range(3):
                    client, request = socket.socketpair()
                    clients.append(client)
                    client.settimeout(2)
                    server.process_request(request, ("127.0.0.1", 1))
                    self.assertTrue(started.wait(1))
                self.assertIn(b"503 Service Unavailable", clients[2].recv(512))
                release.set()
                for client in clients[:2]:
                    self.assertEqual(client.recv(4), b"done")
                server._pool.submit(lambda: None).result(timeout=2)
                self.assertTrue(server._capacity.acquire(blocking=False))
                self.assertTrue(server._capacity.acquire(blocking=False))
            finally:
                release.set()
                for client in clients:
                    client.close()
