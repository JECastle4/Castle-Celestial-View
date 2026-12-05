"""Solar eclipse visibility map: GeoJSON layers built on the canonical shadow cones.

Event ids are ``solar-YYYY-MM-DD`` (UTC date of the new moon). Geometry comes from
``eclipse_geometry`` (DE440s, NASA radii); the global classification and the
greatest-eclipse instant come from ``eclipse_classification``. This module adds
the surface projection (see ``eclipse_surface_geometry``) and assembles layers.
"""
import re

import numpy as np
import shapely
from astropy import units as u
from astropy.time import Time
from shapely.geometry import LineString, Point, mapping

from api.models_visibility_map import (
    EclipseVisibilityMapResponse, LayerAvailability, LonLat, MapWarning,
    TimeModelInfo, ViewHints, VisibilityEvent, VisibilitySummary,
)
from api.services import eclipse_surface_geometry as sg
from api.services.eclipse_classification import MODEL_REVISION, classify_solar_eclipse
from api.services.eclipse_detection import LUNAR_MODEL_REVISION
from api.services.eclipse_ephemeris_kernel import verify_kernel
from api.services.eclipse_time_model import (
    SUPPORTED_END_ISO, SUPPORTED_START_ISO, delta_t, support_status,
)

GEOMETRY_REVISION = "visibility-map-v1"
EVENT_ID_PATTERN = re.compile(r"^solar-(\d{4})-(\d{2})-(\d{2})$")
LAYERS = ("central_line", "northern_limit", "southern_limit",
          "umbral_path", "partial_envelope", "greatest_eclipse")
COARSE_STEP_S = 60
FINE_STEP_S = 10
HALF_WINDOW_S = 3.7 * 3600
UMBRA_VERTICES = 72
PENUMBRA_VERTICES = 64
COORD_DECIMALS = 4
EARTH_RADIUS_KM = 6371.0


class EventIdError(ValueError):
    """Malformed event id."""


class EventNotFoundError(LookupError):
    """No new moon on the requested UTC date."""


def parse_event_id(event_id):
    """Return the UTC date string of a ``solar-YYYY-MM-DD`` id."""
    match = EVENT_ID_PATTERN.match(event_id or "")
    if not match:
        raise EventIdError(event_id)
    try:
        Time(f"{match[1]}-{match[2]}-{match[3]}", scale="utc")
    except ValueError as exc:
        raise EventIdError(event_id) from exc
    return f"{match[1]}-{match[2]}-{match[3]}"


def event_kind(event_id):
    """``lunar`` for ``lunar-...`` ids, otherwise ``solar`` (malformed ids fail later)."""
    return "lunar" if (event_id or "").startswith("lunar-") else "solar"


def current_revision(kind="solar"):
    """Classification revision shared with the event calendar."""
    if kind == "lunar":
        return LUNAR_MODEL_REVISION
    return MODEL_REVISION


def find_new_moon(date_str):
    """New moon instant (UTC Time) on ``date_str`` or raise EventNotFoundError."""
    # Imported lazily: the calendar module imports the classifier at load time.
    from api.services.astronomical_events import find_new_full_moons  # pylint: disable=import-outside-toplevel
    start = Time(date_str, scale="utc")
    events = find_new_full_moons(start, start + 1 * u.day)
    new = [e["time"] for e in events if e["phase"] == "new"]
    if not new:
        raise EventNotFoundError(date_str)
    return new[0]


def _iso_z(time_obj):
    stamp = time_obj.utc.replicate()
    stamp.precision = 3
    return stamp.isot + "Z"


def _lon_lat(lon, lat):
    return LonLat(lon=round(float(lon), COORD_DECIMALS), lat=round(float(lat), COORD_DECIMALS))


def _grid(center, half_s, step_s):
    offsets = np.arange(-half_s, half_s + step_s, step_s)
    return center + offsets * u.s


def _active_window(frame_times, polygons):
    hit = np.flatnonzero([p is not None for p in polygons])
    if hit.size == 0:
        return None
    return frame_times[hit[0]], frame_times[hit[-1]]


def _round_geom(geometry):
    return shapely.set_precision(geometry, 10 ** -COORD_DECIMALS)


