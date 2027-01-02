"""Solar eclipse visibility map: geometry, NASA path-table agreement and endpoint contract."""

import json
import time
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest
from astropy import units as u
from astropy.time import Time
from fastapi.testclient import TestClient
from shapely.geometry import shape

from api.cache import clear_response_cache
from api.main import app
from api.services import eclipse_surface_geometry as sg
from api.services import eclipse_visibility_map as visibility_map
from api.services.eclipse_errors import EclipseCalculationError
from api.services.eclipse_ephemeris_kernel import EphemerisUnavailableError, verify_kernel
from api.timeout_config import ENDPOINT_COSTS
from tests.visibility_map_helpers import distance_to_lines_km, line_vectors

try:
    verify_kernel()
    KERNEL_AVAILABLE = True
except EphemerisUnavailableError:
    KERNEL_AVAILABLE = False

pytestmark = pytest.mark.skipif(not KERNEL_AVAILABLE, reason="DE440s kernel not available")

NASA = json.loads(
    (Path(__file__).parent / "fixtures" / "nasa_path_tables.json").read_text(encoding="utf-8"))["events"]
EVENTS = list(NASA)
LAYERS = ("central_line", "northern_limit", "southern_limit", "umbral_path",
          "partial_envelope", "greatest_eclipse")
# Issue #245 requires agreement with NASA path tables within a few kilometres.
CENTRAL_MEDIAN_KM = 3.0
CENTRAL_MAX_KM = 6.0
LIMIT_MEDIAN_KM = 3.0
client = TestClient(app)
_cache = {}


def compute(event_id):
    if event_id not in _cache:
        _cache[event_id] = visibility_map.compute_visibility_map(event_id)
    return _cache[event_id]


def features(response, layer):
    return [f for f in response.geometry.features if f.properties.layer == layer]


def line_parts(response, layer):
    parts = []
    for feature in features(response, layer):
        geometry = feature.geometry.model_dump()
        if geometry["type"] == "LineString":
            parts.append(geometry["coordinates"])
        else:
            parts.extend(geometry["coordinates"])
    return parts


@pytest.mark.parametrize("date", EVENTS)
def test_central_line_and_limits_match_nasa_path_tables(date):
    response = compute(f"solar-{date}")
    assert response.map_status == "ready"
    rows = NASA[date]["rows"]
    central = line_vectors(line_parts(response, "central_line"))
    limits = [line_vectors(line_parts(response, layer))
              for layer in ("northern_limit", "southern_limit") if line_parts(response, layer)]
    central_km = [distance_to_lines_km(*row["central"], central) for row in rows]
    assert np.median(central_km) < CENTRAL_MEDIAN_KM
    assert max(central_km) < CENTRAL_MAX_KM
    for side in ("north", "south"):
        km = [min(distance_to_lines_km(*row[side], segments) for segments in limits) for row in rows]
        assert np.median(km) < LIMIT_MEDIAN_KM
        assert np.mean(np.array(km) < 60.0) > 0.9


@pytest.mark.parametrize("date", EVENTS)
def test_layers_are_valid_geojson_for_the_map(date):
    response = compute(f"solar-{date}")
    assert [item.layer for item in response.layers] == list(LAYERS)
    for feature in response.geometry.features:
        geometry = shape(feature.geometry.model_dump())
        assert geometry.is_valid and not geometry.is_empty
        west, south, east, north = geometry.bounds
        assert -180.0 <= west and east <= 180.0 and -90.0 <= south and north <= 90.0
    available = {item.layer for item in response.layers if item.available}
    assert {"umbral_path", "partial_envelope", "greatest_eclipse", "central_line"} <= available
    assert len(response.model_dump_json()) < 2 * 1024 * 1024


