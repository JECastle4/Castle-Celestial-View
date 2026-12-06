"""Lunar shadow model versus EclipseWise (Herald & Sinnott) contact times (issue #323).

Reference data: tests/fixtures/eclipsewise_lunar_contacts.json. The method and the
tolerance rationale are in scripts/research/lunar_shadow_model/README.md.
"""
import json
from pathlib import Path

import pytest
from astropy import units as u
from astropy.time import Time

from api.services.eclipse_contact_times import calculate_lunar_contact_times
from api.services.eclipse_detection import (
    classify_lunar_eclipse_type,
    find_greatest_eclipse_time,
)

FIXTURE = Path(__file__).parent / "fixtures" / "eclipsewise_lunar_contacts.json"
EVENTS = json.loads(FIXTURE.read_text(encoding="utf-8"))["events"]

GREATEST_TOL_S = 1.0
UMBRAL_TOL_S = 3.0
PENUMBRAL_TOL_S = 3.0
PENUMBRAL_GRAZING_TOL_S = 15.0
GRAZING_PENUMBRAL_MAGNITUDE = 0.05
MAGNITUDE_TOL = 0.0005
GAMMA_TOL = 0.0003


def _tt(td_string):
    return Time(td_string, scale="tt")


def _seconds_apart(a, b):
    return abs((a.tt - b.tt).to("s").value)


@pytest.fixture(scope="module", params=EVENTS, ids=lambda e: e["date"])
def computed(request):
    event = request.param
    reference = _tt(event["greatest_td"])
    greatest = find_greatest_eclipse_time(reference - 1 * u.hour, is_lunar=True)
    return event, greatest


def test_greatest_eclipse_time(computed):
    event, greatest = computed
    assert _seconds_apart(greatest, _tt(event["greatest_td"])) <= GREATEST_TOL_S


def test_type_magnitudes_and_gamma(computed):
    event, greatest = computed
    result = classify_lunar_eclipse_type(greatest)
    assert result["eclipse_type"] == event["type"]
    assert result["umbral_magnitude"] == pytest.approx(event["umbral_magnitude"], abs=MAGNITUDE_TOL)
    assert result["penumbral_magnitude"] == pytest.approx(
        event["penumbral_magnitude"], abs=MAGNITUDE_TOL
    )
    assert result["gamma"] == pytest.approx(event["gamma"], abs=GAMMA_TOL)


def test_contact_times(computed):
    event, greatest = computed
    contacts = calculate_lunar_contact_times(greatest)
    grazing = event["penumbral_magnitude"] < GRAZING_PENUMBRAL_MAGNITUDE

    assert {k for k, v in contacts.items() if v} == set(event["contacts_td"])
    for name, expected in event["contacts_td"].items():
        if name.startswith("p"):
            tolerance = PENUMBRAL_GRAZING_TOL_S if grazing else PENUMBRAL_TOL_S
        else:
            tolerance = UMBRAL_TOL_S
        actual = Time(contacts[name], scale=greatest.scale)
        assert _seconds_apart(actual, _tt(expected)) <= tolerance, name


def test_new_moon_on_shadow_line_is_not_a_lunar_eclipse():
    """A new moon has sin(theta) near 0 too; the Moon must be on the antisolar side."""
    new_moon = Time("2024-04-08 18:17:16", scale="utc")  # greatest total solar eclipse
    result = classify_lunar_eclipse_type(new_moon)
    assert result["angular_separation_deg"] > 179
    assert result["eclipse_type"] == "NONE"
    assert result["umbral_magnitude"] < 0
    assert result["penumbral_magnitude"] < 0
    # Gamma is only meaningful near full moon; sunward it must stay far outside the shadow.
    assert abs(result["gamma"]) > 1