"""Great-circle distance helpers for comparing map geometry with NASA path tables."""

import numpy as np

EARTH_RADIUS_KM = 6371.0


def unit(lat_deg, lon_deg):
    lat, lon = np.radians(lat_deg), np.radians(lon_deg)
    return np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], axis=-1)


def line_vectors(lines):
    """Unit-vector segments (start, end) for GeoJSON LineString coordinate lists."""
    starts, ends = [], []
    for coords in lines:
        array = np.asarray(coords, dtype=float)
        if len(array) < 2:
            continue
        vectors = unit(array[:, 1], array[:, 0])
        starts.append(vectors[:-1])
        ends.append(vectors[1:])
    return np.vstack(starts), np.vstack(ends)


def distance_to_lines_km(lat, lon, segments):
    """Distance from a point to the nearest point on any segment, in km."""
    starts, ends = segments
    point = unit(lat, lon)
    chord = ends - starts
    length2 = np.maximum(np.sum(chord * chord, axis=1), 1e-18)
    t = np.clip(np.sum((point - starts) * chord, axis=1) / length2, 0.0, 1.0)
    nearest = starts + t[:, None] * chord
    nearest /= np.linalg.norm(nearest, axis=1)[:, None]
    cosine = np.clip(nearest @ point, -1.0, 1.0)
    return float(np.degrees(np.arccos(cosine)).min() * np.pi / 180.0 * EARTH_RADIUS_KM)
