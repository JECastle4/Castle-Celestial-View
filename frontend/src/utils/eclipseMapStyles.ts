import Style from 'ol/style/Style';
import Stroke from 'ol/style/Stroke';
import Fill from 'ol/style/Fill';
import CircleStyle from 'ol/style/Circle';
import Text from 'ol/style/Text';
import type { FeatureLike } from 'ol/Feature';
import type { LunarContactName, VisibilityLayerId } from '@/types/eclipseMap.types';

export const LUNAR_CONTACT_ORDER: LunarContactName[] = ['p1', 'u1', 'u2', 'u3', 'u4', 'p4'];

// Shared with the legend so swatches always match the map.
export const LAYER_COLORS: Record<VisibilityLayerId, { stroke: string; fill?: string; dash?: number[]; width: number }> = {
  partial_envelope: { stroke: 'rgba(255, 190, 0, 0.9)', fill: 'rgba(255, 220, 0, 0.18)', width: 1.5 },
  umbral_path: { stroke: 'rgba(120, 0, 0, 0.9)', fill: 'rgba(160, 0, 0, 0.45)', width: 1 },
  northern_limit: { stroke: '#ff8c00', dash: [8, 6], width: 2 },
  southern_limit: { stroke: '#1e90ff', dash: [8, 6], width: 2 },
  central_line: { stroke: '#d00000', width: 2.5 },
  greatest_eclipse: { stroke: '#000000', fill: '#ffffff', width: 2 },
  lunar_any_visible: { stroke: 'rgba(30, 110, 200, 0.9)', fill: 'rgba(30, 110, 200, 0.18)', width: 1.5 },
  // Opaque enough to stay green over the three nested fills beneath it.
  lunar_all_visible: { stroke: 'rgba(0, 110, 40, 1)', fill: 'rgba(40, 170, 80, 0.6)', width: 2.5 },
  lunar_umbral_visible: { stroke: 'rgba(110, 50, 170, 0.9)', fill: 'rgba(120, 60, 180, 0.3)', width: 1.5 },
  lunar_totality_visible: { stroke: 'rgba(130, 0, 90, 0.95)', fill: 'rgba(150, 0, 100, 0.4)', width: 1.5 },
  moonrise_moonset_at_contacts: { stroke: '#555555', dash: [4, 4], width: 1.5 },
  sublunar_track: { stroke: '#111111', fill: '#ffd54a', width: 2 },
};

// Lunar regions nest (all-visible lies inside totality, inside umbral, inside any-visible),
// so each smaller region draws above the larger ones or it would be hidden.
const LAYER_Z_INDEX: Partial<Record<VisibilityLayerId, number>> = {
  lunar_any_visible: 1,
  lunar_umbral_visible: 2,
  lunar_totality_visible: 3,
  moonrise_moonset_at_contacts: 4,
  lunar_all_visible: 5,
  sublunar_track: 6,
  northern_limit: 4,
  southern_limit: 4,
  central_line: 5,
  greatest_eclipse: 10,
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
      radius: layer === 'sublunar_track' ? 4 : 7,
      fill: new Fill({ color: c.fill ?? '#ffffff' }),
      stroke: new Stroke({ color: c.stroke, width: c.width }),
    }),
    // Greatest-eclipse mark draws above lines; polygons below.
    zIndex: LAYER_Z_INDEX[layer] ?? 1,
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

export type ContactLabelResolver = (contact: string) => string | undefined;

const labelCache = new Map<string, Style>();

// Consecutive contacts alternate above and below the track so close pairs (such as a short totality's U2 and U3) do not overlap.
function contactLabelStyle(text: string, below: boolean): Style {
  const key = `${below ? 'below' : 'above'}:${text}`;
  const cached = labelCache.get(key);
  if (cached) return cached;
  const style = new Style({
    text: new Text({
      text,
      font: 'bold 12px system-ui, sans-serif',
      fill: new Fill({ color: '#111111' }),
      stroke: new Stroke({ color: '#ffffff', width: 3 }),
      offsetY: below ? 12 : -12,
    }),
    zIndex: (LAYER_Z_INDEX.sublunar_track ?? 1) + 1,
  });
  labelCache.set(key, style);
  return style;
}

/** Like visibilityStyle, but also labels the sub-lunar contact markers (P1, U1, ...) using `labelFor`. */
export function createVisibilityStyle(labelFor: ContactLabelResolver) {
  return (feature: FeatureLike): Style | Style[] | undefined => {
    const base = visibilityStyle(feature);
    const contact = feature.get('contact');
    const isMarker = feature.get('layer') === 'sublunar_track' && feature.getGeometry()?.getType() === 'Point';
    if (!base || !isMarker || typeof contact !== 'string') return base;
    const text = labelFor(contact);
    if (!text) return base;
    const order = LUNAR_CONTACT_ORDER.indexOf(contact as LunarContactName);
    return [base, contactLabelStyle(text, order % 2 === 1)];
  };
}
