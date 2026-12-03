import type {
  Position,
  VisibilityFeature,
  VisibilityGeometry,
  VisibilityGeometryType,
} from '@/types/eclipseMap.types';

export interface LatitudeBand {
  min: number;
  max: number;
}

const inBand = (lat: number, band: LatitudeBand) => lat >= band.min && lat <= band.max;

// Linear interpolation in lon/lat space, which is where great-circle-free GeoJSON edges live.
function crossing(a: Position, b: Position, lat: number): Position {
  const t = (lat - a[1]) / (b[1] - a[1]);
  return [a[0] + t * (b[0] - a[0]), lat];
}

// Liang-Barsky on latitude: the sub-segment of a->b inside the band, or null.
function clipSegment(a: Position, b: Position, band: LatitudeBand): [Position, Position, boolean, boolean] | null {
  const dLat = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  if (dLat === 0) {
    if (!inBand(a[1], band)) return null;
  } else {
    const tMin = (band.min - a[1]) / dLat;
    const tMax = (band.max - a[1]) / dLat;
    t0 = Math.max(t0, Math.min(tMin, tMax));
    t1 = Math.min(t1, Math.max(tMin, tMax));
    if (t0 > t1) return null;
  }
  const at = (t: number): Position => [a[0] + t * (b[0] - a[0]), a[1] + t * dLat];
  return [t0 === 0 ? a : at(t0), t1 === 1 ? b : at(t1), t0 > 0, t1 < 1];
}

function clipLine(coords: Position[], band: LatitudeBand): Position[][] {
  const runs: Position[][] = [];
  let current: Position[] = [];
  const flush = () => {
    if (current.length >= 2) runs.push(current);
    current = [];
  };
  for (let i = 1; i < coords.length; i++) {
    const piece = clipSegment(coords[i - 1], coords[i], band);
    if (!piece) {
      flush();
      continue;
    }
    const [start, end, startCut, endCut] = piece;
    if (startCut) flush();
    if (!current.length) current.push(start);
    current.push(end);
    if (endCut) flush();
  }
  flush();
  return runs;
}

// Sutherland-Hodgman against one latitude half-plane.
function clipRingHalfPlane(ring: Position[], edge: number, keepAbove: boolean): Position[] {
  const inside = (p: Position) => (keepAbove ? p[1] >= edge : p[1] <= edge);
  const out: Position[] = [];
  const open = ring.slice(0, -1);
  open.forEach((point, index) => {
    const prev = open[(index + open.length - 1) % open.length];
    const pointIn = inside(point);
    const prevIn = inside(prev);
    if (pointIn) {
      if (!prevIn) out.push(crossing(prev, point, edge));
      out.push(point);
    } else if (prevIn) {
      out.push(crossing(prev, point, edge));
    }
  });
  return out;
}

type Ring = Position[];

// Open paths of a clipped hole that leave the cut line and come back to it. Each one is
// the notch the hole carves into the exterior along that line.
function holeNotches(hole: Ring, edge: number): Ring[] {
  const open = hole.slice(0, -1);
  const n = open.length;
  const onLine = (i: number) => open[i % n][1] === edge;
  const lineEdge = (i: number) => onLine(i) && onLine(i + 1);
  const first = open.findIndex((_, i) => lineEdge(i));
  if (first < 0) return [];
  const notches: Ring[] = [];
  let i = (first + 1) % n;
  for (let seen = 0; seen < n; ) {
    if (lineEdge(i)) {
      i = (i + 1) % n;
      seen++;
      continue;
    }
    const path: Ring = [open[i]];
    while (!lineEdge(i)) {
      i = (i + 1) % n;
      seen++;
      path.push(open[i]);
    }
    notches.push(path);
  }
  return notches;
}

// Splices notches into the exterior edge lying on the cut line that spans them.
function insertNotches(exterior: Ring, notches: Ring[], edge: number): Ring | null {
  const open = exterior.slice(0, -1);
  const inserts = new Map<number, Ring[]>();
  for (const notch of notches) {
    const [a, b] = [notch[0][0], notch[notch.length - 1][0]];
    const at = open.findIndex((q, i) => {
      const next = open[(i + 1) % open.length];
      if (q[1] !== edge || next[1] !== edge) return false;
      const [lo, hi] = [Math.min(q[0], next[0]), Math.max(q[0], next[0])];
      return a >= lo && a <= hi && b >= lo && b <= hi;
    });
    if (at < 0) return null;
    const ordered = Math.abs(a - open[at][0]) <= Math.abs(b - open[at][0]) ? notch : [...notch].reverse();
    inserts.set(at, [...(inserts.get(at) ?? []), ordered]);
  }
  const out: Ring = [];
  open.forEach((point, i) => {
    out.push(point);
    const list = (inserts.get(i) ?? []).sort(
      (m, k) => Math.abs(m[0][0] - point[0]) - Math.abs(k[0][0] - point[0])
    );
    list.forEach((notch) => out.push(...notch));
  });
  return [...out, out[0]];
}

