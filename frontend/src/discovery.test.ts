import { describe, expect, it } from 'vitest'
import { renderRobots, renderSitemap } from './discovery'
import { BODIES } from './data/bodies'

describe('production discovery files', () => {
  it('allows crawling and declares the absolute production sitemap', () => {
    expect(renderRobots()).toBe('User-agent: *\nAllow: /\n\nSitemap: https://castlecelestialview.net/sitemap.xml\n')
  })

  it('emits valid XML with the search landing URLs, every body page and reciprocal alternates', () => {
    const xml = renderSitemap()
    const document = new DOMParser().parseFromString(xml, 'application/xml')
    expect(document.querySelector('parsererror')).toBeNull()
    expect(document.documentElement.namespaceURI).toBe('http://www.sitemaps.org/schemas/sitemap/0.9')
    expect(document.documentElement.getAttribute('xmlns:xhtml')).toBe('http://www.w3.org/1999/xhtml')
    const entries = Array.from(document.getElementsByTagName('url'))
    const locs = entries.map(entry => entry.querySelector('loc')?.textContent)
    expect(locs.slice(0, 4)).toEqual([
      'https://castlecelestialview.net/en-GB/',
      'https://castlecelestialview.net/en-GB/events',
      'https://castlecelestialview.net/en-US/',
      'https://castlecelestialview.net/en-US/events',
    ])
    expect(locs).toHaveLength(4 + 2 * (BODIES.length + 1))
    for (const locale of ['en-GB', 'en-US']) {
      expect(locs).toContain(`https://castlecelestialview.net/${locale}/bodies`)
      for (const body of BODIES) {
        expect(locs).toContain(`https://castlecelestialview.net/${locale}/bodies/${body.slug}`)
      }
    }
    for (const entry of entries) {
      const loc = entry.querySelector('loc')!.textContent!
      const path = loc.replace(/^https:\/\/castlecelestialview\.net\/[^/]+\//, '')
      const links = Array.from(entry.getElementsByTagName('xhtml:link'))
      expect(links.map(link => [link.getAttribute('hreflang'), link.getAttribute('href')])).toEqual([
        ['en-GB', `https://castlecelestialview.net/en-GB/${path}`],
        ['en-US', `https://castlecelestialview.net/en-US/${path}`],
        ['x-default', `https://castlecelestialview.net/en-GB/${path}`],
      ])
    }
    expect(xml).not.toMatch(/lastmod|xx-reverse|en-UK|localhost|\/about/)
  })
  it('leaves per-event eclipse map deep links out of the sitemap (they are shared links, not landing pages)', () => {
    expect(renderSitemap()).not.toContain('/map')
  })
})
