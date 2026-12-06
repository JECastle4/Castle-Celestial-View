import { describe, expect, it } from 'vitest';
import enGB from './en-GB.json';
import enUS from './en-US.json';
import xxReverse from '../../dev-locales/xx-reverse.json';

function flatten(value: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (typeof value === 'string') out[prefix] = value;
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{\s*(\w+)\s*\}/g)].map((m) => m[1]).sort();

// xx-reverse is en-GB reversed character by character, with interpolation placeholders kept readable.
const reverse = (s: string) =>
  [...s].reverse().join('').replace(/\}(\w+)\{/g, (_, name: string) => `{${[...name].reverse().join('')}}`);

const gb = flatten(enGB);
const us = flatten(enUS);
const xx = flatten(xxReverse);

describe('locale files', () => {
  it('define the same keys', () => {
    expect(Object.keys(us).sort()).toEqual(Object.keys(gb).sort());
    expect(Object.keys(xx).sort()).toEqual(Object.keys(gb).sort());
  });

  it('use the same interpolation placeholders', () => {
    const mismatched = Object.keys(gb).filter((key) => {
      const expected = placeholders(gb[key]).join();
      return placeholders(us[key] ?? '').join() !== expected || placeholders(xx[key] ?? '').join() !== expected;
    });
    expect(mismatched).toEqual([]);
  });

  it('keep xx-reverse an exact reversal of en-GB', () => {
    const stale = Object.keys(gb).filter((key) => xx[key] !== reverse(gb[key]));
    expect(stale).toEqual([]);
  });
});
