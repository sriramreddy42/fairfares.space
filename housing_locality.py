"""Housing-only place aliases. Never use a city's centroid as a neighborhood pin."""
import unicodedata



def key(label):
    label = unicodedata.normalize("NFC", (label or "").split(",")[0]).casefold()
    return "".join(c for c in label if c.isalnum() or unicodedata.category(c).startswith("M"))


CITIES = {
    "Kamareddy, Telangana, India": ("kamaredy", "kamareddi", "కామారెడ్డి"),
    "Hyderabad, Telangana, India": ("hyderabad", "hyderbad", "హైదరాబాద్", "హైదరాబాదు"),
    "Nizamabad, Telangana, India": ("నిజామాబాద్",),
    "Warangal, Telangana, India": ("వరంగల్",),
    "Vijayawada, Andhra Pradesh, India": ("విజయవాడ",),
    "Visakhapatnam, Andhra Pradesh, India": ("విశాఖపట్నం", "వైజాగ్"),
}
ALIASES = {key(alias): city for city, aliases in CITIES.items() for alias in aliases}
# These labels come from the community. Coordinates must come from the catalogue.
LOCALITIES = {
    ("telangana", "kamareddy"): {
        "Varalaxmi Gardens": ("Varalakshmi Gardens", "వరలక్ష్మి గార్డెన్స్", "వరలక్ష్మి గార్డెన్స్‌"),
        "Sri Ram Nagar": ("Sree Ram Nagar", "శ్రీరామ్ నగర్", "శ్రీరామ నగర్"),
    }
}


# These normalize queries only. They cannot create a suggestion or a map pin.
HYDERABAD_ALIASES = {
    key(alias): label for label, aliases in {
        "Langar Houz": ("Langer House", "Langar House"),
        "Gachibowli": ("Gachobowli", "గచ్చిబౌలి", "గచ్చిబౌలీ"),
        "Jubilee Hills": ("Jubliee Hills", "జూబ్లీ హిల్స్"),
        "Madhapur": ("మాదాపూర్", "మాధాపూర్"),
        "Kondapur": ("కొండాపూర్",),
        "Kukatpally": ("కూకట్‌పల్లి", "Kukatpalli"),
        "Miyapur": ("మియాపూర్",),
        "Ameerpet": ("అమీర్‌పేట", "Amirpet"),
        "Banjara Hills": ("బంజారా హిల్స్",),
        "HITEC City": ("Hitech City", "హైటెక్ సిటీ"),
    }.items() for alias in aliases
}


def city_label(value):
    name = key(value)
    if "," not in value:
        if name == "kamareddy":
            return "Kamareddy, Telangana, India"
        return ALIASES.get(name, value)
    return value


def area_label(city, value):
    token = key(value)
    if key(city) == "hyderabad" and region(city) == "telangana":
        return HYDERABAD_ALIASES.get(token, value)
    for label, variants in LOCALITIES.get((region(city), key(city)), {}).items():
        if any(token == key(v) for v in (label, *variants)):
            return label
    return value


def matches(city, area, fields):
    target = key(area_label(city, area))
    return bool(target) and any(target == key(area_label(city, field or "")) for field in fields)


def city_pattern(root):
    return root.replace("!", "!!").replace("%", "!%").replace("_", "!_") + ",%"