// Clips a polygon (exterior + holes) to one latitude half-plane, keeping topology:
// a hole crossing the cut becomes a notch in the exterior instead of a stray outline.
function clipPolygonHalfPlane(rings: Ring[], edge: number, keepAbove: boolean): Ring[] | null {
  const inside = (p: Position) => (keepAbove ? p[1] >= edge : p[1] <= edge);
  const [exterior, ...holes] = rings;
  const clippedExterior = clipRingHalfPlane(exterior, edge, keepAbove);
  if (clippedExterior.length < 3) return null;
  let outer: Ring = [...clippedExterior, clippedExterior[0]];
  const keptHoles: Ring[] = [];
  for (const hole of holes) {
    if (hole.every(inside)) {
      keptHoles.push(hole);
      continue;
    }
    const clipped = clipRingHalfPlane(hole, edge, keepAbove);
    if (clipped.length < 3) continue;
    const closed: Ring = [...clipped, clipped[0]];
    const merged = insertNotches(outer, holeNotches(closed, edge), edge);
    if (merged) outer = merged;
    else keptHoles.push(closed);
  }
  return [outer, ...keptHoles];
}

function clipPolygon(rings: Position[][], band: LatitudeBand): Position[][] | null {
  const lower = clipPolygonHalfPlane(rings, band.min, true);
  return lower && clipPolygonHalfPlane(lower, band.max, false);
}
/**
 * Restricts geometry to a latitude band by clipping (not clamping), so no
 * vertex is invented at the wrong place. Needed because Web Mercator and the
 * polar stereographic projections cannot represent the opposite pole.
 */
export function clipGeometryToBand(
  geometry: VisibilityGeometryType,
  band: LatitudeBand
): VisibilityGeometryType | null {
  switch (geometry.type) {
    case 'Point':
      return inBand(geometry.coordinates[1], band) ? geometry : null;
    case 'MultiPoint': {
      const coordinates = geometry.coordinates.filter((p) => inBand(p[1], band));
      return coordinates.length ? { type: 'MultiPoint', coordinates } : null;
    }
    case 'LineString': {
      const runs = clipLine(geometry.coordinates, band);
      if (!runs.length) return null;
      return runs.length === 1
        ? { type: 'LineString', coordinates: runs[0] }
        : { type: 'MultiLineString', coordinates: runs };
    }
    case 'MultiLineString': {
      const runs = geometry.coordinates.flatMap((line) => clipLine(line, band));
      return runs.length ? { type: 'MultiLineString', coordinates: runs } : null;
    }
    case 'Polygon': {
      const rings = clipPolygon(geometry.coordinates, band);
      return rings ? { type: 'Polygon', coordinates: rings } : null;
    }
    case 'MultiPolygon': {
      const polygons = geometry.coordinates
        .map((polygon) => clipPolygon(polygon, band))
        .filter((polygon): polygon is Position[][] => polygon !== null);
      return polygons.length ? { type: 'MultiPolygon', coordinates: polygons } : null;
    }
    default:
      return null;
  }
}

const MAX_STEP_DEGREES = 1;

// Edges are straight in lon/lat. Projected, a long edge (such as one created by
// clipping along a parallel) would become a chord instead of a curve, so split it.
function densifyLine(coords: Position[]): Position[] {
  const out: Position[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const steps = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / MAX_STEP_DEGREES);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
    out.push(b);
  }
  return out;
}

function densifyGeometry(geometry: VisibilityGeometryType): VisibilityGeometryType {
  switch (geometry.type) {
    case 'LineString':
      return { type: 'LineString', coordinates: densifyLine(geometry.coordinates) };
    case 'MultiLineString':
      return { type: 'MultiLineString', coordinates: geometry.coordinates.map(densifyLine) };
    case 'Polygon':
      return { type: 'Polygon', coordinates: geometry.coordinates.map(densifyLine) };
    case 'MultiPolygon':
      return { type: 'MultiPolygon', coordinates: geometry.coordinates.map((p) => p.map(densifyLine)) };
    default:
      return geometry;
  }
}

export function clipFeaturesToBand(geometry: VisibilityGeometry, band: LatitudeBand): VisibilityFeature[] {
  return geometry.features.flatMap((feature) => {
    if (!feature.geometry) return [];
    const clipped = clipGeometryToBand(feature.geometry, band);
    return clipped ? [{ ...feature, geometry: densifyGeometry(clipped) }] : [];
  });
}
