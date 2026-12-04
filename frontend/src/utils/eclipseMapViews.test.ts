import { describe, it, expect } from 'vitest';
import {
  VIEW_IDS,
  VIEW_DEFINITIONS,
  getViewProjection,
  isMapViewId,
  registerEclipseMapProjections,
} from './eclipseMapViews';

describe('eclipseMapViews', () => {
  it('recognises only known view ids', () => {
    for (const id of VIEW_IDS) expect(isMapViewId(id)).toBe(true);
    expect(isMapViewId('standard')).toBe(false);
    expect(isMapViewId(undefined)).toBe(false);
  });

  it('registers polar projections idempotently and resolves each view projection', () => {
    registerEclipseMapProjections();
    registerEclipseMapProjections();
    for (const id of VIEW_IDS) {
      expect(getViewProjection(id).getCode()).toBe(VIEW_DEFINITIONS[id].projection);
    }
    expect(getViewProjection('arctic').getExtent()).toEqual(VIEW_DEFINITIONS.arctic.extent);
  });

  it('uses GIBS for polar views and OSM for the world view', () => {
    expect(VIEW_DEFINITIONS.world.basemap).toBe('osm');
    expect(VIEW_DEFINITIONS.arctic.gibsUrl).toContain('epsg3413');
    expect(VIEW_DEFINITIONS.antarctic.gibsUrl).toContain('epsg3031');
  });
});
