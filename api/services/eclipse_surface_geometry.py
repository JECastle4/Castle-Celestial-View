"""Shadow footprints on the WGS84 surface, built on the canonical cone model.

The Sun/Moon vectors and shadow cones come from ``eclipse_geometry.Geometry``
(DE440s, NASA radii). This module only adds Earth rotation (UT1 from the Delta T
model), the surface intersection of the cones and longitude/latitude polygon
assembly. Everything is evaluated in the "shadow-axis view": points on the Earth
are seen along the shadow axis, so the horizon is the Earth's limb as seen from
the axis (within about 0.15 degrees of the Sun's geometric horizon; no refraction).
"""

from dataclasses import dataclass

import erfa
import numpy as np
import shapely
from shapely.affinity import translate
from shapely.geometry import LineString, Polygon, box
from shapely.geometry.polygon import orient

from api.services.eclipse_geometry import EARTH_AXES_KM, RADIUS_MODELS, Geometry

AX = EARTH_AXES_KM
AX2 = AX ** 2
WORLD = box(-180.0, -90.0, 180.0, 90.0)
BISECTION_STEPS = 34


@dataclass
class Frame:  # pylint: disable=too-many-instance-attributes
    """Per-instant shadow axis frame for a one-dimensional array of times."""

    era: np.ndarray
    axis: np.ndarray
    moon: np.ndarray
    e1: np.ndarray
    e2: np.ndarray
    x0: np.ndarray
    y0: np.ndarray
    l_umbra: np.ndarray
    l_penumbra: np.ndarray
    tan_umbra: np.ndarray
    tan_penumbra: np.ndarray

    def __len__(self):
        return len(self.era)

    def select(self, index):
        """Return a sub-frame for an index array."""
        return Frame(**{name: getattr(self, name)[index] for name in self.__dataclass_fields__})


def build_frame(times, delta_t_seconds):
    """Evaluate shadow cones and Earth rotation for TT times and a Delta T (s)."""
    geometries = Geometry.at_many(times, RADIUS_MODELS["nasa"])
    axis = np.array([g.axis for g in geometries])
    moon = np.array([g.moon for g in geometries])
    u_sin = np.array([g.umbral_sine for g in geometries])
    p_sin = np.array([g.penumbral_sine for g in geometries])
    radii = geometries[0].radii
    pole = np.array([0.0, 0.0, 1.0])
    e2 = pole - np.outer(axis @ pole, np.ones(3)) * axis
    e2 /= np.linalg.norm(e2, axis=1)[:, None]
    e1 = np.cross(e2, axis)
    depth = -np.einsum("ij,ij->i", moon, axis)  # axis coordinate of the fundamental plane
    u_cos, p_cos = np.sqrt(1 - u_sin ** 2), np.sqrt(1 - p_sin ** 2)
    era = erfa.era00(times.tt.jd1, times.tt.jd2 - delta_t_seconds / 86400.0)
    return Frame(
        era=np.asarray(era, dtype=float), axis=axis, moon=moon, e1=e1, e2=e2,
        x0=np.einsum("ij,ij->i", moon, e1), y0=np.einsum("ij,ij->i", moon, e2),
        l_umbra=(radii.central_moon_km - depth * u_sin) / u_cos,
        l_penumbra=(radii.penumbral_moon_km + depth * p_sin) / p_cos,
        tan_umbra=u_sin / u_cos, tan_penumbra=p_sin / p_cos,
    )


def _near_depth(n, p):
    """Axis coordinate of the near ellipsoid intersection and the visibility discriminant."""
    a = np.sum((n / AX) ** 2, axis=-1)
    b = np.sum(p * n / AX2, axis=-1)
    c0 = np.sum((p / AX) ** 2, axis=-1)
    disc = b * b - a * (c0 - 1.0)
    return (-b - np.sqrt(np.maximum(disc, 0.0))) / a, disc, a, a * c0 - b * b


