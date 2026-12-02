<template>
  <main class="body-page">
    <div class="body-card">
      <template v-if="info">
        <nav class="crumbs" :aria-label="t('bodyInfo.page.allBodies')">
          <RouterLink :to="`/${locale}/?body=${info.slug}`">← {{ t('bodyInfo.page.backToView') }}</RouterLink>
          <RouterLink :to="`/${locale}/bodies`">{{ t('bodyInfo.page.allBodies') }}</RouterLink>
        </nav>

        <header>
          <h1 id="body-heading">{{ bodyName }}</h1>
          <p class="meta">{{ t(`bodyInfo.page.type.${info.type}`) }} · {{ t('bodyInfo.page.factsAsOf', { date: formatDate(latestAsOf) }) }}</p>
        </header>

        <figure v-if="image" class="hero">
          <img :src="`/bodies/${image.file}`" :alt="t(info.imageAltKey)" :width="image.width" :height="image.height" />
          <figcaption>{{ t('bodyInfo.page.heroCaption', { creator: image.creator, licence: image.licence }) }}</figcaption>
        </figure>

        <section aria-labelledby="glance-heading">
          <h2 id="glance-heading">{{ t('bodyInfo.page.atAGlance') }}</h2>
          <table>
            <caption class="sr-only">{{ t('bodyInfo.page.atAGlanceCaption', { body: bodyName }) }}</caption>
            <thead>
              <tr>
                <th scope="col">{{ t('bodyInfo.page.columnFact') }}</th>
                <th scope="col">{{ t('bodyInfo.page.columnValue') }}</th>
                <th scope="col">{{ t('bodyInfo.page.columnStatus') }}</th>
                <th scope="col">{{ t('bodyInfo.page.columnAsOf') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.field">
                <th scope="row">{{ t(`bodyInfo.fields.${row.field}`) }}</th>
                <td>
                  {{ row.display }}
                  <span v-if="row.retrograde" class="note">({{ t('bodyInfo.page.retrograde') }})</span>
                  <span v-if="row.fact.kind === 'number' && row.fact.derived" class="note">({{ t('bodyInfo.page.derived') }})</span>
                  <span v-if="row.fact.qualifierKey" class="note block">{{ t(row.fact.qualifierKey) }}</span>
                  <span v-for="alt in row.alternates" :key="alt.sourceId" class="note block">
                    {{ t('bodyInfo.page.alsoReported', { value: formatNumber(alt.value) }) }}
                  </span>
                  <span v-if="row.fact.dispute" class="note block">
                    <strong>{{ t('bodyInfo.page.disputed') }}</strong> {{ t(row.fact.dispute.noteKey) }}
                    <span class="further">
                      {{ t('bodyInfo.disputeLabel.furtherReading') }}:
                      <template v-for="(id, i) in row.fact.dispute.furtherReading" :key="id">
                        <a :href="sourceOf(id).url" target="_blank" rel="noopener noreferrer">{{ sourceOf(id).title }}</a><span v-if="i < row.fact.dispute.furtherReading.length - 1">, </span>
                      </template>
                    </span>
                  </span>
                </td>
                <td><span :class="['badge', row.fact.status]">{{ t(`bodyInfo.status.${row.fact.status}`) }}</span></td>
                <td>{{ formatDate(row.fact.asOf) }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section v-if="info.features.length" aria-labelledby="features-heading">
          <h2 id="features-heading">{{ t('bodyInfo.page.features') }}</h2>
          <article v-for="item in info.features" :key="item.id" class="item">
            <h3>{{ t(item.titleKey) }} <span :class="['badge', item.status]">{{ t(`bodyInfo.status.${item.status}`) }}</span></h3>
            <p>{{ t(item.textKey) }}</p>
            <p v-if="item.value != null && item.unit" class="note">{{ t('bodyInfo.page.measurement', { value: formatMeasurement(item.value, item.unit) }) }}</p>
            <p v-if="item.dispute" class="dispute">
              <strong>{{ t('bodyInfo.page.disputed') }}</strong> {{ t(item.dispute.noteKey) }}
              {{ t('bodyInfo.disputeLabel.furtherReading') }}:
              <template v-for="(id, i) in item.dispute.furtherReading" :key="id">
                <a :href="sourceOf(id).url" target="_blank" rel="noopener noreferrer">{{ sourceOf(id).title }}</a><span v-if="i < item.dispute.furtherReading.length - 1">, </span>
              </template>
            </p>
          </article>
        </section>

        <section v-if="egg" aria-labelledby="egg-heading">
          <h2 id="egg-heading">{{ t(`bodyInfo.eggs.categories.${egg.category}.heading`) }}</h2>
          <article class="item">
            <h3>{{ t(`bodyInfo.eggs.${egg.slug}.title`) }} <span :class="['badge', egg.category]">{{ t(`bodyInfo.eggs.categories.${egg.category}.badge`) }}</span></h3>
            <p v-for="key in egg.paragraphs" :key="key">{{ t(`bodyInfo.eggs.${egg.slug}.${key}`) }}</p>
            <p v-if="egg.note" class="note">
              <strong>{{ t(`bodyInfo.eggs.notes.${egg.note}`) }}</strong> {{ t(`bodyInfo.eggs.${egg.slug}.note`) }}
            </p>
            <p class="note">
              <template v-for="(link, i) in egg.links" :key="link.key">
                <a :href="link.url" target="_blank" rel="noopener noreferrer">{{ t(`bodyInfo.eggs.${egg.slug}.${link.key}`) }}</a><span v-if="i < egg.links.length - 1"> · </span>
              </template>
            </p>
          </article>
        </section>
        <section v-if="info.notableMoons.length" aria-labelledby="moons-heading">
          <h2 id="moons-heading">{{ t('bodyInfo.page.notableMoons') }}</h2>
          <p class="note">{{ t('bodyInfo.ringsNotMoons') }}</p>
          <article v-for="item in info.notableMoons" :key="item.id" class="item">
            <h3>{{ t(item.titleKey) }} <span :class="['badge', item.status]">{{ t(`bodyInfo.status.${item.status}`) }}</span></h3>
            <p>{{ t(item.textKey) }}</p>
            <p v-if="item.year || item.discoverers?.length" class="note">
              <template v-if="item.year">{{ t('bodyInfo.page.year', { year: item.year }) }}</template>
              <template v-if="item.discoverers?.length"> · {{ t('bodyInfo.page.creditedTo', { names: item.discoverers.join(', ') }) }}</template>
            </p>
            <p v-if="item.dispute" class="dispute">
              <strong>{{ t('bodyInfo.page.disputed') }}</strong> {{ t(item.dispute.noteKey) }}
              {{ t('bodyInfo.disputeLabel.furtherReading') }}:
              <template v-for="(id, i) in item.dispute.furtherReading" :key="id">
                <a :href="sourceOf(id).url" target="_blank" rel="noopener noreferrer">{{ sourceOf(id).title }}</a><span v-if="i < item.dispute.furtherReading.length - 1">, </span>
              </template>
            </p>
          </article>
        </section>

        <section aria-labelledby="sources-heading">
          <h2 id="sources-heading">{{ t('bodyInfo.page.sources') }}</h2>
          <ul class="sources">
            <li v-for="source in usedSources" :key="source.id">
              <a :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.title }}</a>
              — {{ source.publisher }}, {{ t('bodyInfo.page.retrievedOn', { date: formatDate(source.retrievedOn) }) }}
            </li>
          </ul>
        </section>

        <section v-if="image" aria-labelledby="credit-heading">
          <h2 id="credit-heading">{{ t('bodyInfo.page.imageCredit') }}</h2>
          <dl>
            <dt>{{ t('bodyInfo.page.creator') }}</dt><dd>{{ image.creator }}</dd>
            <dt>{{ t('bodyInfo.page.source') }}</dt>
            <dd><a :href="image.sourceUrl" target="_blank" rel="noopener noreferrer">{{ image.title }}</a></dd>
            <dt>{{ t('bodyInfo.page.licence') }}</dt><dd>{{ image.licence }}</dd>
            <dt>{{ t('bodyInfo.page.imageDate') }}</dt><dd>{{ image.imageDate }}</dd>
          </dl>
        </section>
      </template>

      <template v-else>
        <h1 id="body-heading">{{ t('bodyInfo.page.notFoundHeading') }}</h1>
        <p>{{ t('bodyInfo.page.notFoundText') }}</p>
        <RouterLink :to="`/${locale}/bodies`">{{ t('bodyInfo.page.allBodies') }}</RouterLink>
      </template>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink, useRoute } from 'vue-router';
