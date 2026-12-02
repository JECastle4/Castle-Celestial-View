import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { axe } from 'jest-axe';
import { ref } from 'vue';
import EclipseMapLegend from '@/components/EclipseMapLegend.vue';
import EclipseMapView from './EclipseMapView.vue';
import SolarEclipseDetails from '@/components/events/SolarEclipseDetails.vue';
import { getFixtureMapResponse } from '@/data/eclipseMapFixtures';
import type { AstronomicalEvent } from '@/types/api.types';

const composable = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/composables/useEclipseVisibilityMap', async (orig) => {
  const actual = await orig<typeof import('@/composables/useEclipseVisibilityMap')>();
  return { ...actual, useEclipseVisibilityMap: () => composable.value };
});
vi.mock('vue-router', async (orig) => ({
  ...(await orig<typeof import('vue-router')>()),
  useRoute: () => ({ params: { eventId: 'solar-2026-08-12' }, query: {} }),
  useRouter: () => ({
    push: vi.fn(), replace: vi.fn(), back: vi.fn(),
    resolve: (path: string) => ({ href: path }),
  }),
}));

const stubs = {
  EclipseVisibilityMap: { props: ['view'], template: '<div data-testid="map" :data-view="view"></div>' },
  AppHeader: true,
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
      props: { layers: ['central_line', 'umbral_path', 'greatest_eclipse'] },
      attachTo: document.body,
    });
    expect(wrapper.findAll('li')).toHaveLength(3);
    expect((await axe(wrapper.element as HTMLElement)).violations).toHaveLength(0);
    wrapper.unmount();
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

  it('shows backend warnings as a notice list', async () => {
    const response = {
      ...getFixtureMapResponse('solar-2026-08-12')!,
      warnings: [
        { code: 'delta_t_predicted', detail: { uncertainty_seconds: 1.2 } },
        { code: 'something_new' },
      ],
    };
    state({ response });
    const wrapper = mount(EclipseMapView, { global: { stubs } });
    await flushPromises();
    const items = wrapper.findAll('[data-testid="map-warnings"] li');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain('1.2');
    expect(items[1].text()).toContain('something_new');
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
