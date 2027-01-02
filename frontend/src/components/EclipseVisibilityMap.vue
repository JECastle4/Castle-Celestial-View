<template>
  <div class="eclipse-map-wrapper">
    <span :id="`${instanceId}-desc`" class="sr-only">{{ t('eclipseMap.map.description') }}</span>
    <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</span>
    <div
      ref="mapContainer"
      class="eclipse-map"
      :class="`eclipse-map--${currentBasemap}`"
      role="application"
      :aria-label="t('eclipseMap.map.ariaLabel')"
      :aria-describedby="`${instanceId}-desc`"
      tabindex="0"
      data-testid="eclipse-map"
    ></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import 'ol/ol.css';
import Map from 'ol/Map';
import View from 'ol/View';
import Collection from 'ol/Collection';
import Control from 'ol/control/Control';
import Zoom from 'ol/control/Zoom';
import Attribution from 'ol/control/Attribution';
import TileLayer from 'ol/layer/Tile';
import ImageLayer from 'ol/layer/Image';
import VectorLayer from 'ol/layer/Vector';
import type BaseLayer from 'ol/layer/Base';
import OSM from 'ol/source/OSM';
import ImageWMS from 'ol/source/ImageWMS';
import VectorSource from 'ol/source/Vector';
import GeoJSON from 'ol/format/GeoJSON';
import { createEmpty, isEmpty, extend } from 'ol/extent';
import type { MapViewId, VisibilityGeometry } from '@/types/eclipseMap.types';
import {
  GIBS_ATTRIBUTION,
  GIBS_EXTENT,
  GIBS_LAYER,
  WORLD_EXTENT,
  fitPadding,
  VIEW_DEFINITIONS,
  VIEW_IDS,
  getViewProjection,
} from '@/utils/eclipseMapViews';
import { clipFeaturesToBand } from '@/utils/eclipseMapGeometry';
import { createVisibilityStyle } from '@/utils/eclipseMapStyles';

const props = defineProps<{
  geometry: VisibilityGeometry;
  view: MapViewId;
}>();
const emit = defineEmits<{ 'update:view': [view: MapViewId] }>();

const { t, te, locale } = useI18n();
const instanceId = `eclipse-map-${useId()}`;
const mapContainer = ref<HTMLDivElement | null>(null);
const announcement = ref('');
const currentBasemap = computed(() => VIEW_DEFINITIONS[props.view].basemap);

const visibilityStyle = createVisibilityStyle((contact) => {
  const key = `eclipseMap.contacts.labels.${contact}`;
  return te(key) ? t(key) : undefined;
});

let map: Map | null = null;
let vectorLayer: VectorLayer | null = null;
let viewButtons: Partial<Record<MapViewId, HTMLButtonElement>> = {};
let viewGroup: HTMLElement | null = null;

function createViewControl(): Control {
  const element = document.createElement('div');
  element.className = 'ol-control ol-view-tool';
  viewGroup = document.createElement('div');
  viewGroup.setAttribute('role', 'group');
  element.appendChild(viewGroup);
  viewButtons = {};
  for (const id of VIEW_IDS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = id;
    button.addEventListener('click', () => {
      if (id !== props.view) emit('update:view', id);
    });
    viewGroup.appendChild(button);
    viewButtons[id] = button;
  }
  syncViewControl();
  return new Control({ element });
}

// Labels and the mutually exclusive pressed state follow the i18n locale and selected view.
function syncViewControl() {
  viewGroup?.setAttribute('aria-label', t('eclipseMap.views.ariaLabel'));
  for (const id of VIEW_IDS) {
    const button = viewButtons[id];
    if (!button) continue;
    button.textContent = t(`eclipseMap.views.${id}`);
    button.setAttribute('aria-pressed', String(id === props.view));
  }
}

function buildBasemap(view: MapViewId): BaseLayer {
  const def = VIEW_DEFINITIONS[view];
  if (def.basemap === 'osm') return new TileLayer({ source: new OSM() });
  const source = new ImageWMS({
    url: def.gibsUrl,
    params: { LAYERS: GIBS_LAYER, FORMAT: 'image/jpeg', VERSION: '1.3.0' },
    projection: def.projection,
    crossOrigin: 'anonymous',
    attributions: GIBS_ATTRIBUTION,
  });
  // The first image can arrive after the view was refitted; repaint once it is available.
  source.on('imageloadend', () => map?.render());
  return new ImageLayer({
    // Imagery only covers the central ~4000 km; outside it the plain background shows.
    extent: GIBS_EXTENT,
    source,
  });
}

// Exposes the fitted extents so end-to-end tests can assert the data is inside the viewport.
function publishFit(data: number[] | null, visible: number[]) {
  const el = mapContainer.value;
  if (!el) return;
  el.dataset.dataExtent = data ? JSON.stringify(data) : '';
  el.dataset.visibleExtent = JSON.stringify(visible);
}

