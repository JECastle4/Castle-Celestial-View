"""Issue #245 research: astropy builtin ephemeris vs JPL DE440s in the PoC solar solver."""

import math
import os
import sys
import time

from astropy.coordinates import solar_system_ephemeris

import verify_eclipse_visibility_map as poc

KERNEL = os.path.join(os.environ["TEMP"], "de440s.bsp")
DATES = ["1999-08-11", "2017-08-21", "2024-04-08", "2026-08-12", "2021-12-04", "2045-08-12", "2090-09-03"]


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[1], a[0], b[1], b[0]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def central(env):
    for f in env.geometry["features"]:
        if f["properties"]["layer"] == "central_line":
            g = f["geometry"]
            return g["coordinates"]
    return None


def run(date, ephemeris):
    with solar_system_ephemeris.set(ephemeris):
        t = time.perf_counter()
        env, _ = poc.solar_map(date, 1.0)
        return env, time.perf_counter() - t


for date in DATES:
    b, tb = run(date, "builtin")
    d, td = run(date, KERNEL)
    cb, cd = central(b), central(d)
    gb, gd = b.event.contacts if hasattr(b.event, "contacts") else {}, d.event.contacts if hasattr(d.event, "contacts") else {}
    if cb and cd and len(cb) == len(cd):
        diffs = sorted(hav(p, q) for p, q in zip(cb, cd))
        cl = f"central line diff median {diffs[len(diffs)//2]:.2f} km max {diffs[-1]:.2f} km (n={len(diffs)})"
    else:
        cl = f"central line n builtin={len(cb) if cb else None} de440s={len(cd) if cd else None}"
    print(f"{date}: gamma {b.event.gamma:.5f} vs {d.event.gamma:.5f}; mag {b.event.magnitude:.5f} vs {d.event.magnitude:.5f}; "
          f"{cl}; time {tb:.1f}s vs {td:.1f}s")
    gtb = getattr(b.event, "greatest", None)
    if gtb is not None:
        print("    greatest:", gtb, "|", getattr(d.event, "greatest", None))
