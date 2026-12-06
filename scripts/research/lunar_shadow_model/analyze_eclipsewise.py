"""Phase 0 (#323): compare lunar shadow models with EclipseWise (Herald & Sinnott) contact times.

Uses the app's DE440s vectors in TT. Run from the repo root with PYTHONPATH=. and CCV_DE440S_PATH set.
Usage: python analyze_eclipsewise.py [limit]
"""
import json
import math
import sys
from datetime import datetime
from pathlib import Path

import erfa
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
FLAT = 0.003353
H_NEL = 87.0 / A_KM
C_KM_S = 299792.458
K_MOON = 0.2725076
STEP_S = 60.0
HALF_SPAN_S = 4.5 * 3600
CODES = ("P1", "U1", "U2", "U3", "U4", "P4")


def load(limit=None):
    rows = json.loads((DATA / "eclipsewise_contacts.json").read_text())
    return rows[:limit] if limit else rows


def geometry(rows, moon_light_time):
    offsets = np.arange(-HALF_SPAN_S, HALF_SPAN_S + 1e-6, STEP_S)
    t0 = Time([r["greatest_td"] for r in rows], scale="tt")
    jd = (t0.jd[:, None] + offsets[None, :] / 86400.0).ravel()
    times = Time(jd, format="jd", scale="tt")
    s = ek.sun(times).cartesian.xyz.to_value(u.km)
    m = ek.moon(times).cartesian.xyz.to_value(u.km)
    if moon_light_time:
        lt = np.linalg.norm(m, axis=0) / C_KM_S
        m = ek.moon(times - TimeDelta(lt, format="sec")).cartesian.xyz.to_value(u.km)
    n = len(offsets)
    out = []
    for i, r in enumerate(rows):
        sl = slice(i * n, (i + 1) * n)
        rot = erfa.pnm06a(t0[i].jd1, t0[i].jd2)  # GCRS -> true equator and equinox of date
        si, mi = rot @ s[:, sl], rot @ m[:, sl]
        ds, dm = np.linalg.norm(si, axis=0), np.linalg.norm(mi, axis=0)
        axis = -si / ds
        mhat = mi / dm
        ra, dec = np.arctan2(axis[1], axis[0]), np.arcsin(axis[2])
        east = np.vstack([-np.sin(ra), np.cos(ra), np.zeros_like(ra)])
        north = np.vstack([-np.sin(dec) * np.cos(ra), -np.sin(dec) * np.sin(ra), np.cos(dec)])
        x, y = (mhat * east).sum(axis=0), (mhat * north).sum(axis=0)
        sep = np.arctan2(np.linalg.norm(np.cross(mhat.T, axis.T), axis=1), (mhat * axis).sum(axis=0))
        out.append({"row": r, "t0": t0[i], "t": offsets, "sep": sep, "ds": ds, "dm": dm,
                    "psi": np.arctan2(y, x), "pa": np.degrees(np.arctan2(x, y)) % 360,
                    "sun_dec": -dec, "north": np.sign(y)})
    return out


def danjon(g, psi=None):
    pi_m, pi_s, s_s = base(g)
    return 1.01 * pi_m + pi_s + s_s, 1.01 * pi_m + pi_s - s_s


def base(g):
    return np.arcsin(A_KM / g["dm"]), 8.794148 * ARCSEC * AU_KM / g["ds"], 959.63 * ARCSEC * AU_KM / g["ds"]


def hs_factory(elliptical_penumbra, h=H_NEL, pen_tilt=-1, pen_ss=1):
    def hs(g, psi):
        pi_m, pi_s, s_s = base(g)
        dec = g["sun_dec"]

        def earth_r(tilt_sign, ss_sign):
            r = 1 + h
            for _ in range(2):
                f = tilt_sign * (s_s + ss_sign * r * pi_s)
                r = 1 + h - FLAT * np.sin(psi) ** 2 * np.cos(dec + f * np.sin(psi)) ** 2
            return r

        ru = earth_r(1, -1) * pi_m - s_s + pi_s
        rp_r = earth_r(pen_tilt, pen_ss) if elliptical_penumbra else 1 + h
        return rp_r * pi_m + s_s + pi_s, ru
    return hs


