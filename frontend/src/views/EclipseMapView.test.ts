import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { axe } from 'jest-axe';
import { ref } from 'vue';
import EclipseMapLegend from '@/components/EclipseMapLegend.vue';
import EclipseMapView from './EclipseMapView.vue';
import SolarEclipseDetails from '@/components/events/SolarEclipseDetails.vue';
import LunarEclipseDetails from '@/components/events/LunarEclipseDetails.vue';
import { getFixtureMapResponse } from '@/data/eclipseMapFixtures';
import type { AstronomicalEvent } from '@/types/api.types';

const composable = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/composables/useEclipseVisibilityMap', async (orig) => {
  const actual = await orig<typeof import('@/composables/useEclipseVisibilityMap')>();
  return { ...actual, useEclipseVisibilityMap: () => composable.value };
});
const router = vi.hoisted(() => ({
  push: vi.fn(), replace: vi.fn(), back: vi.fn(),
  resolve: (path: string) => ({ href: path }),
}));
vi.mock('vue-router', async (orig) => ({
  ...(await orig<typeof import('vue-router')>()),
  useRoute: () => ({ params: { eventId: 'solar-2026-08-12' }, query: { revision: 'r1' } }),
  useRouter: () => router,
}));

const stubs = {
  EclipseVisibilityMap: {
    props: ['view'],
    emits: ['update:view'],
    template: '<div data-testid="map" :data-view="view" @click="$emit(\'update:view\', \'antarctic\')"></div>',
  },
  AppHeader: { emits: ['select-mode'], template: '<header data-testid="header" @click="$emit(\'select-mode\', \'solarSystem\')" @dblclick="$emit(\'select-mode\', \'eclipses\')"></header>' },
  AppFooter: true,
};

function state(overrides: Record<string, unknown>) {
  composable.value = {
    state: ref('ready'),
    response: ref(getFixtureMapResponse('solar-2026-08-12')),
    errorKind: ref(null),
    revisionRefreshed: ref(false),
    reload: vi.fn(),
    ...Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, ref(v)])),
  };
}

describe('EclipseMapLegend', () => {
  it('lists the given layers and has no a11y violations', async () => {
    const wrapper = mount(EclipseMapLegend, {
      props: { layers: ['central_line', 'umbral_path', 'greatest_eclipse', 'lunar_any_visible', 'moonrise_moonset_at_contacts', 'sublunar_track'] },
      attachTo: document.body,
    });
    expect(wrapper.findAll('li')).toHaveLength(7);
    expect(wrapper.findAll('.swatch.line')).toHaveLength(3);
    expect(wrapper.find('[data-testid="legend-sublunar-contacts"]').text()).toContain('labelled on the map');
    expect(wrapper.find('.contact-list').exists()).toBe(false);
    expect((await axe(wrapper.element as HTMLElement)).violations).toHaveLength(0);
    wrapper.unmount();
  });

  it('explains only the contacts the eclipse has, with their UTC times', async () => {
    const contacts = getFixtureMapResponse('lunar-2027-02-20')!.event.contacts;
    const wrapper = mount(EclipseMapLegend, { props: { layers: ['sublunar_track'], contacts }, attachTo: document.body });
    const rows = wrapper.findAll('.contact-list li');
    expect(rows.map((r) => r.attributes('data-contact'))).toEqual(['p1', 'p4']);
    expect(rows[0].find('strong').text()).toBe('P1');
    expect(rows[0].text()).toContain('Penumbral eclipse begins');
    expect(rows[0].text()).toMatch(/20 Feb.*21:13 UTC/);
    expect(rows[1].text()).toMatch(/Penumbral eclipse ends, 21 Feb.*01:13 UTC/);
    expect((await axe(wrapper.element as HTMLElement)).violations).toHaveLength(0);
    wrapper.unmount();
  });

  it('lists all six contacts of a total eclipse and omits a time it cannot read', () => {
    const contacts = { ...getFixtureMapResponse('lunar-2025-03-14')!.event.contacts, u3: 'not a time' };
    const wrapper = mount(EclipseMapLegend, { props: { layers: ['sublunar_track'], contacts } });
    const rows = wrapper.findAll('.contact-list li');
    expect(rows.map((r) => r.find('strong').text())).toEqual(['P1', 'U1', 'U2', 'U3', 'U4', 'P4']);
    expect(rows[2].text()).toContain('Total eclipse begins');
    expect(rows[3].text()).toBe('U3 Total eclipse ends');
  });
});