def install_city_index(con):
    """Keep exact alternate names searchable without scanning the gazetteer."""
    con.execute("""CREATE INDEX IF NOT EXISTS housing_verified_cities
        ON housing_localities(city_key, city) WHERE status='VERIFIED'""")
    con.execute("""CREATE INDEX IF NOT EXISTS housing_populated_names
        ON location_catalog(ascii_name COLLATE NOCASE)
        WHERE country_code='IN' AND location_type='CITY' AND population>0""")
    con.execute("""CREATE INDEX IF NOT EXISTS housing_india_ascii
        ON location_catalog(ascii_name COLLATE NOCASE)
        WHERE country_code='IN' AND location_type='CITY'""")
    con.execute("""CREATE INDEX IF NOT EXISTS housing_india_name
        ON location_catalog(name COLLATE NOCASE)
        WHERE country_code='IN' AND location_type='CITY'""")
    con.execute("""CREATE INDEX IF NOT EXISTS housing_india_neighborhood
        ON location_catalog(city_name COLLATE NOCASE)
        WHERE country_code='IN' AND location_type='NEIGHBORHOOD'""")
    con.execute("""CREATE TABLE IF NOT EXISTS housing_area_parents (
        location_id INTEGER NOT NULL REFERENCES location_catalog(id) ON DELETE CASCADE,
        state_key TEXT NOT NULL, city_key TEXT NOT NULL, expires_at REAL NOT NULL,
        PRIMARY KEY(state_key,city_key,location_id))""")
    con.execute("""CREATE INDEX IF NOT EXISTS housing_parent_location
        ON housing_area_parents(location_id,expires_at)""")
    if con.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='housing_alias_insert'").fetchone():
        return
    con.execute("""CREATE TABLE IF NOT EXISTS housing_city_aliases (
        alias TEXT COLLATE NOCASE, location_id INTEGER REFERENCES location_catalog(id) ON DELETE CASCADE,
        PRIMARY KEY(alias,location_id))""")
    con.execute("CREATE INDEX IF NOT EXISTS housing_alias_id ON housing_city_aliases(location_id)")
    # Quote the whole string before turning the comma-delimited aliases into a JSON array.
    for event in ("insert", "update"):
        cleanup = "DELETE FROM housing_city_aliases WHERE location_id=OLD.id; DELETE FROM housing_area_parents WHERE location_id=OLD.id;" if event == "update" else ""
        condition = "WHEN NEW.country_code='IN' AND NEW.location_type='CITY' AND NEW.alternate_names!=''" if event == "insert" else ""
        con.execute(f"""CREATE TRIGGER IF NOT EXISTS housing_alias_{event} AFTER {event} ON location_catalog
            {condition} BEGIN
              {cleanup}
              INSERT OR IGNORE INTO housing_city_aliases(alias,location_id)
              SELECT DISTINCT trim(value), NEW.id FROM json_each('[' || replace(json_quote(NEW.alternate_names), ',', '","') || ']')
              WHERE NEW.country_code='IN' AND NEW.location_type='CITY' AND length(trim(value))>=3;
            END""")
    con.execute("""INSERT OR IGNORE INTO housing_city_aliases(alias,location_id)
        SELECT trim(a.value), p.id FROM location_catalog p,
          json_each('[' || replace(json_quote(p.alternate_names), ',', '","') || ']') a
        WHERE p.country_code='IN' AND p.location_type='CITY' AND p.alternate_names!=''
          AND length(trim(a.value))>=3""")


def exact_city(con, label):
    """Prefer a real city name over an alias. Never select a POI or guess a state."""
    root = label.split(",")[0].strip()
    state = region(label)
    if len(root) < 3:
        return {}
    # Explicit UNIONs avoid SQLite scanning every Indian settlement for an OR.
    rows = con.execute("""SELECT name,ascii_name,admin1_name,lat,lng,population
        FROM location_catalog WHERE id IN (
          SELECT id FROM location_catalog INDEXED BY housing_india_ascii
            WHERE country_code='IN' AND location_type='CITY' AND ascii_name=? COLLATE NOCASE
          UNION SELECT id FROM location_catalog INDEXED BY housing_india_name
            WHERE country_code='IN' AND location_type='CITY' AND name=? COLLATE NOCASE
          UNION SELECT location_id FROM housing_city_aliases WHERE alias=?
        )""", (root, root, root)).fetchall()
    rows = [r for r in rows if r[2] and not r[2].isdigit() and
            (not state or region("city," + r[2]) == state)]
    # The gazetteer also calls villages CITY. Use a single documented
    # population center ahead of otherwise unranked homonyms.
    populated = [r for r in rows if r[5] > 0]
    if len(populated) == 1:
        rows = populated
    direct = [r for r in rows if key(root) in (key(r[0]), key(r[1]))]
    choices = direct or rows
    if len(choices) != 1:
        return {}
    name, ascii_name, province, lat, lng, _ = choices[0]
    return dict(label=f"{ascii_name or name}, {province}, IN", lat=lat, lng=lng, source="offline-catalogue")


