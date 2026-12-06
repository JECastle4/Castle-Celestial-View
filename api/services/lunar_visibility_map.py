"""Lunar eclipse visibility geometry: where the Moon is above the horizon.

Event ids are ``lunar-YYYY-MM-DD`` (UTC date of the full moon). The eclipse itself is
global, so the map answers a different question from the solar one: from which
places on Earth is the Moon above the horizon during each phase of the eclipse.

Contacts and the greatest-eclipse instant come from the Herald & Sinnott shadow model
(``lunar_shadow``). The horizon is the geometric one: the Moon's centre at altitude 0
relative to the WGS84 geodetic normal, with no refraction and no limb profile. The
Moon is the light-time-corrected DE440s position the shadow model uses.

For a surface point ``p = AX * s`` (``s`` on the unit sphere) and a geocentric Moon
vector ``m``, the tangent-plane normal is ``p / AX**2``, so the Moon is above the
horizon where ``(m / AX) . s > 1``. That is a spherical cap on the unit sphere centred
on ``m / AX`` with angular radius ``arccos(1 / |m / AX|)`` (a little under 90 degrees),
which maps to the ellipsoid through ``p = AX * s``.
"""
import re
from dataclasses import dataclass, field
from functools import reduce

import erfa
import numpy as np
import shapely
from astropy import units as u
from astropy.time import Time
from shapely.geometry import MultiLineString, Point

from api.models_visibility_map import (
    EclipseVisibilityMapResponse, HorizonModelInfo, LayerAvailability, MapWarning, ViewHints,
    VisibilityEvent, VisibilitySummary,
)
from api.services import eclipse_surface_geometry as sg
from api.services.eclipse_contact_times import calculate_lunar_contact_instants
from api.services.eclipse_detection import (
    LUNAR_MODEL_REVISION, classify_lunar_eclipse_type, find_greatest_eclipse_time,
)
from api.services.eclipse_ephemeris_kernel import moon_light_time, verify_kernel
from api.services.eclipse_time_model import delta_t, support_status
from api.services.eclipse_visibility_map import (
    EventIdError, EventNotFoundError, _extents, _feature, _iso_z, _lon_lat, _time_model,
    _touches_pole,
)
from api.services.lunar_shadow import SHADOW_MODEL_ID

GEOMETRY_REVISION = "lunar-visibility-map-v1"
EVENT_ID_PATTERN = re.compile(r"^lunar-(\d{4})-(\d{2})-(\d{2})$")
FEATURE_LAYERS = ("lunar_any_visible", "lunar_all_visible", "lunar_umbral_visible",
                  "lunar_totality_visible")
LAYERS = FEATURE_LAYERS + ("moonrise_moonset_at_contacts", "sublunar_track", "greatest_eclipse")
CONTACT_NAMES = ("p1", "u1", "u2", "u3", "u4", "p4")
SAMPLE_STEP_S = 60.0
CAP_VERTICES = 180
COORD_DECIMALS = 4
SIMPLIFY_DEG = 0.02
TRACK_SIMPLIFY_DEG = 0.002
HORIZON = "moon_centre_geometric"

# Layer -> (first contact, last contact) bounding its time window.
WINDOWS = {
    "lunar_any_visible": ("p1", "p4"),
    "lunar_all_visible": ("p1", "p4"),
    "lunar_umbral_visible": ("u1", "u4"),
    "lunar_totality_visible": ("u2", "u3"),
}


@dataclass
class LunarVisibilityGeometry:  # pylint: disable=too-many-instance-attributes
    """Geometry and metadata for one lunar eclipse, before response assembly."""

    event_id: str
    status: str
    syzygy: Time | None = None
    greatest: Time | None = None
    eclipse_type: str = "NONE"
    umbral_magnitude: float | None = None
    penumbral_magnitude: float | None = None
    gamma: float | None = None
    contacts: dict = field(default_factory=dict)
    delta_t: object = None
    kernel: object = None
    layers: dict = field(default_factory=dict)
    reasons: dict = field(default_factory=dict)
    contact_horizons: list = field(default_factory=list)
    track_markers: list = field(default_factory=list)
    sublunar_greatest: tuple | None = None
    unsupported_date: str | None = None

    @property
    def shadow_model(self):
        """Identifier of the shadow model that produced the contacts."""
        return SHADOW_MODEL_ID

    @property
    def revision(self):
        """Classification revision shared with the event calendar."""
        return LUNAR_MODEL_REVISION


def parse_event_id(event_id):
    """Return the UTC date string of a ``lunar-YYYY-MM-DD`` id."""
    match = EVENT_ID_PATTERN.match(event_id or "")
    if not match:
        raise EventIdError(event_id)
    try:
        Time(f"{match[1]}-{match[2]}-{match[3]}", scale="utc")
    except ValueError as exc:
        raise EventIdError(event_id) from exc
    return f"{match[1]}-{match[2]}-{match[3]}"


