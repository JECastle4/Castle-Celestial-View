"""Regenerate tests/fixtures/nasa_besselian_elements.json from NASA (Espenak) Besselian element pages.

Usage (network required, run from the repository root)::

    python scripts/build_nasa_besselian_fixtures.py

The polynomial elements (x, y, d, l1, l2, mu), tan f1/f2, Delta T and the greatest
eclipse circumstances are an independent primary-source description of the shadow
geometry. ``tests/test_eclipse_boundary_accuracy.py`` uses them to check the map
polygons without sharing any code with the DE440s-based implementation.
"""

from __future__ import annotations

import html
import json
import re
import urllib.request
from pathlib import Path

BASE = "https://eclipse.gsfc.nasa.gov/SEbeselm/SEbeselm2001/"
CASES = {
    "2024-04-08": "SE2024Apr08Tbeselm.html",
    "2023-04-20": "SE2023Apr20Hbeselm.html",
    "2023-10-14": "SE2023Oct14Abeselm.html",
    "2026-08-12": "SE2026Aug12Tbeselm.html",
    "2021-12-04": "SE2021Dec04Tbeselm.html",
    "2021-06-10": "SE2021Jun10Abeselm.html",
    "2027-02-06": "SE2027Feb06Abeselm.html",
    "2043-04-09": "SE2043Apr09Tbeselm.html",
    "2025-03-29": "SE2025Mar29Pbeselm.html",
    "2017-08-21": "SE2017Aug21Tbeselm.html",
}
OUTPUT = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "nasa_besselian_elements.json"
NAMES = ["x", "y", "d", "l1", "l2", "mu"]
NUMBER = r"[-+]?\d*\.\d+"


def hours_to_float(text):
    h, m, s = text.split(":")
    return int(h) + int(m) / 60 + float(s) / 3600


def parse_polynomials(text):
    start = text.index("Polynomial Besselian Elements")
    block = text[start:start + 1500]
    t0 = re.search(r"(\d{2}:\d{2}:\d{2}\.\d)\s+TDT", block).group(1)
    coefficients = {name: [0.0] * 4 for name in NAMES}
    for line in block.splitlines():
        match = re.match(r"^\s*([0-3])\s+((?:" + NUMBER + r"\s*)+)$", line)
        if not match:
            continue
        for name, value in zip(NAMES, re.findall(NUMBER, match.group(2))):
            coefficients[name][int(match.group(1))] = float(value)
    tan_f = [float(v) for v in re.findall(r"Tan .\d\s*=\s*(" + NUMBER + ")", block)]
    return {"t0_tdt_hours": hours_to_float(t0), "tan_f1": tan_f[0], "tan_f2": tan_f[1],
            "coefficients": coefficients}


def parse_event(text):
    text = html.unescape(re.sub(r"<[^>]+>", "", text))
    data = parse_polynomials(text)
    data["delta_t_seconds"] = float(re.search(r"T\s*=\s*(\d+\.\d) s", text).group(1))
    data["gamma"] = float(re.search(r"Gamma\s*=\s*(-?\d+\.\d+)", text).group(1))
    data["magnitude"] = float(re.search(r"Magnitude\s*=\s*(\d+\.\d+)", text).group(1))
    data["k1"] = float(re.search(r"k1 = (\d\.\d+)", text).group(1))
    data["k2"] = float(re.search(r"k2 = (\d\.\d+)", text).group(1))
    greatest = re.search(
        r"Greatest Eclipse:\s+Time =\s+(\d{2}:\d{2}:\d{2}\.\d) UT\s+Lat =\s+(\d+).(\d+\.\d)'([NS])"
        r"\s+Long =\s+(\d+).(\d+\.\d)'([EW])", text)
    if greatest:
        lat = int(greatest.group(2)) + float(greatest.group(3)) / 60
        lon = int(greatest.group(5)) + float(greatest.group(6)) / 60
        data["greatest"] = {
            "time_ut_hours": hours_to_float(greatest.group(1)),
            "lat": round(-lat if greatest.group(4) == "S" else lat, 4),
            "lon": round(-lon if greatest.group(7) == "W" else lon, 4)}
        width = re.search(r"Path Width =\s+(\d+\.\d) km", text)
        data["greatest"]["path_width_km"] = float(width.group(1)) if width else None
    return data


def main():
    data = {"source": BASE, "events": {}}
    for date, name in CASES.items():
        request = urllib.request.Request(BASE + name, headers={"User-Agent": "ccv-fixtures"})
        text = urllib.request.urlopen(request, timeout=60).read().decode("latin-1")  # nosec B310
        data["events"][date] = {"page": name, **parse_event(text)}
    OUTPUT.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