import { getBodyInfo, matchEgg, SOURCES_BY_ID } from '../data/bodies';
import type { Fact, NumericFact, Source } from '../data/bodies';
import images from '../data/bodies/images.json';
import { normalizeLocaleForIntl } from '../utils/locale';

const { t, locale } = useI18n();
const route = useRoute();

const info = computed(() => getBodyInfo(String(route.params.slug)));
const image = computed(() => images.images.find(item => item.id === info.value?.imageId));
const egg = computed(() => (info.value ? matchEgg(info.value.slug, route.query) : undefined));
const bodyName = computed(() => (info.value ? t(`astronomy.bodyNames.${info.value.slug}`) : ''));
const intlLocale = computed(() => normalizeLocaleForIntl(locale.value));

const formatNumber = (value: number) => new Intl.NumberFormat(intlLocale.value).format(value);
const formatDate = (iso: string) =>
  new Intl.DateTimeFormat(intlLocale.value, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso));
const sourceOf = (id: string): Source => SOURCES_BY_ID.get(id) as Source;

const FIELDS = ['diameter', 'rotationPeriod', 'solarDay', 'orbitalPeriod', 'axialTilt', 'satellites', 'composition', 'discovery'] as const;

function formatMeasurement(value: number, unitKey: string) {
  const number = formatNumber(Math.abs(value));
  const unit = t(`bodyInfo.units.${unitKey}`);
  if (!unit) return number;
  return ['deg', 'C', '%'].includes(unitKey) ? `${number}${unit}` : `${number} ${unit}`;
}

