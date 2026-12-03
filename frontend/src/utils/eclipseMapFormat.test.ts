import { describe, it, expect } from 'vitest';
import { formatCoordinates } from './eclipseMapFormat';
import { fitPadding } from './eclipseMapViews';

const t = (key: string, params: Record<string, string>) => `${key.split('.').pop()}:${params.value}`;

describe('formatCoordinates', () => {
  it.each([
    [12.34, 45.67, 'north:12.3, east:45.7'],
    [-12.34, -45.67, 'south:12.3, west:45.7'],
    [0, 0, 'north:0.0, east:0.0'],
    [-89.96, 179.99, 'south:90.0, east:180.0'],
  ])('formats %s, %s', (lat, lon, expected) => {
    expect(formatCoordinates(lat, lon, 'en-GB', t)).toBe(expected);
  });

  it('uses the locale decimal separator', () => {
    expect(formatCoordinates(1.5, 2.5, 'de-DE', t)).toBe('north:1,5, east:2,5');
  });

  it('accepts the legacy en-UK locale', () => {
    expect(formatCoordinates(1.5, 2.5, 'en-UK', t)).toBe('north:1.5, east:2.5');
  });
});

describe('fitPadding', () => {
  it('keeps generous padding on wide maps', () => {
    expect(fitPadding([900, 500])).toEqual([48, 48, 48, 72]);
  });

  it('shrinks padding on narrow maps so data is not squeezed out', () => {
    const [top, right, bottom, left] = fitPadding([360, 400]);
    expect(Math.max(top, right, bottom, left)).toBeLessThanOrEqual(44);
    expect(fitPadding([519, 400])).toEqual(fitPadding([360, 400]));
    expect(fitPadding([520, 400])).toEqual(fitPadding([900, 500]));
  });

  it('falls back to wide padding before the map is sized', () => {
    expect(fitPadding(undefined)).toEqual([48, 48, 48, 72]);
    expect(fitPadding(null)).toEqual([48, 48, 48, 72]);
  });
});
