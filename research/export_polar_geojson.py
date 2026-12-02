"""Issue #245 research: export PoC GeoJSON for the polar rendering spike.

    python research/export_polar_geojson.py <out_dir>

Writes <date>.geojson for the Arctic (2026-08-12, 2021-06-10) and Antarctic
(2021-12-04) fixtures plus a standard mid-latitude one (2024-04-08).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_eclipse_visibility_map as poc  # noqa: E402

DATES = ["2026-08-12", "2021-06-10", "2021-12-04", "2024-04-08"]


def main() -> int:
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for date in DATES:
        env, _ = poc.solar_map(date, 1.0)
        data = env.geometry
        path = out / f"{date}.geojson"
        path.write_text(json.dumps(data), encoding="utf-8")
        layers = sorted({f["properties"]["layer"] for f in data["features"]})
        print(f"{date}: {path.stat().st_size / 1024:.0f} KiB, features={len(data['features'])}, layers={layers}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
