"""Lunar visibility geometry and endpoint contract (issue #323)."""
from unittest.mock import ANY, patch

import numpy as np
import pytest
import shapely
from astropy import units as u
from astropy.time import Time
from erfa import gd2gc
from fastapi.testclient import TestClient
from shapely.geometry import Point, shape

from api.cache import clear_response_cache
from api.main import app
from api.services import eclipse_surface_geometry as sg
from api.services import eclipse_visibility_map as visibility_map
from api.services import lunar_visibility_map as lvm
from api.services.eclipse_detection import LUNAR_MODEL_REVISION
from api.services.eclipse_ephemeris_kernel import EphemerisUnavailableError
from api.services.eclipse_time_model import delta_t

client = TestClient(app)
PATH = "/api/v1/astronomical-events/{}/visibility-map"


@pytest.fixture(scope="module")
def partial():
    return lvm.compute_lunar_geometry("lunar-2026-08-28")


@pytest.fixture(scope="module")
def total():
    return lvm.compute_lunar_geometry("lunar-2025-09-07")


@pytest.fixture(scope="module")
def penumbral():
    return lvm.compute_lunar_geometry("lunar-2016-09-16")


def _altitude_sine(fixed_moon, lon_deg, lat_deg):
    """sin(altitude) of the Moon centre, from the geodetic normal at a surface point."""
    lon, lat = np.radians(lon_deg), np.radians(lat_deg)
    site = np.array([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)])
    ground = gd2gc(1, lon, lat, 0.0) / 1000.0
    delta = fixed_moon - ground
    return float(site @ delta / np.linalg.norm(delta))


@pytest.mark.parametrize("event_id", ["lunar-2026-8-28", "solar-2026-08-12", "lunar-2026-13-01", ""])
def test_invalid_ids(event_id):
    with pytest.raises(lvm.EventIdError):
        lvm.parse_event_id(event_id)


def test_non_full_moon_date_is_not_found():
    with pytest.raises(lvm.EventNotFoundError):
        lvm.compute_lunar_geometry("lunar-2026-08-20")


def test_ordinary_full_moon_is_not_an_eclipse():
    assert lvm.compute_lunar_geometry("lunar-2026-09-26").status == "not_eclipse"


def test_outside_supported_range():
    assert lvm.compute_lunar_geometry("lunar-1850-01-01").status == "unsupported"


def test_greatest_eclipse_past_the_supported_range_is_unsupported():
    """The full moon is in range but greatest eclipse is not (e.g. 2100-12-31 to 2101)."""
    with patch.object(lvm, "support_status", side_effect=["supported", "unsupported_after"]):
        geometry = lvm.compute_lunar_geometry("lunar-2026-03-03")
    assert (geometry.status, geometry.unsupported_date) == ("unsupported", "2026-03-03")


def test_near_miss_rejected_by_the_precise_classifier_is_not_an_eclipse():
    with patch.object(lvm, "classify_lunar_eclipse_type", return_value={"eclipse_type": "NONE"}):
        assert lvm.compute_lunar_geometry("lunar-2026-03-03").status == "not_eclipse"


def test_horizon_cap_matches_geodetic_altitude(partial):
    """Cap boundary points have the Moon on the horizon; interior points above it."""
    greatest = partial.greatest
    dt = delta_t(greatest).seconds
    fixed = lvm.moon_fixed(lvm._times(greatest, [0.0]), dt)  # pylint: disable=protected-access
    caps = lvm.horizon_caps(fixed)
    for lon, lat in zip(caps["lon"][0][::15], caps["lat"][0][::15]):
        assert abs(_altitude_sine(fixed[0], lon, lat)) < 1e-6
    sub_lon, sub_lat = lvm.sublunar_points(fixed)
    assert _altitude_sine(fixed[0], sub_lon[0], sub_lat[0]) == pytest.approx(1.0, abs=1e-9)
    ratio = np.linalg.norm(fixed[0] / sg.AX)
    assert np.degrees(np.arccos(1 / ratio)) == pytest.approx(89.0, abs=0.2)


def test_any_visible_agrees_with_altitude_away_from_the_edge(total):
    greatest = total.greatest
    dt = delta_t(greatest).seconds
    contacts = total.contacts
    times = lvm._window_times(contacts["p1"], contacts["p4"], 600.0)  # pylint: disable=protected-access
    fixed = lvm.moon_fixed(times, dt)
    region = total.layers["lunar_any_visible"]
    all_region = total.layers["lunar_all_visible"]
    rng = np.random.default_rng(3)
    checked = 0
    for lon, lat in zip(rng.uniform(-180, 180, 300), np.degrees(np.arcsin(rng.uniform(-1, 1, 300)))):
        sines = [_altitude_sine(m, lon, lat) for m in fixed]
        if min(abs(s) for s in sines) < np.sin(np.radians(1.0)):
            continue
        checked += 1
        assert region.covers(Point(lon, lat)) == (max(sines) > 0)
        assert all_region.covers(Point(lon, lat)) == (min(sines) > 0)
    assert checked > 100


