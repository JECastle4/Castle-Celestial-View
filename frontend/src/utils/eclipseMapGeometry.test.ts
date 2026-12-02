import { describe, it, expect } from 'vitest';
import { clipFeaturesToBand } from './eclipseMapGeometry';
import { defaultViewFor } from './eclipseMapViews';
import type { VisibilityGeometry } from '@/types/eclipseMap.types';

function collection(features: VisibilityGeometry['features']): VisibilityGeometry {
  return { type: 'FeatureCollection', features };
}

describe('clipFeaturesToBand', () => {
  it('clips a line rather than clamping it', () => {
    const out = clipFeaturesToBand(
      collection([
        { type: 'Feature', properties: { layer: 'central_line' }, geometry: { type: 'LineString', coordinates: [[0, 80], [0, 90]] } },
      ]),
      { min: -85, max: 85 }
    );
    expect(out).toHaveLength(1);
    const coords = (out[0].geometry as { coordinates: number[][] }).coordinates;
    expect(coords[0]).toEqual([0, 80]);
    expect(coords[coords.length - 1][1]).toBeCloseTo(85);
  });

  it('drops features entirely outside the band', () => {
    const out = clipFeaturesToBand(
      collection([
        { type: 'Feature', properties: { layer: 'central_line' }, geometry: { type: 'LineString', coordinates: [[0, -50], [10, -40]] } },
      ]),
      { min: 15, max: 90 }
    );
    expect(out).toHaveLength(0);
  });

  it('clips polygons to the band and keeps them closed', () => {
    const out = clipFeaturesToBand(
      collection([
        {
          type: 'Feature',
          properties: { layer: 'partial_envelope' },
          geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 40], [0, 40], [0, 0]]] },
        },
      ]),
      { min: 15, max: 90 }
    );
    const ring = (out[0].geometry as { coordinates: number[][][] }).coordinates[0];
    expect(Math.min(...ring.map((p) => p[1]))).toBeCloseTo(15);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('densifies long clip edges so projected polygons follow the parallel', () => {
    const out = clipFeaturesToBand(
      collection([
        {
          type: 'Feature',
          properties: { layer: 'partial_envelope' },
          geometry: { type: 'Polygon', coordinates: [[[-100, 0], [100, 0], [100, 40], [-100, 40], [-100, 0]]] },
        },
      ]),
      { min: 15, max: 90 }
    );
    const ring = (out[0].geometry as { coordinates: number[][][] }).coordinates[0];
    const maxLonStep = Math.max(...ring.slice(1).map((p, i) => Math.abs(p[0] - ring[i][0])));
    expect(maxLonStep).toBeLessThanOrEqual(1.0001);
  });
});

describe('defaultViewFor', () => {
  const hints = (polar: 'north' | 'south' | null) => ({
    focus: null, extents: [], polar, contains_north_pole: false, contains_south_pole: false,
  });
  it('uses view_hints.polar', () => {
    expect(defaultViewFor(hints('north'))).toBe('arctic');
    expect(defaultViewFor(hints('south'))).toBe('antarctic');
    expect(defaultViewFor(hints(null))).toBe('standard');
    expect(defaultViewFor(null)).toBe('standard');
  });
});
