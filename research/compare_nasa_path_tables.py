"""Issue #245 research: compare PoC central line/limits with NASA (Espenak) path tables.

Run from the repository root with the PoC dependencies available::

    python research/compare_nasa_path_tables.py [--dt SECONDS]

For each NASA table row (UT, minute-aligned) the PoC Besselian solver is
evaluated at the same UT instant and the geodesic-ish (haversine) distance of
central line, northern and southern limit points is reported in km.
"""

from __future__ import annotations

import argparse
import re
import sys
import urllib.request
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import verify_eclipse_visibility_map as poc  # noqa: E402

BASE = "https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/"
CASES = [
    ("2024-04-08", "SE2024Apr08Tpath.html"),
    ("2023-04-20", "SE2023Apr20Hpath.html"),
    ("2023-10-14", "SE2023Oct14Apath.html"),
    ("2026-08-12", "SE2026Aug12Tpath.html"),
    ("2021-12-04", "SE2021Dec04Tpath.html"),
    ("2021-06-10", "SE2021Jun10Apath.html"),
]
CACHE = Path(__file__).resolve().parent / ".nasa_cache"
COORD = r"(\d{2,3})\s+(\d{2}\.\d)([NSEW])"
ROW = re.compile(r"^\s*(\d{2}):(\d{2})\s+" + r"\s+".join([COORD + r"\s+" + COORD] * 3), re.M)


def fetch(name: str) -> str:
    CACHE.mkdir(exist_ok=True)
    path = CACHE / name
    if not path.exists():
        request = urllib.request.Request(BASE + name, headers={"User-Agent": "ccv-research"})
        path.write_bytes(urllib.request.urlopen(request, timeout=60).read())
    return path.read_text(encoding="latin-1")


def signed(deg: str, minutes: str, hemisphere: str) -> float:
    value = int(deg) + float(minutes) / 60
    return -value if hemisphere in "SW" else value


def parse(text: str):
    rows = []
    for match in ROW.finditer(text):
        g = match.groups()
        hours, minutes = int(g[0]), int(g[1])
        coords = []
        for i in range(3):
            base = 2 + i * 6
            lat = signed(*g[base:base + 3])
            lon = signed(*g[base + 3:base + 6])
            coords.append((lat, lon))
        rows.append((hours * 60 + minutes, coords))
    return rows


def evaluate(date: str, rows, dt_override):
    jd_noon = poc.parse_date(date) + 0.5
    dt = dt_override if dt_override is not None else poc.delta_t_espenak_meeus(poc.jd_to_year(jd_noon))
    jd_ut = poc.parse_date(date) + np.array([m for m, _ in rows]) / 1440.0
    b = poc.besselian(jd_ut + dt / 86400.0, dt)
    clat, clon, _ = poc.fundamental_to_geodetic(b.x, b.y, b.d, b.mu)
    (nlat, nlon), (slat, slon) = poc.umbral_limits(b)
    return dt, [(np.degrees(clat), np.degrees(clon)), (np.degrees(nlat), np.degrees(nlon)),
                (np.degrees(slat), np.degrees(slon))]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dt", type=float, default=None, help="override Delta T (s)")
    args = parser.parse_args()
    print(f"{'event':<12}{'rows':>5}{'dT':>8}  {'central km (med/max)':<22}"
          f"{'north km (med/max)':<22}{'south km (med/max)':<22}")
    for date, name in CASES:
        try:
            rows = parse(fetch(name))
        except Exception as exc:  # network/page missing
            print(f"{date:<12} fetch failed: {exc}")
            continue
        if not rows:
            print(f"{date:<12} no table rows parsed")
            continue
        dt, mine = evaluate(date, rows, args.dt)
        cells = []
        dists = []
        for k in range(3):
            ref = np.array([r[1][(2, 0, 1)[k]] for r in rows])  # NASA: north, south, central
            dists.append(np.array([poc.haversine_km(*np.radians([ref[i, 0], ref[i, 1],
                                                                 mine[k][0][i], mine[k][1][i]]))
                                   for i in range(len(rows))]))
        # Compare limits after exchanging north/south to expose naming-convention differences.
        swapped = []
        for k, other in ((1, 2), (2, 1)):
            ref = np.array([r[1][(2, 0, 1)[other]] for r in rows])
            swapped.append(np.array([poc.haversine_km(*np.radians([ref[i, 0], ref[i, 1],
                                                                   mine[k][0][i], mine[k][1][i]]))
                                     for i in range(len(rows))]))
        for k, dist in enumerate(dists):
            ok = dist[np.isfinite(dist)]
            cells.append(f"{np.median(ok):6.2f} / {ok.max():6.2f}".ljust(22)
                         + ("" if len(ok) == len(dist) else f"[{len(dist) - len(ok)} NaN]"))
        swap_note = "  swapped limits med: " + " / ".join(
            f"{np.nanmedian(s):.2f}" for s in swapped)
        print(f"{date:<12}{len(rows):>5}{dt:>8.1f}  " + "".join(cells) + swap_note)
    return 0


if __name__ == "__main__":
    sys.exit(main())