def _polygon_union(rings, tolerance):
    pieces = []
    for ring in rings:
        if len(ring["lon"]) >= 3:
            pieces.extend(sg.ring_polygons(ring["lon"], ring["lat"]))
    return sg.union_polygons(pieces, tolerance, 10 ** -COORD_DECIMALS)


def _largest_ring_per_index(rings):
    best = {}
    for ring in rings:
        if ring["index"] not in best or len(ring["lon"]) > len(best[ring["index"]]["lon"]):
            best[ring["index"]] = ring
    return best


def _extend_limit_run(current, ring, left_unit, sign, lasts_state, track):
    """Add the extreme vertex on one side to the current run, or end the run."""
    side_lasts, side = lasts_state
    score = sign * (ring["xyz"] - ring["xyz"].mean(axis=0)) @ left_unit
    pick = int(np.argmax(score))
    if not ring["cone"][pick]:
        if current[-1]:
            current.append([])
        return
    xyz = ring["xyz"][pick]
    last = side_lasts.get(side)
    # Near the sunrise/sunset ends the footprint is elongated and the
    # extreme vertex flips between samples; require forward progress.
    advancing = float((xyz - last) @ track) > 0 if last is not None else True
    if current[-1] and np.linalg.norm(track) > 0 and not advancing:
        return
    side_lasts[side] = xyz
    current[-1].append((ring["lon"][pick], ring["lat"][pick]))


def _run_pieces(parts):
    pieces = []
    for part in parts:
        if len(part) >= 2:
            arr = np.asarray(part)
            pieces.extend(sg.line_pieces(arr[:, 0], arr[:, 1]))
    return pieces


def _limit_lines(frame, rings):  # pylint: disable=unused-argument
    """Left/right-of-motion limit polylines from umbral footprint extremes."""
    best = _largest_ring_per_index(rings)
    indices = sorted(best)
    if len(indices) < 3:
        return {"left": [], "right": []}
    centroids = {}
    for i in indices:
        c = best[i]["xyz"].mean(axis=0)
        centroids[i] = c / np.linalg.norm(c)
    last_pos = len(indices) - 1
    runs = {"left": [[]], "right": [[]]}
    previous = None
    lasts = {}
    for pos, i in enumerate(indices):
        motion = centroids[indices[min(pos + 1, last_pos)]] - centroids[indices[max(pos - 1, 0)]]
        left = np.cross(centroids[i], motion)
        norm = np.linalg.norm(left)
        track = centroids[indices[min(pos + 5, last_pos)]] - centroids[indices[max(pos - 5, 0)]]
        contiguous = previous is not None and i - previous == 1
        previous = i
        for side, sign in (("left", 1.0), ("right", -1.0)):
            current = runs[side]
            if not contiguous and current[-1]:
                current.append([])
            if norm != 0:
                _extend_limit_run(current, best[i], left / norm, sign, (lasts, side), track)
    return {side: _run_pieces(parts) for side, parts in runs.items()}


def _lines_geometry(pieces, tolerance):
    simplified = [shapely.simplify(p, tolerance) for p in pieces]
    simplified = [_round_geom(p) for p in simplified if not p.is_empty]
    simplified = [p for p in simplified if p.geom_type == "LineString" and len(p.coords) > 1]
    if not simplified:
        return None
    if len(simplified) == 1:
        return simplified[0]
    return shapely.MultiLineString(simplified)


def _central_line(frame, central):
    points = sg.central_points(frame)
    valid = np.isfinite(points[:, 0])
    pieces = []
    start = None
    for i, ok in enumerate(np.append(valid, False)):
        if ok and start is None:
            start = i
        if not ok and start is not None:
            if i - start >= 2:
                lon, lat = sg.geodetic(sg.to_fixed(frame.era[start:i], points[start:i]))
                pieces.extend(sg.line_pieces(lon, lat))
            start = None
    del central
    return pieces