def find_full_moon(date_str):
    """Full moon instant (UTC Time) on ``date_str`` or raise EventNotFoundError."""
    # Imported lazily: the calendar module imports the classifier at load time.
    from api.services.astronomical_events import find_new_full_moons  # pylint: disable=import-outside-toplevel
    start = Time(date_str, scale="utc")
    events = find_new_full_moons(start, start + 1 * u.day)
    full = [e["time"] for e in events if e["phase"] == "full"]
    if not full:
        raise EventNotFoundError(date_str)
    return full[0]


def _calendar_type(full_moon):
    """Global type via the calendar's pre-filter so both agree on 'not an eclipse'."""
    from api.services.astronomical_events import build_astronomical_event  # pylint: disable=import-outside-toplevel
    info = build_astronomical_event({"time": full_moon, "phase": "full"},
                                    include_contact_times=False, locale="en")
    return info["global_eclipse_type"]


def _times(start, seconds):
    """One-dimensional Time array at offsets (s) from ``start``."""
    return start + np.atleast_1d(np.asarray(seconds, dtype=float)) * u.s


def _window_times(first, last, step_s=SAMPLE_STEP_S):
    """Times from ``first`` to ``last`` inclusive, spaced by at most ``step_s``."""
    duration = float((last - first).to_value(u.s))
    count = int(np.ceil(duration / step_s)) + 1
    return _times(first, np.linspace(0.0, duration, max(count, 2)))


def moon_fixed(times, delta_t_seconds):
    """Earth-fixed geocentric Moon vectors (km) for a one-dimensional Time array.

    The light-time-corrected GCRS Moon is rotated to the CIRS frame and then to the
    Earth-fixed frame by ERA; UT1 is TT - Delta T, as in the solar map.
    """
    rotation = erfa.c2i06a(times.tt.jd1, times.tt.jd2)
    cirs = np.einsum("nij,jn->ni", rotation,
                     moon_light_time(times).cartesian.xyz.to_value(u.km))
    era = erfa.era00(times.tt.jd1, times.tt.jd2 - delta_t_seconds / 86400.0)
    return sg.to_fixed(np.asarray(era, dtype=float), cirs)


def sublunar_points(fixed):
    """Geodetic longitude/latitude (deg) of the point with the Moon at its zenith."""
    return sg.geodetic(fixed)


def horizon_caps(fixed, vertices=CAP_VERTICES):
    """Horizon circles for Earth-fixed Moon vectors.

    Returns ``lon``/``lat`` arrays of shape (n, vertices) tracing each circle on the
    ellipsoid, and ``pole`` (n,), +90/-90 where the visible cap contains that pole and
    0 otherwise.
    """
    g = fixed / sg.AX
    ratio = np.linalg.norm(g, axis=1)
    centre = g / ratio[:, None]
    cos_radius = 1.0 / ratio
    sin_radius = np.sqrt(1.0 - cos_radius ** 2)
    seed = np.where(np.abs(centre[:, 2:3]) > 0.9, np.array([1.0, 0, 0]), np.array([0, 0, 1.0]))
    t1 = np.cross(centre, seed)
    t1 /= np.linalg.norm(t1, axis=1)[:, None]
    t2 = np.cross(centre, t1)
    theta = np.linspace(0.0, 2.0 * np.pi, vertices, endpoint=False)
    unit = (cos_radius[:, None, None] * centre[:, None, :]
            + sin_radius[:, None, None] * (np.cos(theta)[None, :, None] * t1[:, None, :]
                                            + np.sin(theta)[None, :, None] * t2[:, None, :]))
    lon, lat = sg.geodetic((unit * sg.AX).reshape(-1, 3))
    pole = np.where(centre[:, 2] > cos_radius, 90.0, np.where(centre[:, 2] < -cos_radius, -90.0, 0.0))
    return {"lon": lon.reshape(len(fixed), vertices),
            "lat": lat.reshape(len(fixed), vertices), "pole": pole}


def _cap_geometry(caps, index):
    pole = caps["pole"][index] or None
    return shapely.unary_union(sg.ring_polygons(caps["lon"][index], caps["lat"][index], pole))


def _round(geometry):
    return shapely.set_precision(geometry, 10 ** -COORD_DECIMALS)


def _cap_union(caps):
    pieces = []
    for index in range(len(caps["pole"])):
        pieces.extend(sg.ring_polygons(caps["lon"][index], caps["lat"][index],
                                       caps["pole"][index] or None))
    return sg.union_polygons(pieces, SIMPLIFY_DEG, 10 ** -COORD_DECIMALS)


