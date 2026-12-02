"""Issue #245 research: run the PoC solar map on varied cases and report type, centrality and timing."""

import time

import verify_eclipse_visibility_map as poc

CASES = [
    ("2014-04-29", "annular NON-central (NASA)"),
    ("2021-06-10", "annular, Arctic"),
    ("2021-12-04", "total, Antarctic"),
    ("2026-08-12", "total, Arctic to Spain"),
    ("2023-04-20", "hybrid"),
    ("2013-11-03", "hybrid, brief total"),
    ("2024-04-08", "total"),
    ("2025-03-29", "partial"),
    ("2022-10-25", "partial"),
    ("2008-02-07", "annular, near-polar"),
    ("2005-10-03", "annular"),
]

for date, note in CASES:
    start = time.perf_counter()
    env, _ = poc.solar_map(date, 1.0)
    seconds = time.perf_counter() - start
    e = env.event
    if e is None:
        print(date, env.map_status, "|", note)
        continue
    print(date, env.map_status, e.classification, e.centrality, "cal=" + e.calendar_type,
          "gamma", e.gamma, "mag", e.magnitude, "width", e.path_width_km,
          "dur", e.central_duration_s, f"{seconds:.2f}s", "|", note)