def _path_length_km(pieces):
    total = 0.0
    for piece in pieces:
        c = np.radians(np.asarray(piece.coords))
        dlon, dlat = np.diff(c[:, 0]), np.diff(c[:, 1])
        a = np.sin(dlat / 2) ** 2 + np.cos(c[:-1, 1]) * np.cos(c[1:, 1]) * np.sin(dlon / 2) ** 2
        total += float(np.sum(2 * EARTH_RADIUS_KM * np.arcsin(np.sqrt(a))))
    return round(total, 1)


def _axis_minimum_time(greatest):
    """Instant the shadow axis passes closest to the geocentre (NASA's greatest eclipse)."""
    offsets = np.arange(-120.0, 120.5, 1.0)
    frame = sg.build_frame(greatest + offsets * u.s, 0.0)
    gamma = np.hypot(frame.x0, frame.y0)
    k = int(np.argmin(gamma))
    if 0 < k < len(offsets) - 1:
        y0, y1, y2 = gamma[k - 1], gamma[k], gamma[k + 1]
        denominator = y0 - 2 * y1 + y2
        shift = 0.5 * (y0 - y2) / denominator if denominator > 0 else 0.0
    else:
        shift = 0.0
    return greatest + (offsets[k] + shift) * u.s


def _greatest_point(cls, dt_seconds):
    """Lon/lat/central/time of greatest eclipse: axis hit when central, else best witness."""
    greatest = cls.greatest_eclipse_time
    greatest = greatest.reshape(1)[0] if not greatest.isscalar else greatest
    axis_time = _axis_minimum_time(greatest)
    frame = sg.build_frame(axis_time.reshape(1), dt_seconds)
    axis_point = sg.central_points(frame)[0]
    if np.all(np.isfinite(axis_point)):
        lon, lat = sg.geodetic(sg.to_fixed(frame.era, axis_point[None, :]))
        return float(lon[0]), float(lat[0]), True, axis_time
    witness = next((w for w in cls.witnesses if w.phase == cls.maximum_phase), None)
    if witness is None and cls.witnesses:
        witness = cls.witnesses[0]
    if witness is None:
        return None
    w_time = Time(witness.time_utc, scale="utc").reshape(1)
    w_frame = sg.build_frame(w_time, dt_seconds)
    vector = np.asarray(witness.surface_point_cirs_km, dtype=float)[None, :]
    lon, lat = sg.geodetic(sg.to_fixed(w_frame.era, vector))
    return float(lon[0]), float(lat[0]), False, w_time[0]


def _union_box(boxes):
    return [min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes)]


def _geometry_boxes(geometries):
    return [part.bounds for geometry in geometries if geometry is not None
            for part in shapely.get_parts(geometry)]


def _extents(geometries):
    boxes = _geometry_boxes(geometries)
    if not boxes:
        return []
    overall = _union_box(boxes)
    if overall[2] - overall[0] < 300.0:
        return [overall]
    sides = ([b for b in boxes if (b[0] + b[2]) / 2 < 0],
             [b for b in boxes if (b[0] + b[2]) / 2 >= 0])
    return [_union_box(group) for group in sides if group]

def _touches_pole(geometry, latitude):
    if geometry is None:
        return False
    edge = LineString([(-180.0, latitude), (180.0, latitude)])
    return bool(geometry.intersects(edge))


def _feature(geometry, layer, **properties):
    return {"type": "Feature", "geometry": mapping(geometry),
            "properties": {"layer": layer, **properties}}


def _base_response(event_id, status, **extra):
    event = extra.pop("event", None) or VisibilityEvent(event_id=event_id)
    return EclipseVisibilityMapResponse(
        map_status=status, revision=current_revision(), geometry_revision=GEOMETRY_REVISION,
        event=event, **extra)


def _time_model(dt, kernel):
    return TimeModelInfo(
        ephemeris=kernel.ephemeris, ephemeris_sha256=kernel.sha256,
        delta_t_seconds=round(dt.seconds, 3), delta_t_source=dt.source,
        delta_t_uncertainty_seconds=dt.uncertainty_seconds, delta_t_model=dt.model,
        supported_start=SUPPORTED_START_ISO[:10], supported_end=SUPPORTED_END_ISO[:10])


