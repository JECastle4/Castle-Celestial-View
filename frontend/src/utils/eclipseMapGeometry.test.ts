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

describe('clipFeaturesToBand geometry kinds', () => {
  const band = { min: 15, max: 90 };
  const feature = (geometry: any) => collection([{ type: 'Feature', properties: { layer: 'umbral_path' }, geometry }]);

  it('keeps or drops points by latitude and ignores features without geometry', () => {
    expect(clipFeaturesToBand(feature({ type: 'Point', coordinates: [0, 50] }), band)).toHaveLength(1);
    expect(clipFeaturesToBand(feature({ type: 'Point', coordinates: [0, 5] }), band)).toHaveLength(0);
    expect(clipFeaturesToBand(feature(null), band)).toHaveLength(0);
    expect(clipFeaturesToBand(feature({ type: 'GeometryCollection', geometries: [] }), band)).toHaveLength(0);
  });

  it('filters MultiPoint members', () => {
    const out = clipFeaturesToBand(feature({ type: 'MultiPoint', coordinates: [[0, 50], [0, 5]] }), band);
    expect((out[0].geometry as any).coordinates).toEqual([[0, 50]]);
    expect(clipFeaturesToBand(feature({ type: 'MultiPoint', coordinates: [[0, 5]] }), band)).toHaveLength(0);
  });

  it('splits a line that leaves and re-enters the band into a MultiLineString', () => {
    const out = clipFeaturesToBand(feature({ type: 'LineString', coordinates: [[0, 20], [0, 5], [0, 5.5], [0, 30]] }), band);
    expect(out[0].geometry!.type).toBe('MultiLineString');
    const flat = clipFeaturesToBand(feature({ type: 'LineString', coordinates: [[0, 20], [5, 20]] }), band);
    expect(flat[0].geometry!.type).toBe('LineString');
  });

  it('clips MultiLineString and MultiPolygon, dropping parts outside the band', () => {
    const lines = clipFeaturesToBand(
      feature({ type: 'MultiLineString', coordinates: [[[0, 20], [0, 30]], [[0, -20], [0, -30]]] }), band);
    expect((lines[0].geometry as any).coordinates).toHaveLength(1);
    expect(clipFeaturesToBand(feature({ type: 'MultiLineString', coordinates: [[[0, -20], [0, -30]]] }), band)).toHaveLength(0);

    const square = (lat: number) => [[[0, lat], [4, lat], [4, lat + 4], [0, lat + 4], [0, lat]]];
    const polys = clipFeaturesToBand(feature({ type: 'MultiPolygon', coordinates: [square(20), square(-40)] }), band);
    expect((polys[0].geometry as any).coordinates).toHaveLength(1);
    expect(clipFeaturesToBand(feature({ type: 'MultiPolygon', coordinates: [square(-40)] }), band)).toHaveLength(0);
  });

  it('keeps holes inside the band and drops holes outside it', () => {
    const outer = [[0, 20], [20, 20], [20, 60], [0, 60], [0, 20]];
    const inner = [[5, 30], [10, 30], [10, 35], [5, 35], [5, 30]];
    const outside = [[5, -30], [10, -30], [10, -25], [5, -25], [5, -30]];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [outer, inner, outside] }), band);
    expect((out[0].geometry as any).coordinates).toHaveLength(2);
    expect(clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [[[0, -20], [5, -20], [5, -10], [0, -20]]] }), band)).toHaveLength(0);
  });

  const area = (ring: number[][]) =>
    Math.abs(ring.slice(1).reduce((sum, p, i) => sum + ring[i][0] * p[1] - p[0] * ring[i][1], 0)) / 2;

  it('turns a hole crossing the clip boundary into a notch in the exterior', () => {
    const outer = [[0, 0], [20, 0], [20, 40], [0, 40], [0, 0]];
    const hole = [[5, 5], [10, 5], [10, 25], [5, 25], [5, 5]];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [outer, hole] }), { min: 15, max: 90 });
    const rings = (out[0].geometry as any).coordinates as number[][][];
    expect(rings).toHaveLength(1);
    expect(area(rings[0])).toBeCloseTo(20 * 25 - 5 * 10);
    const keys = rings[0].map((p) => p.join(','));
    ['5,15', '5,25', '10,25', '10,15'].forEach((k) => expect(keys).toContain(k));
  });

  it('handles a hole crossing the upper boundary and several notches', () => {
    const outer = [[0, 0], [30, 0], [30, 40], [0, 40], [0, 0]];
    const holes = [
      [[5, 30], [10, 30], [10, 50], [5, 50], [5, 30]],
      [[15, 10], [20, 10], [20, 45], [15, 45], [15, 10]],
    ];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [outer, ...holes] }), { min: 0, max: 35 });
    const rings = (out[0].geometry as any).coordinates as number[][][];
    expect(rings).toHaveLength(1);
    expect(area(rings[0])).toBeCloseTo(30 * 35 - 5 * 5 - 5 * 25);
  });

  it('splits a concave polygon that leaves and re-enters the band into separate polygons', () => {
    const arch = [[0, 0], [10, 0], [10, 30], [20, 30], [20, 0], [30, 0], [30, 40], [0, 40], [0, 0]];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [arch] }), { min: -10, max: 25 });
    const geometry = out[0].geometry as any;
    expect(geometry.type).toBe('MultiPolygon');
    expect(geometry.coordinates).toHaveLength(2);
    geometry.coordinates.forEach((polygon: number[][][]) => {
      expect(polygon).toHaveLength(1);
      expect(area(polygon[0])).toBeCloseTo(10 * 25);
      expect(polygon[0][0]).toEqual(polygon[0][polygon[0].length - 1]);
    });
  });

  it('splits a clockwise concave polygon cutting the upper boundary', () => {
    const cup = [[0, 40], [10, 40], [10, 10], [20, 10], [20, 40], [30, 40], [30, 0], [0, 0], [0, 40]];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [cup] }), { min: 20, max: 90 });
    const geometry = out[0].geometry as any;
    expect(geometry.type).toBe('MultiPolygon');
    expect(geometry.coordinates).toHaveLength(2);
    geometry.coordinates.forEach((polygon: number[][][]) => expect(area(polygon[0])).toBeCloseTo(10 * 20));
  });

  it('keeps a hole with the piece that contains it after a split', () => {
    const arch = [[0, 0], [10, 0], [10, 30], [20, 30], [20, 0], [30, 0], [30, 40], [0, 40], [0, 0]];
    const hole = [[22, 5], [25, 5], [25, 8], [22, 8], [22, 5]];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [arch, hole] }), { min: -10, max: 25 });
    const polygons = (out[0].geometry as any).coordinates as number[][][][];
    expect(polygons.map((p) => p.length).sort()).toEqual([1, 2]);
  });

  it('gives each notch to its own piece when exterior and hole both split', () => {
    const arch = (x0: number, x1: number, y0: number, top: number, inner: number) => [
      [x0, y0], [x0 + inner, y0], [x0 + inner, top], [x1 - inner, top], [x1 - inner, y0], [x1, y0], [x1, top + 10], [x0, top + 10], [x0, y0],
    ];
    const exterior = arch(0, 30, 0, 30, 10);
    const hole = [[2, 2], [8, 2], [8, 20], [2, 20], [2, 2]];
    const hole2 = [[22, 2], [28, 2], [28, 20], [22, 20], [22, 2]];
    const out = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [exterior, hole, hole2] }), { min: 10, max: 25 });
    const polygons = (out[0].geometry as any).coordinates as number[][][][];
    expect(polygons).toHaveLength(2);
    polygons.forEach((polygon) => {
      expect(polygon).toHaveLength(1);
      expect(area(polygon[0])).toBeCloseTo(10 * 15 - 6 * 10);
    });
  });
  it('adds outline features that skip artificial antimeridian cut edges', () => {
    const out = clipFeaturesToBand(
      feature({ type: 'Polygon', coordinates: [[[170, 0], [180, 0], [180, 10], [170, 10], [170, 0]]] }),
      { min: -85, max: 85 }
    );
    expect(out).toHaveLength(2);
    const outline = out.find((f) => f.properties.outline) as any;
    expect(outline.geometry.type).toBe('MultiLineString');
    outline.geometry.coordinates.forEach((run: number[][]) =>
      run.slice(1).forEach((p, i) => expect(p[0] === 180 && run[i][0] === 180).toBe(false))
    );
    const interior = clipFeaturesToBand(feature({ type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] }), { min: -85, max: 85 });
    expect((interior[1].geometry as any).coordinates).toHaveLength(1);
  });
  it('handles horizontal segments inside and outside the band', () => {
    expect(clipFeaturesToBand(feature({ type: 'LineString', coordinates: [[0, 5], [10, 5]] }), band)).toHaveLength(0);
  });
});

describe('defaultViewFor', () => {
  const hints = (polar: 'north' | 'south' | null) => ({
    focus: null, extents: [], polar, contains_north_pole: false, contains_south_pole: false,
  });
  it('uses view_hints.polar', () => {
    expect(defaultViewFor(hints('north'))).toBe('arctic');
    expect(defaultViewFor(hints('south'))).toBe('antarctic');
    expect(defaultViewFor(hints(null))).toBe('world');
    expect(defaultViewFor(null)).toBe('world');
  });
});
