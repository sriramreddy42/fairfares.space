"""Device-scoped updates for already-started FairFares trips."""
from __future__ import annotations

from carpool_segments import mixed_stop_order
import os
import re
import threading
import time
from notification_copy import trip_te
from functools import lru_cache
from concurrent.futures import ThreadPoolExecutor

def apple_configured():
    return all(os.environ.get(key) for key in ("APNS_KEY_ID", "APNS_TEAM_ID", "APNS_PRIVATE_KEY"))


def rider_plan(con, dispatch_id):
    """Internal only. Expose counts and totals, never intermediate waypoints."""
    rows = con.execute("""
        SELECT d.id,d.status,d.journey_phase,d.stop_order,d.dropoff_order,
               r.origin_lat,r.origin_lng,r.destination_lat,r.destination_lng
        FROM ride_dispatch_notifications target
        JOIN ride_dispatch_notifications d ON d.driver_ride_post_id=target.driver_ride_post_id
          AND d.driver_user_id=target.driver_user_id
        JOIN ride_posts r ON r.id=d.request_ride_post_id
        WHERE target.id=? AND target.driver_ride_post_id>0
          AND d.status IN ('ACCEPTED','EN_ROUTE','ARRIVED','IN_PROGRESS')
        """, (dispatch_id,)).fetchall()
    target = next((r for r in rows if r["id"] == dispatch_id), None)
    if not target or not any(r["status"] in ("EN_ROUTE","ARRIVED") for r in rows):
        return None
    waiting = target["status"] == "ACCEPTED"
    pickups = [r for r in rows if r["status"] != "IN_PROGRESS" and r["journey_phase"] != "DROPOFF"]
    offer = con.execute("""SELECT o.origin_lat,o.origin_lng,o.destination_lat,o.destination_lng
        FROM ride_posts o JOIN ride_dispatch_notifications d ON o.id=d.driver_ride_post_id
        WHERE d.id=?""", (dispatch_id,)).fetchone()
    points = []
    if offer:
        order = mixed_stop_order(offer, ((r["id"], r["status"], r["journey_phase"], r) for r in rows))
        by_id = {r["id"]: r for r in rows}
        for key, pickup in sorted(order, key=order.get):
            prefix = "origin" if pickup else "destination"
            points.append((by_id[key][prefix+"_lat"], by_id[key][prefix+"_lng"]))
            if key == dispatch_id:
                return {"points": tuple(points), "before": len(points)-1, "waiting": waiting,
                        "pickup": bool(pickups), "mixed": True}
    for group, field, prefix in [(pickups, "stop_order", "origin"), (rows, "dropoff_order", "destination")]:
        if len(group) > 1 and (any(not r[field] for r in group) or len({r[field] for r in group}) != len(group)):
            return None
        for r in sorted(group, key=lambda r: r[field] or 0):
            points.append((r[prefix+"_lat"], r[prefix+"_lng"]))
            if r["id"] == dispatch_id:
                return {"points": tuple(points), "before": len(points)-1, "waiting": waiting,
                        "pickup": bool(pickups)}


def progress_label(plan):
    count = plan["before"]
    if plan["waiting"] and not plan.get("mixed"):
        return f"{count} pickup{'s' if count != 1 else ''} before you"
    if count:
        return f"{count} stop{'s' if count != 1 else ''} before yours"
    return "Your stop is next"


def subscribe(con, user, ride, platform, token, environment, language="en"):
    if platform == "ios":
        if environment not in {"sandbox", "production"} or not re.fullmatch(r"(?:[a-f0-9]{2}){16,512}", token):
            return False
    elif platform == "android":
        environment = ""
        if not con.execute("""SELECT 1 FROM mobile_push_tokens WHERE token=? AND user_id=?
                AND platform='android' AND enabled=1""", (token, user)).fetchone():
            return False
    else:
        return False
    row = con.execute("""SELECT d.id,d.status FROM ride_dispatch_notifications d
        JOIN ride_posts r ON r.id=d.request_ride_post_id
        WHERE r.public_id=? AND (r.user_id=? OR d.driver_user_id=?)
        AND (d.status IN ('EN_ROUTE','ARRIVED','IN_PROGRESS') OR
             (d.status='ACCEPTED' AND r.user_id=?)) ORDER BY d.id DESC LIMIT 1""",
        (ride, user, user, user)).fetchone()
    if not row or (row["status"] == "ACCEPTED" and not rider_plan(con, row["id"])):
        return False
    con.execute("""INSERT INTO trip_push_devices(token,user_id,dispatch_id,platform,environment,registered,push_language)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT(token) DO UPDATE SET
        user_id=excluded.user_id, dispatch_id=excluded.dispatch_id, environment=excluded.environment,
        registered=excluded.registered, push_language=excluded.push_language, last_state='', sent=0""",
        (token, user, row["id"], platform, environment, int(time.time()), "te" if language == "te" else "en"))
    return True


def stage(status, phase, driver=True):
    if status == "EN_ROUTE" and phase == "PICKUP" and not driver:
        return "Driver is on the way"
    if status == "IN_PROGRESS":
        return "Ride in progress"
    if status in ("ARRIVED", "EN_ROUTE"):
        return ("Arrived at " if status == "ARRIVED" else "Heading to ") + (
            "destination" if phase == "DROPOFF" else "pickup")
    return ""


@lru_cache(maxsize=2)
def bearer(period):
    import jwt
    return jwt.encode({"iss": os.environ["APNS_TEAM_ID"], "iat": int(time.time())},
                      os.environ["APNS_PRIVATE_KEY"].replace("\\n", "\n"), algorithm="ES256",
                      headers={"kid": os.environ["APNS_KEY_ID"]})