def _unsupported(event_id, date_str):
    status = support_status(Time(date_str, scale="utc"))
    reason = "before_supported_range" if status == "unsupported_before" else "after_supported_range"
    return _base_response(event_id, "unsupported", unsupported_reason=reason,
                          warnings=[MapWarning(code="outside_supported_range")])


def _calendar_type(new_moon):
    """Global type via the calendar's pre-filter so both agree on 'not an eclipse'."""
    from api.services.astronomical_events import build_astronomical_event  # pylint: disable=import-outside-toplevel
    info = build_astronomical_event({"time": new_moon, "phase": "new"},
                                    include_contact_times=False, locale="en")
    return info["global_eclipse_type"]


def compute_visibility_map(event_id):
    """Build the visibility-map response for a solar or lunar event id.

    Raises EventIdError, EventNotFoundError, EphemerisUnavailableError.
    """
    if event_kind(event_id) == "lunar":
        # Imported lazily: the lunar module builds on this one.
        from api.services.lunar_visibility_map import compute_lunar_visibility_map  # pylint: disable=import-outside-toplevel
        return compute_lunar_visibility_map(event_id)
    date_str = parse_event_id(event_id)
    if support_status(Time(date_str, scale="utc")) != "supported":
        return _unsupported(event_id, date_str)
    new_moon = find_new_moon(date_str)
    syzygy = _iso_z(new_moon)
    if _calendar_type(new_moon) == "NONE":
        return _base_response(
            event_id, "not_eclipse",
            event=VisibilityEvent(event_id=event_id, syzygy_utc=syzygy,
                                  global_eclipse_type="NONE", maximum_phase="NONE"))
    cls = classify_solar_eclipse(new_moon)
    if cls.global_type == "NONE":
        return _base_response(
            event_id, "not_eclipse",
            event=VisibilityEvent(event_id=event_id, syzygy_utc=syzygy,
                                  global_eclipse_type="NONE", maximum_phase="NONE"))
    greatest = cls.greatest_eclipse_time
    if support_status(greatest) != "supported":
        return _unsupported(event_id, date_str)
    return _build_ready(event_id, syzygy, cls)


def _umbral_products(cls, dt_seconds, coarse, coarse_times, limbs):
    """Umbral region, limit lines and central-line pieces from the fine grid."""
    window = _active_window(coarse_times, sg.footprints(coarse, "umbra", 24, limbs))
    if window is None:
        return None, {"left": None, "right": None}, []
    start, end = window[0] - COARSE_STEP_S * 4 * u.s, window[1] + COARSE_STEP_S * 4 * u.s
    span = (end - start).to(u.s).value
    fine_times = start + np.arange(0, span + FINE_STEP_S, FINE_STEP_S) * u.s
    fine = sg.build_frame(fine_times, dt_seconds)
    fine_limbs = sg.limb_polygons(fine)
    polys = sg.footprints(fine, "umbra", UMBRA_VERTICES, fine_limbs)
    rings = sg.footprint_rings(fine, polys, fine_limbs)
    lines = _limit_lines(fine, rings)
    limits = {side: _lines_geometry(lines[side], 0.004) for side in lines}
    central = _central_line(fine, cls.central_path.central) if cls.central_path.central else []
    return _polygon_union(rings, 0.005), limits, central


def _assemble_features(partial, umbral, limits, central_geom, point, greatest_lonlat, time_utc):
    features = []
    if partial is not None:
        features.append(_feature(partial, "partial_envelope"))
    if umbral is not None:
        features.append(_feature(umbral, "umbral_path"))
    for side, layer in (("left", "northern_limit"), ("right", "southern_limit")):
        if limits[side] is not None:
            features.append(_feature(limits[side], layer, side=side))
    if central_geom is not None:
        features.append(_feature(central_geom, "central_line", central=True))
    if greatest_lonlat is not None:
        features.append(_feature(Point(greatest_lonlat.lon, greatest_lonlat.lat),
                                 "greatest_eclipse", time_utc=time_utc,
                                 central=bool(point[2])))
    return features


