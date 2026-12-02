"""List non-central total/annular and extreme-gamma candidates from NASA catalogs."""
import re, sys, pathlib, os
tmp = pathlib.Path(os.environ["TEMP"])
rows = []
for name in ("cat_SE1901-2000.html", "cat_SE2001-2100.html"):
    for line in (tmp / name).read_text(encoding="utf-8", errors="ignore").splitlines():
        text = re.sub(r"<[^>]+>", "", line)
        m = re.match(r"\s*\d+\s+(\d{4}) (\w{3}) (\d\d)\s+(\d\d:\d\d:\d\d)\s+\d+\s+\d+\s+\d+\s+([TAHP][a-z+\-]*)\s+\S+\s+(-?\d+\.\d+)\s+(\d+\.\d+)", text)
        if m:
            y, mo, d, t, typ, gamma, mag = m.groups()
            rows.append((f"{y}-{mo}-{d}", typ, float(gamma), float(mag)))
print(len(rows), "rows")
print("non-central (typ endswith n/n2/n3 or 's' not): ")
for r in rows:
    if r[1][0] in "TA" and "n" in r[1]:
        print("  noncentral", r)
for r in rows:
    if r[1][0] in "TAH" and "n" not in r[1] and abs(r[2]) > 0.95:
        print("  near-limit central", r)
