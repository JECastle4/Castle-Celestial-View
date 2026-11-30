import type { Plugin } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getPagePath, PAGES, PRODUCTION_LOCALES } from '../src/metadata'
import { BODY_PAGE_SLUGS, getBodyPagePath } from '../src/bodyPages'
import { renderBodyLandingPage, renderBodyNotFoundPage, renderLandingPage } from '../src/landing'
import { renderRobots, renderSitemap } from '../src/discovery'

export function landingPages(): Plugin {
  return {
    name: 'regional-landing-pages',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const index = bundle['index.html']
        if (!index || index.type !== 'asset' || typeof index.source !== 'string') {
          throw new Error('Cannot generate landing pages: built index.html is missing')
        }
        const template = index.source
        for (const locale of PRODUCTION_LOCALES) {
          for (const page of PAGES) {
            const route = getPagePath(page, locale)
            const fileName = `${route.slice(1)}${page === 'home' ? 'index' : ''}.html`
            this.emitFile({
              type: 'asset',
              fileName,
              source: renderLandingPage(template, page, locale),
            })
          }
        }
        for (const locale of PRODUCTION_LOCALES) {
          for (const slug of BODY_PAGE_SLUGS) {
            this.emitFile({
              type: 'asset',
              fileName: `${getBodyPagePath(slug, locale).slice(1)}.html`,
              source: renderBodyLandingPage(template, slug, locale),
            })
          }
          this.emitFile({
            type: 'asset',
            fileName: `bodies-not-found-${locale}.html`,
            source: renderBodyNotFoundPage(template, locale),
          })
        }
        // The root stays usable without JavaScript until the server redirects it.
        index.source = renderLandingPage(template, 'home', 'en-GB')
        this.emitFile({ type: 'asset', fileName: 'robots.txt', source: renderRobots() })
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: renderSitemap() })
      },
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url) {
          const url = new URL(request.url, 'http://localhost')
          if (url.pathname.startsWith('/social/') || ['/robots.txt', '/sitemap.xml'].includes(url.pathname)) {
            const allowed = /^\/social\/[a-z0-9-]+\.png$/.test(url.pathname)
              || ['/robots.txt', '/sitemap.xml'].includes(url.pathname)
            if (!allowed || !existsSync(resolve(server.config.root, server.config.build.outDir, `.${url.pathname}`))) {
              response.statusCode = 404
              response.end('Not found')
              return
            }
            return next()
          }
          for (const locale of PRODUCTION_LOCALES) {
            for (const page of PAGES) {
              const route = getPagePath(page, locale)
              if (url.pathname === route) {
                request.url = `${route}${page === 'home' ? 'index' : ''}.html${url.search}`
              }
            }
          }
          const unknownBody = /^\/(en-GB|en-US)\/bodies\/([^/]+)$/.exec(url.pathname)
          if (unknownBody && !BODY_PAGE_SLUGS.includes(unknownBody[2])) {
            const file = resolve(server.config.root, server.config.build.outDir, `bodies-not-found-${unknownBody[1]}.html`)
            response.statusCode = 404
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(readFileSync(file))
            return
          }
          for (const locale of PRODUCTION_LOCALES) {
            for (const slug of BODY_PAGE_SLUGS) {
              const route = getBodyPagePath(slug, locale)
              if (url.pathname === route) request.url = `${route}.html${url.search}`
            }
          }
        }
        next()
      })
    },
  }
}
