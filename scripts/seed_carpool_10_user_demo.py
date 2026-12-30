#!/usr/bin/env python3
"""Seed an isolated, visual carpool demo database.

This is intentionally a local-only data set. It recreates a clean database with
10 drivers, 10 riders, 10 matched route requests, and varied request states for
exercising the mobile carpool UI. The database filename must contain
``carpool-demo``.
"""

from __future__ import annotations

import argparse
import os
import sys
from datetime import date, datetime, timedelta
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="/private/tmp/fairfares-carpool-demo.sqlite3")
    parser.add_argument("--same-day", action="store_true", help="seed Arjun's accepted ride for today, 11 minutes before now, for map/no-show UI testing")
    args = parser.parse_args()
    db_path = Path(args.db).expanduser().resolve()
    if "carpool-demo" not in db_path.name:
        raise SystemExit("Refusing to seed a database not explicitly named *carpool-demo*.")

    # A demo database may contain bookings, chats, and notifications that refer
    # to the seeded users. Recreating this explicitly named disposable file is
    # safer and more reliable than trying to chase every foreign-key relation.
    # Do this only while its local demo server is stopped.
    for candidate in (db_path, Path(f"{db_path}-wal"), Path(f"{db_path}-shm")):
        if candidate.exists():
            candidate.unlink()

    os.environ["FAIRFARES_DB_PATH"] = str(db_path)
    os.environ["FAIRFARES_SEED_DEFAULTS"] = "0"
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import app

    app.refresh_storage_paths()
    app.init_db()
    password = "FairFaresDemo!2026"
    password_hash = app.hash_password(password)
    trip_day = date.today().isoformat() if args.same_day else (date.today() + timedelta(days=2)).isoformat()
    trip_time = (datetime.now().astimezone() - timedelta(minutes=11)).strftime("%-I:%M %p") if args.same_day else "8:00 AM"
    drivers = [
        ("Arjun Reddy", "arjun.driver@carpool-demo.fairfares.test", "Kamareddy Bus Stand", 18.3208, 78.3370, "Secunderabad Railway Station", 17.4399, 78.4983),
        ("Meera Naidu", "meera.driver@carpool-demo.fairfares.test", "Nizamabad Bus Stand", 18.6732, 78.0988, "Hitech City", 17.4435, 78.3772),
        ("Vamshi Kumar", "vamshi.driver@carpool-demo.fairfares.test", "Kamareddy", 18.3208, 78.3370, "JNTU College, Kukatpally", 17.4947, 78.3996),
        ("Sneha Patel", "sneha.driver@carpool-demo.fairfares.test", "Banswada", 18.3788, 77.8786, "Kompally", 17.5438, 78.4874),
        ("Ravi Teja", "ravi.driver@carpool-demo.fairfares.test", "Bodhan", 18.6615, 77.8885, "Miyapur", 17.4963, 78.3558),
        ("Kavya Rao", "kavya.driver@carpool-demo.fairfares.test", "Armoor", 18.7892, 78.2896, "Ameerpet", 17.4375, 78.4483),
        ("Sateesh Reddy", "sateesh.driver@carpool-demo.fairfares.test", "Adilabad", 19.6641, 78.5320, "Secunderabad", 17.4399, 78.4983),
        ("Divya Sri", "divya.driver@carpool-demo.fairfares.test", "Medchal", 17.6297, 78.4814, "Gachibowli", 17.4401, 78.3489),
        ("Kiran Varma", "kiran.driver@carpool-demo.fairfares.test", "Siddipet", 18.1048, 78.8486, "Uppal", 17.4052, 78.5591),
        ("Anil Kumar", "anil.driver@carpool-demo.fairfares.test", "Karimnagar", 18.4386, 79.1288, "LB Nagar", 17.3457, 78.5522),
    ]
    riders = [
        ("Sriram Demo", "sriram.rider@carpool-demo.fairfares.test"),
        ("Anusha Demo", "anusha.rider@carpool-demo.fairfares.test"),
        ("Rahul Demo", "rahul.rider@carpool-demo.fairfares.test"),
        ("Priya Demo", "priya.rider@carpool-demo.fairfares.test"),
        ("Nikhil Demo", "nikhil.rider@carpool-demo.fairfares.test"),
        ("Keerthi Demo", "keerthi.rider@carpool-demo.fairfares.test"),
        ("Manoj Demo", "manoj.rider@carpool-demo.fairfares.test"),
        ("Swathi Demo", "swathi.rider@carpool-demo.fairfares.test"),
        ("Harsha Demo", "harsha.rider@carpool-demo.fairfares.test"),
        ("Deepika Demo", "deepika.rider@carpool-demo.fairfares.test"),
    ]

    with app.db() as con:
        demo_users = con.execute("SELECT id FROM users WHERE email LIKE '%@carpool-demo.fairfares.test'").fetchall()
        demo_ids = [int(row["id"]) for row in demo_users]
        if demo_ids:
            marks = ",".join("?" for _ in demo_ids)
            post_ids = [int(row["id"]) for row in con.execute(f"SELECT id FROM ride_posts WHERE user_id IN ({marks})", demo_ids)]
            if post_ids:
                post_marks = ",".join("?" for _ in post_ids)
                con.execute(f"DELETE FROM ride_dispatch_notifications WHERE request_ride_post_id IN ({post_marks}) OR driver_ride_post_id IN ({post_marks})", (*post_ids, *post_ids))
                con.execute(f"DELETE FROM ride_posts WHERE id IN ({post_marks})", post_ids)
            con.execute(f"DELETE FROM sessions WHERE user_id IN ({marks})", demo_ids)
            con.execute(f"DELETE FROM users WHERE id IN ({marks})", demo_ids)

        driver_ids: list[int] = []
        rider_ids: list[int] = []
        # The demo accounts must look like complete, consenting members to the
        # mobile app.  That keeps the visual test focused on carpool rather
        # than the normal first-run profile wizard.
        consented_at = "2026-12-01T10:00:00Z"
        for index, (name, email, *_route) in enumerate(drivers, start=1):
            con.execute(
                """INSERT INTO users
                   (name, email, password_hash, is_verified, phone, phone_verified_at,
                    consented_at, terms_version, privacy_version, community_guidelines_version,
                    local_city, avatar_mode, avatar_seed)
                   VALUES (?, ?, ?, 1, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?,
                           'Kamareddy, TG, India', 'DICEBEAR', ?)""",
                (name, email, password_hash, f"+919000000{index:03d}", consented_at,
                 app.TERMS_VERSION, app.PRIVACY_VERSION, app.COMMUNITY_GUIDELINES_VERSION, name),
            )
            user_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (f"carpool-demo-driver-{index}", user_id))
            driver_ids.append(user_id)
        for index, (name, email) in enumerate(riders, start=1):
            con.execute(
                """INSERT INTO users
                   (name, email, password_hash, is_verified, phone, phone_verified_at,
                    consented_at, terms_version, privacy_version, community_guidelines_version,
                    local_city, avatar_mode, avatar_seed)
                   VALUES (?, ?, ?, 1, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?,
                           'Kamareddy, TG, India', 'DICEBEAR', ?)""",
                (name, email, password_hash, f"+918000000{index:03d}", consented_at,
                 app.TERMS_VERSION, app.PRIVACY_VERSION, app.COMMUNITY_GUIDELINES_VERSION, name),
            )
            user_id = int(con.execute("SELECT last_insert_rowid()").fetchone()[0])
            con.execute("INSERT INTO sessions (token, user_id) VALUES (?, ?)", (f"carpool-demo-rider-{index}", user_id))
            rider_ids.append(user_id)

        offer_ids: list[int] = []
        request_ids: list[int] = []
        # The first offer is the visual multi-pickup demo: four riders with
        # fixed, agreed pickup points along the Kamareddy → Secunderabad
        # corridor. These are deliberately not live locations.
        shared_route_pickups = [
            ("Kamareddy Bus Stand", 18.3208, 78.3370, "Secunderabad Railway Station", 17.4399, 78.4983),
            ("Kamareddy Railway Station", 18.3249, 78.3414, "Uppal Metro Station", 17.4052, 78.5591),
            ("Bhiknoor Junction", 18.2157, 78.3454, "JNTU College, Kukatpally", 17.4947, 78.3996),
            ("Ramayampet Bus Stand", 18.1019, 78.2672, "Hitech City", 17.4435, 78.3772),
        ]
        for index, ((driver_name, _driver_email, origin, origin_lat, origin_lng, destination, destination_lat, destination_lng), driver_id) in enumerate(zip(drivers, driver_ids), start=1):
            offer_public_id = f"DEMO-OFFER-{index:02d}"
            if index <= len(shared_route_pickups):
                request_origin, request_origin_lat, request_origin_lng, request_destination, request_destination_lat, request_destination_lng = shared_route_pickups[index - 1]
            else:
                request_origin, request_origin_lat, request_origin_lng = origin, origin_lat + .002, origin_lng + .002
                request_destination, request_destination_lat, request_destination_lng = destination, destination_lat + .002, destination_lng + .002
            cursor = con.execute(
                """INSERT INTO ride_posts
                (public_id,user_id,ride_type,rider_role,title,origin_label,origin_lat,origin_lng,destination_label,destination_lat,destination_lng,city_label,pickup_date,pickup_time,start_date,seats,luggage,max_detour_minutes,max_pickup_distance_miles,contribution_per_seat,approval_required,vehicle_make_model,vehicle_year,vehicle_color,license_plate,license_state,status)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ACTIVE')""",
                # Driver one accepts ordinary bookings instantly. A negotiated
                # request must still wait for the driver, which makes this a
                # useful control case for the demo.
                (offer_public_id, driver_id, "CARPOOL_OFFER", "DRIVER", f"Ride offered by {driver_name}", origin, origin_lat, origin_lng, destination, destination_lat, destination_lng, "Kamareddy, TG, India", trip_day, trip_time, trip_day, 4, "1 small bag", 25, 18, 240 + index * 10, 0 if index == 1 else 1, "Maruti Swift", "2024", "White", f"TS09DE{index:02d}", "TG"),
            )
            offer_ids.append(int(cursor.lastrowid))
            negotiated = index % 2 == 1
            request_public_id = f"DEMO-REQUEST-{index:02d}"
            notes = f"Negotiated offer: ₹{200 + index * 10}. Rider note: I can meet at the pickup point on time." if negotiated else "Please confirm my seat when you can."
            cursor = con.execute(
                """INSERT INTO ride_posts
                (public_id,user_id,ride_type,rider_role,title,origin_label,origin_lat,origin_lng,destination_label,destination_lat,destination_lng,city_label,pickup_date,pickup_time,start_date,seats,luggage,max_detour_minutes,max_pickup_distance_miles,contribution_per_seat,approval_required,notes,status)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ACTIVE')""",
                (request_public_id, rider_ids[index - 1], "CARPOOL_REQUEST", "RIDER", f"Ride request from {riders[index - 1][0]}", request_origin, request_origin_lat, request_origin_lng, request_destination, request_destination_lat, request_destination_lng, "Kamareddy, TG, India", trip_day, trip_time, trip_day, 1, "1 small bag", 25, 18, 200 + index * 10, 1, notes),
            )
            request_ids.append(int(cursor.lastrowid))

        # Four confirmed passengers share Arjun's four-seat offer. The rest
        # retain varied states so the broader requests/listings UI is covered.
        dispatches = [
            (request_ids[0], offer_ids[0], driver_ids[0], "ACCEPTED"),
            (request_ids[1], offer_ids[0], driver_ids[0], "ACCEPTED"),
            (request_ids[2], offer_ids[0], driver_ids[0], "ACCEPTED"),
            (request_ids[3], offer_ids[0], driver_ids[0], "ACCEPTED"),
            (request_ids[4], offer_ids[4], driver_ids[4], "PENDING"),
            (request_ids[5], offer_ids[5], driver_ids[5], "ACCEPTED"),
            (request_ids[6], offer_ids[6], driver_ids[6], "EN_ROUTE"),
            (request_ids[7], offer_ids[7], driver_ids[7], "ARRIVED"),
            (request_ids[8], offer_ids[8], driver_ids[8], "PENDING"),
            (request_ids[9], offer_ids[9], driver_ids[9], "PENDING"),
        ]
        for index, (request_id, offer_id, driver_id, status) in enumerate(dispatches, start=1):
            cursor = con.execute(
                """INSERT INTO ride_dispatch_notifications
                (request_ride_post_id,driver_ride_post_id,driver_user_id,radius_miles,status,distance_miles,dropoff_distance_miles,route_deviation_miles,route_deviation_minutes,responded_at)
                VALUES (?,?,?,?,?,?,?,?,?,CASE WHEN ? = 'PENDING' THEN NULL ELSE CURRENT_TIMESTAMP END)""",
                (request_id, offer_id, driver_id, 10, status, round(0.4 + index * .1, 1), round(0.6 + index * .1, 1), round(1.1 + index * .2, 1), 4 + index, status),
            )
            # Arjun is already sharing a current position near the first
            # pickup. That gives the mobile demo an actual driver marker and
            # lets the compact map frame the driver plus all four pickups.
            if driver_id == driver_ids[0] and status == "ACCEPTED":
                con.execute(
                    "UPDATE ride_dispatch_notifications SET driver_lat = ?, driver_lng = ?, driver_location_updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (18.3198, 78.3364, int(cursor.lastrowid)),
                )
            if status != "PENDING":
                con.execute("UPDATE ride_posts SET status = 'ACCEPTED' WHERE id = ?", (request_id,))

    print(f"Seeded 10 drivers + 10 riders + 10 matched requests in {db_path}")
    print("Arjun's route has four confirmed riders with ordered fixed pickup points.")
    print(f"Trip date/time: {trip_day} {trip_time}")
    print(f"Driver sign-in: arjun.driver@carpool-demo.fairfares.test / {password}")
    print(f"Rider sign-in: sriram.rider@carpool-demo.fairfares.test / {password}")
    print("Odd-numbered requests are negotiated offers; even-numbered requests are standard bookings.")


if __name__ == "__main__":
    main()
