<template>
  <div class="eclipse-map-view">
    <AppHeader :hasData="false" selectedBody="" currentMode="eclipses" @select-mode="onSelectMode" />
    <main class="map-content">
      <button type="button" class="back-link" @click="goBack">
        <i class="fa fa-arrow-left" aria-hidden="true"></i>
        {{ t('eclipseMap.backToEvents') }}
      </button>
      <h1>{{ t('eclipseMap.title') }}</h1>

      <p v-if="state === 'loading'" class="status" role="status">
        <i class="fa fa-spinner fa-spin" aria-hidden="true"></i>
        {{ t('eclipseMap.loading') }}
      </p>

      <div v-else-if="state === 'error'" class="status error" role="alert">
        <p>{{ t('eclipseMap.loadError') }} {{ errorKind && errorKind !== 'failed' ? t(`eclipseMap.${errorKind}`) : '' }}</p>
        <button type="button" @click="reload">{{ t('eclipseMap.retry') }}</button>
      </div>

      <p v-else-if="state === 'unsupported'" class="status" role="status" data-testid="map-unsupported">
        {{ t('eclipseMap.unsupported', { start: SUPPORTED_RANGE.start, end: SUPPORTED_RANGE.end }) }}
      </p>

      <p v-else-if="state === 'notEclipse'" class="status" role="status" data-testid="map-not-eclipse">
        {{ t('eclipseMap.notEclipse') }}
      </p>

      <template v-else-if="response && response.geometry">
        <p v-if="revisionRefreshed" class="status" role="status">{{ t('eclipseMap.revisionRefreshed') }}</p>
        <p v-if="summaryText" class="summary">{{ summaryText }}</p>
        <p v-if="magnitudeText" class="summary" data-testid="map-magnitudes">{{ magnitudeText }}</p>
        <p v-if="partialOnly" class="status" role="status" data-testid="map-partial-only">
          {{ t('eclipseMap.partialOnly') }}
        </p>
        <ul v-if="reasonTexts.length" class="status reasons" data-testid="map-layer-reasons">
          <li v-for="text in reasonTexts" :key="text">{{ text }}</li>
        </ul>
        <div class="map-layout">
          <div class="map-frame">
            <EclipseVisibilityMap :geometry="response.geometry" :view="view" @update:view="setView" />
          </div>
          <aside class="map-side">
            <EclipseMapLegend :layers="availableLayers" :contacts="response.event.contacts" />
            <p v-if="isLunar" class="note" data-testid="map-horizon-note">{{ t('eclipseMap.lunarHorizonNote') }}</p>
            <p class="note">{{ isPolarView ? t('eclipseMap.map.polarNote') : t('eclipseMap.map.mercatorNote') }}</p>
            <p v-if="timeModelText" class="note">{{ timeModelText }}</p>
            <ul v-if="warningTexts.length" class="notices" data-testid="map-warnings" :aria-label="t('eclipseMap.warnings.title')">
              <li v-for="(text, i) in warningTexts" :key="i" class="note">{{ text }}</li>
            </ul>
          </aside>
        </div>
      </template>
    </main>
    <AppFooter />
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import AppHeader from '@/components/Header.vue';
import AppFooter from '@/components/Footer.vue';
import EclipseMapLegend from '@/components/EclipseMapLegend.vue';
import { useEclipseVisibilityMap } from '@/composables/useEclipseVisibilityMap';
import { SUPPORTED_RANGE, type MapViewId, type VisibilityLayerId } from '@/types/eclipseMap.types';
import { defaultViewFor, isMapViewId, VIEW_DEFINITIONS } from '@/utils/eclipseMapViews';
import { formatCoordinates } from '@/utils/eclipseMapFormat';
import { normalizeLocaleForIntl } from '@/utils/locale';

// OpenLayers is large; load it only when a map is shown.
const EclipseVisibilityMap = defineAsyncComponent(() => import('@/components/EclipseVisibilityMap.vue'));

const { t, te, locale } = useI18n();
const route = useRoute();
const router = useRouter();

const eventId = computed(() => String(route.params.eventId ?? ''));
const revision = computed(() => (typeof route.query.revision === 'string' ? route.query.revision : undefined));
const { state, response, errorKind, revisionRefreshed, reload } = useEclipseVisibilityMap(eventId, revision);

const view = computed<MapViewId>(() => {
  const requested = route.query.view;
  if (isMapViewId(requested)) return requested;
  return defaultViewFor(response.value?.view_hints ?? null);
});
const isPolarView = computed(() => VIEW_DEFINITIONS[view.value].basemap === 'gibs');