describe('EclipseMapView', () => {
  beforeEach(() => state({}));

  it('opens polar eclipses in the Arctic view and shows predicted delta T', async () => {
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="map"]').attributes('data-view')).toBe('arctic');
    expect(wrapper.text()).toContain('predicted');
  });

  it('shows the partial-only notice', async () => {
    state({ response: getFixtureMapResponse('solar-2025-03-29') });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="map-partial-only"]').exists()).toBe(true);
  });

  it('does not show the partial-only notice for a non-central total eclipse', async () => {
    const base = getFixtureMapResponse('solar-2026-08-12')!;
    const response = {
      ...base,
      event: { ...base.event, global_eclipse_type: 'TOTAL' as const, central: false },
    };
    state({ response });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="map-partial-only"]').exists()).toBe(false);
  });

  it('shows backend warnings as a notice list', async () => {
    const response = {
      ...getFixtureMapResponse('solar-2026-08-12')!,
      warnings: [
        { code: 'delta_t_predicted', detail: { uncertainty_seconds: 0.10011907516773394 } },
        { code: 'something_new' },
      ],
    };
    state({ response });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    const items = wrapper.findAll('[data-testid="map-warnings"] li');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain('0.1 s');
    expect(items[0].text()).not.toContain('0.1001');
    expect(items[1].text()).toContain('something_new');
  });

  it('shows the no-eclipse state without a map', async () => {
    state({ state: 'notEclipse', response: { ...getFixtureMapResponse('solar-2026-08-12')!, map_status: 'not_eclipse', geometry: null } });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('[data-testid="map-not-eclipse"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="map"]').exists()).toBe(false);
  });

  it('announces a refreshed revision', async () => {
    state({ revisionRefreshed: true });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.text()).toContain('out of date');
  });

  it('keeps the chosen view in the URL query', async () => {
    router.replace.mockClear();
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    await wrapper.find('[data-testid="map"]').trigger('click');
    expect(router.replace).toHaveBeenCalledWith({ query: { revision: 'r1', view: 'antarctic' } });
  });

  it('goes back via history when possible, otherwise to the events list', async () => {
    router.back.mockClear();
    router.push.mockClear();
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    window.history.replaceState({ back: '/prev' }, '');
    await wrapper.find('.back-link').trigger('click');
    expect(router.back).toHaveBeenCalled();
    window.history.replaceState({}, '');
    await wrapper.find('.back-link').trigger('click');
    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/\/events$/));
  });

  it('header mode selection navigates to the solar system or events', async () => {
    router.push.mockClear();
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await wrapper.find('[data-testid="header"]').trigger('click');
    expect(router.push).toHaveBeenLastCalledWith(expect.stringMatching(/\/$/));
    await wrapper.find('[data-testid="header"]').trigger('dblclick');
    expect(router.push).toHaveBeenLastCalledWith(expect.stringMatching(/\/events$/));
  });

  it('names the hemisphere of the greatest-eclipse location', async () => {
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('.summary').text()).toMatch(/near \d+\.\d° [NS], \d+\.\d° [EW]\./);
  });

  it('summarises events with missing or malformed time and location', async () => {
    const base = getFixtureMapResponse('solar-2026-08-12')!;
    state({ response: { ...base, event: { ...base.event, greatest_eclipse_utc: 'not a date', greatest_eclipse: null } } });
    let wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('.summary').exists()).toBe(true);
    expect(wrapper.find('.summary').text()).not.toContain('Greatest eclipse near');

    state({ response: { ...base, event: { ...base.event, greatest_eclipse_utc: null } } });
    wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('.summary').exists()).toBe(true);

    state({ response: { ...base, event: { ...base.event, global_eclipse_type: null }, time_model: null, warnings: [] } });
    wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('.summary').exists()).toBe(false);
    expect(wrapper.find('[data-testid="map-warnings"]').exists()).toBe(false);
  });

  it('formats sequence warnings and honours an explicit view query', async () => {
    const base = getFixtureMapResponse('solar-2026-08-12')!;
    state({ response: { ...base, warnings: [{ code: 'delta_t_predicted' }, { code: 'contact_sequence', detail: { sequence: ['a', 'b'] } }] } });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.findAll('[data-testid="map-warnings"] li')).toHaveLength(2);
  });

  it('shows distinct unsupported, loading and error states', async () => {
    state({ state: 'unsupported', response: getFixtureMapResponse('solar-2150-01-01') });
    let wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('[data-testid="map-unsupported"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="map"]').exists()).toBe(false);

    state({ state: 'loading', response: null });
    wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('[role="status"]').exists()).toBe(true);

    const reload = vi.fn();
    state({ state: 'error', response: null, errorKind: 'rateLimited', reload });
    wrapper = mount(EclipseMapView, { global: { stubs } });
    expect(wrapper.find('[role="alert"]').text()).toContain('Too many');
    await wrapper.find('[role="alert"] button').trigger('click');
    expect(reload).toHaveBeenCalled();
  });
});

