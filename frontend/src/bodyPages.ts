import enGB from './locales/en-GB.json'
import enUS from './locales/en-US.json'
import { applyMetadata, PRODUCTION_LOCALES, SITE_ORIGIN } from './metadata'
import type { ProductionLocale } from './metadata'
import { BODIES, getBodyInfo } from './data/bodies'
import images from './data/bodies/images.json'

const messages = { 'en-GB': enGB, 'en-US': enUS }

export const BODIES_SEGMENT = 'bodies'

export function getBodyPagePath(slug: string | null, locale: string) {
  return `/${locale}/${BODIES_SEGMENT}${slug ? `/${slug}` : ''}`
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '')

export function getBodyPageMetadata(slug: string | null, locale: ProductionLocale) {
  const copy = messages[locale]
  const page = copy.bodyInfo.page
  const name = slug ? copy.astronomy.bodyNames[slug as keyof typeof copy.astronomy.bodyNames] : ''
  const title = slug ? fill(page.pageTitle, { body: name }) : page.indexTitle
  const description = slug ? fill(page.pageDescription, { body: name }) : page.indexDescription
  const urlFor = (language: string) => `${SITE_ORIGIN}${getBodyPagePath(slug, language)}`
  const info = slug ? getBodyInfo(slug) : undefined
  const image = info ? images.images.find(item => item.id === info.imageId) : undefined
  const imageUrl = image ? `${SITE_ORIGIN}/bodies/${image.file}` : `${SITE_ORIGIN}/social/home-v1.png`
  const imageAlt = info ? lookup(copy, info.imageAltKey) : copy.metadata.home.imageAlt
  return {
    title,
    description,
    imageAlt,
    language: locale,
    canonical: urlFor(locale),
    socialTags: [
      { attribute: 'property', key: 'og:title', content: title },
      { attribute: 'property', key: 'og:description', content: description },
      { attribute: 'property', key: 'og:url', content: urlFor(locale) },
      { attribute: 'property', key: 'og:type', content: 'website' },
      { attribute: 'property', key: 'og:site_name', content: copy.app.title },
      { attribute: 'property', key: 'og:locale', content: locale.replace('-', '_') },
      ...PRODUCTION_LOCALES.filter(language => language !== locale).map(language => ({
        attribute: 'property', key: 'og:locale:alternate', content: language.replace('-', '_'),
      })),
      { attribute: 'property', key: 'og:image', content: imageUrl },
      ...(image ? [
        { attribute: 'property', key: 'og:image:type', content: 'image/jpeg' },
        { attribute: 'property', key: 'og:image:width', content: String(image.width) },
        { attribute: 'property', key: 'og:image:height', content: String(image.height) },
      ] : []),
      { attribute: 'property', key: 'og:image:alt', content: imageAlt },
      { attribute: 'name', key: 'twitter:card', content: 'summary_large_image' },
      { attribute: 'name', key: 'twitter:title', content: title },
      { attribute: 'name', key: 'twitter:description', content: description },
      { attribute: 'name', key: 'twitter:image', content: imageUrl },
      { attribute: 'name', key: 'twitter:image:alt', content: imageAlt },
    ],
    alternates: [
      ...PRODUCTION_LOCALES.map(language => ({ language, href: urlFor(language) })),
      { language: 'x-default', href: urlFor('en-GB') },
    ],
  }
}

export function getBodyNotFoundContent(locale: ProductionLocale) {
  const copy = messages[locale]
  return {
    title: copy.bodyInfo.page.notFoundTitle,
    heading: copy.bodyInfo.page.notFoundHeading,
    text: copy.bodyInfo.page.notFoundText,
    indexLabel: copy.bodyInfo.page.allBodies,
    indexHref: getBodyPagePath(null, locale),
  }
}

export function getBodyLandingContent(slug: string | null, locale: ProductionLocale) {
  const copy = messages[locale]
  const metadata = getBodyPageMetadata(slug, locale)
  const names = copy.astronomy.bodyNames as Record<string, string>
  return {
    heading: slug ? names[slug] : copy.bodyInfo.page.indexHeading,
    introduction: slug ? metadata.description : copy.bodyInfo.page.indexIntro,
    bodies: BODIES.map(body => ({
      slug: body.slug,
      label: names[body.slug],
      href: getBodyPagePath(body.slug, locale),
    })),
    languages: PRODUCTION_LOCALES.map(language => ({
      language,
      label: language === 'en-GB' ? copy.lang.enGB : copy.lang.enUS,
      href: getBodyPagePath(slug, language),
    })),
  }
}

function lookup(source: unknown, dotted: string): string {
  const value = dotted.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], source)
  return typeof value === 'string' ? value : ''
}

export function updateBodyPageMetadata(slug: string | null, locale: string) {
  const productionLocale = PRODUCTION_LOCALES.find(language => language === locale)
  const language = productionLocale ?? 'en-GB'
  if (slug && !getBodyInfo(slug)) {
    const metadata = getBodyPageMetadata(null, language)
    applyMetadata({ ...metadata, title: messages[language].bodyInfo.page.notFoundTitle }, false, true)
    return
  }
  applyMetadata(getBodyPageMetadata(slug, language), Boolean(productionLocale))
}

export const BODY_PAGE_SLUGS: readonly (string | null)[] = [null, ...BODIES.map(body => body.slug)]