def _plane_point(frame, u, v, on_limb=None):
    """Surface point for plane coordinates; points beyond the limb are pulled onto it.

    ``on_limb`` (broadcastable boolean) also moves points inside the limb out onto the
    analytic limb, used for vertices created by clipping against the limb polygon.
    """
    n, e1, e2 = (frame.axis[:, None, :], frame.e1[:, None, :], frame.e2[:, None, :])
    p = u[..., None] * e1 + v[..., None] * e2
    zeta, disc, a, f = _near_depth(n, p)
    outside = disc < 0
    snap = outside if on_limb is None else outside | (np.asarray(on_limb) & (f > 0))
    scale = np.where(snap, np.sqrt(a / np.where(snap, np.maximum(f, 1e-300), 1.0)), 1.0)
    p = p * scale[..., None]
    zeta, _, _, _ = _near_depth(n, p)
    return p + zeta[..., None] * n, ~outside


def _cone_radius(frame, kind, zeta):
    if kind == "umbra":
        return np.abs(frame.l_umbra[:, None] - frame.tan_umbra[:, None] * zeta)
    return np.abs(frame.l_penumbra[:, None] + frame.tan_penumbra[:, None] * zeta)


def cone_boundary(frame, kind, phi):
    """Solve the cone/ellipsoid boundary along plane azimuths ``phi`` (T, K).

    Returns plane coordinates (u, v) of the unclipped boundary; samples beyond the
    limb use the limb depth and are removed later by clipping against the limb.
    """
    count = len(frame)
    cos, sin = np.cos(phi), np.sin(phi)
    reference = np.abs(frame.l_umbra if kind == "umbra" else frame.l_penumbra)
    lo = np.zeros_like(phi)
    hi = np.broadcast_to(reference[:, None] + 90.0, phi.shape).copy()
    for _ in range(BISECTION_STEPS):
        mid = (lo + hi) / 2
        point, _ = _plane_point(frame, frame.x0[:, None] + mid * cos, frame.y0[:, None] + mid * sin)
        zeta = np.einsum("tkj,tj->tk", point, frame.axis)
        above = mid > _cone_radius(frame, kind, zeta)
        hi = np.where(above, mid, hi)
        lo = np.where(above, lo, mid)
    rho = (lo + hi) / 2
    del count
    return frame.x0[:, None] + rho * cos, frame.y0[:, None] + rho * sin


def limb_polygons(frame, points=120):
    """Earth's silhouette as seen along each shadow axis, in plane coordinates."""
    g = frame.axis / AX
    seed = np.where(np.abs(g[:, :1]) < 0.9 * np.linalg.norm(g, axis=1)[:, None],
                    np.array([1.0, 0, 0]), np.array([0, 1.0, 0]))
    t1 = np.cross(g, seed)
    t1 /= np.linalg.norm(t1, axis=1)[:, None]
    t2 = np.cross(g, t1)
    t2 /= np.linalg.norm(t2, axis=1)[:, None]
    theta = np.linspace(0, 2 * np.pi, points, endpoint=False)
    ring = (np.cos(theta)[None, :, None] * t1[:, None, :]
            + np.sin(theta)[None, :, None] * t2[:, None, :]) * AX
    u = np.einsum("tkj,tj->tk", ring, frame.e1)
    v = np.einsum("tkj,tj->tk", ring, frame.e2)
    coords = np.stack([u, v], axis=-1)
    coords = np.concatenate([coords, coords[:, :1]], axis=1)
    return shapely.polygons(coords)


def footprints(frame, kind, vertices, limbs=None):
    """Clipped footprint polygons (plane coordinates) of one cone for each instant.

    Returns an object array; entries are None where the cone misses the visible Earth.
    """
    if limbs is None:
        limbs = limb_polygons(frame)
    angles = np.linspace(0, 2 * np.pi, vertices, endpoint=False)
    phi = np.broadcast_to(angles, (len(frame), vertices))
    u, v = cone_boundary(frame, kind, phi)
    coords = np.stack([u, v], axis=-1)
    coords = np.concatenate([coords, coords[:, :1]], axis=1)
    cone = shapely.make_valid(shapely.polygons(coords))
    clipped = shapely.intersection(cone, limbs)
    clipped = np.where(shapely.area(clipped) > 1e-6, clipped, None)
    return clipped



