// Small, hand-crafted geometry used by the visibility-map mock and tests.
// These are NOT astronomically accurate paths: they only exercise rendering
// (standard, polar and antimeridian cases) until the backend endpoint is live.
import type {
  EclipseVisibilityMapResponse,
  LunarContactName,
  Position,
  VisibilityFeature,
  VisibilityLayerId,
} from '@/types/eclipseMap.types';

const feature = (layer: VisibilityLayerId, geometry: VisibilityFeature['geometry']): VisibilityFeature => ({
  type: 'Feature',
  geometry,
  properties: { layer },
});

// A sub-lunar contact marker, as the API emits it on the sublunar_track layer.
const contactMarker = (contact: LunarContactName, time: string, coordinates: Position): VisibilityFeature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties: { layer: 'sublunar_track', contact, time_utc: time },
});

const offset = (line: Position[], dLat: number): Position[] =>
  line.map(([lon, lat]) => [lon, Math.max(-89.9, Math.min(89.9, lat + dLat))]);

const ribbon = (line: Position[], halfWidth: number): Position[] => {
  const ring = [...offset(line, halfWidth), ...offset(line, -halfWidth).reverse()];
  return [...ring, ring[0]];
};

function buildPath(
  parts: Position[][],
  halfWidth: number,
  greatest: Position,
  partial: Position[][]
): VisibilityFeature[] {
  const lines = parts.length === 1
    ? ({ type: 'LineString', coordinates: parts[0] } as const)
    : ({ type: 'MultiLineString', coordinates: parts } as const);
  const limit = (dLat: number) => {
    const shifted = parts.map((p) => offset(p, dLat));
    return shifted.length === 1
      ? ({ type: 'LineString', coordinates: shifted[0] } as const)
      : ({ type: 'MultiLineString', coordinates: shifted } as const);
  };
  return [
    feature('partial_envelope', { type: 'MultiPolygon', coordinates: partial.map((r) => [r]) }),
    feature('umbral_path', { type: 'MultiPolygon', coordinates: parts.map((p) => [ribbon(p, halfWidth)]) }),
    feature('northern_limit', limit(halfWidth)),
    feature('southern_limit', limit(-halfWidth)),
    feature('central_line', lines),
    feature('greatest_eclipse', { type: 'Point', coordinates: greatest }),
  ];
}

const closed = (ring: Position[]): Position[] => [...ring, ring[0]];

const timeModel: EclipseVisibilityMapResponse['time_model'] = {
  ephemeris: 'de440s',
  delta_t_seconds: 69.2,
  delta_t_source: 'predicted',
  delta_t_uncertainty_seconds: 0.1,
};

const LAYERS: VisibilityLayerId[] = [
  'central_line', 'northern_limit', 'southern_limit', 'umbral_path', 'partial_envelope', 'greatest_eclipse',
];

function ready(
  date: string,
  type: 'TOTAL' | 'ANNULAR' | 'PARTIAL',
  time: string,
  features: VisibilityFeature[],
  polar: 'north' | 'south' | null = null
): EclipseVisibilityMapResponse {
  const mark = features.find((f) => f.properties.layer === 'greatest_eclipse');
  const coords = mark?.geometry?.type === 'Point' ? mark.geometry.coordinates : null;
  const present = new Set(features.map((f) => f.properties.layer));
  const central = type !== 'PARTIAL';
  return {
    schema_version: 1,
    map_status: 'ready',
    unsupported_reason: null,
    revision: 'fixture-1',
    event: {
      event_id: `solar-${date}`,
      kind: 'solar',
      syzygy_utc: `${date} 00:00:00.000`,
      global_eclipse_type: type,
      maximum_phase: type,
      central,
      greatest_eclipse_utc: time,
      greatest_eclipse: coords ? { lon: coords[0], lat: coords[1] } : null,
    },
    time_model: timeModel,
    layers: LAYERS.map((layer) => ({
      layer,
      available: present.has(layer),
      reason: present.has(layer) ? null : 'no_central_path',
    })),
    view_hints: { focus: coords ? { lon: coords[0], lat: coords[1] } : null, extents: [], polar, contains_north_pole: false, contains_south_pole: false },
    warnings: [],
    geometry: { type: 'FeatureCollection', features },
  };
}
const LUNAR_LAYERS: VisibilityLayerId[] = [
  'lunar_any_visible', 'lunar_all_visible', 'lunar_umbral_visible', 'lunar_totality_visible',
  'moonrise_moonset_at_contacts', 'sublunar_track', 'greatest_eclipse',
];

