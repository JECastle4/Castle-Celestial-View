// Eclipse visibility map contract (issue #245):
// GET /api/v1/astronomical-events/{event_id}/visibility-map?revision=
// Solar (#245) and lunar (#323) events share one contract; the event id is
// "solar-YYYY-MM-DD" or "lunar-YYYY-MM-DD".
// Mirrors the backend response (schema_version 1); fields may be added, not renamed.
import type { GlobalEclipseType } from './api.types';

export type Position = [number, number];
export type VisibilityGeometryType =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] };

export type MapStatus = 'ready' | 'not_eclipse' | 'unsupported';
export type UnsupportedReason = 'before_supported_range' | 'after_supported_range';

export const VISIBILITY_LAYER_IDS = [
  'partial_envelope',
  'umbral_path',
  'northern_limit',
  'southern_limit',
  'central_line',
  'greatest_eclipse',
  'lunar_any_visible',
  'lunar_all_visible',
  'lunar_umbral_visible',
  'lunar_totality_visible',
  'moonrise_moonset_at_contacts',
  'sublunar_track',
] as const;

export type VisibilityLayerId = (typeof VISIBILITY_LAYER_IDS)[number];
export type EclipseMapKind = 'solar' | 'lunar';
export type LunarContactName = 'p1' | 'u1' | 'u2' | 'u3' | 'u4' | 'p4';

export interface LonLat {
  lon: number;
  lat: number;
}

export interface EclipseMapEventSummary {
  event_id: string;
  kind: EclipseMapKind;
  syzygy_utc: string;
  global_eclipse_type: GlobalEclipseType | null;
  maximum_phase: 'TOTAL' | 'ANNULAR' | 'PARTIAL' | 'PENUMBRAL' | 'NONE' | null;
  central: boolean | null;
  greatest_eclipse_utc: string | null;
  // Lunar events: the sub-lunar point at greatest eclipse (Moon at the zenith).
  greatest_eclipse: LonLat | null;
  // Lunar events only.
  umbral_magnitude?: number | null;
  penumbral_magnitude?: number | null;
  gamma?: number | null;
  contacts?: Partial<Record<LunarContactName, string | null>> | null;
}

export interface EclipseMapHorizonModel {
  shadow_model: string;
  horizon: string;
  refraction: string;
  limb_profile: string;
}

export interface EclipseMapTimeModel {
  ephemeris: string;
  ephemeris_sha256?: string;
  delta_t_seconds: number;
  delta_t_source: 'observed' | 'predicted' | 'historical_model';
  delta_t_uncertainty_seconds: number;
  delta_t_model?: string;
  supported_start?: string;
  supported_end?: string;
}

export interface EclipseMapLayerInfo {
  layer: VisibilityLayerId;
  available: boolean;
  reason:
    | null
    | 'no_central_path'
    | 'no_umbra'
    | 'limit_not_reached'
    | 'no_umbral_phase'
    | 'no_totality'
    | 'never_visible'
    | 'no_common_visibility';
}

export interface EclipseMapViewHints {
  focus: LonLat | null;
  // More than one extent [west, south, east, north] when crossing the antimeridian.
  extents: [number, number, number, number][];
  polar: 'north' | 'south' | null;
  contains_north_pole: boolean;
  contains_south_pole: boolean;
}

export interface EclipseMapWarning {
  code: string;
  detail?: Record<string, unknown>;
}

export interface VisibilityFeature {
  type: 'Feature';
  geometry: VisibilityGeometryType | null;
  properties: { layer: VisibilityLayerId } & Record<string, unknown>;
}

// GeoJSON in EPSG:4326 (lon, lat); projection to the displayed view is client-side.
export interface VisibilityGeometry {
  type: 'FeatureCollection';
  features: VisibilityFeature[];
}

export interface EclipseVisibilityMapResponse {
  schema_version: number;
  map_status: MapStatus;
  unsupported_reason: UnsupportedReason | null;
  revision: string;
  geometry_revision?: string;
  event: EclipseMapEventSummary;
  time_model: EclipseMapTimeModel | null;
  // Lunar events only.
  horizon_model?: EclipseMapHorizonModel | null;
  layers: EclipseMapLayerInfo[];
  view_hints: EclipseMapViewHints | null;
  summary?: Record<string, unknown>;
  warnings: EclipseMapWarning[];
  // null unless map_status === 'ready'
  geometry: VisibilityGeometry | null;
}

export type MapViewId = 'world' | 'arctic' | 'antarctic';

export const SUPPORTED_RANGE = { start: '1900-01-01', end: '2100-12-31' } as const;