def central_points(frame):
    """Axis/surface intersection for each instant; NaN rows where the axis misses."""
    p = frame.x0[:, None] * frame.e1 + frame.y0[:, None] * frame.e2
    zeta, disc, _, _ = _near_depth(frame.axis, p)
    points = p + zeta[:, None] * frame.axis
    points[disc < 0] = np.nan
    return points


def to_fixed(frame_era, vectors):
    """Rotate CIRS vectors to the Earth-fixed frame using ERA (polar motion ignored)."""
    c, s = np.cos(frame_era), np.sin(frame_era)
    x, y, z = vectors[..., 0], vectors[..., 1], vectors[..., 2]
    return np.stack([c * x + s * y, -s * x + c * y, z], axis=-1)


def geodetic(vectors_fixed):
    """WGS84 longitude/latitude in degrees for Earth-fixed km vectors."""
    lon, lat, _ = erfa.gc2gd(1, np.asarray(vectors_fixed, dtype=float) * 1000.0)
    return np.degrees(lon), np.degrees(lat)


def footprint_rings(frame, polygons, limbs):
    """Exterior rings of clipped footprints on the Earth.

    Returns one dict per ring: instant index, Earth-fixed km vectors, lon/lat
    degrees and a boolean mask marking vertices that belong to the shadow cone
    (rather than to the limb produced by clipping).
    """
    pieces = []
    for index, polygon in enumerate(polygons):
        if polygon is None:
            continue
        for part in shapely.get_parts(polygon):
            if part.geom_type == "Polygon" and not part.is_empty:
                pieces.append((index, np.asarray(part.exterior.coords)[:-1]))
    if not pieces:
        return []
    index = np.concatenate([np.full(len(c), i) for i, c in pieces])
    coords = np.concatenate([c for _, c in pieces])
    sub = frame.select(index)
    boundary = shapely.boundary(limbs)[index]
    on_cone = shapely.distance(shapely.points(coords), boundary) > 0.3
    # The limb polygon is inscribed in the true silhouette; move its vertices onto it.
    point, _ = _plane_point(sub, coords[:, 0:1], coords[:, 1:2], on_limb=(~on_cone)[:, None])
    fixed = to_fixed(sub.era[:, None], point)[:, 0, :]
    lon, lat = geodetic(fixed)
    rings, start = [], 0
    for i, c in pieces:
        stop = start + len(c)
        rings.append({"index": i, "xyz": fixed[start:stop], "lon": lon[start:stop],
                      "lat": lat[start:stop], "cone": on_cone[start:stop]})
        start = stop
    return rings



def ring_polygons(lon, lat, pole=None):
    """Antimeridian- and pole-safe polygons for one surface ring.

    A ring that circles a pole is closed through that pole. By default the pole is
    guessed from the mean latitude, which suits small footprints; pass ``pole`` (+90 or
    -90) when the ring is a near-great circle whose mean latitude says nothing.
    """
    lon_u = np.degrees(np.unwrap(np.radians(np.append(lon, lon[0]))))
    lat_c = np.append(lat, lat[0])
    winding = int(np.round((lon_u[-1] - lon_u[0]) / 360.0))
    if winding:
        if pole is None:
            pole = 90.0 if lat.mean() >= 0 else -90.0
        lon_u, lat_c = _start_at_antimeridian(lon_u, lat_c, winding)
        coords = list(zip(lon_u, lat_c)) + [(lon_u[-1], pole), (lon_u[0], pole)]
    else:
        coords = list(zip(lon_u[:-1], lat_c[:-1]))
    polygon = Polygon(coords)
    if not polygon.is_valid:
        polygon = shapely.make_valid(polygon)
    return _wrap_to_world(polygon)


