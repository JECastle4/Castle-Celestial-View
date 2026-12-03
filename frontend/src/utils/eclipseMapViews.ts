import proj4 from 'proj4';
import { register } from 'ol/proj/proj4';
import { get as getProjection } from 'ol/proj';
import type { Projection } from 'ol/proj';
import type { Extent } from 'ol/extent';
import type { LatitudeBand } from './eclipseMapGeometry';
import type { MapViewId, EclipseMapViewHints } from '@/types/eclipseMap.types';

export const VIEW_IDS: readonly MapViewId[] = ['world', 'arctic', 'antarctic'] as const;

// NASA GIBS polar tile matrices cover +/-4194304 m (roughly 4000 km from the pole).
export const GIBS_EXTENT: Extent = [-4194304, -4194304, 4194304, 4194304];
export const WORLD_EXTENT: Extent = [-20037508, -9000000, 20037508, 9000000];
export const GIBS_LAYER = 'BlueMarble_ShadedRelief_Bathymetry';
export const GIBS_ATTRIBUTION =
  'Imagery provided by services from the Global Imagery Browse Services (GIBS), operated by the NASA/GSFC/Earth Science Data and Information System (<a href="https://earthdata.nasa.gov" target="_blank" rel="noopener noreferrer">ESDIS</a>) with funding provided by NASA/HQ.';

export interface MapViewDefinition {
  id: MapViewId;
  projection: string;
  basemap: 'osm' | 'gibs';
  gibsUrl?: string;
  band: LatitudeBand;
  // Projected extent that the view may show; polar views extend beyond the imagery.
  extent: Extent;
}

const WEB_MERCATOR_EXTENT: Extent = [-20037508.34, -20037508.34, 20037508.34, 20037508.34];
const POLAR_VIEW_EXTENT: Extent = [-8000000, -8000000, 8000000, 8000000];

export const VIEW_DEFINITIONS: Record<MapViewId, MapViewDefinition> = {
  world: {
    id: 'world',
    projection: 'EPSG:3857',
    basemap: 'osm',
    band: { min: -85, max: 85 },
    extent: WEB_MERCATOR_EXTENT,
  },
  arctic: {
    id: 'arctic',
    projection: 'EPSG:3413',
    basemap: 'gibs',
    gibsUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg3413/best/wms.cgi',
    band: { min: 15, max: 90 },
    extent: POLAR_VIEW_EXTENT,
  },
  antarctic: {
    id: 'antarctic',
    projection: 'EPSG:3031',
    basemap: 'gibs',
    gibsUrl: 'https://gibs.earthdata.nasa.gov/wms/epsg3031/best/wms.cgi',
    band: { min: -90, max: -15 },
    extent: POLAR_VIEW_EXTENT,
  },
};

let registered = false;

export function registerEclipseMapProjections(): void {
  if (registered) return;
  proj4.defs(
    'EPSG:3413',
    '+proj=stere +lat_0=90 +lat_ts=70 +lon_0=-45 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs'
  );
  proj4.defs(
    'EPSG:3031',
    '+proj=stere +lat_0=-90 +lat_ts=-71 +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs'
  );
  register(proj4);
  for (const def of Object.values(VIEW_DEFINITIONS)) {
    if (def.projection === 'EPSG:3857') continue;
    getProjection(def.projection)?.setExtent(def.extent);
  }
  registered = true;
}

export function getViewProjection(id: MapViewId): Projection {
  registerEclipseMapProjections();
  const projection = getProjection(VIEW_DEFINITIONS[id].projection);
  if (!projection) throw new Error(`Projection ${VIEW_DEFINITIONS[id].projection} is not registered`);
  return projection;
}

export function isMapViewId(value: unknown): value is MapViewId {
  return typeof value === 'string' && (VIEW_IDS as readonly string[]).includes(value);
}

const COMPACT_MAP_WIDTH_PX = 520;

/** Fit padding [top, right, bottom, left] in px; narrow maps keep room for the data, not the controls. */
export function fitPadding(size: readonly number[] | null | undefined): number[] {
  const compact = size != null && size[0] < COMPACT_MAP_WIDTH_PX;
  return compact ? [44, 12, 12, 44] : [48, 48, 48, 72];
}

/** Default view when the user has not chosen one: polar eclipses open in the polar view. */
export function defaultViewFor(hints: EclipseMapViewHints | null): MapViewId {
  if (hints?.polar === 'north') return 'arctic';
  if (hints?.polar === 'south') return 'antarctic';
  return 'world';
}