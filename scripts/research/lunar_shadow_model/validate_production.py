"""Check the production lunar shadow code against all 228 EclipseWise eclipses (issue #323).

analyze_eclipsewise.py validated the model with its own reference implementation. This
script runs the code the API uses (api.services.eclipse_detection and
api.services.eclipse_contact_times) over every EclipseWise prime page for 2001-2100 and
writes data/production_eclipsewise_report.json.

Run from the repo root (arguments: worker count, then an optional eclipse limit):

    $env:PYTHONPATH="." ; $env:CCV_DE440S_PATH="<path to de440s.bsp>"
    python -W ignore scripts/research/lunar_shadow_model/validate_production.py 4
"""
import json
import math
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from astropy import units as u
from astropy.time import Time

HERE = Path(__file__).parent
SOURCE = HERE / "data" / "eclipsewise_contacts.json"
REPORT = HERE / "data" / "production_eclipsewise_report.json"
CONTACTS = ("P1", "U1", "U2", "U3", "U4", "P4")
GRAZING_PENUMBRAL_MAGNITUDE = 0.05


def _evaluate(event):
    from api.services.eclipse_contact_times import calculate_lunar_contact_times
    from api.services.eclipse_detection import (classify_lunar_eclipse_type,
                                                 find_greatest_eclipse_time)

    reference = Time(event["greatest_td"], scale="tt")
    greatest = find_greatest_eclipse_time(reference - 1 * u.hour, is_lunar=True)
    info = classify_lunar_eclipse_type(greatest)
    computed = calculate_lunar_contact_times(greatest)
    contacts = {}
    for name in CONTACTS:
        expected = event["contacts"].get(name)
        actual = computed.get(name.lower())
        if expected is None or actual is None:
            contacts[name] = None if expected is None and actual is None else "mismatch"
            continue
        contacts[name] = (Time(actual, scale=greatest.scale).tt
                          - Time(expected["td"], scale="tt")).to_value(u.s)
    return {
        "date": event["date"],
        "type_ok": info["eclipse_type"] == event["type"],
        "grazing": event["pen_mag"] < GRAZING_PENUMBRAL_MAGNITUDE,
        "pen_mag": event["pen_mag"],
        "greatest_s": (greatest.tt - reference).to_value(u.s),
        "umb_mag": info["umbral_magnitude"] - event["umb_mag"],
        "pen_mag_residual": info["penumbral_magnitude"] - event["pen_mag"],
        "gamma": info["gamma"] - event["gamma"],
        "gamma_sign_ok": math.copysign(1, info["gamma"]) == math.copysign(1, event["gamma"]),
        "contacts": contacts,
    }


def _stats(values):
    values = [v for v in values if isinstance(v, float)]
    if not values:
        return {"n": 0}
    return {"n": len(values), "mean": round(sum(values) / len(values), 4),
            "rms": round(math.sqrt(sum(v * v for v in values) / len(values)), 4),
            "max": round(max(abs(v) for v in values), 4)}


def _contact_rows(rows):
    return [(r, name, r["contacts"][name]) for r in rows for name in CONTACTS]


def _penumbral_residuals(contact_rows, grazing):
    return [v for r, n, v in contact_rows if n in ("P1", "P4") and r["grazing"] is grazing]


def _worst(contact_rows, count=8):
    timed = [(r["date"], n, round(v, 2)) for r, n, v in contact_rows if isinstance(v, float)]
    return sorted(timed, key=lambda item: -abs(item[2]))[:count]


def _failures(rows, contact_rows):
    return {
        "type_mismatches": [r["date"] for r in rows if not r["type_ok"]],
        "contact_mismatches": sorted({(r["date"], n) for r, n, v in contact_rows
                                      if v == "mismatch"}),
        "gamma_sign_mismatches": [r["date"] for r in rows if not r["gamma_sign_ok"]],
    }


def _summary(rows):
    contact_rows = _contact_rows(rows)
    return {
        "events": len(rows),
        **_failures(rows, contact_rows),
        "greatest_s": _stats([r["greatest_s"] for r in rows]),
        "umbral_magnitude": _stats([r["umb_mag"] for r in rows]),
        "penumbral_magnitude": _stats([r["pen_mag_residual"] for r in rows]),
        "gamma": _stats([r["gamma"] for r in rows]),
        "umbral_contacts_s": _stats([v for _, n, v in contact_rows if n.startswith("U")]),
        "penumbral_contacts_s": _stats(_penumbral_residuals(contact_rows, False)),
        "grazing_penumbral_contacts_s": _stats(_penumbral_residuals(contact_rows, True)),
        "grazing_events": sorted((r["date"], r["pen_mag"]) for r in rows if r["grazing"]),
        "worst_contacts_s": _worst(contact_rows),
    }


def main():
    workers = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    events = json.loads(SOURCE.read_text(encoding="utf-8"))
    if len(sys.argv) > 2:
        events = events[:int(sys.argv[2])]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        rows = list(pool.map(_evaluate, events))
    summary = _summary(rows)
    REPORT.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