function lunarReady(
  date: string,
  type: 'TOTAL' | 'PARTIAL' | 'PENUMBRAL',
  time: string,
  contacts: Partial<Record<LunarContactName, string | null>>,
  features: VisibilityFeature[]
): EclipseVisibilityMapResponse {
  const mark = features.find((f) => f.properties.layer === 'greatest_eclipse');
  const coords = mark?.geometry?.type === 'Point' ? mark.geometry.coordinates : null;
  const present = new Set(features.map((f) => f.properties.layer));
  // Fixtures only omit the umbral and totality layers.
  const missingReason = type === 'PENUMBRAL' ? 'no_umbral_phase' as const : 'no_totality' as const;
  return {
    schema_version: 1,
    map_status: 'ready',
    unsupported_reason: null,
    revision: 'fixture-1',
    event: {
      event_id: `lunar-${date}`,
      kind: 'lunar',
      syzygy_utc: `${date} 00:00:00.000`,
      global_eclipse_type: type,
      maximum_phase: type,
      central: false,
      greatest_eclipse_utc: time,
      greatest_eclipse: coords ? { lon: coords[0], lat: coords[1] } : null,
      umbral_magnitude: { TOTAL: 1.178, PARTIAL: 0.93, PENUMBRAL: -0.28 }[type],
      penumbral_magnitude: { TOTAL: 2.26, PARTIAL: 1.96, PENUMBRAL: 0.83 }[type],
      contacts,
    },
    time_model: timeModel,
    layers: LUNAR_LAYERS.map((layer) => ({
      layer,
      available: present.has(layer),
      reason: present.has(layer) ? null : missingReason,
    })),
    horizon_model: {
      shadow_model: 'herald-sinnott-2014',
      horizon: 'moon_centre_geometric',
      refraction: 'none',
      limb_profile: 'none',
    },
    view_hints: { focus: coords ? { lon: coords[0], lat: coords[1] } : null, extents: [], polar: null, contains_north_pole: false, contains_south_pole: false },
    warnings: [],
    geometry: { type: 'FeatureCollection', features },
  };
}

