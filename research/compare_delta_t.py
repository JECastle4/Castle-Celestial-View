"""Issue #245 research: Delta T policy. Compare the PoC Espenak/Meeus polynomial with
astropy's bundled IERS-B observed UT1-UTC (Delta T = 32.184 + TAI-UTC - UT1-UTC), and
show the central-line shift implied by the difference.
"""

from __future__ import annotations

import sys
from pathlib import Path

import erfa
import numpy as np
from astropy.time import Time
from astropy.utils import iers

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_eclipse_visibility_map as poc  # noqa: E402

iers.conf.auto_download = False
table = iers.IERS_B.open()
last = Time(table["MJD"][-1], format="mjd")
print(f"IERS-B bundled range ends {last.iso[:10]}")
print(f"{'date':<12}{'observed':>10}{'poly':>9}{'diff':>8}")
for iso in ("1995-07-01", "2000-01-01", "2005-07-01", "2010-07-01", "2015-07-01",
            "2017-07-01", "2020-07-01", "2022-07-01", "2023-07-01", "2024-04-08"):
    t = Time(iso, scale="utc")
    if t > last:
        continue
    dut1 = float(table.ut1_utc(t.jd1, t.jd2).to_value("s"))
    ymd = t.utc.ymdhms
    tai_utc = erfa.dat(int(ymd["year"]), int(ymd["month"]), int(ymd["day"]), 0.0)
    observed = 32.184 + tai_utc - dut1
    year = 2000 + (t.tt.jd - 2451545.0) / 365.25
    poly = poc.delta_t_espenak_meeus(year)
    print(f"{iso:<12}{observed:>10.2f}{poly:>9.2f}{poly - observed:>+8.2f}")

print("\nPolynomial Delta T (s) for planning windows:")
for y in (1900, 1950, 1980, 2000, 2025, 2030, 2050, 2100, 2150):
    print(f"  {y}: {poc.delta_t_espenak_meeus(y):7.1f}  sigma~{poc.delta_t_sigma(y):5.1f}")
print("\nRule of thumb: 1 s of Delta T moves the shadow ~0.46 km along Earth rotation "
      "(~1.2 km/s at equator x cos(lat) for the fundamental plane; measured 4.3 s -> ~5 km).")
