<template>
  <section class="legend" aria-labelledby="eclipse-map-legend-title">
    <h2 id="eclipse-map-legend-title">{{ t('eclipseMap.legend.title') }}</h2>
    <ul>
      <li v-for="layer in layers" :key="layer">
        <span
          class="swatch"
          :class="{ line: isLine(layer), point: layer === 'greatest_eclipse' }"
          :style="swatchStyle(layer)"
          aria-hidden="true"
        ></span>
        {{ t(`eclipseMap.legend.${layer}`) }}
      </li>
      <li v-if="layers.includes('sublunar_track')" class="contacts" data-testid="legend-sublunar-contacts">
        <span class="contacts-intro">
          <span class="swatch point small" :style="contactMarkerStyle" aria-hidden="true"></span>
          {{ t('eclipseMap.legend.sublunar_contacts') }}
        </span>
        <ul v-if="contactRows.length" class="contact-list">
          <li v-for="row in contactRows" :key="row.name" :data-contact="row.name">
            <strong>{{ row.label }}</strong> {{ row.description }}
          </li>
        </ul>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { LunarContactName, VisibilityLayerId } from '@/types/eclipseMap.types';
import { LAYER_COLORS, LUNAR_CONTACT_ORDER } from '@/utils/eclipseMapStyles';
import { normalizeLocaleForIntl } from '@/utils/locale';

const props = defineProps<{
  layers: VisibilityLayerId[];
  contacts?: Partial<Record<LunarContactName, string | null>> | null;
}>();
const { t, locale } = useI18n();

function formatContactTime(value: string): string {
  const parsed = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  return new Intl.DateTimeFormat(normalizeLocaleForIntl(locale.value), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(parsed);
}

// Explains the P1/U1... labels drawn beside the track's markers; only contacts this eclipse has are listed.
const contactRows = computed(() =>
  LUNAR_CONTACT_ORDER.filter((name) => props.contacts?.[name]).map((name) => {
    const meaning = t(`eclipseMap.contacts.meanings.${name}`);
    const time = formatContactTime(props.contacts![name]!);
    return {
      name,
      label: t(`eclipseMap.contacts.labels.${name}`),
      description: time ? t('eclipseMap.contacts.entry', { meaning, time }) : meaning,
    };
  })
);

const LINES: VisibilityLayerId[] = [
  'central_line',
  'northern_limit',
  'southern_limit',
  'moonrise_moonset_at_contacts',
  'sublunar_track',
];
const isLine = (layer: VisibilityLayerId) => LINES.includes(layer);

function swatchStyle(layer: VisibilityLayerId) {
  const c = LAYER_COLORS[layer];
  if (isLine(layer)) {
    return { borderTop: `${c.width}px ${c.dash ? 'dashed' : 'solid'} ${c.stroke}` };
  }
  return { background: c.fill ?? 'transparent', border: `${Math.max(1, c.width)}px solid ${c.stroke}` };
}

// The track's contact markers share its colours (see eclipseMapStyles).
const contactMarkerStyle = {
  background: LAYER_COLORS.sublunar_track.fill,
  border: `${LAYER_COLORS.sublunar_track.width}px solid ${LAYER_COLORS.sublunar_track.stroke}`,
};
</script>

<style scoped>
.legend h2 {
  font-size: 1rem;
  margin: 0 0 0.4rem;
}

.legend ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.3rem;
}

.legend li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.legend li.contacts {
  display: block;
}

.contacts-intro {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.legend .contact-list {
  gap: 0.15rem;
  margin: 0.25rem 0 0 calc(14px + 0.5rem);
  font-size: 0.9em;
}

.legend .contact-list li {
  display: block;
}

.swatch {
  display: inline-block;
  width: 28px;
  height: 14px;
  box-sizing: border-box;
  flex: none;
}

.swatch.line {
  height: 0;
}

.swatch.point {
  width: 14px;
  border-radius: 50%;
}

.swatch.point.small {
  width: 10px;
  height: 10px;
  margin: 0 2px;
}
</style>
