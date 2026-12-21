"""Local live-trip bursts. Run python3 -m scripts.stress_live_rides 1000 [--shared-ip].

Use a fresh process per tier so rate-limit windows do not carry over.
All clients use loopback. Only the local test server trusts synthetic IPs.
"""
import argparse
import asyncio
import json
import os
import threading
import time
from collections import Counter
from datetime import date, timedelta
from unittest.mock import patch

import app
from tests.test_ride_carpool_matching import QuietHandler, RideCarpoolMatchingTest


def seed_pair(case, index):
    day = (date(2099, 8, 2) + timedelta(days=index)).isoformat()
    with app.db() as con:
        driver, rider = [
            case.insert_user(con, str(j), f"u{j}@example.com")
            for j in (2 * index, 2 * index + 1)
        ]
        con.executemany("INSERT INTO sessions(token,user_id) VALUES (?,?)",
                        [(f"d{index}", driver), (f"r{index}", rider)])
        case.insert_ride(con, driver, "CARPOOL_OFFER", "300 East 17th Ave, Denver, CO",
                         "Colorado Springs, CO", pickup_date=day)
        request = case.insert_ride(con, rider, "CARPOOL_REQUEST", "Littleton, CO",
                                   "Colorado Springs, CO", pickup_date=day)
        app.create_ride_dispatch_notifications(con, request, rider)
        public_id = request["public_id"]
    for action in ("ACCEPT", "EN_ROUTE"):
        status, result = app.apply_ride_dispatch_action(driver, public_id, action)
        case.assertEqual(status, 200, result)
    return public_id


async def exchange(port, user, ride, phase):
    pair = user // 2
    latitude = 39.7 + pair * .001
    path = "/api/mobile/rides/driver-location"
    if user % 2:
        verb, token, body = f"GET {path}?rideId={ride}", f"r{pair}", ""
    else:
        verb, token = f"POST {path}", f"d{pair}"
        body = json.dumps(dict(rideId=ride, latitude=latitude, longitude=-104.9 + phase * .001,
                               capturedAtMs=int(time.time() * 1000)))
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    try:
        writer.write((
            f"{verb} HTTP/1.0\r\nHost: localhost\r\n"
            f"X-Forwarded-For: 10.0.{user // 250}.{user % 250 + 1}\r\n"
            f"Authorization: Bearer {token}\r\nContent-Type: application/json\r\n"
            f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n{body}"
        ).encode())
        raw = await reader.read()
    finally:
        writer.close()
    status = int(raw.split()[1])
    if status != 200:
        return str(status)
    data = json.loads(raw.split(b"\r\n\r\n", 1)[1])
    if user % 2:
        if not data.get("available"):
            return "unavailable"
        if abs(data["location"]["latitude"] - latitude) > .00001:
            return "wrong driver"
        if phase == 4 and abs(data["location"]["longitude"] + 104.897) > .00001:
            return "stale"
    elif data.get("ignored"):
        return "ignored"
    return "ok"


async def exercise(port, rides):
    users = len(rides) * 2
    failures = 0
    for phase in range(5):
        # Seed every driver, mix reads and writes three times, then verify all riders.
        jobs = range(0, users, 2) if phase == 0 else range(1, users, 2) if phase == 4 else range(users)
        gate = asyncio.Event()

        async def run(user):
            await gate.wait()
            start = time.monotonic()
            try:
                result = await asyncio.wait_for(exchange(port, user, rides[user // 2], phase), 5)
            except Exception as error:
                result = type(error).__name__
            return result, time.monotonic() - start

        tasks = [asyncio.create_task(run(user)) for user in jobs]
        await asyncio.sleep(0)
        gate.set()
        results = await asyncio.gather(*tasks)
        elapsed = sorted(duration for _, duration in results)
        counts = Counter(status for status, _ in results)
        failures += len(results) - counts["ok"]
        print(phase, dict(counts), f"p95={elapsed[int(.95 * (len(elapsed)-1))]:.3f}s max={elapsed[-1]:.3f}s", flush=True)
        await asyncio.sleep(1)
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("users", type=int, choices=[100, 250, 500, 1000])
    parser.add_argument("--shared-ip", action="store_true")
    args = parser.parse_args()
    case = RideCarpoolMatchingTest()
    case.setUp()
    try:
        with patch.dict(os.environ, FAIRFARES_TRUST_PROXY="0" if args.shared_ip else "1"), \
                patch.object(app, "send_mobile_push_for_users"), patch.object(app, "process_mobile_push_outbox"), \
                patch.object(app, "road_route_totals", return_value=None), patch.object(app, "google_route_totals", return_value=None), \
                patch.object(app, "hash_password", return_value="dummy"):
            rides = [seed_pair(case, index) for index in range(args.users // 2)]
            with app.FairFaresHTTPServer(("127.0.0.1", 0), QuietHandler) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    return int(asyncio.run(exercise(server.server_port, rides)) > 0)
                finally:
                    server.shutdown()
                    thread.join()
    finally:
        case.tearDown()


if __name__ == "__main__":
    raise SystemExit(main())
