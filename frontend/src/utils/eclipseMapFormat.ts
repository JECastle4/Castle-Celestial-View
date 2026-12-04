import { normalizeLocaleForIntl } from './locale';

type Translate = (key: string, params: Record<string, string>) => string;

/**
 * Format a lat/lon pair as localized "12.3° S" / "45.6° E" text.
 * Hemisphere letters come from i18n so screen readers announce a direction, not a minus sign.
 */
export function formatCoordinates(lat: number, lon: number, locale: string, t: Translate): string {
  const number = new Intl.NumberFormat(normalizeLocaleForIntl(locale), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const latitude = t(lat < 0 ? 'eclipseMap.coordinates.south' : 'eclipseMap.coordinates.north', {
    value: number.format(Math.abs(lat)),
  });
  const longitude = t(lon < 0 ? 'eclipseMap.coordinates.west' : 'eclipseMap.coordinates.east', {
    value: number.format(Math.abs(lon)),
  });
  return `${latitude}, ${longitude}`;
}