export const ECLIPSE_MAP_FIXTURES: Record<string, EclipseVisibilityMapResponse> = {
  // Lunar fixtures: nested visibility polygons, horizon lines and a sub-lunar track.
  'lunar-2025-03-14': lunarReady('2025-03-14', 'TOTAL', '2025-03-14 06:58:47.000', {
    p1: '2025-03-14T03:57:28Z', u1: '2025-03-14T05:09:40Z', u2: '2025-03-14T06:26:06Z',
    u3: '2025-03-14T07:31:26Z', u4: '2025-03-14T08:47:52Z', p4: '2025-03-14T10:00:09Z',
  }, [
    feature('lunar_any_visible', { type: 'Polygon', coordinates: [closed([[-170, -60], [-60, -80], [30, -60], [30, 60], [-60, 80], [-170, 60]])] }),
    feature('lunar_all_visible', { type: 'Polygon', coordinates: [closed([[-120, -40], [-60, -50], [-20, -30], [-20, 30], [-60, 50], [-120, 40]])] }),
    feature('lunar_umbral_visible', { type: 'Polygon', coordinates: [closed([[-150, -55], [-60, -70], [10, -50], [10, 50], [-60, 70], [-150, 55]])] }),
    feature('lunar_totality_visible', { type: 'Polygon', coordinates: [closed([[-130, -45], [-60, -60], [-5, -40], [-5, 40], [-60, 60], [-130, 45]])] }),
    feature('moonrise_moonset_at_contacts', {
      type: 'MultiLineString',
      coordinates: [[[-170, -60], [-170, 0], [-170, 60]], [[30, -60], [30, 0], [30, 60]]],
    }),
    feature('sublunar_track', { type: 'LineString', coordinates: [[-100, 2], [-70, 3], [-40, 4]] }),
    contactMarker('p1', '2025-03-14T03:57:28Z', [-40, 4]),
    contactMarker('u1', '2025-03-14T05:09:40Z', [-52, 3.6]),
    contactMarker('u2', '2025-03-14T06:26:06Z', [-63, 3.2]),
    contactMarker('u3', '2025-03-14T07:31:26Z', [-76, 2.8]),
    contactMarker('u4', '2025-03-14T08:47:52Z', [-88, 2.4]),
    contactMarker('p4', '2025-03-14T10:00:09Z', [-100, 2]),
    feature('greatest_eclipse', { type: 'Point', coordinates: [-69.2, 3.1] }),
  ]),
  // Partial: the totality layer is unavailable.
  'lunar-2026-08-28': lunarReady('2026-08-28', 'PARTIAL', '2026-08-28 04:12:57.000', {
    p1: '2026-08-28T01:23:28Z', u1: '2026-08-28T02:33:30Z', u2: null,
    u3: null, u4: '2026-08-28T05:52:12Z', p4: '2026-08-28T07:02:12Z',
  }, [
    feature('lunar_any_visible', { type: 'Polygon', coordinates: [closed([[-150, -60], [-60, -80], [20, -60], [20, 60], [-60, 80], [-150, 60]])] }),
    feature('lunar_all_visible', { type: 'Polygon', coordinates: [closed([[-100, -40], [-60, -50], [-30, -30], [-30, 30], [-60, 50], [-100, 40]])] }),
    feature('lunar_umbral_visible', { type: 'Polygon', coordinates: [closed([[-130, -55], [-60, -70], [0, -50], [0, 50], [-60, 70], [-130, 55]])] }),
    feature('moonrise_moonset_at_contacts', {
      type: 'MultiLineString',
      coordinates: [[[-150, -60], [-150, 0], [-150, 60]], [[20, -60], [20, 0], [20, 60]]],
    }),
    feature('sublunar_track', { type: 'LineString', coordinates: [[-105, -10.6], [-63, -9.8], [-20, -9]] }),
    contactMarker('p1', '2026-08-28T01:23:28Z', [-20, -9]),
    contactMarker('u1', '2026-08-28T02:33:30Z', [-37, -9.3]),
    contactMarker('u4', '2026-08-28T05:52:12Z', [-88, -10.3]),
    contactMarker('p4', '2026-08-28T07:02:12Z', [-105, -10.6]),
    feature('greatest_eclipse', { type: 'Point', coordinates: [-63.1, -9.8] }),
  ]),
  // Penumbral: the umbral and totality layers are unavailable.
  'lunar-2027-02-20': lunarReady('2027-02-20', 'PENUMBRAL', '2027-02-20 23:13:00.000', {
    p1: '2027-02-20T21:13:00Z', u1: null, u2: null, u3: null, u4: null, p4: '2027-02-21T01:13:00Z',
  }, [
    feature('lunar_any_visible', { type: 'Polygon', coordinates: [closed([[-20, -60], [60, -80], [150, -60], [150, 60], [60, 80], [-20, 60]])] }),
    feature('lunar_all_visible', { type: 'Polygon', coordinates: [closed([[20, -40], [60, -50], [100, -30], [100, 30], [60, 50], [20, 40]])] }),
    feature('moonrise_moonset_at_contacts', {
      type: 'MultiLineString',
      coordinates: [[[-20, -60], [-20, 0], [-20, 60]], [[150, -60], [150, 0], [150, 60]]],
    }),
    feature('sublunar_track', { type: 'LineString', coordinates: [[40, 6], [64, 6.4], [90, 7]] }),
    contactMarker('p1', '2027-02-20T21:13:00Z', [90, 7]),
    contactMarker('p4', '2027-02-21T01:13:00Z', [40, 6]),
    feature('greatest_eclipse', { type: 'Point', coordinates: [63.8, 6.4] }),
  ]),
  'solar-2024-04-08': ready('2024-04-08', 'TOTAL', '2024-04-08 18:17:16.000', buildPath(
    [[[-106.4, 23.2], [-103.4, 25.5], [-97, 32.8], [-92.3, 34.7], [-86.2, 39.8], [-81.7, 41.5], [-73.6, 45.5], [-66.6, 45.9], [-55, 47.5]]],
    0.9,
    [-101.2, 25.3],
    [closed([[-125, 15], [-60, 15], [-40, 30], [-45, 60], [-100, 62], [-125, 40]])]
  )),
  'solar-2023-10-14': ready('2023-10-14', 'ANNULAR', '2023-10-14 17:59:32.000', buildPath(
    [[[-124.2, 43.0], [-110, 38.5], [-100, 31.5], [-97.4, 27.8], [-90, 19], [-80, 8.5], [-72, 2], [-62, -6], [-50, -12]]],
    1.1,
    [-83.0, 11.4],
    [closed([[-135, 55], [-60, 50], [-30, -15], [-60, -25], [-110, 0], [-135, 30]])]
  )),
  // Polar path with an antimeridian split, to exercise Arctic seams.
  'solar-2026-08-12': ready('2026-08-12', 'TOTAL', '2026-08-12 17:46:06.000', buildPath(
    [
      [[80, 73], [110, 83], [180, 86.5]],
      [[-180, 86.5], [-110, 87], [-40, 78], [-22, 64.5], [-8, 50], [-2, 42]],
    ],
    1.5,
    [-25, 65.3],
    [closed([[-180, 35], [-90, 35], [0, 35], [90, 35], [180, 35], [180, 89.9], [-180, 89.9]])]
  ), 'north'),
  'solar-2021-12-04': ready('2021-12-04', 'TOTAL', '2021-12-04 07:34:38.000', buildPath(
    [[[-60, -60], [-20, -70], [20, -78], [60, -80], [100, -75], [150, -68]]],
    2,
    [-60, -76.7],
    [closed([[-180, -35], [-90, -35], [0, -35], [90, -35], [180, -35], [180, -89.9], [-180, -89.9]])]
  ), 'south'),
  // Partial-only: penumbral region only, no central layers.
  'solar-2025-03-29': ready('2025-03-29', 'PARTIAL', '2025-03-29 10:47:26.000', [
    feature('partial_envelope', { type: 'Polygon', coordinates: [closed([[-80, 40], [-20, 35], [30, 55], [40, 75], [-60, 78]])] }),
    feature('greatest_eclipse', { type: 'Point', coordinates: [-68, 61] }),
  ]),
  'solar-2150-01-01': {
    ...ready('2150-01-01', 'PARTIAL', '', []),
    map_status: 'unsupported',
    unsupported_reason: 'after_supported_range',
    time_model: null,
    view_hints: null,
    layers: [],
    geometry: null,
  },
};
export function getFixtureMapResponse(eventId: string): EclipseVisibilityMapResponse | null {
  return ECLIPSE_MAP_FIXTURES[eventId] ?? null;
}
