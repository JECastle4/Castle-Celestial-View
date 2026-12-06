"""Issue #323: build the lunar visibility map for every NASA catalogue eclipse (1901-2100).

Checks map invariants that hold for any real lunar eclipse:

- the classifier's type matches the NASA catalogue;
- every layer is a valid geometry inside the lon/lat box with no seam dropping from a pole
  away from the antimeridian;
- layers nest: all-visible within totality within umbral within any-visible (tolerance 0.05 deg);
- one horizon line and one track marker per contact (2 penumbral, 4 partial, 6 total);
- each contact's sub-lunar point (Moon overhead) is in any-visible, the greatest-eclipse
  sub-lunar point is in all-visible, and its antipode is outside any-visible.

Run from the repo root with PYTHONPATH=. and CCV_DE440S_PATH set.
Usage: python sweep_visibility_maps.py [workers] [limit]
"""
import json
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import shapely
from shapely.geometry import Point

HERE = Path(__file__).parent
DATA = HERE / "data"
TOLERANCE_DEG = 0.05
NESTING = ("lunar_all_visible", "lunar_totality_visible", "lunar_umbral_visible",
           "lunar_any_visible")
MARKERS = {"PENUMBRAL": 2, "PARTIAL": 4, "TOTAL": 6}


def _geometry_for(catalog_date):
    """Map geometry for the full moon on, or a day either side of, the catalogue date."""
    from api.services import lunar_visibility_map as lvm  # pylint: disable=import-outside-toplevel
    day = date.fromisoformat(catalog_date)
    for offset in (0, -1, 1):
        try:
            return lvm.compute_lunar_geometry(f"lunar-{day + timedelta(days=offset)}")
        except lvm.EventNotFoundError:
            continue
    raise LookupError(catalog_date)


def _pole_seams(geometry):
    seams = []
    for ring in shapely.get_parts(shapely.boundary(geometry)):
        coords = shapely.get_coordinates(ring)
        for (x0, y0), (x1, y1) in zip(coords[:-1], coords[1:]):
            at_pole = abs(y0) == 90.0, abs(y1) == 90.0
            if at_pole[0] != at_pole[1] and abs(x0 if at_pole[1] else x1) != 180.0:
                seams.append(round(float(x0), 2))
    return seams


def _layer_problems(layers):
    problems = []
    for name, geometry in layers.items():
        minx, miny, maxx, maxy = geometry.bounds
        if not geometry.is_valid or minx < -180 or maxx > 180 or miny < -90 or maxy > 90:
            problems.append(f"invalid:{name}")
        if _pole_seams(geometry):
            problems.append(f"pole_seam:{name}")
    present = [layers[name] for name in NESTING if name in layers]
    for inner, outer in zip(present, present[1:]):
        if not inner.within(outer.buffer(TOLERANCE_DEG)):
            problems.append("nesting")
    return problems


def _point_problems(result):
    any_visible = result.layers["lunar_any_visible"]
    lon, lat = result.sublunar_greatest
    problems = [f"marker_outside:{m['contact']}" for m in result.track_markers
                if not any_visible.covers(Point(m["lon"], m["lat"]))]
    if "lunar_all_visible" in result.layers and \
            not result.layers["lunar_all_visible"].covers(Point(lon, lat)):
        problems.append("greatest_outside_all_visible")
    antipode = (lon - 180.0 if lon > 0 else lon + 180.0, -lat)
    if any_visible.covers(Point(*antipode)):
        problems.append("antipode_visible")
    return problems


def check(row):
    """Problems found in the map for one catalogue row."""
    started = time.perf_counter()
    result = _geometry_for(row["date"])
    report = {"date": row["date"], "catalog": row["type"], "event_id": result.event_id,
              "status": result.status, "type": result.eclipse_type, "problems": []}
    if result.status != "ready":
        report["problems"].append(f"status:{result.status}")
    else:
        if result.eclipse_type != row["type"]:
            report["problems"].append("type_mismatch")
        expected = MARKERS.get(result.eclipse_type)
        if len(result.track_markers) != expected or len(result.contact_horizons) != expected:
            report["problems"].append("contact_count")
        report["problems"] += _layer_problems(result.layers) + _point_problems(result)
    report["seconds"] = round(time.perf_counter() - started, 2)
    return report


def main(workers=4, limit=None):
    rows = json.loads((DATA / "nasa_catalog.json").read_text())[:limit]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        reports = list(pool.map(check, rows))
    failures = [r for r in reports if r["problems"]]
    summary = {"eclipses": len(reports), "failures": len(failures),
               "by_type": {t: sum(r["type"] == t for r in reports) for t in MARKERS},
               "max_seconds": max(r["seconds"] for r in reports),
               "mean_seconds": round(sum(r["seconds"] for r in reports) / len(reports), 2)}
    (DATA / "visibility_sweep_report.json").write_text(
        json.dumps({"summary": summary, "failures": failures}, indent=1) + "\n")
    print(json.dumps(summary))
    for failure in failures:
        print(failure)


if __name__ == "__main__":
    main(*(int(arg) for arg in sys.argv[1:3]))