@pytest.mark.parametrize("date", ["2024-04-08", "2023-10-14", "2021-06-10", "2023-04-20"])
def test_northern_limit_is_left_of_shadow_motion(date):
    response = compute(f"solar-{date}")
    rows = NASA[date]["rows"]
    mid = len(rows) // 2
    here, before, after = (np.array(rows[i]["central"]) for i in (mid, mid - 1, mid + 1))
    scale = np.cos(np.radians(here[0]))
    motion = np.array([(after[1] - before[1]) * scale, after[0] - before[0]])
    left_side = None
    for side in ("north", "south"):
        offset = np.array(rows[mid][side])
        offset = np.array([(offset[1] - here[1]) * scale, offset[0] - here[0]])
        if motion[0] * offset[1] - motion[1] * offset[0] > 0:
            left_side = side
    assert left_side is not None
    for layer, side in (("northern_limit", "left"), ("southern_limit", "right")):
        assert [f.properties.side for f in features(response, layer)] == [side]
    target = rows[mid][left_side]
    left = line_vectors(line_parts(response, "northern_limit"))
    right = line_vectors(line_parts(response, "southern_limit"))
    assert distance_to_lines_km(*target, left) < distance_to_lines_km(*target, right)


def test_limits_do_not_zigzag_at_sunrise_and_sunset_ends():
    response = compute("solar-2027-02-06")
    for layer in ("northern_limit", "southern_limit"):
        for part in line_parts(response, layer):
            assert all(b[0] - a[0] > -0.5 for a, b in zip(part, part[1:])), layer


def test_non_central_total_eclipse_has_umbral_region_but_no_central_line():
    response = compute("solar-2043-04-09")
    assert response.map_status == "ready"
    assert not features(response, "central_line")
    umbra = shape(features(response, "umbral_path")[0].geometry.model_dump())
    assert umbra.geom_type in {"Polygon", "MultiPolygon"} and umbra.area > 0
    assert {w.code for w in response.warnings} >= {"non_central_umbra"}
    unavailable = {item.layer: item.reason for item in response.layers if not item.available}
    assert unavailable["central_line"] == "no_central_path"


@pytest.mark.parametrize("date, pole", [("2026-08-12", "north"), ("2021-12-04", "south")])
def test_polar_events_are_pole_safe(date, pole):
    response = compute(f"solar-{date}")
    envelope = shape(features(response, "partial_envelope")[0].geometry.model_dump())
    assert envelope.is_valid
    hints = response.view_hints
    assert getattr(hints, f"contains_{pole}_pole") is True
    for feature in response.geometry.features:
        west, south, east, north = shape(feature.geometry.model_dump()).bounds
        assert -180.0 <= west and east <= 180.0 and -90.0 <= south and north <= 90.0


def test_antimeridian_crossing_is_split_into_valid_parts():
    response = compute("solar-2021-06-10")
    line = shape(features(response, "central_line")[0].geometry.model_dump())
    pieces = list(getattr(line, "geoms", [line]))
    assert len(pieces) > 1
    longitudes = np.concatenate([np.array(piece.coords)[:, 0] for piece in pieces])
    assert np.isclose(longitudes.min(), -180.0) and np.isclose(longitudes.max(), 180.0)
    assert line.is_valid
    for piece in pieces:
        assert np.max(np.abs(np.diff(np.array(piece.coords)[:, 0]))) < 180.0
    for feature in response.geometry.features:
        assert shape(feature.geometry.model_dump()).is_valid


def test_geometry_phase_meets_cold_budget():
    cls = visibility_map.classify_solar_eclipse(visibility_map.find_new_moon("2024-04-08"))
    started = time.perf_counter()
    visibility_map._build_ready("solar-2024-04-08", "2024-04-08T18:21:00.000Z", cls)
    assert time.perf_counter() - started < 5.0


def test_not_eclipse_and_unsupported_statuses():
    quiet = compute("solar-2024-05-08")
    assert quiet.map_status == "not_eclipse" and quiet.geometry is None
    early = visibility_map.compute_visibility_map("solar-1850-01-01")
    assert early.map_status == "unsupported"
    assert early.unsupported_reason == "before_supported_range" and early.geometry is None