const availableLayers = computed<VisibilityLayerId[]>(() =>
  (response.value?.layers ?? []).filter((l) => l.available).map((l) => l.layer)
);
const isLunar = computed(() => response.value?.event.kind === 'lunar');
const partialOnly = computed(() => !isLunar.value && response.value?.event.global_eclipse_type === 'PARTIAL');

// Only lunar layers explain why they are missing; solar behaviour is unchanged.
const reasonTexts = computed(() => {
  if (!isLunar.value) return [];
  const reasons = (response.value?.layers ?? [])
    .filter((l) => !l.available && l.reason && te(`eclipseMap.layerReasons.${l.reason}`))
    .map((l) => t(`eclipseMap.layerReasons.${l.reason}`));
  return [...new Set(reasons)];
});

const magnitudeText = computed(() => {
  const event = response.value?.event;
  if (!isLunar.value || event?.umbral_magnitude == null || event.penumbral_magnitude == null) return '';
  return t('eclipseMap.lunarMagnitudes', {
    umbral: event.umbral_magnitude.toFixed(3),
    penumbral: event.penumbral_magnitude.toFixed(3),
  });
});

const summaryText = computed(() => {
  const event = response.value?.event;
  if (!event?.global_eclipse_type) return '';
  const intl = normalizeLocaleForIntl(locale.value);
  const type = t(`eclipseMap.types.${event.global_eclipse_type}`);
  const raw = event.greatest_eclipse_utc?.replace(' ', 'T');
  const parsed = raw ? new Date(/(Z|[+-]\d\d:?\d\d)$/.test(raw) ? raw : `${raw}Z`) : null;
  const time = parsed && !Number.isNaN(parsed.getTime())
    ? new Intl.DateTimeFormat(intl, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }).format(parsed) + ' UTC'
    : '';
  const place = event.greatest_eclipse
    ? ' ' + t(isLunar.value ? 'eclipseMap.lunarGreatestLocation' : 'eclipseMap.greatestLocation', {
        location: formatCoordinates(event.greatest_eclipse.lat, event.greatest_eclipse.lon, locale.value, t),
      })
    : '';
  return t(isLunar.value ? 'eclipseMap.lunarSummary' : 'eclipseMap.summary', { type, time }) + place;
});

// Two significant figures: an uncertainty is only an estimate.
function formatUncertainty(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  return new Intl.NumberFormat(normalizeLocaleForIntl(locale.value), { maximumSignificantDigits: 2 }).format(value);
}

const timeModelText = computed(() => {
  const model = response.value?.time_model;
  if (!model) return '';
  return t('eclipseMap.timeModel', {
    ephemeris: model.ephemeris,
    deltaT: model.delta_t_seconds,
    uncertainty: formatUncertainty(model.delta_t_uncertainty_seconds),
    source: t(`eclipseMap.deltaTSource.${model.delta_t_source}`),
  });
});

const warningTexts = computed(() =>
  (response.value?.warnings ?? []).map((w) => {
    const key = `eclipseMap.warnings.${w.code}`;
    const d = w.detail ?? {};
    return te(key)
      ? t(key, {
          uncertainty: formatUncertainty(d.uncertainty_seconds),
          sequence: Array.isArray(d.sequence) ? d.sequence.join(' → ') : String(d.sequence ?? ''),
        })
      : t('eclipseMap.warnings.unknown', { code: w.code });
  })
);

function setView(next: MapViewId) {
  router.replace({ query: { ...route.query, view: next } });
}

function goBack() {
  if (window.history.state?.back) router.back();
  else router.push(`/${locale.value}/events`);
}

function onSelectMode(mode: 'solarSystem' | 'eclipses') {
  if (mode === 'solarSystem') router.push(`/${locale.value}/`);
  else router.push(`/${locale.value}/events`);
}
</script>

<style scoped>
.eclipse-map-view {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.map-content {
  flex: 1;
  padding: 1rem 1.5rem;
  max-width: 1400px;
  width: 100%;
  margin: 0 auto;
  box-sizing: border-box;
}

.back-link {
  background: none;
  border: none;
  color: inherit;
  text-decoration: underline;
  cursor: pointer;
  padding: 0.25rem 0;
  font-size: 1rem;
}

.status.error button {
  margin-top: 0.5rem;
}

.map-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 1rem;
}

.map-frame {
  height: min(70vh, 720px);
  min-height: 360px;
}

.notices {
  list-style: none;
  margin: 0;
  padding: 0;
}

.reasons {
  margin: 0.5rem 0;
  padding-left: 1.25rem;
}

.note {
  font-size: 0.85rem;
  opacity: 0.85;
}

@media (max-width: 800px) {
  .map-layout {
    grid-template-columns: 1fr;
  }
  .map-frame {
    height: 65vh;
    height: min(65dvh, 560px);
    min-height: 320px;
  }
}
</style>
