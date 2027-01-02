import { describe, it, expect, beforeEach } from 'vitest';
import { getEclipseMapMetadata, getEclipseMapPath, updateEclipseMapMetadata } from './eclipseMapPage';

const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content')
const canonical = () => document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')

describe('eclipse map metadata', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
  })

  it('names the eclipse date and self-canonicalises per locale', () => {
    updateEclipseMapMetadata('solar-2026-08-12', 'en-US')
    expect(document.title).toContain('August 12, 2026')
    expect(document.documentElement.lang).toBe('en-US')
    expect(canonical()).toBe('https://castlecelestialview.net/en-US/events/solar-2026-08-12/map')
    expect(robots()).toBeUndefined()
    const alternates = [...document.head.querySelectorAll('link[rel="alternate"]')].map(l => l.getAttribute('href'))
    expect(alternates).toContain('https://castlecelestialview.net/en-GB/events/solar-2026-08-12/map')
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(canonical())
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(document.title)
  })

  it.each(['solar-2026-02-30', 'solar-nonsense', 'lunar-2026-02-30', 'other-2026-08-12'])('marks %s noindex with generic copy', (id) => {
    const { metadata, noindex } = getEclipseMapMetadata(id, 'en-GB')
    expect(noindex).toBe(true)
    expect(metadata.title).toBe('Eclipse map | Castle Celestial View')
    updateEclipseMapMetadata(id, 'en-GB')
    expect(robots()).toBe('noindex')
  })

  it('names lunar eclipse pages by date and indexes them', () => {
    const { metadata, noindex } = getEclipseMapMetadata('lunar-2025-09-07', 'en-GB')
    expect(noindex).toBe(false)
    expect(metadata.title).toBe('Lunar eclipse map, 7 September 2025 | Castle Celestial View')
    expect(metadata.canonical).toBe('https://castlecelestialview.net/en-GB/events/lunar-2025-09-07/map')
  })

  it('does not advertise production URLs for non-production locales', () => {
    updateEclipseMapMetadata('solar-2026-08-12', 'xx-reverse')
    expect(canonical()).toBeUndefined()
    expect(document.documentElement.lang).toBe('en-GB')
  })

  it('builds locale-prefixed paths', () => {
    expect(getEclipseMapPath('solar-2026-08-12', 'en-GB')).toBe('/en-GB/events/solar-2026-08-12/map')
  })
})