function applyView(view: MapViewId) {
  if (!map) return;
  const def = VIEW_DEFINITIONS[view];
  const projection = getViewProjection(view);

  // Vector coordinates are canonical lon/lat; rebuild them for each projection.
  const features = new GeoJSON().readFeatures(
    { type: 'FeatureCollection', features: clipFeaturesToBand(props.geometry, def.band) },
    { dataProjection: 'EPSG:4326', featureProjection: projection }
  );
  const source = new VectorSource({ features });
  const vector = new VectorLayer({ source, style: visibilityStyle });
  vectorLayer = vector;

  const isPolar = def.basemap === 'gibs';
  const mapView = new View({
    projection,
    center: [0, 0],
    zoom: isPolar ? 1 : 2,
    minZoom: 0,
    multiWorld: !isPolar,
    extent: isPolar ? def.extent : undefined,
    constrainOnlyCenter: isPolar,
  });
  map.setLayers(new Collection<BaseLayer>([buildBasemap(view), vector]));
  map.setView(mapView);
  map.updateSize();

  const dataExtent = createEmpty();
  source.getFeatures().forEach((f) => {
    const g = f.getGeometry();
    if (g) extend(dataExtent, g.getExtent());
  });
  const hasData = !isEmpty(dataExtent) && dataExtent.every(Number.isFinite);
  const fitExtent = hasData ? dataExtent : isPolar ? GIBS_EXTENT : WORLD_EXTENT;
  const fitToData = () => {
    const size = map?.getSize();
    mapView.fit(fitExtent, { padding: fitPadding(size), maxZoom: hasData ? (isPolar ? 8 : 6) : undefined, size });
    fitState = { view: mapView, center: mapView.getCenter(), resolution: mapView.getResolution() };
    publishFit(hasData ? dataExtent : null, mapView.calculateExtent(size));
  };
  refit = fitToData;
  fitToData();
  syncViewControl();
  announcement.value = t('eclipseMap.map.viewAnnounce', { view: t(`eclipseMap.views.${view}`) });
}

onMounted(() => {
  map = new Map({
    target: mapContainer.value ?? undefined,
    controls: [
      new Zoom(),
      createViewControl(),
      new Attribution({ collapsible: false }),
    ],
  });
  applyView(props.view);
  // The container may be laid out after mount or resized (rotation, small screens); refit until the user pans or zooms.
  resizeObserver = new ResizeObserver(() => {
    if (!map) return;
    map.updateSize();
    if (isUntouched()) refit?.();
  });
  if (mapContainer.value) resizeObserver.observe(mapContainer.value);
});

let resizeObserver: ResizeObserver | null = null;
let refit: (() => void) | null = null;
let fitState: { view: View; center?: number[]; resolution?: number } | null = null;

// True while the view is still exactly where the last automatic fit left it.
function isUntouched(): boolean {
  const current = map?.getView();
  if (!current || !fitState || current !== fitState.view) return false;
  const center = current.getCenter();
  return current.getResolution() === fitState.resolution && center?.[0] === fitState.center?.[0] && center?.[1] === fitState.center?.[1];
}

watch(() => props.view, (view) => applyView(view));
watch(() => props.geometry, () => applyView(props.view));
watch(() => t('eclipseMap.views.ariaLabel') + VIEW_IDS.map((id) => t(`eclipseMap.views.${id}`)).join(), syncViewControl);
// Contact labels are drawn on the canvas, so redraw them when the language changes.
watch(locale, () => vectorLayer?.changed());

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  map?.setTarget(undefined);
  map = null;
  vectorLayer = null;
});
</script>

<style scoped>
.eclipse-map-wrapper {
  position: relative;
  width: 100%;
  height: 100%;
}

.eclipse-map {
  width: 100%;
  height: 100%;
  border: 1px solid #ccc;
}

/* Plain background outside the polar imagery's coverage */
.eclipse-map--gibs {
  background: #0b1a2b;
}

.eclipse-map--osm {
  background: #aad3df;
}

/* global-map-fix.css pins .ol-viewport to 400px for BaseMap; this map fills its frame. */
.eclipse-map :deep(.ol-viewport) {
  height: 100% !important;
  min-height: 0 !important;
}

.eclipse-map:focus-visible {
  outline: 2px solid #0078d4;
  outline-offset: 2px;
}

.eclipse-map :deep(.ol-view-tool) {
  top: 8px;
  right: 8px;
  left: auto;
  padding: 2px;
  background: rgba(255, 255, 255, 0.92);
}

.eclipse-map :deep(.ol-view-tool button) {
  display: inline-block;
  width: auto;
  min-width: 24px;
  min-height: 24px;
  height: auto;
  margin: 1px;
  padding: 4px 10px;
  font-size: 0.85rem;
  color: #222;
  background: #e8e8e8;
  border-radius: 2px;
}

.eclipse-map :deep(.ol-view-tool button[aria-pressed='true']) {
  color: #fff;
  background: #0b5cad;
}

/* Keep the view switcher clear of the zoom buttons on narrow phones. */
@media (max-width: 420px) {
  .eclipse-map :deep(.ol-view-tool) {
    max-width: calc(100% - 56px);
  }
  .eclipse-map :deep(.ol-view-tool button) {
    padding: 4px 6px;
    font-size: 0.78rem;
  }
}

.eclipse-map :deep(.ol-attribution) {
  max-width: 90%;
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
</style>