def spelling_distance(term, candidate):
    """Bounded edit distance including swapped adjacent letters. Suggestions only."""
    maximum = 2 if len(term) >= 8 else 1
    if (not 4 <= len(term) <= 64 or abs(len(term) - len(candidate)) > maximum
            or [c for c in term if c.isdigit()] != [c for c in candidate if c.isdigit()]):
        return None
    prev = list(range(len(candidate) + 1))
    older = None
    for i, a in enumerate(term, 1):
        row = [i] + [maximum + 1] * len(candidate)
        for j in range(max(1, i - maximum), min(len(candidate), i + maximum) + 1):
            row[j] = min(prev[j]+1, row[j-1]+1, prev[j-1]+(a != candidate[j-1]))
            if older is not None and j > 1 and a == candidate[j-2] and term[i-2] == candidate[j-1]:
                row[j] = min(row[j], older[j-2]+1)
        if min(row) > maximum:
            return None
        older, prev = prev, row
    return prev[-1] if prev[-1] <= maximum else None


def city_hints(con, query, limit):
    """Search a bounded set of public names, never store typed mistakes."""
    term = key(query)
    if not 3 <= len(term) <= 64 or "," in query:
        return []
    ranked = {}

    def consider(label, variant, popularity):
        token = key(variant)
        if token.startswith(term):
            distance = 0
        else:
            distance = spelling_distance(term, token)
            if distance is None:
                return
        rank = (distance, token != term, -popularity, label)
        if label not in ranked or rank < ranked[label]:
            ranked[label] = rank

    for label, in con.execute("SELECT display_label FROM housing_city_geography WHERE display_label!=''"):
        consider(label, label, 0)
    for label, in con.execute("""SELECT DISTINCT city FROM housing_localities
            WHERE status='VERIFIED' AND geo_lat IS NOT NULL AND geo_lng IS NOT NULL
              AND city_key>=? AND city_key<?""", (term[:2], term[:2]+'\uffff')):
        consider(label, label, 0)
    # Index the first two letters, then score the name and aliases locally.
    prefix = term[:2]
    rows = con.execute("""SELECT ascii_name,name,admin1_name,population,alternate_names
        FROM location_catalog WHERE id IN (
            SELECT id FROM location_catalog INDEXED BY housing_populated_names
            WHERE country_code='IN' AND location_type='CITY' AND population>0
              AND ascii_name>=? COLLATE NOCASE AND ascii_name<? COLLATE NOCASE
            UNION SELECT location_id FROM housing_city_aliases
              WHERE alias>=? AND alias<?
        ) AND population>0 ORDER BY population DESC LIMIT 160""",
        (prefix, prefix+'\uffff', prefix, prefix+'\uffff'))
    rows = list(rows)
    canonical = {key(n) for row in rows for n in row[:2] if n}
    for ascii_name, name, state, population, aliases in rows:
        if not state or state.isdigit():
            continue
        label = f"{ascii_name or name}, {state}, IN"
        for variant in (ascii_name, name, *aliases.split(",")):
            if not variant.casefold().startswith(prefix):
                continue
            # An alternate name may be the primary name of another city.
            if variant not in (name, ascii_name) and key(variant) in canonical:
                continue
            consider(label, variant, population)
    return sorted(ranked, key=ranked.get)[:limit]