def deliver(client, row, label, minutes, until, now):
    """Return done, remove (expired destination), or retry. Never log device tokens."""
    ended = not label
    if row["platform"] == "android":
        data = dict(type="TRIP_LIVE_UPDATE", rideId=row["public_id"], stage=label,
                    etaMinutes=minutes or 0, expires=until * 1000, sentAt=now * 1000, ended=ended)
        result = client.post("https://exp.host/--/api/v2/push/send", json=[
            dict(to=row["token"], data=data, priority="high" if ended or not minutes else "normal",
                 ttl=300 if ended else 60)])
        result.raise_for_status()
        ticket = result.json()["data"][0]
        if ticket.get("details", {}).get("error") == "DeviceNotRegistered":
            return "remove"
        return "done" if ticket.get("status") == "ok" else "retry"

    host = "api.sandbox.push.apple.com" if row["environment"] == "sandbox" else "api.push.apple.com"
    # Swift Date's default Codable epoch is Jan 1 2001; APNs timestamps are Unix seconds.
    aps = {"timestamp": now, "event": "end" if ended else "update",
           "content-state": {"stage": label or (trip_te("Trip ended") if dict(row).get("push_language") == "te" else "Trip ended"), "updated": now - 978307200,
                             "etaMinutes": minutes}}
    aps["dismissal-date" if ended else "stale-date"] = now - 1 if ended else until
    response = client.post(f"https://{host}/3/device/{row['token']}", json={"aps": aps}, headers={
        "authorization": "bearer " + bearer(now // 2400), "apns-push-type": "liveactivity",
        "apns-topic": "com.fairfares.mobile.push-type.liveactivity",
        "apns-priority": "5" if minutes else "10", "apns-expiration": str(now + 300 if ended else until)})
    if response.status_code == 410 or (response.status_code == 400 and
            response.json().get("reason") in ("BadDeviceToken", "DeviceTokenNotForTopic")):
        return "remove"
    return "done" if response.status_code == 200 else "retry"


def process(db, client, eta, now, pool=None):
    with db() as con:
        rows = con.execute("""SELECT t.*, d.driver_lat,d.driver_lng,d.driver_user_id, d.status, d.journey_phase, d.driver_location_updated_at,
            r.public_id, r.origin_lat, r.origin_lng, r.destination_lat, r.destination_lng,
            COALESCE(p.carpool_enabled,1) AS allowed, m.id AS android_id
            FROM trip_push_devices t LEFT JOIN ride_dispatch_notifications d ON d.id=t.dispatch_id
            LEFT JOIN ride_posts r ON r.id=d.request_ride_post_id
            LEFT JOIN mobile_notification_preferences p ON p.user_id=t.user_id
            LEFT JOIN mobile_push_tokens m ON m.token=t.token AND m.user_id=t.user_id AND m.enabled=1
            ORDER BY t.sent""").fetchall()

        plans = {}
        for row in rows:
            if (row["driver_user_id"] != row["user_id"] and row["allowed"]
                    and row["status"] in ("ACCEPTED", "IN_PROGRESS", "EN_ROUTE")
                    and row["dispatch_id"] not in plans and now - row["registered"] <= 86400):
                plans[row["dispatch_id"]] = rider_plan(con, row["dispatch_id"])

    def send(row):
        expired = now - row["registered"] > 86400
        disabled = row["platform"] == "android" and not row["android_id"]
        label = stage(row["status"], row["journey_phase"], row["driver_user_id"] == row["user_id"]) if row["allowed"] and not expired else ""
        plan = plans.get(row["dispatch_id"]) if not expired and row["user_id"] != row["driver_user_id"] else None
        if plan and (plan["before"] or row["journey_phase"] == "DROPOFF"):
            label = progress_label(plan)
        minutes, until = None, now + 180
        if label and not disabled and (row["status"] == "EN_ROUTE" or plan):
            minutes, until = eta(row, now, plan)
        if row["push_language"] == "te":
            label = trip_te(label)
        state = f"{label}:{minutes}"
        if not disabled and not expired and row["last_state"] == state and now - row["sent"] < (30 if minutes else 120):
            return
        try:
            outcome = "remove" if disabled else deliver(client, row, label, minutes, until, now)
        except Exception as error:
            print("Trip push deferred:", type(error).__name__)
            outcome = "retry"
        key = (row["token"], row["dispatch_id"], row["registered"])
        if outcome == "remove" or (not label and outcome == "done") or expired:
            with db() as con:
                con.execute("DELETE FROM trip_push_devices WHERE token=? AND dispatch_id=? AND registered=?", key)
        elif outcome == "done":
            with db() as con:
                con.execute("UPDATE trip_push_devices SET last_state=?, sent=? WHERE token=? AND dispatch_id=? AND registered=?",
                            (state, now, *key))


    if pool is None:
        for row in rows:
            send(row)
    else:
        # Finish a batch before reading the next snapshot so the same device
        # never receives competing requests from successive worker passes.
        list(pool.map(send, rows))


def start(db, eta):
    def worker():
        import httpx
        with httpx.Client(http2=True, timeout=5) as client, ThreadPoolExecutor(max_workers=8) as pool:
            while True:
                try:
                    process(db, client, eta, int(time.time()), pool)
                except Exception as error:
                    print("Trip push worker:", type(error).__name__)
                time.sleep(5)
    threading.Thread(target=worker, daemon=True, name="trip-updates").start()
