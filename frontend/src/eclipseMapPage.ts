import enGB from './locales/en-GB.json'
import enUS from './locales/en-US.json'
import { applyMetadata, getPageMetadata, PRODUCTION_LOCALES, SITE_ORIGIN } from './metadata'
import type { ProductionLocale } from './metadata'

const messages = { 'en-GB': enGB, 'en-US': enUS }
const SOLAR_EVENT_ID = /^solar-(\d{4})-(\d{2})-(\d{2})$/

export const getEclipseMapPath = (eventId: string, locale: string) => `/${locale}/events/${eventId}/map`

/** The UTC date of a `solar-YYYY-MM-DD` event id, or null when the id is not a real calendar date. */
function parseEventDate(eventId: string): Date | null {
  const match = SOLAR_EVENT_ID.exec(eventId)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '')

/**
 * Per-event map pages are a shareable deep link, not a search landing page: the title names the
 * eclipse date, the canonical drops view/revision query variants, and invalid ids are noindex.
 */
export function getEclipseMapMetadata(eventId: string, locale: ProductionLocale) {
  const copy = messages[locale].eclipseMap.metadata
  const base = getPageMetadata('events', locale)
  const eventDate = parseEventDate(eventId)
  const date = eventDate
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(eventDate)
    : ''
  const title = eventDate ? fill(copy.title, { date }) : copy.fallbackTitle
  const description = eventDate ? fill(copy.description, { date }) : copy.fallbackDescription
  const urlFor = (language: string) => `${SITE_ORIGIN}${getEclipseMapPath(eventId, language)}`
  const overrides: Record<string, string> = {
    'og:title': title, 'twitter:title': title,
    'og:description': description, 'twitter:description': description,
    'og:url': urlFor(locale),
  }
  return {
    metadata: {
      ...base,
      title,
      description,
      canonical: urlFor(locale),
      socialTags: base.socialTags.map(tag => ({ ...tag, content: overrides[tag.key] ?? tag.content })),
      alternates: [
        ...PRODUCTION_LOCALES.map(language => ({ language, href: urlFor(language) })),
        { language: 'x-default', href: urlFor('en-GB') },
      ],
    },
    noindex: !eventDate,
  }
}

export function updateEclipseMapMetadata(eventId: string, locale: string) {
  const productionLocale = PRODUCTION_LOCALES.find(language => language === locale)
  const { metadata, noindex } = getEclipseMapMetadata(eventId, productionLocale ?? 'en-GB')
  applyMetadata(metadata, Boolean(productionLocale), noindex)
}
