"""Parse EclipseWise (21st Century Canon, Herald/Sinnott) lunar eclipse pages into JSON."""
import html as htmllib
import json
import re
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).parent
RAW = HERE / "raw"
DATA = HERE / "data"
MONTHS = {m: i for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(), 1)}
CODES = ("P1", "U1", "U2", "Greatest", "U3", "U4", "P4")


def text(html):
    t = htmllib.unescape(re.sub(r"<[^>]+>", " ", html)).replace("\xa0", " ")
    return re.sub(r"\s+", " ", t)


def num(pattern, t):
    m = re.search(pattern, t)
    return float(m.group(1)) if m else None


def parse(path):
    m = re.match(r"LE(\d{4})(\w{3})(\d\d)(\w+)prime\.html", path.name)
    y, mon, d, kind = int(m.group(1)), MONTHS[m.group(2)], int(m.group(3)), m.group(4)
    t = text(path.read_text(encoding="latin-1"))
    g = re.search(r"Greatest Eclipse (\d{4}) (\w{3}) (\d\d) at (\d\d):(\d\d):(\d\d\.\d) TD", t)
    greatest = datetime(int(g.group(1)), MONTHS[g.group(2)], int(g.group(3)),
                        int(g.group(4)), int(g.group(5))) + timedelta(seconds=float(g.group(6)))
    contacts = {}
    for code in CODES:
        c = re.search(rf" {code} (\d\d):(\d\d):(\d\d\.\d) \d\d:\d\d:\d\d\.\d \S+[NS] \S+[EW] ([\d.]+)° ([\d.]+)°", t)
        if not c:
            continue
        tod = timedelta(hours=int(c.group(1)), minutes=int(c.group(2)), seconds=float(c.group(3)))
        when = datetime(greatest.year, greatest.month, greatest.day) + tod
        if (when - greatest).total_seconds() > 12 * 3600:
            when -= timedelta(days=1)
        elif (greatest - when).total_seconds() > 12 * 3600:
            when += timedelta(days=1)
        contacts[code] = {"td": when.isoformat(timespec="milliseconds"),
                          "position_angle_deg": float(c.group(4)), "axis_distance_deg": float(c.group(5))}
    return {
        "id": path.stem, "date": f"{y:04d}-{mon:02d}-{d:02d}", "type": {"T": "TOTAL", "P": "PARTIAL"}.get(kind[0], "PENUMBRAL"),
        "greatest_td": greatest.isoformat(timespec="milliseconds"),
        "delta_t_s": num(r"ΔT has a value of (-?[\d.]+) seconds", t),
        "pen_mag": num(r"Penumbral Magnitude (-?[\d.]+)", t), "umb_mag": num(r"Umbral Magnitude (-?[\d.]+)", t),
        "gamma": num(r"Gamma (-?[\d.]+)", t),
        "penumbral_radius_deg": num(r"Penumbral Radius ([\d.]+)°", t),
        "umbral_radius_deg": num(r"Umbral Radius ([\d.]+)°", t),
        "ephemeris": (re.search(r"Ephemerides (\S+ \S+)", t) or [None, None])[1],
        "shadow_rule": (re.search(r"Shadow Rule (\S+)", t) or [None, None])[1],
        "contacts": contacts,
    }


if __name__ == "__main__":
    rows = sorted((parse(p) for p in (RAW / "ew").glob("*prime.html")), key=lambda r: r["date"])
    (DATA / "eclipsewise_contacts.json").write_text(json.dumps(rows, indent=1))
    print(len(rows), {k: sum(r["type"] == k for r in rows) for k in ("TOTAL", "PARTIAL", "PENUMBRAL")})
    print(rows[0]["contacts"].keys(), {r["shadow_rule"] for r in rows}, {r["ephemeris"] for r in rows})
    print([r["id"] for r in rows if len(r["contacts"]) not in (3, 5, 7)])