class TestEndpoint:
    path = "/api/v1/astronomical-events/{}/visibility-map"

    @pytest.fixture(autouse=True)
    def _clean(self):
        clear_response_cache()
        yield
        clear_response_cache()

    def test_ready_response_contract_and_cache(self):
        with patch("api.routes.events.compute_visibility_map",
                   wraps=visibility_map.compute_visibility_map) as spy:
            first = client.get(self.path.format("solar-2024-04-08"))
            second = client.get(self.path.format("solar-2024-04-08"))
        assert first.status_code == 200 and second.json() == first.json()
        assert spy.call_count == 1
        body = first.json()
        assert body["map_status"] == "ready" and body["revision"] == visibility_map.current_revision()
        assert body["geometry"]["type"] == "FeatureCollection"
        assert {f["properties"]["layer"] for f in body["geometry"]["features"]} == set(LAYERS)
        assert body["time_model"]["ephemeris"] == "de440s"
        assert "max-age" in first.headers["cache-control"]

    @pytest.mark.parametrize("event_id, status, code", [
        ("solar-2024-13-45", 422, "invalid_event_id"),
        ("lunar-2024-13-45", 422, "invalid_event_id"),
        ("lunar-2024-04-08", 404, "event_not_found"),
        ("solar-2024-04-15", 404, "event_not_found"),
    ])
    def test_errors(self, event_id, status, code):
        response = client.get(self.path.format(event_id))
        assert response.status_code == status
        assert response.json()["detail"]["code"] == code

    def test_stale_revision_conflicts(self):
        response = client.get(self.path.format("solar-2024-04-08"), params={"revision": "old"})
        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["code"] == "event_revision_unavailable"
        assert detail["current_revision"] == visibility_map.current_revision()

    def test_current_revision_is_accepted(self):
        response = client.get(self.path.format("solar-2024-05-08"),
                              params={"revision": visibility_map.current_revision()})
        assert response.status_code == 200 and response.json()["map_status"] == "not_eclipse"

    def test_ephemeris_outage_maps_to_503(self):
        with patch("api.routes.events.compute_visibility_map", side_effect=EphemerisUnavailableError("x")):
            response = client.get(self.path.format("solar-2024-04-08"))
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "ephemeris_unavailable"

    def test_calculation_failure_maps_to_500(self):
        with patch("api.routes.events.compute_visibility_map", side_effect=EclipseCalculationError("x")):
            response = client.get(self.path.format("solar-2024-04-08"))
        assert response.status_code == 500
        assert response.json()["detail"]["code"] == "calculation_failed"

    @pytest.mark.parametrize("event_id, reason", [
        ("solar-1850-01-01", "before_supported_range"),
        ("solar-2150-01-01", "after_supported_range"),
    ])
    def test_out_of_range_dates_are_unsupported_without_geometry(self, event_id, reason):
        body = client.get(self.path.format(event_id)).json()
        assert body["map_status"] == "unsupported" and body["unsupported_reason"] == reason
        assert body["geometry"] is None


def test_endpoint_uses_expensive_timeout_tier_and_bounded_label():
    from types import SimpleNamespace  # pylint: disable=import-outside-toplevel
    from api.main import _get_pre_route_label  # pylint: disable=import-outside-toplevel
    label = "/api/v1/astronomical-events/visibility-map"
    assert ENDPOINT_COSTS[label] == "expensive"
    stub = SimpleNamespace(url=SimpleNamespace(path="/api/v1/astronomical-events/solar-2024-04-08/visibility-map"))
    assert _get_pre_route_label(stub) == label

def test_clipped_limb_vertices_lie_on_the_true_horizon():
    """Vertices created by clipping against the inscribed limb polygon sit on the true limb."""
    times = Time("2026-08-12T17:00:00", scale="utc") + np.arange(0, 3600, 600) * u.s
    frame = sg.build_frame(times, 69.4)
    limbs = sg.limb_polygons(frame)
    polys = sg.footprints(frame, "penumbra", 120, limbs)
    rings = sg.footprint_rings(frame, polys, limbs)
    checked = 0
    for ring in rings:
        limb = ~ring["cone"]
        if not limb.any():
            continue
        axis = sg.to_fixed(frame.era[ring["index"]], frame.axis[ring["index"]])
        normals = ring["xyz"][limb] / sg.AX2
        normals /= np.linalg.norm(normals, axis=1)[:, None]
        # On the true horizon the surface normal is perpendicular to the viewing axis.
        assert np.abs(normals @ axis).max() < 1e-6
        checked += limb.sum()
    assert checked > 0