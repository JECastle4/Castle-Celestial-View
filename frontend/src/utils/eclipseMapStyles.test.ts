import { describe, it, expect } from 'vitest';
import Feature from 'ol/Feature';
import { LAYER_COLORS, visibilityStyle } from './eclipseMapStyles';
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
});