def _layer_availability(features, umbral):
    present = {f["properties"]["layer"] for f in features}
    limit_reason = "no_umbra" if umbral is None else "limit_not_reached"
    reasons = {"central_line": "no_central_path", "umbral_path": "no_umbra",
               "northern_limit": limit_reason, "southern_limit": limit_reason}
    return [LayerAvailability(layer=name, available=name in present,
                              reason=None if name in present else reasons.get(name))
            for name in LAYERS]


def _warnings(cls, dt, umbral, central_geom):
    warnings = []
    if cls.global_type == "HYBRID":
        warnings.append(MapWarning(code="hybrid_eclipse",
                                   detail={"sequence": cls.central_path.hybrid_sequence}))
    if umbral is not None and central_geom is None:
        warnings.append(MapWarning(code="non_central_umbra"))
    if dt.source != "observed":
        warnings.append(MapWarning(code=f"delta_t_{dt.source}",
                                   detail={"uncertainty_seconds": dt.uncertainty_seconds}))
    return warnings


def _view_hints(partial, umbral, greatest_lonlat):
    north = _touches_pole(partial, 90.0) or _touches_pole(umbral, 90.0)
    south = _touches_pole(partial, -90.0) or _touches_pole(umbral, -90.0)
    polar = "north" if north else "south" if south else None
    return ViewHints(
        focus=greatest_lonlat, extents=_extents([umbral if umbral is not None else partial]),
        polar=polar, contains_north_pole=north, contains_south_pole=south)


def _build_ready(event_id, syzygy, cls):  # pylint: disable=too-many-locals
    kernel = verify_kernel()
    greatest = cls.greatest_eclipse_time
    dt = delta_t(greatest)

    coarse_times = _grid(greatest, HALF_WINDOW_S, COARSE_STEP_S)
    coarse = sg.build_frame(coarse_times, dt.seconds)
    limbs = sg.limb_polygons(coarse)
    penumbra_idx = np.arange(0, len(coarse), 3)
    pen_frame = coarse.select(penumbra_idx)
    pen_polys = sg.footprints(pen_frame, "penumbra", PENUMBRA_VERTICES, limbs[penumbra_idx])
    pen_rings = sg.footprint_rings(pen_frame, pen_polys, limbs[penumbra_idx])
    partial = _polygon_union(pen_rings, 0.02)

    umbral, limits, central_pieces = _umbral_products(cls, dt.seconds, coarse, coarse_times, limbs)
    central_geom = _lines_geometry(central_pieces, 0.002)
    point = _greatest_point(cls, dt.seconds)
    greatest_lonlat = _lon_lat(point[0], point[1]) if point else None
    time_utc = _iso_z(point[3] if point else greatest)
    features = _assemble_features(partial, umbral, limits, central_geom, point,
                                  greatest_lonlat, time_utc)

    interval = cls.central_path.central_interval_utc
    summary = VisibilitySummary(
        central_path_length_km=(
            _path_length_km(central_pieces_shapely(central_geom)) if central_geom else None),
        central_interval_utc=list(interval) if interval else None,
        hybrid_sequence=cls.central_path.hybrid_sequence, size_ratio=cls.size_ratio)
    event = VisibilityEvent(
        event_id=event_id, syzygy_utc=syzygy, global_eclipse_type=cls.global_type,
        maximum_phase=cls.maximum_phase, central=bool(cls.central_path.central),
        greatest_eclipse_utc=time_utc, greatest_eclipse=greatest_lonlat)
    return EclipseVisibilityMapResponse(
        map_status="ready", revision=current_revision(), geometry_revision=GEOMETRY_REVISION,
        event=event, time_model=_time_model(dt, kernel),
        layers=_layer_availability(features, umbral),
        view_hints=_view_hints(partial, umbral, greatest_lonlat),
        summary=summary, warnings=_warnings(cls, dt, umbral, central_geom),
        geometry={"type": "FeatureCollection", "features": features})

def central_pieces_shapely(geometry):
    """Line parts of a central-line geometry."""
    return [p for p in shapely.get_parts(geometry) if p.geom_type == "LineString"]


__all__ = ["compute_visibility_map", "EventIdError", "EventNotFoundError", "current_revision",
           "event_kind", "parse_event_id", "GEOMETRY_REVISION"]
