import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BODIES, BODY_SLUGS, SOURCES, SOURCES_BY_ID } from './index';
import type { Dispute, FactStatus } from './schema';
import enGB from '../../locales/en-GB.json';
import enUS from '../../locales/en-US.json';
import xxReverse from '../../../dev-locales/xx-reverse.json';

const bodiesDir = resolve(__dirname, '../../../public/bodies');
const manifest = JSON.parse(readFileSync(resolve(bodiesDir, 'manifest.json'), 'utf8')) as {
  images: Record<string, string | number>[];
};

const has = (obj: unknown, path: string): boolean =>
  typeof path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj) === 'string';

interface Item {
  where: string;
  status: FactStatus;
  sources: string[];
  dispute?: Dispute;
  value?: number | null;
  textKey?: string | null;
  keys: string[];
}

const items: Item[] = [];
for (const b of BODIES) {
  const c = b.commonFacts;
  for (const [name, f] of Object.entries(c)) {
    if (!f) continue;
    const keys: string[] = [];
    if (f.qualifierKey) keys.push(f.qualifierKey);
    if (f.dispute) keys.push(f.dispute.noteKey);
    if (f.kind === 'text' && f.textKey) keys.push(f.textKey);
    items.push({
      where: `${b.slug}.${name}`,
      status: f.status,
      sources: f.sources,
      dispute: f.dispute,
      value: f.kind === 'number' ? f.value : undefined,
      textKey: f.kind === 'text' ? f.textKey : undefined,
      keys
    });
  }
  for (const f of b.features) {
    items.push({
      where: `${b.slug}.feature.${f.id}`,
      status: f.status,
      sources: f.sources,
      dispute: f.dispute,
      keys: [f.titleKey, f.textKey, ...(f.dispute ? [f.dispute.noteKey] : [])]
    });
  }
  for (const m of b.notableMoons) {
    items.push({
      where: `${b.slug}.moon.${m.id}`,
      status: m.status,
      sources: m.sources,
      dispute: m.dispute,
      keys: [m.titleKey, m.textKey, ...(m.dispute ? [m.dispute.noteKey] : [])]
    });
  }
  items.push({ where: `${b.slug}.image`, status: 'unknown', sources: [], keys: [b.imageAltKey] });
}

describe('body information data', () => {
  it('covers every agreed body once', () => {
    expect(BODIES.map((b) => b.slug).sort()).toEqual([...BODY_SLUGS].sort());
  });

  it.each(items.map((i) => [i.where, i] as const))('%s is well formed', (_w, i) => {
    for (const id of i.sources) expect(SOURCES_BY_ID.has(id), `source ${id}`).toBe(true);
    if (i.status !== 'unknown') expect(i.sources.length).toBeGreaterThan(0);
    if (i.status === 'contested') expect(i.dispute).toBeDefined();
    if (i.dispute) {
      expect(i.dispute.furtherReading.length).toBeGreaterThan(0);
      for (const id of i.dispute.furtherReading) expect(SOURCES_BY_ID.has(id)).toBe(true);
    }
    if (i.status === 'unknown') {
      expect(i.value ?? null).toBeNull();
    }
    if (i.textKey === null) expect(i.status).toBe('unknown');
  });

  it.each(items.map((i) => [i.where, i] as const))('%s has its text in every locale', (_w, i) => {
    for (const k of i.keys) {
      expect(has(enGB, k), `en-GB ${k}`).toBe(true);
      expect(has(enUS, k), `en-US ${k}`).toBe(true);
      expect(has(xxReverse, k), `xx-reverse ${k}`).toBe(true);
    }
  });

  it('has a locale string for every status label', () => {
    for (const s of ['established', 'well-supported', 'contested', 'unknown']) {
      expect(has(enGB, `bodyInfo.status.${s}`)).toBe(true);
    }
  });

  it('registers sources with https URLs and ISO retrieval dates', () => {
    for (const s of SOURCES) {
      expect(s.url.startsWith('https://')).toBe(true);
      expect(s.retrievedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe('body images', () => {
  it.each(BODIES.map((b) => [b.slug, b] as const))('%s has a local image with a complete manifest entry', (_s, b) => {
    const rec = manifest.images.find((i) => i.id === b.imageId);
    expect(rec).toBeDefined();
    expect(existsSync(resolve(bodiesDir, String(rec!.file)))).toBe(true);
    for (const f of ['title', 'creator', 'coCredits', 'sourceUrl', 'licence', 'retrievedOn', 'notes']) {
      expect(String(rec![f] ?? '').length, f).toBeGreaterThan(0);
    }
    expect(String(rec!.sourceUrl).startsWith('https://')).toBe(true);
  });
});