def test_layer_nesting_and_availability(partial, total, penumbral):
    for result in (partial, total, penumbral):
        assert result.status == "ready"
    assert partial.layers["lunar_umbral_visible"].within(partial.layers["lunar_any_visible"].buffer(0.05))
    assert total.layers["lunar_totality_visible"].within(total.layers["lunar_umbral_visible"].buffer(0.05))
    assert total.layers["lunar_all_visible"].within(total.layers["lunar_any_visible"].buffer(0.05))
    assert partial.reasons == {"lunar_totality_visible": "no_totality"}
    assert "lunar_totality_visible" not in partial.layers
    assert penumbral.eclipse_type == "PENUMBRAL"
    assert penumbral.reasons == {"lunar_umbral_visible": "no_umbral_phase",
                                 "lunar_totality_visible": "no_umbral_phase"}
    assert total.reasons == {}


def test_contacts_and_markers(partial, total, penumbral):
    assert [h["contact"] for h in total.contact_horizons] == ["p1", "u1", "u2", "u3", "u4", "p4"]
    assert [h["contact"] for h in partial.contact_horizons] == ["p1", "u1", "u4", "p4"]
    assert [h["contact"] for h in penumbral.contact_horizons] == ["p1", "p4"]
    lons = [m["lon"] for m in total.track_markers]
    assert lons == sorted(lons, reverse=True) or max(lons) - min(lons) > 180
    assert total.sublunar_greatest[0] == pytest.approx(86.6, abs=0.5)
    assert partial.sublunar_greatest[0] == pytest.approx(-63.1, abs=0.5)


def test_metadata(total):
    assert total.shadow_model == "herald-sinnott-2014"
    assert total.revision.startswith("lunar-shadow-v3")
    assert total.delta_t.seconds > 60
    assert lvm.HORIZON == "moon_centre_geometric"


def test_geometries_are_valid_and_bounded(partial, total, penumbral):
    for result in (partial, total, penumbral):
        for name, geometry in result.layers.items():
            assert geometry.is_valid, name
            minx, miny, maxx, maxy = geometry.bounds
            assert -180 <= minx and maxx <= 180 and -90 <= miny and maxy <= 90, name
            assert len(shapely.get_coordinates(geometry)) < 3000, name


def test_polar_cap_is_closed_through_the_pole():
    """A cap that contains a pole winds around it in longitude."""
    fixed = np.array([[300000.0, 20000.0, 230000.0]])
    caps = lvm.horizon_caps(fixed)
    assert caps["pole"][0] == 90.0
    geometry = shapely.unary_union(sg.ring_polygons(caps["lon"][0], caps["lat"][0], 90.0))
    assert geometry.is_valid
    assert geometry.covers(Point(0.0, 89.9))
    assert not geometry.covers(Point(0.0, -89.9))


def _pole_drops(geometry, pole):
    """Longitudes of boundary edges that run from the pole down into the map."""
    drops = []
    for ring in shapely.get_parts(shapely.boundary(geometry)):
        coords = shapely.get_coordinates(ring)
        for (x0, y0), (x1, y1) in zip(coords[:-1], coords[1:]):
            if (y0 == pole) != (y1 == pole):
                drops.append(x1 if y0 == pole else x0)
    return drops


def test_polar_cap_closure_lies_on_the_antimeridian():
    """Closing the cap elsewhere leaves a seam the frontend strokes (issue #323)."""
    for east in (20000.0, -150000.0, 290000.0):
        fixed = np.array([[300000.0, east, 230000.0]])
        caps = lvm.horizon_caps(fixed)
        pieces = sg.ring_polygons(caps["lon"][0], caps["lat"][0], 90.0)
        merged = shapely.unary_union(pieces)
        assert merged.geom_type == "Polygon"
        assert all(abs(lon) == 180.0 for lon in _pole_drops(merged, 90.0))


def test_simplifying_keeps_pole_closures_on_the_antimeridian():
    """Simplify can drop the edge vertex beside a pole closure (2040-05-26 totality)."""
    sliver = shapely.Polygon([(170, -90), (180, -90), (180, 67.5), (179.99, 67.6), (170, 67.6)])
    merged = sg.union_polygons([sliver], 0.02)
    assert sorted(_pole_drops(merged, -90.0)) == [170.0, 180.0]


