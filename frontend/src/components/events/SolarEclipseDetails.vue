<template>
  <p v-if="event.classification_warning" class="error-message" role="status">
    {{ t('events.solar.accuracyWarning') }}
  </p>
  <dl class="eclipse-details">
    <div v-if="event.greatest_eclipse_time" class="detail-row">
      <dt>{{ t('events.solar.greatestEclipse') }}</dt>
      <dd :aria-label="`${t('events.solar.greatestEclipse')}: ${formatTime(event.greatest_eclipse_time)}`">{{ formatTime(event.greatest_eclipse_time) }}</dd>
    </div>
    <div v-if="event.size_ratio != null" class="detail-row">
      <dt>{{ t('events.solar.sizeRatio') }}</dt>
      <dd>{{ event.size_ratio.toFixed(4) }}</dd>
    </div>
  </dl>

  <a :href="mapHref" class="map-link" target="_blank" rel="noopener" data-testid="show-map-link">
    <i class="fa fa-sun" aria-hidden="true"></i>
    {{ t('eclipseMap.showMap') }}
    <span class="sr-only">{{ t('eclipseMap.opensNewTab') }}</span>
  </a>

  <div v-if="loading" class="loading-spinner">
    <i class="fa fa-spinner fa-spin" aria-hidden="true" style="margin-right: 0.5em;"></i>
    {{ t('events.loadingContactTimes') }}
  </div>

  <div v-if="error" class="error-message">
    {{ error }}
  </div>

  <template v-if="event.contact_times && contactKeys.length > 0 && !loading">
    <h3 class="details-heading">{{ t('events.solar.contactTimes') }}</h3>
    <dl class="eclipse-details">
      <div v-for="key in contactKeys" :key="key" class="detail-row">
        <dt>{{ t(`events.solar.${labelKey(key)}`) }}</dt>
        <dd :aria-label="`${t(`events.solar.${labelKey(key)}`)}:${formatTime(event.contact_times[key]!)}`">{{ formatTime(event.contact_times[key]!) }}</dd>
      </div>
    </dl>
  </template>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import type { AstronomicalEvent } from '@/types/api.types';
import { normalizeLocaleForIntl } from '@/utils/locale';
import { eventMapId } from '@/composables/useEclipseVisibilityMap';

const props = defineProps<{
  event: AstronomicalEvent;
  loading?: boolean;
  error?: string | null;
}>();

const { t, locale } = useI18n();

const router = useRouter();

// The events list resets on Back, so the map opens in a new tab.
const mapHref = computed(() => {
  const revision = props.event.classification_revision;
  const query = revision ? `?revision=${encodeURIComponent(revision)}` : '';
  return router.resolve(`/${locale.value}/events/${eventMapId(props.event)}/map${query}`).href;
});

// Ordered chronologically; keys match api.services.eclipse_contact_times output
const CONTACT_ORDER = [
  'eclipse_begins',
  'central_phase_begins',
  'central_phase_ends',
  'eclipse_ends',
];

const LABEL_KEYS: Record<string, string> = {
  eclipse_begins: 'eclipseBegins',
  central_phase_begins: 'centralPhaseBegins',
  central_phase_ends: 'centralPhaseEnds',
  eclipse_ends: 'eclipseEnds',
};

function labelKey(key: string): string {
  return LABEL_KEYS[key];
}

// Only rendered when the template's v-if="event.contact_times" is truthy.
const contactKeys = computed(() => {
  const times = props.event.contact_times!;
  return CONTACT_ORDER.filter((key) => times[key]);
});

function formatTime(value: string): string {
  // Backend returns astropy Time.iso strings: "YYYY-MM-DD HH:MM:SS.sss" (UTC, space-separated)
  const parsed = new Date(`${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(parsed.getTime())) return value;
  const intlLocale = normalizeLocaleForIntl(locale.value);
  return new Intl.DateTimeFormat(intlLocale, { timeStyle: 'medium' }).format(parsed);
}
</script>

<style scoped>
.eclipse-details {
  margin: 0;
}

.details-heading {
  font-size: 0.85rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #aaa;
  margin: 0.75rem 0 0.4rem 0;
}

.detail-row {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.2rem 0;
  border-bottom: 1px dashed #333;
}

.detail-row dt {
  color: #aaa;
}

.detail-row dd {
  margin: 0;
  font-weight: 600;
  color: #fff;
}

.map-link {
  display: inline-block;
  margin-top: 0.75rem;
  color: #8ec5ff;
  font-weight: 600;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.loading-spinner {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.75rem 0;
  color: #888;
  font-size: 0.9rem;
}

.error-message {
  padding: 0.75rem;
  background: #3d2424;
  border: 1px solid #8b4545;
  border-radius: 4px;
  color: #ff9999;
  font-size: 0.85rem;
  margin: 0.5rem 0;
}
</style>
