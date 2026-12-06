import pytest
from types import SimpleNamespace
from astropy.time import Time

import api.services.eclipse_contact_times as contact_times
import api.services.eclipse_detection as eclipse_detection


@pytest.mark.parametrize('shadow_calculator', [eclipse_detection.calculate_moon_shadow_cone])
def test_shadow_calculator_uses_supplied_parameters(monkeypatch, shadow_calculator):
    params = {'sun_dist_km': 150_000_000, 'moon_dist_km': 384_000}

    def unexpected_ephemeris_query(_time):
        pytest.fail('shadow calculator repeated the ephemeris query')

    monkeypatch.setattr(eclipse_detection, 'get_sun_moon_parameters', unexpected_ephemeris_query)

    shadow = shadow_calculator(Time('2026-08-12 18:11:00', scale='utc'), params)

    assert 'umbral_radius_km' in shadow
    assert 'penumbral_radius_km' in shadow


def test_lunar_contact_search_uses_one_shadow_geometry_per_instant(monkeypatch):
    queried = []

    def geometry(time):
        queried.append(time)
        return SimpleNamespace(penumbral_margin=0.5, umbral_margin=0.3, total_margin=0.1)

    monkeypatch.setattr(contact_times, 'lunar_shadow_geometry', geometry)

    contacts = contact_times.calculate_lunar_contact_times(
        Time('2026-08-12 18:11:00', scale='utc'),
        search_window_hours=1,
    )

    # Margins stay positive across the window, so no contact is bracketed. Each
    # of the six searches evaluates its margin at the centre and at one window edge.
    assert set(contacts.values()) == {None}
    assert len(queried) == 12


def test_solar_contact_search_delegates_to_canonical_geometry(monkeypatch):
    from api.services import eclipse_classification

    received = []
    expected = {"eclipse_begins": "2026-08-12 15:34:00.000"}

    def calculate_contacts(time, search_window_hours):
        received.append((time, search_window_hours))
        return expected

    monkeypatch.setattr(eclipse_classification, 'calculate_global_solar_contacts', calculate_contacts)
    time = Time('2026-08-12 18:11:00', scale='utc')
    assert contact_times.calculate_solar_contact_times(time, search_window_hours=1) == expected
    assert received == [(time, 1)]