def test_window_sampling_includes_end_points():
    start = Time("2026-08-28T00:00:00", scale="utc")
    times = lvm._window_times(start, start + 1000 * u.s, 60.0)  # pylint: disable=protected-access
    assert times[0] == start and (times[-1] - start).to_value(u.s) == pytest.approx(1000.0)
    assert np.max(np.diff(times.jd) * 86400) <= 60.0 + 1e-6


class TestEndpoint:
    @pytest.fixture(autouse=True)
    def _clean(self):
        clear_response_cache()
        yield
        clear_response_cache()

    def test_total_eclipse_contract(self):
        body = client.get(PATH.format("lunar-2025-09-07")).json()
        assert body["map_status"] == "ready" and body["revision"] == LUNAR_MODEL_REVISION
        event = body["event"]
        assert event["kind"] == "lunar" and event["global_eclipse_type"] == "TOTAL"
        assert set(event["contacts"]) == {"p1", "u1", "u2", "u3", "u4", "p4"}
        assert event["umbral_magnitude"] > 1 and event["greatest_eclipse"]["lon"] == pytest.approx(86.6, abs=0.5)
        assert body["horizon_model"] == {
            "shadow_model": "herald-sinnott-2014", "horizon": "moon_centre_geometric",
            "refraction": "none", "limb_profile": "none"}
        assert all(layer["available"] for layer in body["layers"])
        features = body["geometry"]["features"]
        assert {f["properties"]["layer"] for f in features} == set(lvm.LAYERS)
        horizons = [f for f in features if f["properties"]["layer"] == "moonrise_moonset_at_contacts"]
        assert [f["properties"]["contact"] for f in horizons] == ["p1", "u1", "u2", "u3", "u4", "p4"]
        assert all(shape(f["geometry"]).is_valid for f in features)

    def test_partial_eclipse_reports_missing_totality(self):
        body = client.get(PATH.format("lunar-2026-08-28")).json()
        layers = {item["layer"]: item for item in body["layers"]}
        assert layers["lunar_totality_visible"] == {
            "layer": "lunar_totality_visible", "available": False, "reason": "no_totality"}
        assert body["event"]["contacts"]["u2"] is None

    def test_penumbral_eclipse_is_a_ready_map(self):
        body = client.get(PATH.format("lunar-2016-09-16")).json()
        assert body["map_status"] == "ready" and body["event"]["global_eclipse_type"] == "PENUMBRAL"
        layers = {item["layer"]: item for item in body["layers"]}
        assert layers["lunar_umbral_visible"]["reason"] == "no_umbral_phase"
        assert layers["lunar_any_visible"]["available"]

    def test_ordinary_full_moon_is_cached_and_metered_as_lunar(self):
        with patch("api.routes.events.record_visibility_map_compute_safe") as record:
            quiet = client.get(PATH.format("lunar-2026-09-26")).json()
            again = client.get(PATH.format("lunar-2026-09-26")).json()
        assert quiet["map_status"] == "not_eclipse" and quiet["geometry"] is None
        assert again == quiet
        record.assert_called_once_with("not_eclipse", ANY, "lunar")

    @pytest.mark.parametrize("event_id, reason", [
        ("lunar-1850-01-01", "before_supported_range"),
        ("lunar-2150-01-01", "after_supported_range"),
    ])
    def test_out_of_range_dates_are_unsupported(self, event_id, reason):
        body = client.get(PATH.format(event_id)).json()
        assert body["map_status"] == "unsupported" and body["unsupported_reason"] == reason
        assert body["event"]["kind"] == "lunar" and body["geometry"] is None

    def test_ephemeris_outage_maps_to_503(self):
        with patch("api.services.lunar_visibility_map.verify_kernel",
                   side_effect=EphemerisUnavailableError("x")):
            response = client.get(PATH.format("lunar-2026-08-28"))
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "ephemeris_unavailable"

    def test_revision_check_is_per_kind(self):
        stale = client.get(PATH.format("lunar-2026-08-28"), params={"revision": "old"})
        assert stale.status_code == 409
        assert stale.json()["detail"]["current_revision"] == LUNAR_MODEL_REVISION
        assert client.get(PATH.format("lunar-2026-08-28"),
                          params={"revision": LUNAR_MODEL_REVISION}).status_code == 200
        solar_stale = client.get(PATH.format("solar-2024-04-08"), params={"revision": LUNAR_MODEL_REVISION})
        assert solar_stale.status_code == 409
        assert solar_stale.json()["detail"]["current_revision"] == visibility_map.current_revision()

    def test_errors(self):
        assert client.get(PATH.format("lunar-2026-13-01")).status_code == 422
        assert client.get(PATH.format("lunar-2026-08-20")).status_code == 404
