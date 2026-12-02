"""Issue #245 research: independent validation of the PoC lunar visibility regions.

1. Random points on the sphere are classified with astropy's topocentric Moon
   altitude (no shared code with the PoC visibility grid) as never / partly /
   entirely above the horizon between P1 and P4, then compared with the PoC
   polygons. Points close to a boundary are reported separately.
2. Sensitivity of contact durations to the shadow-enlargement convention,
   compared with the NASA durations used in the PoC reference case.

Run from the repository root with the PoC dependencies available::

    python research/validate_lunar_visibility.py [--grid-deg 1.0] [--points 400]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from astropy.coordinates import AltAz, EarthLocation, get_body
from astropy.time import Time
import astropy.units as u
from shapely.geometry import Point, shape
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_eclipse_visibility_map as poc  # noqa: E402

CASES = ["2025-09-07", "2024-09-18", "2024-03-25", "2022-11-08"]


def union_of(features, layer):
    shapes = [shape(f["geometry"]) for f in features if f["properties"]["layer"] == layer]
    return unary_union(shapes) if shapes else None


def truth_fractions(points, start: Time, end: Time):
    count = max(2, int(round((end - start).to_value(u.min) / 5)) + 1)
    times = start + np.linspace(0, 1, count) * (end - start)
    up = np.zeros(len(points))
    for lat, lon, idx in points:
        location = EarthLocation.from_geodetic(lon * u.deg, lat * u.deg)
        moon = get_body("moon", times, location).transform_to(AltAz(obstime=times, location=location))
        up[idx] = float(np.mean(moon.alt.deg > 0))
    return up


def check_visibility(date: str, grid_deg: float, count: int):
    env, _ = poc.lunar_map(date, grid_deg)
    if env.map_status != "ready":
        print(f"{date}: {env.map_status}")
        return
    features = env.geometry["features"]
    partly, entire = union_of(features, "visible_partly"), union_of(features, "visible_entire_eclipse")
    anywhere = unary_union([g for g in (partly, entire) if g is not None])
    contacts = env.event.contacts
    start = Time(contacts["p1"].ut.replace("Z", ""), scale="utc")
    end = Time(contacts["p4"].ut.replace("Z", ""), scale="utc")
    rng = np.random.default_rng(245)
    lats = np.degrees(np.arcsin(rng.uniform(-1, 1, count)))
    lons = rng.uniform(-180, 180, count)
    points = [(lats[i], lons[i], i) for i in range(count)]
    fractions = truth_fractions(points, start, end)
    mismatches, near = 0, 0
    for i in range(count):
        point = Point(lons[i], lats[i])
        poc_entire = entire is not None and entire.contains(point)
        poc_any = anywhere.contains(point)
        truth_entire, truth_any = fractions[i] > 0.999, fractions[i] > 0
        if (poc_entire, poc_any) != (truth_entire, truth_any):
            boundary = anywhere.boundary.distance(point) if entire is None else min(
                anywhere.boundary.distance(point), entire.boundary.distance(point))
            if boundary < grid_deg * 1.5:
                near += 1
            else:
                mismatches += 1
                print(f"   MISMATCH {lats[i]:.2f},{lons[i]:.2f} truth_frac={fractions[i]:.2f} "
                      f"poc_any={poc_any} poc_entire={poc_entire}")
    print(f"{date} {env.event.classification:<9} points={count} hard mismatches={mismatches} "
          f"within-{grid_deg * 1.5:.1f}deg-of-boundary={near}")


def enlargement_sensitivity():
    """Re-evaluate 2025-09-07 durations with different umbral enlargement factors."""
    reference = {"penumbral": 19642.0, "umbral": 12602.0, "total": 4962.0}
    original = poc.lunar_quantities
    print("\nShadow enlargement sensitivity, 2025-09-07 (NASA durations s: "
          f"{reference})")
    for factor in (1.00, 1.01, 1.02):
        def patched(jd_tt, dt_s, factor=factor):
            q = original(jd_tt, dt_s)
            jd = np.atleast_1d(jd_tt)
            s, m = poc.sun_moon_tete_km(jd)
            ds, dm = np.linalg.norm(s, axis=0), np.linalg.norm(m, axis=0)
            pi1 = 0.998340 * np.arcsin(poc.A_KM / dm)
            pi_s, s_s = np.arcsin(poc.A_KM / ds), np.arcsin(poc.R_SUN_KM / ds)
            q["ru"], q["rp"] = factor * pi1 + pi_s - s_s, factor * pi1 + pi_s + s_s
            q["umag"] = (q["ru"] + q["s_m"] - q["sep"]) / (2 * q["s_m"])
            q["pmag"] = (q["rp"] + q["s_m"] - q["sep"]) / (2 * q["s_m"])
            return q
        poc.lunar_quantities = patched
        try:
            _, extra = poc.lunar_map("2025-09-07", 2.0)
        finally:
            poc.lunar_quantities = original
        d = extra["durations_s"]
        errors = {k: d[k] - reference[k] for k in reference}
        print(f"  factor {factor:.2f}: " + ", ".join(f"{k} {d[k]:.0f}s ({errors[k]:+.0f})" for k in reference))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--grid-deg", type=float, default=1.0)
    parser.add_argument("--points", type=int, default=400)
    args = parser.parse_args()
    for date in CASES:
        check_visibility(date, args.grid_deg, args.points)
    enlargement_sensitivity()
    return 0


if __name__ == "__main__":
    sys.exit(main())
