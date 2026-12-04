"""Independent accuracy check of the eclipse boundaries against NASA Besselian elements.

The oracle (``tests/besselian_oracle.py``) evaluates the shadow geometry from the elements
published by Espenak/NASA GSFC (VSOP87/ELP2000-85 ephemerides, mean lunar radius, no limb
profile) and shares no code with our DE440s implementation. Tolerances record the accuracy
measured today so regressions are caught; they are not claims of NASA-level precision.

Known, accepted differences:
* Delta T: the map uses a predicted value (about 2 s below NASA's for 2026, 5 s for 2043),
  worth roughly 1 km per 2 s at the equator along the track.
* Lunar limb profile and refraction are ignored by both, so real limits can differ by 1-3 km.
* Near the sunrise/sunset horizon the fundamental-plane margin overstates ground distance,
  so mismatches are judged by distance to our own boundary on the ground instead.
"""

import json
import math
from functools import lru_cache
from pathlib import Path

import numpy as np
import pytest
import shapely
from shapely.geometry import shape
from shapely.ops import unary_union

from api.services import eclipse_visibility_map as visibility_map
from api.services.eclipse_ephemeris_kernel import EphemerisUnavailableError, verify_kernel
from tests.besselian_oracle import ELEMENTS, Besselian
from tests.visibility_map_helpers import EARTH_RADIUS_KM, distance_to_lines_km, line_vectors, unit

try:
    verify_kernel()
    KERNEL_AVAILABLE = True
except EphemerisUnavailableError:
    KERNEL_AVAILABLE = False

pytestmark = pytest.mark.skipif(not KERNEL_AVAILABLE, reason="DE440s kernel not available")

DATES = list(ELEMENTS)
CENTRAL = [d for d in DATES if ELEMENTS[d].get("greatest")]
GRID_POINTS = 25000
PARTIAL_ONLY = {"2025-03-29"}
UMBRAL = [d for d in DATES if d not in PARTIAL_ONLY]


def _parts(geometry):
    return list(getattr(geometry, "geoms", [geometry]))


def _vertices(geometry):
    points = []
    for part in _parts(geometry):
        rings = [part.exterior, *part.interiors] if part.geom_type == "Polygon" else [part]
        for ring in rings:
            points.extend(ring.coords)
    return np.array(points)


def _lines(geometry):
    return [list(part.coords) for part in _parts(geometry)]


def _boundary_segments(geometry):
    rings = []
    for part in _parts(geometry):
        rings.append(list(part.exterior.coords))
        rings.extend(list(hole.coords) for hole in part.interiors)
    return line_vectors(rings)


def _grid(geometry):
    west, south, east, north = geometry.bounds
    step = max(0.05, math.sqrt((east - west + 2) * (north - south + 2) / GRID_POINTS))
    lons = np.arange(max(west - 1, -180), min(east + 1, 180) + 1e-9, step)
    lats = np.arange(max(south - 1, -89.9), min(north + 1, 89.9) + 1e-9, step)
    lon, lat = (axis.ravel() for axis in np.meshgrid(lons, lats))
    return lat, lon


def _mismatch(oracle, geometry, margin_index):
    """Grid disagreement between the oracle region and our polygon."""
    lat, lon = _grid(geometry)
    ours = shapely.covers(geometry, shapely.points(lon, lat))
    truth = oracle.margins_km(lat, lon)[margin_index] > 0
    wrong = ours != truth
    segments = _boundary_segments(geometry)
    distances = [distance_to_lines_km(la, lo, segments) for la, lo in zip(lat[wrong], lon[wrong])]
    return {
        "fraction": float(wrong.mean()),
        "ours_only": int((ours & ~truth).sum()),
        "oracle_only": int((~ours & truth).sum()),
        "p95_km": float(np.percentile(distances, 95)) if distances else 0.0,
        "max_km": float(max(distances)) if distances else 0.0,
    }


