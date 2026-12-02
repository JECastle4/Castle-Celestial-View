"""Issue #245 research: compare PoC (Besselian) with the app's canonical solar classifier.

Run from the repository root (so ``api`` is importable) with PoC dependencies::

    python research/compare_poc_with_app_classifier.py
"""

import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "research")]

from astropy.time import Time  # noqa: E402

import verify_eclipse_visibility_map as poc  # noqa: E402
from api.services.eclipse_classification import classify_solar_eclipse  # noqa: E402

CASES = ["2014-04-29", "2021-06-10", "2021-12-04", "2026-08-12", "2023-04-20", "2013-11-03",
         "2024-04-08", "2025-03-29", "2022-10-25", "2008-02-07", "2005-10-03"]

print(f"{'date':<11}{'app type':<10}{'app max':<9}{'app central':<12}{'poc class':<10}"
      f"{'poc cal':<9}{'poc cent':<12}{'greatest dt (s)':<16}{'app s':<7}match")
for date in CASES:
    noon = Time(f"{date} 12:00:00", scale="utc")
    start = time.perf_counter()
    result = classify_solar_eclipse(noon)
    app_seconds = time.perf_counter() - start
    env, _ = poc.solar_map(date, 2.0)
    e = env.event
    app_central = result.central_path.central
    app_type = str(result.global_type).split(".")[-1].lower()
    app_max = str(result.maximum_phase).split(".")[-1].lower()
    poc_class = e.classification if e else env.map_status
    poc_cal = e.calendar_type if e else "-"
    poc_cent = e.centrality if e else "-"
    ok = (app_type == poc_class) and (app_max == poc_cal) and (
        (poc_cent == "central") == bool(app_central))
    greatest = "-"
    if e:
        poc_iso = e.greatest_eclipse.ut.replace("Z", "")
        poc_dt = datetime.fromisoformat(poc_iso)
        app_dt = result.greatest_eclipse_time.utc.datetime.replace(tzinfo=None)
        greatest = f"{(app_dt - poc_dt).total_seconds():+.1f}"
    print(f"{date:<11}{app_type:<10}{app_max:<9}{str(app_central):<12}{str(poc_class):<10}"
          f"{str(poc_cal):<9}{str(poc_cent):<12}{greatest:<16}{app_seconds:<7.2f}{'OK' if ok else 'DIFF'}")