def _start_at_antimeridian(lon_u, lat_c, winding):
    """Rotate a closed pole-circling ring to start and end on the antimeridian.

    The pole closure then lies on the map edge. Anywhere else it becomes an interior
    seam that the antimeridian split cannot rejoin exactly, leaving a visible crack.
    """
    turns = np.floor((lon_u + 180.0) / 360.0)
    k = int(np.flatnonzero(turns[1:] != turns[:-1])[0])
    a, b = lon_u[k], lon_u[k + 1]
    cut = -180.0 + 360.0 * max(turns[k], turns[k + 1])
    lat_cut = lat_c[k] + (cut - a) / (b - a) * (lat_c[k + 1] - lat_c[k])
    shift = 360.0 * winding
    lon_r = np.concatenate(([cut], lon_u[k + 1:], lon_u[1:k + 1] + shift, [cut + shift]))
    lat_r = np.concatenate(([lat_cut], lat_c[k + 1:], lat_c[1:k + 1], [lat_cut]))
    return lon_r, lat_r


def _wrap_to_world(geometry):
    """Shift into the principal range and split across the antimeridian."""
    minx, _, maxx, _ = geometry.bounds
    geometry = translate(geometry, xoff=-360.0 * np.round((minx + maxx) / 720.0))
    minx, _, maxx, _ = geometry.bounds
    if minx >= -180.0 and maxx <= 180.0:
        return [geometry]
    pieces = []
    for shift in (-360.0, 0.0, 360.0):
        piece = translate(geometry, xoff=shift).intersection(WORLD)
        if not piece.is_empty:
            pieces.append(piece)
    return pieces


def polygonal_parts(geometry):
    """Only the polygonal parts of any shapely result."""
    return [part for part in shapely.get_parts(geometry)
            if part.geom_type == "Polygon" and not part.is_empty]


def union_polygons(pieces, tolerance_deg, grid=1e-4):
    """Union, simplify, snap and orient polygon pieces as a single geometry."""
    if not pieces:
        return None
    merged = shapely.unary_union(pieces)
    merged = shapely.simplify(merged, tolerance_deg)
    merged = _snap_to_antimeridian(merged, tolerance_deg)
    merged = shapely.set_precision(merged, grid)
    parts = [orient(part, 1.0) for part in polygonal_parts(merged)]
    parts = [part for part in parts if part.area > 0]
    if not parts:
        return None
    return parts[0] if len(parts) == 1 else shapely.MultiPolygon(parts)


def _snap_to_antimeridian(geometry, tolerance_deg):
    """Put vertices within the simplification tolerance of the map edge back on it.

    Simplifying can drop a ring's vertex on the antimeridian next to a pole closure,
    leaving a sliver edge from the pole that renders as a seam.
    """
    def snap(coords):
        x = coords[:, 0]
        near_edge = np.abs(np.abs(x) - 180.0) <= tolerance_deg
        coords[:, 0] = np.where(near_edge, np.copysign(180.0, x), x)
        return coords
    return shapely.transform(geometry, snap)


def line_pieces(lon, lat):
    """Antimeridian-split line parts for one continuous surface run."""
    if len(lon) < 2:
        return []
    lon_u = np.degrees(np.unwrap(np.radians(lon)))
    line = LineString(list(zip(lon_u, lat)))
    minx, _, maxx, _ = line.bounds
    line = translate(line, xoff=-360.0 * np.round((minx + maxx) / 720.0))
    pieces = []
    for shift in (-360.0, 0.0, 360.0):
        piece = translate(line, xoff=shift).intersection(WORLD)
        pieces.extend(part for part in shapely.get_parts(piece)
                      if part.geom_type == "LineString" and len(part.coords) > 1)
    return pieces
