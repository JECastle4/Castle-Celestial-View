import { describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { axe, toHaveNoViolations } from 'jest-axe';
import BodyPageView from './BodyPageView.vue';
import BodiesIndexView from './BodiesIndexView.vue';
import BodyInfoPanel from '@/components/BodyInfoPanel.vue';
import { BODIES } from '@/data/bodies';
import { i18n } from '@/i18n';

expect.extend(toHaveNoViolations);

const currentRoute = vi.hoisted(() => ({ params: { slug: 'sun' } as Record<string, string>, query: {} as Record<string, string> }));
vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router');
  return { ...actual, useRoute: () => currentRoute };
});

async function mountBody(slug: string) {
  currentRoute.params.slug = slug;
  i18n.global.locale.value = 'en-GB';
  const wrapper = mount(BodyPageView, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}

describe('body information pages', () => {
  it.each(BODIES.map(body => body.slug))('renders %s with one h1, ordered headings and no a11y violations', async (slug) => {
    const wrapper = await mountBody(slug);
    expect(wrapper.findAll('h1')).toHaveLength(1);
    const levels = wrapper.findAll('h1,h2,h3').map(h => Number(h.element.tagName[1]));
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1]).toBeLessThanOrEqual(1);
    });
    expect(wrapper.find('table th[scope="row"]').exists()).toBe(true);
    expect(wrapper.find('img').attributes('alt')).not.toBe('');
    expect(wrapper.text()).not.toContain('bodyInfo.');
    expect(await axe(wrapper.element as HTMLElement)).toHaveNoViolations();
    wrapper.unmount();
  });

  it('shows retrograde rotation for Venus and contested status for Jupiter', async () => {
    const venus = await mountBody('venus');
    expect(venus.text()).toContain('retrograde');
    venus.unmount();
    const jupiter = await mountBody('jupiter');
    expect(jupiter.text()).toContain('Contested');
    jupiter.unmount();
  });

  it('renders feature measurements and the American spelling in the image caption', async () => {
    const moon = await mountBody('moon');
    expect(moon.text()).toContain('3.8 cm per year');
    moon.unmount();
    i18n.global.locale.value = 'en-US';
    const wrapper = mount(BodyPageView, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('figcaption').text()).toMatch(/License: NASA/);
    wrapper.unmount();
  });
  it('shows the fiction note on Earth only when answer=42', async () => {
    currentRoute.query = {};
    let wrapper = await mountBody('earth');
    expect(wrapper.text()).not.toContain('Mostly harmless');
    wrapper.unmount();

    currentRoute.query = { answer: '42' };
    wrapper = await mountBody('earth');
    expect(wrapper.text()).toContain('Mostly harmless');
    expect(wrapper.find('a[href*="hitchhikers"]').exists()).toBe(true);
    wrapper.unmount();

    wrapper = await mountBody('mars');
    expect(wrapper.text()).not.toContain('Mostly harmless');
    wrapper.unmount();
    currentRoute.query = {};
  });
  it('shows a not-found state with a link to the index for unknown slugs', async () => {
    const wrapper = await mountBody('pluto');
    expect(wrapper.findAll('h1')).toHaveLength(1);
    expect(wrapper.find('a').attributes('href')).toBe('/en-GB/bodies');
    expect(await axe(wrapper.element as HTMLElement)).toHaveNoViolations();
    wrapper.unmount();
  });

  it('lists every body on the index', () => {
    const wrapper = mount(BodiesIndexView);
    expect(wrapper.findAll('li a').map(a => a.attributes('href')))
      .toEqual(BODIES.map(body => `/en-GB/bodies/${body.slug}`));
    wrapper.unmount();
  });

  it('adds an info link to the side panel for bodies with a page', () => {
    i18n.global.locale.value = 'en-GB';
    const wrapper = mount(BodyInfoPanel, { props: { bodyId: 'mars' } });
    const link = wrapper.find('a.about-body-link');
    expect(link.attributes('href')).toBe('/en-GB/bodies/mars');
    expect(link.text()).toContain('Mars info');
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toContain('noopener');
    expect(link.find('i.fa-circle-info').exists()).toBe(true);
    wrapper.unmount();
  });
});
