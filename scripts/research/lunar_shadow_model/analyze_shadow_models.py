"""Phase 0 (#323): compare lunar shadow-model variants with NASA's Five Millennium catalog.

Everything is computed in TT from the app's DE440s vectors, so Delta T plays no part.
Run from the repo root with PYTHONPATH=. and CCV_DE440S_PATH set.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from astropy import units as u
from astropy.time import Time, TimeDelta
from scipy.interpolate import CubicSpline
from scipy.optimize import minimize_scalar

from api.services import eclipse_ephemeris_kernel as ek

HERE = Path(__file__).parent
DATA = HERE / "data"
ARCSEC = math.pi / (180 * 3600)
AU_KM = 149597870.7
A_KM = 6378.137
STEP_S = 60.0
HALF_SPAN_S = 4.5 * 3600


def vectors(times):
    s = ek.sun(times).cartesian.xyz.to_value(u.km)
    m = ek.moon(times).cartesian.xyz.to_value(u.km)
    return s, m


def angle(a, b):
    cross = np.linalg.norm(np.cross(a.T, b.T), axis=1)
    return np.arctan2(cross, (a * b).sum(axis=0))


def load(limit=None):
    rows = json.loads((DATA / "nasa_catalog.json").read_text())
    return rows[:limit] if limit else rows


def geometry(rows, moon_light_time=False):
    offsets = np.arange(-HALF_SPAN_S, HALF_SPAN_S + 1e-6, STEP_S)
    t0 = Time([f"{r['date']}T{r['greatest_td']}" for r in rows], scale="tt")
    jd = (t0.jd[:, None] + offsets[None, :] / 86400.0).ravel()
    times = Time(jd, format="jd", scale="tt")
    s, m = vectors(times)
    if moon_light_time:
        lt = np.linalg.norm(m, axis=0) / 299792.458
        m = ek.moon(times - TimeDelta(lt, format="sec")).cartesian.xyz.to_value(u.km)
    n = len(offsets)
    out = []
    for i, r in enumerate(rows):
        sl = slice(i * n, (i + 1) * n)
        si, mi = s[:, sl], m[:, sl]
        ds, dm = np.linalg.norm(si, axis=0), np.linalg.norm(mi, axis=0)
        sep = angle(mi, -si)
        north = np.sign(mi[2] / dm - (-si[2] / ds))
        out.append({"row": r, "t": offsets, "sep": sep, "ds": ds, "dm": dm, "north": north})
    return out


def model(name, f=1.01, oblate=1.0, k=0.2725076, k_umbral=None, chauvenet=False, app=False):
    """Return a function g -> (rp, ru, sm_pen, sm_umb) arrays in radians."""
    def radii(g):
        ds, dm = g["ds"], g["dm"]
        if app:
            rs_km = 695700.0
            ru = np.arctan((6371.0 - rs_km * dm / ds) / dm)
            rp = np.arctan((6371.0 + rs_km * dm / ds) / dm)
            sm = np.arctan(1737.4 / dm)
            return rp, ru, sm, sm
        pi_m = np.arcsin(A_KM / dm)
        pi_s = 8.794148 * ARCSEC * AU_KM / ds
        s_s = 959.63 * ARCSEC * AU_KM / ds
        sm_p = np.arcsin(k * A_KM / dm)
        sm_u = np.arcsin((k_umbral or k) * A_KM / dm)
        if chauvenet:
            rp = f * (oblate * pi_m + s_s + pi_s)
            ru = f * (oblate * pi_m - s_s + pi_s)
        else:
            rp = f * oblate * pi_m + pi_s + s_s
            ru = f * oblate * pi_m + pi_s - s_s
        return rp, ru, sm_p, sm_u
    radii.name = name
    return radii


def roots(t, y):
    r = CubicSpline(t, y).roots(extrapolate=False)
    return (float(r[0]), float(r[-1])) if len(r) >= 2 else None


def evaluate(g, radii):
    t, sep = g["t"], (np.sin(g["sep"]) if getattr(radii, "planar", False) else g["sep"])
    sp = CubicSpline(t, sep)
    res = minimize_scalar(sp, bounds=(-3600, 3600), method="bounded", options={"xatol": 0.01})
    tg = float(res.x)
    rp, ru, smp, smu = radii(g)
    at = lambda arr: float(CubicSpline(t, arr)(tg))
    sep_g = float(sp(tg))
    axis_distance = sep_g if getattr(radii, "planar", False) else math.sin(sep_g)
    out = {
        "greatest_s": tg,
        "gamma": at(g["north"]) and math.copysign(axis_distance * at(g["dm"]) / A_KM, at(g["north"])),
        "pen_mag": (at(rp) + at(smp) - sep_g) / (2 * at(smp)),
        "umb_mag": (at(ru) + at(smu) - sep_g) / (2 * at(smu)),
    }
    for key, y in (("pen", sep - (rp + smp)), ("par", sep - (ru + smu)), ("tot", sep - (ru - smu))):
        c = roots(t, y)
        out[key + "_s"] = None if c is None else c[1] - c[0]
    return out


def stats(values):
    a = np.asarray([v for v in values if v is not None], dtype=float)
    if not len(a):
        return None
    return {"n": len(a), "mean": round(float(a.mean()), 4), "rms": round(float(np.sqrt((a ** 2).mean())), 4),
            "max": round(float(np.abs(a).max()), 4)}


def compare(geoms, radii):
    diffs = {k: [] for k in ("greatest_s", "gamma", "pen_mag", "umb_mag", "pen_s", "par_s", "tot_s")}
    type_mismatch, worst = [], []
    for g in geoms:
        r, e = g["row"], evaluate(g, radii)
        diffs["greatest_s"].append(e["greatest_s"])
        diffs["gamma"].append(e["gamma"] - r["gamma"])
        diffs["pen_mag"].append(e["pen_mag"] - r["pen_mag"])
        diffs["umb_mag"].append(e["umb_mag"] - r["umb_mag"])
        for key, cat in (("pen_s", "pen_min"), ("par_s", "par_min"), ("tot_s", "tot_min")):
            if r[cat] is not None and e[key] is not None:
                diffs[key].append(e[key] - r[cat] * 60)
                worst.append((abs(diffs[key][-1]), r["date"], key, round(diffs[key][-1], 1), r["pen_mag"]))
        kind = "TOTAL" if e["umb_mag"] >= 1 else "PARTIAL" if e["umb_mag"] > 0 else "PENUMBRAL" if e["pen_mag"] > 0 else "NONE"
        if kind != r["type"]:
            type_mismatch.append(f"{r['date']} {r['type']}->{kind}")
    worst.sort(reverse=True)
    return {k: stats(v) for k, v in diffs.items()} | {"type_mismatch": type_mismatch, "worst": [w[1:] for w in worst[:6]]}


def planar(fn):
    fn.planar = True
    fn.name += ", planar sin(sep)"
    return fn


VARIANTS = [
    model("app-current (spherical 6371 km, no enlargement)", app=True),
    model("poc: 1.01*0.99834*pi_m + pi_s +/- s_s", f=1.01, oblate=0.998340),
    model("canon danjon: 1.01*pi_m + pi_s +/- s_s", f=1.01),
    planar(model("canon danjon: 1.01*pi_m + pi_s +/- s_s", f=1.01)),
    model("chauvenet: 1.02*(0.99834*pi_m + pi_s +/- s_s)", f=1.02, oblate=0.998340, chauvenet=True),
]

if __name__ == "__main__":
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else None
    rows = load(limit)
    report = {}
    for light_time in (False, True):
        geoms = geometry(rows, light_time)
        for v in VARIANTS:
            if light_time and not v.name.startswith("canon"):
                continue
            report[v.name + (" + Moon light-time" if light_time else "")] = compare(geoms, v)
    (DATA / "variants_report.json").write_text(json.dumps(report, indent=1))
    for name, rep in report.items():
        print(f"\n== {name}")
        for k, v in rep.items():
            if k == "type_mismatch":
                print(f"  type mismatches ({len(v)}): {v[:12]}")
            else:
                print(f"  {k:11s} {v}")