function formatNumeric(fact: NumericFact) {
  if (fact.value === null) return t('bodyInfo.page.unknownValue');
  return formatMeasurement(fact.value, fact.unit);
}

function formatText(fact: Extract<Fact, { kind: 'text' }>, field: string) {
  if (!fact.textKey) return t('bodyInfo.page.unknownValue');
  if (field !== 'discovery') return t(fact.textKey);
  const parts = [t(fact.textKey)];
  if (fact.year) parts.push(t('bodyInfo.page.year', { year: fact.year }));
  if (fact.discoverers?.length) parts.push(t('bodyInfo.page.creditedTo', { names: fact.discoverers.join(', ') }));
  return parts.join(' · ');
}

const rows = computed(() => {
  const facts = info.value?.commonFacts;
  if (!facts) return [];
  return FIELDS.flatMap(field => {
    const fact = facts[field];
    if (!fact) return [];
    return [{
      field,
      fact,
      display: fact.kind === 'number' ? formatNumeric(fact) : formatText(fact, field),
      retrograde: fact.kind === 'number' && field === 'rotationPeriod' && fact.value !== null && fact.value < 0,
      alternates: fact.kind === 'number' ? (fact.alternates ?? []).filter(alt => alt.value !== fact.value) : []
    }];
  });
});

const latestAsOf = computed(() => {
  const dates = rows.value.map(row => row.fact.asOf).sort();
  return dates[dates.length - 1] ?? '';
});

const usedSources = computed(() => {
  const ids = new Set<string>();
  const add = (sources: string[], dispute?: { furtherReading: string[] }) => {
    sources.forEach(id => ids.add(id));
    dispute?.furtherReading.forEach(id => ids.add(id));
  };
  rows.value.forEach(row => add(row.fact.sources, row.fact.dispute));
  info.value?.features.forEach(item => add(item.sources, item.dispute));
  info.value?.notableMoons.forEach(item => add(item.sources, item.dispute));
  return [...ids].map(sourceOf).filter(Boolean);
});
</script>

<style scoped>
.body-page { width: 100%; height: 100%; overflow-y: auto; background: #05050f; padding: 2rem 1rem; box-sizing: border-box; }
.body-card { max-width: 860px; margin: 0 auto; color: #ccc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.5; }
.crumbs { display: flex; justify-content: space-between; gap: 1rem; font-size: 0.85rem; margin-bottom: 1rem; }
a { color: #7eb8f7; }
h1 { font-size: 1.8rem; font-weight: 500; color: #eee; margin: 0; }
h2 { font-size: 1rem; font-weight: 600; color: #aaa; text-transform: uppercase; letter-spacing: 0.08em; margin: 2rem 0 0.75rem; }
h3 { font-size: 1.05rem; color: #eee; margin: 0 0 0.25rem; }
.meta, .note { color: #aaa; font-size: 0.85rem; }
.note.block { display: block; margin-top: 0.25rem; }
.hero { margin: 1rem 0; }
.hero img { max-width: 100%; height: auto; border-radius: 8px; display: block; }
figcaption { font-size: 0.8rem; color: #999; margin-top: 0.4rem; }
table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
th, td { text-align: left; vertical-align: top; padding: 0.55rem 0.5rem; border-bottom: 1px solid #1e1e2e; }
thead th { color: #aaa; font-weight: 600; }
tbody th { color: #eee; font-weight: 500; }
.badge { display: inline-block; font-size: 0.72rem; padding: 0.1rem 0.5rem; border-radius: 999px; border: 1px solid #555; color: #ddd; white-space: nowrap; }
.badge.established { border-color: #4caf80; }
.badge.well-supported { border-color: #7eb8f7; }
.badge.contested { border-color: #e0a040; }
.badge.unknown, .badge.fiction { border-color: #999; }
.badge.realScience { border-color: #4caf80; }
.badge.history, .badge.historyMyth { border-color: #7eb8f7; }
.badge.culture { border-color: #b388e0; }
.item { padding: 0.75rem 0; border-bottom: 1px solid #1e1e2e; }
.item p { margin: 0.25rem 0; }
.dispute { font-size: 0.85rem; color: #bbb; border-left: 3px solid #e0a040; padding-left: 0.6rem; }
.sources { padding-left: 1.2rem; font-size: 0.85rem; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; font-size: 0.9rem; }
dt { color: #aaa; }
dd { margin: 0; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
