"""Shared carpool geometry for reservations, navigation and rider ETAs."""
import math


def valid_ride_coordinate_pair(latitude: object, longitude: object) -> bool:
    """Accept real map coordinates while rejecting malformed values and 0,0."""
    try:
        lat = float(latitude)
        lng = float(longitude)
    except (TypeError, ValueError):
        return False
    return (
        math.isfinite(lat)
        and math.isfinite(lng)
        and -90 <= lat <= 90
        and -180 <= lng <= 180
        and not (abs(lat) < 0.0001 and abs(lng) < 0.0001)
    )


def carpool_segment(offer, trip) -> tuple[float, float]:
    """Half-open interval on one fixed offer axis, shared by inventory and stop planning.

    Use the same projection for every passenger so a shared stop is identical
    on both legs. Missing, reversed or degenerate trips reserve the whole route.
    """
    if trip is None:
        return (0., 1.)
    points = []
    for row in (offer, trip):
        for end in ("origin", "destination"):
            lat, lng = row[end + "_lat"], row[end + "_lng"]
            if not valid_ride_coordinate_pair(lat, lng):
                return (0., 1.)
            points.append((float(lat), float(lng)))
    (lat, lng), (end_lat, end_lng), pickup, dropoff = points
    scale = max(0.2, math.cos(math.radians((lat + end_lat) / 2)))
    dx, dy = (end_lng - lng) * scale, end_lat - lat
    length_sq = dx * dx + dy * dy
    if length_sq < 1e-12 or abs(end_lng - lng) > 180:
        return (0., 1.)

    def progress(point):
        value = ((point[1] - lng) * scale * dx + (point[0] - lat) * dy) / length_sq
        return min(1., max(0., value))

    start, end = progress(pickup), progress(dropoff)
    return (start, end) if start < end else (0., 1.)


def mixed_stop_order(offer, stops):
    """Return global stop numbers only when a drop-off precedes a later pickup."""
    events = []
    for dispatch_id, status, phase, trip in stops:
        start, end = carpool_segment(offer, trip)
        locked = status in ("EN_ROUTE", "ARRIVED")
        if status != "IN_PROGRESS" and phase != "DROPOFF":
            events.append((-1 if locked else start, 1, dispatch_id))
        # A rider who is merely accepted has not boarded, so their destination
        # cannot participate in the drop-off ordering yet.  Adding it here
        # made mixed pickup/drop-off plans contain phantom future drop-offs.
        if status == "IN_PROGRESS" or phase == "DROPOFF":
            events.append((-1 if locked and phase == "DROPOFF" else end, 0, dispatch_id))
    pickups = [pos for pos, pickup, _ in events if pickup]
    dropoffs = [pos for pos, pickup, _ in events if not pickup]
    # Before any rider boards there is no drop-off event to interleave.  The
    # pickup planner should keep its normal proximity order in that state.
    if not pickups or not dropoffs or min(dropoffs) > max(pickups):
        return {}
    return {(key, pickup): index for index, (_, pickup, key) in enumerate(sorted(events), 1)}
