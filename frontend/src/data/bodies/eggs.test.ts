import { describe, expect, it } from 'vitest';
import { BODY_SLUGS, EGGS, EGGS_BY_SLUG, matchEgg } from './index';
import enGB from '../../locales/en-GB.json';
import enUS from '../../locales/en-US.json';
import xxReverse from '../../../dev-locales/xx-reverse.json';

const has = (obj: unknown, path: string): boolean =>
  typeof path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj) === 'string';

describe('body easter eggs', () => {
  it('has exactly one egg for every body', () => {
    expect(EGGS.map(egg => egg.slug).sort()).toEqual([...BODY_SLUGS].sort());
    expect(EGGS_BY_SLUG.size).toBe(EGGS.length);
  });

  it.each(EGGS.map(egg => [egg.slug, egg] as const))('%s has lowercase, unique triggers and https links', (_slug, egg) => {
    expect(egg.triggers.length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const { param, value } of egg.triggers) {
      expect(param).toBe(param.toLowerCase());
      expect(value).toBe(value.toLowerCase());
      expect(seen.has(`${param}=${value}`)).toBe(false);
      seen.add(`${param}=${value}`);
    }
    expect(egg.links.length).toBeGreaterThan(0);
    for (const link of egg.links) expect(link.url.startsWith('https://')).toBe(true);
  });

  it.each(EGGS.map(egg => [egg.slug, egg] as const))('%s has its text in every locale', (_slug, egg) => {
    const keys = [
      `bodyInfo.eggs.${egg.slug}.title`,
      ...egg.paragraphs.map(k => `bodyInfo.eggs.${egg.slug}.${k}`),
      ...egg.links.map(l => `bodyInfo.eggs.${egg.slug}.${l.key}`),
      `bodyInfo.eggs.categories.${egg.category}.heading`,
      `bodyInfo.eggs.categories.${egg.category}.badge`,
      ...(egg.note ? [`bodyInfo.eggs.${egg.slug}.note`, `bodyInfo.eggs.notes.${egg.note}`] : [])
    ];
    for (const key of keys) {
      expect(has(enGB, key), `en-GB ${key}`).toBe(true);
      expect(has(enUS, key), `en-US ${key}`).toBe(true);
      expect(has(xxReverse, key), `xx-reverse ${key}`).toBe(true);
    }
  });

  it('only matches an egg on its own body, ignoring case, spacing and null values', () => {
    expect(matchEgg('earth', { ANSWER: ' 42 ' })?.slug).toBe('earth');
    expect(matchEgg('earth', { answer: ['1', '42'] })?.slug).toBe('earth');
    expect(matchEgg('earth', { answer: null })).toBeUndefined();
    expect(matchEgg('mars', { answer: '42' })).toBeUndefined();
    expect(matchEgg('pluto', { answer: '42' })).toBeUndefined();
  });
});
