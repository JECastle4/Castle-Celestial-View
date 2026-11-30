/**
 * Data model for the body information pages (issue #204).
 *
 * Numbers, dates, statuses and source ids live here. Every piece of prose is
 * an i18n key under `bodyInfo.*`, never a string.
 */

export const BODY_SLUGS = [
  'sun',
  'moon',
  'mercury',
  'venus',
  'earth',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune'
] as const;

export type BodySlug = (typeof BODY_SLUGS)[number];

export type BodyType = 'star' | 'moon' | 'planet';

export const FACT_STATUSES = ['established', 'well-supported', 'contested', 'unknown'] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export type Unit =
  | 'km'
  | 'h'
  | 'd'
  | 'deg'
  | 'count'
  | 'cm/yr'
  | 'arcsec/century'
  | 'C'
  | 'mi/h'
  | 'km/h'
  | '%';

export interface Source {
  id: string;
  title: string;
  publisher: string;
  url: string;
  /** ISO date the source was last retrieved. */
  retrievedOn: string;
  /** 'read' = full page read; 'snippet' = only search-result excerpts seen. */
  verification: 'read' | 'snippet';
  /** True for peer-reviewed or primary agency data; false for secondary material. */
  primary: boolean;
}

export interface Dispute {
  /** i18n key for the note stating the main positions. */
  noteKey: string;
  /** Source ids offered as further reading. */
  furtherReading: string[];
}

interface FactBase {
  /** ISO date (YYYY-MM-DD) the value applies to or was published as of. */
  asOf: string;
  status: FactStatus;
  sources: string[];
  /** Required when status is `contested`; also used for count discrepancies. */
  dispute?: Dispute;
  /** i18n key explaining how to read the value. */
  qualifierKey?: string;
}

export interface NumericFact extends FactBase {
  kind: 'number';
  /** null only when status is `unknown`. */
  value: number | null;
  unit: Unit;
  /** True if computed from a published value rather than quoted. */
  derived?: boolean;
  /** Other published values, e.g. the NSSDCA moon count beside the JPL one. */
  alternates?: { value: number; sourceId: string; asOf: string }[];
}

export interface TextFact extends FactBase {
  kind: 'text';
  /** i18n key; null only when status is `unknown`. */
  textKey: string | null;
  /** Discovery facts: year and people. Names are proper nouns, not translated. */
  year?: number | null;
  discoverers?: string[];
}

export type Fact = NumericFact | TextFact;

export interface Feature {
  id: string;
  titleKey: string;
  textKey: string;
  asOf: string;
  status: FactStatus;
  sources: string[];
  dispute?: Dispute;
  value?: number | null;
  unit?: Unit;
}

export interface NotableMoon {
  id: string;
  titleKey: string;
  textKey: string;
  asOf: string;
  status: FactStatus;
  sources: string[];
  dispute?: Dispute;
  year?: number;
  discoverers?: string[];
}

export interface CommonFacts {
  diameter: NumericFact;
  /** Sidereal rotation; negative means retrograde (NSSDCA convention). */
  rotationPeriod: NumericFact;
  /** Sunrise to sunrise. */
  solarDay?: NumericFact;
  /** Orbital period around the Sun (around Earth for the Moon). Absent for the Sun. */
  orbitalPeriod?: NumericFact;
  axialTilt: NumericFact;
  /** Absent for the Sun. */
  satellites?: NumericFact;
  composition: TextFact;
  /** Absent for Earth. */
  discovery?: TextFact;
}

export interface BodyInfo {
  slug: BodySlug;
  type: BodyType;
  /** Id of the matching entry in `public/bodies/manifest.json`. */
  imageId: string;
  imageAltKey: string;
  commonFacts: CommonFacts;
  features: Feature[];
  notableMoons: NotableMoon[];
}

export interface ImageRecord {
  id: string;
  file: string;
  width: number;
  height: number;
  title: string;
  creator: string;
  coCredits: string;
  sourceUrl: string;
  licence: string;
  retrievedOn: string;
  imageDate: string;
  notes: string;
}
