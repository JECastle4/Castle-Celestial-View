"""Regenerate tests/fixtures/nasa_path_tables.json from NASA (Espenak) path tables.

Usage (network required, run from the repository root)::

    python scripts/build_nasa_path_fixtures.py

Each table row is ``HH:MM`` followed by north limit, south limit and central
line coordinates (``DD MM.mH`` latitude then longitude). Rows without all
three coordinate pairs (partial rows at the ends of the path) are skipped.
"""

from __future__ import annotations

import json
import re
import urllib.request
from pathlib import Path

BASE = "https://eclipse.gsfc.nasa.gov/SEpath/SEpath2001/"
CASES = {
    "2024-04-08": "SE2024Apr08Tpath.html",
    "2023-04-20": "SE2023Apr20Hpath.html",
    "2023-10-14": "SE2023Oct14Apath.html",
    "2026-08-12": "SE2026Aug12Tpath.html",
    "2021-12-04": "SE2021Dec04Tpath.html",
    "2021-06-10": "SE2021Jun10Apath.html",
}
COORD = r"(\d{2,3})\s+(\d{2}\.\d)([NSEW])"
ROW = re.compile(r"^\s*(\d{2}):(\d{2})\s+" + r"\s+".join([COORD + r"\s+" + COORD] * 3), re.M)
OUTPUT = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "nasa_path_tables.json"


def signed(deg, minutes, hemisphere):
    value = int(deg) + float(minutes) / 60
    return -value if hemisphere in "SW" else value


def parse(text):
    rows = []
    for match in ROW.finditer(text):
        groups = match.groups()
        pairs = []
        for i in range(3):
            base = 2 + i * 6
            pairs.append([round(signed(*groups[base:base + 3]), 4),
                          round(signed(*groups[base + 3:base + 6]), 4)])
        rows.append({"minute_utc": int(groups[0]) * 60 + int(groups[1]),
                     "north": pairs[0], "south": pairs[1], "central": pairs[2]})
    return rows


def main():
    data = {"source": BASE, "columns": "[lat, lon] degrees", "events": {}}
    for date, name in CASES.items():
        request = urllib.request.Request(BASE + name, headers={"User-Agent": "ccv-fixtures"})
        text = urllib.request.urlopen(request, timeout=60).read().decode("latin-1")  # nosec B310
        data["events"][date] = {"page": name, "rows": parse(text)}
    OUTPUT.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