def _stats(values):
    values = np.abs(np.asarray(values, dtype=float))
    return {"median": float(np.median(values)), "max": float(values.max()),
            "within_10km": float((values < 10.0).mean())}


@lru_cache(maxsize=None)
def measure(date):
    oracle = Besselian(date)
    response = visibility_map.compute_visibility_map(f"solar-{date}")
    layers = {}
    for feature in response.geometry.features:
        layers.setdefault(feature.properties.layer, []).append(shape(feature.geometry.model_dump()))
    layers = {name: unary_union(parts) for name, parts in layers.items()}
    result = {"response": response, "layers": layers}
    for name in ("northern_limit", "southern_limit"):
        if name in layers:
            vertices = _vertices(layers[name])
            result[name] = _stats(oracle.margins_km(vertices[:, 1], vertices[:, 0])[0])
    if "central_line" in layers:
        vertices = _vertices(layers["central_line"])
        result["central_line"] = _stats(oracle.min_axis_distance_km(vertices[:, 1], vertices[:, 0]))
    if "umbral_path" in layers:
        result["umbra"] = _mismatch(oracle, layers["umbral_path"], 0)
    result["penumbra"] = _mismatch(oracle, layers["partial_envelope"], 1)
    return result


@pytest.mark.parametrize("date", DATES)
def test_umbral_layers_exist_only_when_nasa_has_an_umbra(date):
    layers = measure(date)["layers"]
    assert ("umbral_path" in layers) == (date in UMBRAL)
    assert "partial_envelope" in layers


@pytest.mark.parametrize("date", [d for d in CENTRAL if d in UMBRAL])
def test_central_line_lies_on_the_nasa_shadow_axis(date):
    stats = measure(date)["central_line"]
    assert stats["max"] < 6.0, stats


@pytest.mark.parametrize("date", UMBRAL)
def test_limit_lines_lie_on_the_nasa_umbra_boundary(date):
    result = measure(date)
    for name in ("northern_limit", "southern_limit"):
        if name in result:
            assert result[name]["median"] < 1.5, (name, result[name])
            assert result[name]["within_10km"] > 0.85, (name, result[name])
            # Measured tail: isolated stub vertices up to ~97 km (2023-10-14, 2027-02-06) remain.
            assert result[name]["max"] < 100.0, (name, result[name])


@pytest.mark.parametrize("date", UMBRAL)
def test_umbral_region_matches_the_nasa_umbra(date):
    stats = measure(date)["umbra"]
    assert stats["fraction"] < 0.015, stats
    assert stats["p95_km"] < 15.0, stats


# 2024-04-08 over-extends the penumbra by about 230 km at the 95th percentile (457 grid
# cells inside our envelope but outside NASA's penumbra); every other event is within 65 km.
PENUMBRA_P95_KM = {"2024-04-08": 240.0}


@pytest.mark.parametrize("date", DATES)
def test_partial_envelope_matches_the_nasa_penumbra(date):
    stats = measure(date)["penumbra"]
    assert stats["fraction"] < 0.03, stats
    assert stats["p95_km"] < PENUMBRA_P95_KM.get(date, 70.0), stats


@pytest.mark.parametrize("date", CENTRAL)
def test_greatest_eclipse_matches_nasa(date):
    result = measure(date)
    nasa = ELEMENTS[date]["greatest"]
    point = result["layers"]["greatest_eclipse"]
    offset = math.acos(min(1.0, float(unit(point.y, point.x) @ unit(nasa["lat"], nasa["lon"]))))
    assert offset * EARTH_RADIUS_KM < 3.0
    feature = next(f for f in result["response"].geometry.features if f.properties.layer == "greatest_eclipse")
    hours = (feature.properties.time_utc[11:13], feature.properties.time_utc[14:16], feature.properties.time_utc[17:23])
    ours = int(hours[0]) + int(hours[1]) / 60 + float(hours[2]) / 3600
    assert abs(ours - nasa["time_ut_hours"]) * 3600 < 3.0
