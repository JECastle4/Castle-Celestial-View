import Style from 'ol/style/Style';
import Stroke from 'ol/style/Stroke';
import Fill from 'ol/style/Fill';
import CircleStyle from 'ol/style/Circle';
import type { FeatureLike } from 'ol/Feature';
import type { VisibilityLayerId } from '@/types/eclipseMap.types';

// Shared with the legend so swatches always match the map.
export const LAYER_COLORS: Record<VisibilityLayerId, { stroke: string; fill?: string; dash?: number[]; width: number }> = {
  partial_envelope: { stroke: 'rgba(255, 190, 0, 0.9)', fill: 'rgba(255, 220, 0, 0.18)', width: 1.5 },
  umbral_path: { stroke: 'rgba(120, 0, 0, 0.9)', fill: 'rgba(160, 0, 0, 0.45)', width: 1 },
  northern_limit: { stroke: '#ff8c00', dash: [8, 6], width: 2 },
  southern_limit: { stroke: '#1e90ff', dash: [8, 6], width: 2 },
  central_line: { stroke: '#d00000', width: 2.5 },
  greatest_eclipse: { stroke: '#000000', fill: '#ffffff', width: 2 },
};

type Part = 'full' | 'fill' | 'outline';
const styleCache = new Map<string, Style>();

function styleFor(layer: VisibilityLayerId, part: Part): Style {
  const key = `${layer}:${part}`;
  const cached = styleCache.get(key);
  if (cached) return cached;
  const c = LAYER_COLORS[layer];
  const style = new Style({
    stroke: part === 'fill' ? undefined : new Stroke({ color: c.stroke, width: c.width, lineDash: c.dash }),
    fill: c.fill && part !== 'outline' ? new Fill({ color: c.fill }) : undefined,
    image: new CircleStyle({
      radius: 7,
      fill: new Fill({ color: c.fill ?? '#ffffff' }),
      stroke: new Stroke({ color: c.stroke, width: c.width }),
    }),
    // Greatest-eclipse mark draws above lines; polygons below.
    zIndex: layer === 'greatest_eclipse' ? 10 : layer === 'central_line' ? 5 : layer.endsWith('limit') ? 4 : 1,
  });
  styleCache.set(key, style);
  return style;
}

export function visibilityStyle(feature: FeatureLike): Style | undefined {
  const layer = feature.get('layer') as VisibilityLayerId | undefined;
  if (!layer || !(layer in LAYER_COLORS)) return undefined;
  // Polygon strokes come from companion outline features, which skip artificial cut edges.
  const type = feature.getGeometry()?.getType();
  const isPolygon = type === 'Polygon' || type === 'MultiPolygon';
  return styleFor(layer, feature.get('outline') ? 'outline' : isPolygon ? 'fill' : 'full');
}