def evaluate(g, radii):
    t, sep = g["t"], (np.sin(g["sep"]) if getattr(radii, "planar", False) else g["sep"])
    sp = CubicSpline(t, sep)
    tg = float(minimize_scalar(sp, bounds=(-3600, 3600), method="bounded", options={"xatol": 0.01}).x)
    rp, ru = radii(g, g["psi"])
    sm = np.arcsin(K_MOON * A_KM / g["dm"])
    at = lambda arr: float(CubicSpline(t, arr)(tg))
    sep_g = float(sp(tg))
    axis_distance = sep_g if getattr(radii, "planar", False) else math.sin(sep_g)
    out = {"greatest_s": tg, "pa_greatest": at(np.unwrap(np.radians(g["pa"]))) * 180 / math.pi % 360,
           "gamma": math.copysign(axis_distance * at(g["dm"]) / A_KM, at(g["north"])),
           "pen_mag": (at(rp) + at(sm) - sep_g) / (2 * at(sm)),
           "umb_mag": (at(ru) + at(sm) - sep_g) / (2 * at(sm)), "contacts": {}}
    for (c1, c2), y in ((("P1", "P4"), sep - (rp + sm)), (("U1", "U4"), sep - (ru + sm)), (("U2", "U3"), sep - (ru - sm))):
        r = CubicSpline(t, y).roots(extrapolate=False)
        if len(r) >= 2:
            out["contacts"][c1], out["contacts"][c2] = float(r[0]), float(r[-1])
    return out


def stats(values):
    a = np.asarray(values, dtype=float)
    if not len(a):
        return None
    return {"n": len(a), "mean": round(float(a.mean()), 4), "rms": round(float(np.sqrt((a ** 2).mean())), 4),
            "max": round(float(np.abs(a).max()), 4)}


def compare(geoms, radii):
    diffs = {k: [] for k in ("greatest_s", "gamma", "pen_mag", "umb_mag", "pa_greatest", *CODES)}
    worst, mismatch = [], []
    for g in geoms:
        r, e = g["row"], evaluate(g, radii)
        diffs["greatest_s"].append(e["greatest_s"])
        diffs["gamma"].append(e["gamma"] - r["gamma"])
        diffs["pen_mag"].append(e["pen_mag"] - r["pen_mag"])
        diffs["umb_mag"].append(e["umb_mag"] - r["umb_mag"])
        diffs["pa_greatest"].append((e["pa_greatest"] - r["contacts"]["Greatest"]["position_angle_deg"] + 180) % 360 - 180)
        t0 = datetime.fromisoformat(r["greatest_td"])
        for code in CODES:
            ref, got = r["contacts"].get(code), e["contacts"].get(code)
            if (ref is None) != (got is None):
                mismatch.append(f"{r['date']} {code} ref={'y' if ref else 'n'}")
            elif ref:
                d = got - (datetime.fromisoformat(ref["td"]) - t0).total_seconds()
                diffs[code].append(d)
                worst.append((abs(d), r["date"], code, round(d, 2)))
    worst.sort(reverse=True)
    return {k: stats(v) for k, v in diffs.items()} | {"contact_mismatch": mismatch, "worst": [w[1:] for w in worst[:8]]}


def planar(fn):
    def wrapped(g, psi):
        return fn(g, psi)
    wrapped.planar = True
    return wrapped


VARIANTS = {
    "danjon 1.01*pi_m (NASA Canon)": danjon,
    "H&S elliptical umbra, circular penumbra": hs_factory(False),
    "H&S elliptical umbra and penumbra": hs_factory(True),
    "H&S penumbra tilt +(Ss+R*pi_s)": hs_factory(True, pen_tilt=1),
    "H&S penumbra tilt -(Ss-R*pi_s)": hs_factory(True, pen_ss=-1),
    "H&S penumbra no tilt": hs_factory(True, pen_tilt=0),
    "H&S elliptical, planar sin(sep) (EclipseWise)": planar(hs_factory(True)),
    "danjon, planar sin(sep)": planar(danjon),
}

if __name__ == "__main__":
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else None
    rows = load(limit)
    report = {}
    for light_time in (False, True):
        geoms = geometry(rows, light_time)
        for name, fn in VARIANTS.items():
            if not light_time and name.startswith("H&S penumbra tilt"):
                continue
            label = name + (" + Moon light-time" if light_time else "")
            report[label] = compare(geoms, fn)
    (DATA / "eclipsewise_report.json").write_text(json.dumps(report, indent=1))
    for name, rep in report.items():
        print(f"\n== {name}")
        for k, v in rep.items():
            print(f"  {k:12s} {v}")

