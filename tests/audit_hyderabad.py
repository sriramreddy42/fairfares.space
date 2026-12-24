"""Run from root: PYTHONPATH=. python3 tests/audit_hyderabad.py

Uses only a temporary database. --catalog reads public gazetteer rows from a local SQLite file.
All ward names are synthetic test inputs for one city, not a boundary assignment.
"""
import argparse
import csv
import os
from pathlib import Path
import tempfile
from time import perf_counter
from unittest.mock import patch

CITY = "Hyderabad, Telangana, IN"
EXTRA = "Gachibowli|Jubilee Hills|HITEC City|Hitech City|Financial District|Manikonda|Nanakramguda|Kokapet|Narsingi|Kothaguda|Kondapur|Ameerpet|గచ్చిబౌలి|మాదాపూర్|కొండాపూర్|కూకట్‌పల్లి|మియాపూర్|అమీర్‌పేట|బంజారా హిల్స్|జూబ్లీ హిల్స్".split("|")


def fixture(name, count):
    data = (Path(__file__).parent / "fixtures" / name).read_text().splitlines()
    result = [s.strip() for s in data if s and not s.startswith("#")]
    assert len(result) == len(set(result)) == count
    return result


def audit(app, args):
    wards = fixture("hyderabad_metro_300.txt", 300)
    older = fixture("hyderabad_wards.txt", 150)
    loc = app.locality
    with app.db() as db:
        if args.catalog:
            db.execute("ATTACH DATABASE ? AS gaz", (args.catalog.resolve().as_uri()+"?mode=ro",))
            db.execute("""INSERT INTO main.location_catalog SELECT * FROM gaz.location_catalog
                          WHERE country_code='IN' AND lat BETWEEN 17.2 AND 17.65 AND lng BETWEEN 78.2 AND 78.7""")
        print("Local gazetteer rows", db.execute("SELECT count(*) FROM location_catalog").fetchone()[0])
        owner = db.execute("INSERT INTO users(name,email,password_hash,is_verified) VALUES('Fixture','audit@example.invalid','unused',1)").lastrowid

    def options(name, city=CITY):
        return app.accommodation_location_options(city, name, backend_only=True)

    def resolves(query, results):
        return any(loc.matches(CITY, query, [name]) for name in results["suggested"][:6])

    records = []
    for group, names in (("metro300", wards), ("legacy150", older), ("extra", EXTRA)):
        for name in names:
            result = options(name)
            records.append(dict(group=group, name=name, before=int(resolves(name, result)),
                                pin=int(bool(result["lat"] and result["lng"]))))
        print(group, "before", sum(row["before"] for row in records if row["group"] == group), "of", len(names), flush=True)

    with app.db() as db:
        for i, name in enumerate(wards):
            row = loc.register(db, CITY, name, owner)
            assert row, name
            db.execute("""INSERT INTO accommodation_posts(public_id,user_id,city,country,locality_id,
                primary_neighborhood,area_or_apartment,post_mode,category,title,description,
                rent_min,contact_name,contact_phone,contact_email,visibility_status)
                VALUES(?,?,?,'IN',?,?,?,'HAVE_PLACE','single_room','Fixture','Audit only',
                8000,'Fixture','0000000000','audit@example.invalid','ACTIVE')""",
                (f"HYD-{i}", owner, CITY, row["id"], name, name))
        for city in ("Kamareddy, Telangana, IN", "Hyderabad, Karnataka, IN"):
            loc.register(db, city, "Boundary Test Colony", owner)
    assert not options("Boundary Test Colony")["suggested"]
    for row in records:
        name = row["name"]
        start = perf_counter()
        result = options(name)
        row["suggest_ms"] = round((perf_counter()-start)*1000, 1)
        row["seeded"] = int(resolves(name,result))
        row["pin_after"] = int(bool(result["lat"] and result["lng"]))
        if row["group"] != "metro300":
            continue
        row["prefix_top6"] = int(resolves(name,options(name[:4])))
        row["plain_city"] = int(resolves(name,options(name,'Hyderabad')))
        row["ts"] = int(resolves(name,options(name,'Hyderabad, TS, IN')))
        row["telugu_city"] = int(resolves(name,options(name,'హైదరాబాద్')))
        row["case_space"] = int(resolves(name,options(name.upper().replace(" ",""))))
        if len(name) >= 7:
            row["typo"] = int(resolves(name,options(name[:3]+name[4:])))
    print("Seeded autocomplete complete", flush=True)
    for i, row in enumerate(records[:300]):
        start = perf_counter()
        posts = app.mobile_housing_posts(city=CITY, area=row["name"], need="need_place")
        row["search_ms"] = round((perf_counter()-start)*1000, 1)
        row["correct_listing"] = int([p["id"] for p in posts if p["localityMatch"]=="exact"] == [f"HYD-{i}"])
        if i % 50 == 0:
            print("Search", i+1, row["search_ms"], "ms", flush=True)
    # Check the manual-entry path for every additional name the ward list missed.
    # This remains independent from the baseline and the 300 seeded records.
    with app.db() as db:
        for row in records[300:]:
            if not row["seeded"]:
                assert loc.register(db, CITY, row["name"], owner), row
    for row in records[300:]:
        if not row["seeded"]:
            row["after_manual_add"] = int(resolves(row["name"], options(row["name"])))
    # Non-geographic test coordinates check the association, never real geocoding.
    with app.db() as db:
        for i, name in enumerate(wards):
            db.execute("""INSERT INTO location_catalog(source,external_id,country_code,admin1_name,
                       city_name,name,location_type,lat,lng,search_name)
                       VALUES('FIXTURE',?,'IN','Telangana','Hyderabad',?,'NEIGHBORHOOD',?,?,?)""",
                       (str(i), name, 17.3+i/10000, 78.4, name.lower()))
    for i, row in enumerate(records[:300]):
        result = options(row["name"])
        row["synthetic_pin_match"] = int(result["lat"] == 17.3+i/10000 and result["lng"] == 78.4)
    fields = list(dict.fromkeys(field for row in records for field in row))
    with args.output.open("w",newline="") as out:
        writer = csv.DictWriter(out,fieldnames=fields)
        writer.writeheader()
        writer.writerows(records)
    for field in fields[2:]:
        numbers = sorted(row[field] for row in records[:300] if field in row)
        if not numbers:
            continue
        print(field, numbers[int(.95*len(numbers))] if field.endswith("_ms") else sum(numbers), "of",len(numbers))
    assert all(r["correct_listing"] and r["seeded"] and r["synthetic_pin_match"]
               and r["plain_city"] and r["ts"] and r["case_space"] and r["telugu_city"] for r in records[:300])
    assert all(r.get("after_manual_add", 1) for r in records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--catalog",type=Path)
    parser.add_argument("--output",type=Path,required=True)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(FAIRFARES_DB_PATH=str(Path(tmp)/"housing.db"), FAIRFARES_SEED_DEFAULTS="0")
        import app
        with patch.object(app,"google_api_get",side_effect=AssertionError("Unexpected network call")):
            app.init_db()
            audit(app, args)
