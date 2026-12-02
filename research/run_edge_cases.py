"""Issue #245 research: edge cases (non-central total/annular, grazing) through the PoC solar solver."""

import time

import verify_eclipse_visibility_map as poc

CASES = [
    ("2043-04-09", "total, gamma 1.0031 (NASA T+, non-central)"),
    ("2043-10-03", "annular, gamma -1.0102 (NASA A-)"),
    ("2044-02-28", "annular 'As' gamma -0.9954"),
    ("2003-05-31", "annular non-central 'An' gamma 0.996"),
    ("2014-04-29", "annular non-central, gamma -1.0"),
    ("2033-03-30", "total, Alaska/polar gamma 0.978"),
    ("2026-02-17", "annular, Antarctic gamma -0.974"),
]

for date, note in CASES:
    start = time.perf_counter()
    try:
        env, _ = poc.solar_map(date, 1.0)
    except Exception as exc:  # report, do not hide
        print(date, "EXCEPTION", type(exc).__name__, exc, "|", note)
        continue
    seconds = time.perf_counter() - start
    e = env.event
    layers = sorted({f["properties"]["layer"] for f in (env.geometry or {}).get("features", [])})
    print(date, env.map_status, getattr(e, "classification", None), getattr(e, "centrality", None),
          "cal=" + str(getattr(e, "calendar_type", None)), "gamma", getattr(e, "gamma", None),
          "mag", getattr(e, "magnitude", None), "width", getattr(e, "path_width_km", None),
          "dur", getattr(e, "central_duration_s", None), f"{seconds:.2f}s")
    print("    layers:", layers, "|", note)