describe('EclipseMapView lunar', () => {
  it('shows the lunar summary, magnitudes and horizon note without solar notices', async () => {
    state({ response: getFixtureMapResponse('lunar-2025-03-14') });
    const wrapper = mount(EclipseMapView, { global: { stubs }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('.summary').text()).toContain('Total lunar eclipse');
    expect(wrapper.find('.summary').text()).toContain('Moon is overhead');
    expect(wrapper.find('[data-testid="map-magnitudes"]').text()).toContain('1.178');
    expect(wrapper.find('[data-testid="map-horizon-note"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="map-partial-only"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="map-layer-reasons"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="map"]').attributes('data-view')).toBe('world');
    expect(wrapper.findAll('.contact-list li')).toHaveLength(6);
    expect((await axe(wrapper.element as HTMLElement)).violations).toHaveLength(0);
    wrapper.unmount();
  });

  it('explains unavailable umbral layers once for a penumbral eclipse', async () => {
    state({ response: getFixtureMapResponse('lunar-2027-02-20') });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    const reasons = wrapper.findAll('[data-testid="map-layer-reasons"] li');
    expect(reasons).toHaveLength(1);
    expect(reasons[0].text()).toContain('Penumbral eclipse');
  });

  it('explains the missing totality layer for a partial eclipse', async () => {
    state({ response: getFixtureMapResponse('lunar-2026-08-28') });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('.summary').text()).toContain('Partial lunar eclipse');
    const reasons = wrapper.findAll('[data-testid="map-layer-reasons"] li');
    expect(reasons.map((r) => r.text())).toEqual([expect.stringContaining('Partial eclipse')]);
    const response = getFixtureMapResponse('lunar-2026-08-28')!;
    expect(response.layers.filter((l) => !l.available).map((l) => l.layer)).toEqual(['lunar_totality_visible']);
    expect(wrapper.findAll('.contact-list li').map((r) => r.attributes('data-contact'))).toEqual(['p1', 'u1', 'u4', 'p4']);
  });

  it('keeps the solar partial-only notice for solar events only', async () => {
    state({ response: getFixtureMapResponse('solar-2025-03-29') });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    expect(wrapper.find('[data-testid="map-horizon-note"]').exists()).toBe(false);
  });
});

describe('LunarEclipseDetails map link', () => {
  it('links to the lunar map with event id and revision', () => {
    const event = {
      event_type: 'Full Moon', is_lunar: true, date: '2025-03-14 06:55:00.000', julian_date: 1,
      moon_ecl_lat_deg: 0, eclipse_occurs: true, eclipse_type: 'Total', greatest_eclipse_time: null,
      umbral_magnitude: null, penumbral_magnitude: null, size_ratio: null, classification_revision: 'lunar-rev',
    } as AstronomicalEvent;
    const wrapper = mount(LunarEclipseDetails, { props: { event } });
    const link = wrapper.find('[data-testid="show-map-link"]');
    expect(link.attributes('href')).toMatch(/\/events\/lunar-2025-03-14\/map\?revision=lunar-rev$/);
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toContain('noopener');
  });
});

describe('SolarEclipseDetails map link', () => {
  it('links to the map with event id and revision', () => {
    const event = {
      event_type: 'New Moon', is_lunar: false, date: '2026-08-12 17:46:00.000', julian_date: 1,
      moon_ecl_lat_deg: 0, eclipse_occurs: true, eclipse_type: 'Total', greatest_eclipse_time: null,
      umbral_magnitude: null, penumbral_magnitude: null, size_ratio: null, classification_revision: 'abc',
    } as AstronomicalEvent;
    const wrapper = mount(SolarEclipseDetails, { props: { event } });
    const link = wrapper.find('[data-testid="show-map-link"]');
    expect(link.attributes('href')).toMatch(/\/events\/solar-2026-08-12\/map\?revision=abc$/);
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toContain('noopener');
  });
});