def _cap_intersection(caps):
    geometries = [_cap_geometry(caps, i) for i in range(len(caps["pole"]))]
    common = reduce(shapely.intersection, geometries)
    return sg.union_polygons(sg.polygonal_parts(common), SIMPLIFY_DEG, 10 ** -COORD_DECIMALS)


def _horizon_line(caps, index):
    lon, lat = caps["lon"][index], caps["lat"][index]
    pieces = sg.line_pieces(np.append(lon, lon[0]), np.append(lat, lat[0]))
    if not pieces:
        return None
    return _round(MultiLineString(pieces))


def _track_line(lon, lat):
    pieces = sg.line_pieces(lon, lat)
    if not pieces:
        return None
    return _round(shapely.simplify(MultiLineString(pieces), TRACK_SIMPLIFY_DEG))


def _availability(eclipse_type, contacts):
    """Layer name -> reason it is unavailable, for layers that cannot exist."""
    reasons = {}
    if eclipse_type == "PENUMBRAL" or contacts["u1"] is None:
        reasons["lunar_umbral_visible"] = "no_umbral_phase"
        reasons["lunar_totality_visible"] = "no_umbral_phase"
    elif eclipse_type != "TOTAL" or contacts["u2"] is None:
        reasons["lunar_totality_visible"] = "no_totality"
    return reasons


def _build(geometry, full_moon):  # pylint: disable=too-many-locals
    greatest = find_greatest_eclipse_time(full_moon, is_lunar=True)
    if support_status(greatest) != "supported":
        geometry.status = "unsupported"
        geometry.unsupported_date = greatest.utc.iso[:10]
        return geometry
    info = classify_lunar_eclipse_type(greatest)
    if info["eclipse_type"] == "NONE":
        geometry.status = "not_eclipse"
        return geometry

    dt = delta_t(greatest)
    contacts = calculate_lunar_contact_instants(greatest)
    geometry.status = "ready"
    geometry.greatest = greatest
    geometry.eclipse_type = info["eclipse_type"]
    geometry.umbral_magnitude = info["umbral_magnitude"]
    geometry.penumbral_magnitude = info["penumbral_magnitude"]
    geometry.gamma = info.get("gamma")
    geometry.contacts = contacts
    geometry.delta_t = dt
    geometry.kernel = verify_kernel()
    geometry.reasons = _availability(geometry.eclipse_type, contacts)

    for layer, (first, last) in WINDOWS.items():
        if layer in geometry.reasons:
            continue
        caps = horizon_caps(moon_fixed(_window_times(contacts[first], contacts[last]),
                                       dt.seconds))
        geometry.layers[layer] = (_cap_intersection(caps) if layer == "lunar_all_visible"
                                  else _cap_union(caps))
        if geometry.layers[layer] is None:
            geometry.reasons[layer] = "never_visible" if layer != "lunar_all_visible" \
                else "no_common_visibility"
            del geometry.layers[layer]

    _add_contact_layers(geometry, contacts, dt.seconds)
    return geometry


def _add_contact_layers(geometry, contacts, dt_seconds):
    present = [(name, contacts[name]) for name in CONTACT_NAMES if contacts[name] is not None]
    instants = Time([t.tt for _, t in present] + [geometry.greatest.tt])
    fixed = moon_fixed(instants, dt_seconds)
    caps = horizon_caps(fixed[:-1])
    lon, lat = sublunar_points(fixed)
    for index, (name, time_obj) in enumerate(present):
        line = _horizon_line(caps, index)
        if line is not None:
            geometry.contact_horizons.append(
                {"contact": name, "time": time_obj, "geometry": line})
        geometry.track_markers.append(
            {"contact": name, "time": time_obj,
             "lon": round(float(lon[index]), COORD_DECIMALS),
             "lat": round(float(lat[index]), COORD_DECIMALS)})
    geometry.sublunar_greatest = (round(float(lon[-1]), COORD_DECIMALS),
                                  round(float(lat[-1]), COORD_DECIMALS))
    first, last = contacts["p1"], contacts["p4"]
    track_lon, track_lat = sublunar_points(
        moon_fixed(_window_times(first, last), dt_seconds))
    track = _track_line(track_lon, track_lat)
    if track is not None:
        geometry.layers["sublunar_track"] = track


def compute_lunar_geometry(event_id):
    """Build the lunar visibility geometry for an event id.

    Raises EventIdError, EventNotFoundError, EphemerisUnavailableError.
    """
    date_str = parse_event_id(event_id)
    geometry = LunarVisibilityGeometry(event_id=event_id, status="unsupported")
    if support_status(Time(date_str, scale="utc")) != "supported":
        geometry.unsupported_date = date_str
        return geometry
    full_moon = find_full_moon(date_str)
    geometry.syzygy = full_moon
    if _calendar_type(full_moon) == "NONE":
        geometry.status = "not_eclipse"
        return geometry
    return _build(geometry, full_moon)


