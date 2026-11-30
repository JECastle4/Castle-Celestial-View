import { getLandingContent, getPageMetadata } from './metadata'
import type { Page, ProductionLocale } from './metadata'
import { getBodyLandingContent, getBodyNotFoundContent, getBodyPageMetadata } from './bodyPages'

export function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

interface LandingMetadata {
  title: string
  description: string
  canonical: string | null
  noindex?: boolean
  socialTags: { attribute: string; key: string; content: string }[]
  alternates: { language: string; href: string }[]
}

interface LandingShell {
  projectTitle: string
  navigationLabel: string
  navigation: { label: string; href: string; current: boolean }[]
  heading: string | null
  introduction: string
  extraHtml: string
  interactiveNotice: string
  startupError: string
  languages: { language: string; label: string; href: string }[]
}

function buildDocument(template: string, locale: ProductionLocale, metadata: LandingMetadata, content: LandingShell) {
  const head = [
    `<title>${escapeHtml(metadata.title)}</title>`,
    `<meta name="description" content="${escapeHtml(metadata.description)}">`,
    ...(metadata.canonical ? [`<link rel="canonical" href="${escapeHtml(metadata.canonical)}">`] : []),
    ...(metadata.noindex ? ['<meta name="robots" content="noindex">'] : []),
    ...metadata.socialTags.map(tag =>
      `<meta ${tag.attribute}="${tag.key}" content="${escapeHtml(tag.content)}">`),
    ...metadata.alternates.map(alternate =>
      `<link rel="alternate" hreflang="${alternate.language}" href="${escapeHtml(alternate.href)}">`),
  ].join('\n    ')
  const navigation = content.navigation.map(link =>
    `<a href="${link.href}"${link.current ? ' aria-current="page"' : ''}>${escapeHtml(link.label)}</a>`).join('\n')
  const languages = content.languages.map(link =>
    `<a href="${link.href}" hreflang="${link.language}" lang="${link.language}">${escapeHtml(link.label)}</a>`).join('\n')
  const shell = `<div id="app">
      <div class="static-landing">
        <header><h1>${escapeHtml(content.projectTitle)}</h1>
          <nav aria-label="${escapeHtml(content.navigationLabel)}">${navigation}</nav>
        </header>
        <main>
          ${content.heading === null ? '' : `<h2>${escapeHtml(content.heading)}</h2>`}
          <p>${escapeHtml(content.introduction)}</p>
          ${content.extraHtml}
          <noscript><p>${escapeHtml(content.interactiveNotice)}</p></noscript>
          <p id="startup-error" role="alert" hidden>${escapeHtml(content.startupError)}</p>
        </main>
        <footer>${languages}</footer>
      </div>
    </div>`

  if (!template.includes('<!--landing-head-->') || !template.includes('<div id="app"></div>')) {
    throw new Error('Landing document template is missing its head or app placeholder')
  }
  return template.replace(/<html lang="[^"]*">/, `<html lang="${locale}">`)
    .replace(/<title>[^<]*<\/title>/, '')
    .replace('<!--landing-head-->', head)
    .replace('<div id="app"></div>', shell)
}

export function renderLandingPage(template: string, page: Page, locale: ProductionLocale) {
  const content = getLandingContent(page, locale)
  return buildDocument(template, locale, getPageMetadata(page, locale), {
    ...content,
    navigation: content.navigation.map(link => ({ ...link, current: link.page === page })),
    heading: page === 'home' ? null : content.heading,
    extraHtml: '',
  })
}

export function renderBodyLandingPage(template: string, slug: string | null, locale: ProductionLocale) {
  const home = getLandingContent('home', locale)
  const content = getBodyLandingContent(slug, locale)
  const list = slug ? '' : `<ul>${content.bodies.map(body =>
    `<li><a href="${body.href}">${escapeHtml(body.label)}</a></li>`).join('')}</ul>`
  return buildDocument(template, locale, getBodyPageMetadata(slug, locale), {
    projectTitle: home.projectTitle,
    navigationLabel: home.navigationLabel,
    navigation: home.navigation.map(link => ({ ...link, current: false })),
    heading: content.heading,
    introduction: content.introduction,
    extraHtml: list,
    interactiveNotice: home.interactiveNotice,
    startupError: home.startupError,
    languages: content.languages,
  })
}

export function renderBodyNotFoundPage(template: string, locale: ProductionLocale) {
  const home = getLandingContent('home', locale)
  const content = getBodyLandingContent(null, locale)
  const page = getBodyNotFoundContent(locale)
  const list = `<ul><li><a href="${page.indexHref}">${escapeHtml(page.indexLabel)}</a></li>${content.bodies.map(body =>
    `<li><a href="${body.href}">${escapeHtml(body.label)}</a></li>`).join('')}</ul>`
  return buildDocument(template, locale, {
    title: page.title,
    description: page.text,
    canonical: null,
    noindex: true,
    socialTags: [],
    alternates: [],
  }, {
    projectTitle: home.projectTitle,
    navigationLabel: home.navigationLabel,
    navigation: home.navigation.map(link => ({ ...link, current: false })),
    heading: page.heading,
    introduction: page.text,
    extraHtml: list,
    interactiveNotice: home.interactiveNotice,
    startupError: home.startupError,
    languages: content.languages,
  })
}
