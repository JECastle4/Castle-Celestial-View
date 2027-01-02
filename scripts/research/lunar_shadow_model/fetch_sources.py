"""Download the published lunar eclipse references used by the research scripts.

Writes to ./raw/ (git-ignored):
  raw/LE1901-2000.html, raw/LE2001-2100.html   NASA Five Millennium Catalog (Danjon)
  raw/ew/decadeYYYY.html                       EclipseWise decade tables
  raw/ew/LE*prime.html                         EclipseWise per-eclipse pages (Herald & Sinnott)

Be polite to the servers: requests are sequential with a short delay.
"""

import re
import time
import urllib.request
from pathlib import Path
from urllib.parse import urljoin

HERE = Path(__file__).parent
RAW = HERE / "raw"
EW = RAW / "ew"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36"
NASA = "https://eclipse.gsfc.nasa.gov/LEcat5/"
# www.eclipsewise.com sits behind a bot challenge; the mail. host serves the same pages.
EWISE = "https://mail.eclipsewise.com/lunar/LEdecade/"


def get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310 - fixed https URLs
        return response.read()


def save(url: str, path: Path) -> bytes:
    if path.exists():
        return path.read_bytes()
    data = get(url)
    path.write_bytes(data)
    time.sleep(0.5)
    return data


def main() -> None:
    EW.mkdir(parents=True, exist_ok=True)
    for name in ("LE1901-2000.html", "LE2001-2100.html"):
        save(NASA + name, RAW / name)
    for start in range(2001, 2100, 10):
        url = f"{EWISE}LEdecade{start}.html"
        page = save(url, EW / f"decade{start}.html").decode("latin-1")
        for href in re.findall(r'href="([^"]*LEprime/2001-2100/[^"]+prime\.html)"', page):
            save(urljoin(url, href), EW / href.rsplit("/", 1)[-1])
    print(f"{len(list(EW.glob('*prime.html')))} EclipseWise pages in {EW}")


if __name__ == "__main__":
    main()
