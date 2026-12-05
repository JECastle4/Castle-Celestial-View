"""Parse NASA Five Millennium lunar eclipse catalog pages into JSON."""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
RAW = HERE / "raw"
DATA = HERE / "data"
ROW = re.compile(
    r">\d{5}</a>\s+(?P<y>-?\d+) (?P<mon>\w{3}) (?P<d>\d\d)\s+(?P<td>\d\d:\d\d:\d\d)\s+(?P<dt>-?\d+)\s+"
    r"-?\d+\s+<a[^>]*>\d+</a>\s+(?P<type>[NPT])(?P<flag>\S?)\s+\S+\s+(?P<gamma>-?\d\.\d{4})\s+"
    r"(?P<pmag>-?\d\.\d{4})\s+(?P<umag>-?\d\.\d{4})\s+(?P<pen>[\d.]+)\s+(?P<par>[\d.]+|-)\s+(?P<tot>[\d.]+|-)"
)
MONTHS = {m: i for i, m in enumerate(
    "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(), start=1)}


def parse(path):
    out = []
    for m in ROW.finditer(path.read_text(encoding="latin-1")):
        g = m.groupdict()
        num = lambda v: None if v == "-" else float(v)
        out.append({
            "date": f"{int(g['y']):04d}-{MONTHS[g['mon']]:02d}-{g['d']}",
            "greatest_td": g["td"], "delta_t_s": int(g["dt"]),
            "type": {"N": "PENUMBRAL", "P": "PARTIAL", "T": "TOTAL"}[g["type"]],
            "flag": g["flag"], "gamma": float(g["gamma"]),
            "pen_mag": float(g["pmag"]), "umb_mag": float(g["umag"]),
            "pen_min": num(g["pen"]), "par_min": num(g["par"]), "tot_min": num(g["tot"]),
        })
    return out


if __name__ == "__main__":
    rows = []
    for name in sys.argv[1:] or ["LE1901-2000.html", "LE2001-2100.html"]:
        rows += parse(RAW / name)
    (DATA / "nasa_catalog.json").write_text(json.dumps(rows, indent=1))
    print(len(rows), {t: sum(r["type"] == t for r in rows) for t in ("TOTAL", "PARTIAL", "PENUMBRAL")})
