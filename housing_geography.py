"""India housing discovery. Boundaries affect discovery, never listing identity."""
import math
import re
import time
import urllib.parse
import json

from housing_locality import key, region, public_name


def _ring_contains(ring, x, y):
    inside = False
    for start, end in zip(ring, ring[1:]):
        x1, y1 = start[:2]
        x2, y2 = end[:2]
        if (y1 > y) != (y2 > y) and x < x1 + (x2-x1)*(y-y1)/(y2-y1):
            inside = not inside
    return inside


def contains(shape, lat, lng):
    return any(_ring_contains(polygon[0], lng, lat)
               and not any(_ring_contains(hole, lng, lat) for hole in polygon[1:])
               for polygon in shape)


def valid_shape(geometry, lat, lng):
    if geometry["type"] not in ("Polygon", "MultiPolygon"):
        return []
    shape = geometry["coordinates"]
    if geometry["type"] == "Polygon":
        shape = [shape]
    if not shape or any(not polygon for polygon in shape):
        return []
    if any(len(ring) < 4 or ring[0] != ring[-1] for poly in shape for ring in poly):
        return []
    coords = [pt for poly in shape for ring in poly for pt in ring]
    if not coords or len(coords) > 50000 or any(not (65 < pt[0] < 100 and 4 < pt[1] < 40) for pt in coords):
        return []
    if contains(shape, lat, lng):
        return shape
    return []


def city_shape(features, city, lat, lng):
    """A municipality must identify itself. Districts and metros are too broad."""
    for feature in features:
        try:
            props = feature["properties"]
            raw = (props.get("datasource") or {}).get("raw") or {}
            categories = props.get("categories") or []
            if not (raw.get("place") in ("city", "town", "municipality")
                    or any(c in categories for c in ("administrative.city_level", "administrative.municipality_level"))):
                continue
            if str(props.get("country_code") or "IN").upper() != "IN":
                continue
            if props.get("state") and region("city," + props["state"]) != region(city):
                continue
            if key(city) not in {key(n) for n in (props.get("name"), raw.get("name:en"), props.get("city")) if n}:
                continue
            shape = valid_shape(feature["geometry"], lat, lng)
            if shape:
                return shape
        except (TypeError, ValueError, KeyError, IndexError, AttributeError):
            continue
    return []


def interior(shape, lat, lng):
    """Keep a 1 km margin for simplified boundary geometry, including holes."""
    if not contains(shape, lat, lng):
        return False
    scale = 111 * math.cos(math.radians(lat))
    for polygon in shape:
        for ring in polygon:
            for a, b in zip(ring, ring[1:]):
                x, y = (a[0]-lng)*scale, (a[1]-lat)*111
                dx, dy = (b[0]-a[0])*scale, (b[1]-a[1])*111
                t = min(1, max(0, -(x*dx+y*dy)/(dx*dx+dy*dy or 1)))
                if math.hypot(x+t*dx, y+t*dy) <= 1:
                    return False
    return True


def catalog_members(con, city, shape):
    if not shape:
        return []
    rows = con.execute("""SELECT id,admin1_name,lat,lng FROM location_catalog
        WHERE location_type='NEIGHBORHOOD' AND country_code='IN' AND city_name=''
          AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?""", bounds(0, 0, 0, shape))
    return [ident for ident, state, lat, lng in rows
            if region("city," + state) == region(city) and interior(shape, lat, lng)]


def metro_shape(features, lat, lng):
    for feature in features:
        try:
            props = feature["properties"]
            if not re.search(r"\bmetropolitan (area|region)\b|\bmetro (area|region)\b", props.get("name", ""), re.I):
                continue
            shape = valid_shape(feature["geometry"], lat, lng)
            if shape:
                return shape
        except (TypeError, ValueError, KeyError, IndexError, AttributeError):
            continue
    return []


def bounds(lat, lng, miles, shape):
    if shape:
        coords = [pt for poly in shape for pt in poly[0]]
        xs, ys = zip(*(p[:2] for p in coords))
        return min(ys), max(ys), min(xs), max(xs)
    delta = miles / 68.9
    width = delta / max(.1, math.cos(math.radians(abs(lat)+delta)))
    return lat-delta, lat+delta, lng-width, lng+width


def stored(con, city):
    row = con.execute("""SELECT lat,lng,polygons FROM housing_city_geography
        WHERE state_key=? AND city_key=? AND expires_at>?""",
        (region(city), key(city), time.time())).fetchone()
    if not row:
        return {}
    return {"lat": row[0], "lng": row[1], "shape": json.loads(row[2])}


def fetch(city, center, api_key, request):
    """Resolve only the public city, never a device or household coordinate."""
    if not api_key or not region(city) or not all(public_name(x) for x in city.split(",")[:2]):
        return {}
    def get(endpoint, **params):
        url = "https://api.geoapify.com/v1/" + endpoint + "?" + urllib.parse.urlencode(dict(params, apiKey=api_key))
        return request(url, timeout=2)

    lat, lng = center.get("lat"), center.get("lng")
    try:
        if not lat or not lng:
            data = get("geocode/search", text=city, type="city", filter="countrycode:in", format="json", limit=4)
            for item in data.get("results", []):
                if (item.get("result_type") == "city" and item.get("country_code","").upper() == "IN"
                    and key(item.get("city") or item.get("name")) == key(city)
                    and region("city," + str(item.get("state") or "")) == region(city)):
                    lat, lng = float(item["lat"]), float(item["lon"])
                    break
        if not lat or not lng or not (6 < lat < 38 and 67 < lng < 98):
            return {}
        result = get("boundaries/part-of", lat=lat, lon=lng, boundaries="administrative", geometry="geometry_1000")
        shape = metro_shape(result.get("features", []), lat, lng)
        data = {"lat": lat, "lng": lng, "shape": shape}
        municipality = city_shape(result.get("features", []), city, lat, lng)
        if municipality:
            data["municipality"] = municipality
        return data
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, AttributeError):
        return {"lat": lat, "lng": lng, "shape": [], "retry": True} if lat and lng and 6 < lat < 38 and 67 < lng < 98 else {}


def save(con, city, data):
    # Keep valid boundaries for 30 days and avoid repeated empty lookups.
    ttl = 900 if data.get("retry") else (30 if data["shape"] or data.get("municipality") else 7) * 86400
    members = catalog_members(con, city, data.get("municipality"))
    identity = (region(city), key(city))
    expiry = time.time() + ttl
    con.execute("DELETE FROM housing_area_parents WHERE state_key=? AND city_key=?", identity)
    con.executemany("""INSERT INTO housing_area_parents(state_key,city_key,location_id,expires_at)
        VALUES (?,?,?,?)""", [(*identity, ident, expiry) for ident in members])
    con.execute("""INSERT OR REPLACE INTO housing_city_geography
        (state_key, city_key, lat, lng, polygons, expires_at, display_label) VALUES (?,?,?,?,?,?,?)""",
        (region(city), key(city), data["lat"], data["lng"], json.dumps(data["shape"]), expiry, city))