def options(con, city, area, limit):
    """Use public locality labels, never member addresses or listing coordinates."""
    root = city.split(",")[0].strip()
    state = region(city)
    if not state or not key(root):
        return [], {}
    term = key(area_label(city, area))
    names = {}
    point = {}
    fuzzy = {}

    def add(label, *variants):
        label = area_label(city, label).split(",")[0].strip()
        token = key(label)
        if not token or token == key(city) or token.isdigit() or len(label) > 80:
            return
        if any(term in key(v) for v in (label, *variants)):
            names.setdefault(token, label)
        elif len(term) >= 4:
            score = spelling_distance(term, token)
            if score is not None:
                fuzzy.setdefault(token, (score, label))

    for label, variants in LOCALITIES.get((region(city), key(city)), {}).items():
        add(label, *variants)
    for row in con.execute("""
        SELECT name, geo_lat, geo_lng FROM housing_localities WHERE state_key=? AND city_key=?
          AND status != 'REJECTED' ORDER BY status DESC, name
    """, (region(city), key(city))):
        add(row[0])
        if term and key(row[0]) == term and row[1] and row[2]:
            point = {"label": row[0], "lat": row[1], "lng": row[2], "source": "geoapify"}
    for row in con.execute("""
        SELECT DISTINCT primary_neighborhood, city FROM accommodation_posts
        WHERE (city = ? COLLATE NOCASE OR city LIKE ? ESCAPE '!')
          AND country='IN' AND visibility_status='ACTIVE' AND post_mode='HAVE_PLACE'
          AND COALESCE(source_label,'') != 'SAMPLE_DATA'
          AND (expires_at IS NULL OR expires_at='' OR datetime(expires_at)>datetime('now'))
          AND locality_id IS NULL AND primary_neighborhood <> '' ORDER BY primary_neighborhood
    """, (root, city_pattern(root))):
        if state == region(row[1]):
            add(public_name(row[0]))
    # Proximity alone cannot establish city membership, even across the street.
    rows = con.execute("""
        SELECT name, ascii_name, alternate_names, admin1_name, admin1_code, lat, lng
        FROM location_catalog
        WHERE location_type='NEIGHBORHOOD' AND country_code='IN'
          AND city_name = ? COLLATE NOCASE
        UNION ALL
        SELECT p.name,p.ascii_name,p.alternate_names,p.admin1_name,p.admin1_code,p.lat,p.lng
        FROM housing_area_parents h JOIN location_catalog p ON p.id=h.location_id
        WHERE h.state_key=? AND h.city_key=? AND h.expires_at>strftime('%s','now')
          AND p.city_name='' AND p.country_code='IN' AND p.location_type='NEIGHBORHOOD'
          AND NOT EXISTS (SELECT 1 FROM housing_area_parents other WHERE other.location_id=h.location_id
              AND other.expires_at>strftime('%s','now') AND other.city_key!=h.city_key)
        ORDER BY name
    """, (root,state,key(city)))
    for name, ascii_name, aliases, state_name, code, y, x in rows:
        if region("city," + (state_name or code or "")) != state:
            continue
        variants = [ascii_name, *(aliases or "").split(",")]
        add(name, *variants)
        if term and not point and y and x and any(key(v) == term for v in (name, *variants)):
            point = {"label": name, "lat": y, "lng": x}
    for token, (_, label) in sorted(fuzzy.items(), key=lambda item: item[1]):
        names.setdefault(token, label)
    # The listing form displays six choices. A prefix must outrank a substring
    # such as "Nagar" at the end of an unrelated colony name.
    ordered = sorted(names, key=lambda token: (token != term, not token.startswith(term), token in fuzzy))
    return [names[token] for token in ordered[:limit]], point


def region(city):
    parts = [part.strip() for part in city.split(",")]
    state = key(parts[1]) if len(parts) > 1 else ""
    return {"ts": "telangana", "tg": "telangana", "ap": "andhrapradesh",
            "ka": "karnataka", "tn": "tamilnadu", "mh": "maharashtra",
            "india": "", "in": ""}.get(state, state)


def public_name(value):
    """Only reusable area labels belong in the public suggestion pool."""
    import re
    name = " ".join((value or "").split())
    if not 2 <= len(name) <= 80 or not any(c.isalpha() for c in name):
        return ""
    if any(not (c.isalpha() or unicodedata.category(c).startswith("M") or c in " .-'()\u200c\u200d" or c.isdecimal()) for c in name):
        return ""
    if sum(c.isdecimal() for c in name) > 3 or re.search(
        r"(?i)^(?:\d+[- ]|h\.?\s*no\b)|\b(?:house|flat|door|plot|unit|phone|whatsapp|www|https?)\b|\.com\b", name
    ):
        return ""
    return name


def register(con, city, value, owner_id):
    name = public_name(area_label(city, value))
    identity = (region(city), key(city), key(name))
    if not all(identity) or identity[1] == identity[2]:
        return None
    con.execute("""INSERT INTO housing_localities(state_key, city_key, name_key, city, name, submitted_by)
                   VALUES (?,?,?,?,?,?) ON CONFLICT(state_key,city_key,name_key) DO NOTHING""",
                (*identity, city, name, owner_id))
    row = con.execute("""SELECT id, name, status FROM housing_localities
                         WHERE state_key=? AND city_key=? AND name_key=?""", identity).fetchone()
    return row if row and row["status"] != "REJECTED" else None