def _lunar_event(geometry, **extra):
    return VisibilityEvent(
        event_id=geometry.event_id, kind="lunar",
        syzygy_utc=_iso_z(geometry.syzygy) if geometry.syzygy is not None else None, **extra)


def _lunar_response(source, status, **extra):
    return EclipseVisibilityMapResponse(
        map_status=status, revision=LUNAR_MODEL_REVISION, geometry_revision=GEOMETRY_REVISION,
        event=extra.pop("event", None) or _lunar_event(source), **extra)


def _lunar_features(geometry, greatest_utc):
    features = [_feature(geometry.layers[layer], layer)
                for layer in FEATURE_LAYERS if layer in geometry.layers]
    features.extend(
        _feature(h["geometry"], "moonrise_moonset_at_contacts",
                 contact=h["contact"], time_utc=_iso_z(h["time"]))
        for h in geometry.contact_horizons)
    if "sublunar_track" in geometry.layers:
        features.append(_feature(geometry.layers["sublunar_track"], "sublunar_track"))
    features.extend(
        _feature(Point(m["lon"], m["lat"]), "sublunar_track",
                 contact=m["contact"], time_utc=_iso_z(m["time"]))
        for m in geometry.track_markers)
    features.append(_feature(Point(*geometry.sublunar_greatest), "greatest_eclipse",
                             time_utc=greatest_utc))
    return features


def _lunar_availability(geometry, features):
    present = {f["properties"]["layer"] for f in features}
    return [LayerAvailability(layer=name, available=name in present,
                              reason=None if name in present else geometry.reasons.get(name))
            for name in LAYERS]


def _lunar_view_hints(geometry, greatest_lonlat):
    visible = geometry.layers.get("lunar_any_visible")
    north = _touches_pole(visible, 90.0)
    south = _touches_pole(visible, -90.0)
    return ViewHints(focus=greatest_lonlat, extents=_extents([visible]),
                     polar=None, contains_north_pole=north, contains_south_pole=south)


def _lunar_ready(geometry):
    greatest_utc = _iso_z(geometry.greatest)
    greatest_lonlat = _lon_lat(*geometry.sublunar_greatest)
    features = _lunar_features(geometry, greatest_utc)
    dt = geometry.delta_t
    warnings = []
    if dt.source != "observed":
        warnings.append(MapWarning(code=f"delta_t_{dt.source}",
                                   detail={"uncertainty_seconds": dt.uncertainty_seconds}))
    event = _lunar_event(
        geometry, global_eclipse_type=geometry.eclipse_type, maximum_phase=geometry.eclipse_type,
        greatest_eclipse_utc=greatest_utc, greatest_eclipse=greatest_lonlat,
        umbral_magnitude=geometry.umbral_magnitude,
        penumbral_magnitude=geometry.penumbral_magnitude, gamma=geometry.gamma,
        contacts={name: _iso_z(t) if t is not None else None
                  for name, t in geometry.contacts.items()})
    return _lunar_response(
        geometry, "ready", event=event, time_model=_time_model(dt, geometry.kernel),
        horizon_model=HorizonModelInfo(
            shadow_model=geometry.shadow_model, horizon=HORIZON, refraction="none",
            limb_profile="none"),
        layers=_lunar_availability(geometry, features),
        view_hints=_lunar_view_hints(geometry, greatest_lonlat),
        summary=VisibilitySummary(), warnings=warnings,
        geometry={"type": "FeatureCollection", "features": features})


def compute_lunar_visibility_map(event_id):
    """Build the lunar visibility-map response for a ``lunar-YYYY-MM-DD`` id.

    Raises EventIdError, EventNotFoundError, EphemerisUnavailableError.
    """
    geometry = compute_lunar_geometry(event_id)
    if geometry.status == "unsupported":
        status = support_status(Time(geometry.unsupported_date, scale="utc"))
        reason = "before_supported_range" if status == "unsupported_before" \
            else "after_supported_range"
        return _lunar_response(geometry, "unsupported", unsupported_reason=reason,
                               warnings=[MapWarning(code="outside_supported_range")])
    if geometry.status == "not_eclipse":
        return _lunar_response(geometry, "not_eclipse", event=_lunar_event(
            geometry, global_eclipse_type="NONE", maximum_phase="NONE"))
    return _lunar_ready(geometry)


__all__ = ["compute_lunar_geometry", "compute_lunar_visibility_map", "LunarVisibilityGeometry",
           "parse_event_id", "find_full_moon", "horizon_caps", "moon_fixed", "sublunar_points",
           "EventIdError", "EventNotFoundError", "LAYERS", "HORIZON", "GEOMETRY_REVISION"]
