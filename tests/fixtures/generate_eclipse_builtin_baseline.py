"""Generate builtin-ephemeris classification baseline for DE440s parity checks.

Run on a commit that still uses the astropy builtin ephemeris:
    PYTHONPATH=. python tests/fixtures/generate_eclipse_builtin_baseline.py
"""
import json
from pathlib import Path

from astropy.time import Time

from api.services.eclipse_classification import classify_solar_eclipse

HERE = Path(__file__).parent
cases = json.loads((HERE / "eclipse_reference_cases.json").read_text("utf-8"))["cases"]
out = {}
for case in cases:
    if case["body"] != "solar" or case["global_type"] == "NONE":
        continue
    result = classify_solar_eclipse(Time(case["approximate_greatest_utc"], scale="utc"))
    out[case["id"]] = {
        "seed": case["approximate_greatest_utc"],
        "global_type": result.global_type,
        "maximum_phase": result.maximum_phase,
        "central": result.central_path.central,
        "hybrid_sequence": result.central_path.hybrid_sequence,
        "greatest_eclipse_utc": result.greatest_eclipse_time.utc.isot,
        "size_ratio": result.size_ratio,
    }
    print(case["id"], out[case["id"]]["global_type"], flush=True)
(HERE / "eclipse_builtin_baseline.json").write_text(
    json.dumps({"ephemeris": "astropy-builtin",
                "model_revision": "wgs84-finite-distance-cones-v4",
                "cases": out}, indent=1), encoding="utf-8")
