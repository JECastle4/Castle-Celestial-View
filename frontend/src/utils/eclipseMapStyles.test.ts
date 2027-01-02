import { describe, it, expect } from 'vitest';
import Feature from 'ol/Feature';
import Polygon from 'ol/geom/Polygon';
import LineString from 'ol/geom/LineString';
import Point from 'ol/geom/Point';
import type Style from 'ol/style/Style';
import { LAYER_COLORS, createVisibilityStyle, visibilityStyle } from './eclipseMapStyles';
import type { VisibilityLayerId } from '@/types/eclipseMap.types';

const styleOf = (layer?: string) => visibilityStyle(new Feature({ layer }));

describe('visibilityStyle', () => {
  it('returns a cached style for every known layer', () => {
    for (const layer of Object.keys(LAYER_COLORS) as VisibilityLayerId[]) {
      const style = styleOf(layer);
      expect(style).toBeDefined();
      expect(styleOf(layer)).toBe(style);
    }
  });

  it('draws the greatest-eclipse mark above lines and polygons below', () => {
    const z = (layer: VisibilityLayerId) => styleOf(layer)!.getZIndex()!;
    expect(z('greatest_eclipse')).toBeGreaterThan(z('central_line'));
    expect(z('central_line')).toBeGreaterThan(z('northern_limit'));
    expect(z('northern_limit')).toBeGreaterThan(z('umbral_path'));
  });

  it('dashes limits, fills polygons and ignores unknown layers', () => {
    expect(styleOf('northern_limit')!.getStroke()!.getLineDash()).toEqual([8, 6]);
    expect(styleOf('central_line')!.getFill()).toBeNull();
    expect(styleOf('partial_envelope')!.getFill()).not.toBeNull();
    expect(styleOf('bogus')).toBeUndefined();
    expect(styleOf(undefined)).toBeUndefined();
  });

  it('fills polygons without a stroke and outlines them via companion line features', () => {
    const ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
    const poly = visibilityStyle(new Feature({ layer: 'partial_envelope', geometry: new Polygon([ring]) }))!;
    expect(poly.getStroke()).toBeNull();
    expect(poly.getFill()).not.toBeNull();
    const outline = visibilityStyle(
      new Feature({ layer: 'partial_envelope', outline: true, geometry: new LineString(ring) })
    )!;
    expect(outline.getStroke()).not.toBeNull();
    expect(outline.getFill()).toBeNull();
  });
});

describe('createVisibilityStyle', () => {
  const style = createVisibilityStyle((contact) => (contact === 'zz' ? undefined : contact.toUpperCase()));
  const marker = (contact?: string, layer = 'sublunar_track') =>
    style(new Feature({ layer, contact, geometry: new Point([0, 0]) }));

  it('labels sub-lunar contact markers, alternating above and below the track', () => {
    const [p1, u1] = [marker('p1'), marker('u1')] as Style[][];
    expect(p1).toHaveLength(2);
    expect(p1[0]).toBe(visibilityStyle(new Feature({ layer: 'sublunar_track', geometry: new Point([0, 0]) })));
    expect(p1[1].getText()!.getText()).toBe('P1');
    expect(p1[1].getZIndex()).toBeGreaterThan(p1[0].getZIndex()!);
    expect(Math.sign(p1[1].getText()!.getOffsetY())).toBe(-1);
    expect(Math.sign(u1[1].getText()!.getOffsetY())).toBe(1);
    expect((marker('p1') as Style[])[1]).toBe(p1[1]);
  });

  it('leaves the track line, other layers and unlabelled contacts unchanged', () => {
    const line = style(new Feature({ layer: 'sublunar_track', geometry: new LineString([[0, 0], [1, 1]]) }));
    expect(Array.isArray(line)).toBe(false);
    expect(Array.isArray(marker(undefined))).toBe(false);
    expect(Array.isArray(marker('zz'))).toBe(false);
    expect(Array.isArray(marker('p1', 'greatest_eclipse'))).toBe(false);
    expect(marker('p1', 'bogus')).toBeUndefined();
  });
});