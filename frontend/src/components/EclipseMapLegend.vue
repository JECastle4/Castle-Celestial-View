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
    </ul>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { VisibilityLayerId } from '@/types/eclipseMap.types';
import { LAYER_COLORS } from '@/utils/eclipseMapStyles';

defineProps<{ layers: VisibilityLayerId[] }>();
const { t } = useI18n();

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
</style>
