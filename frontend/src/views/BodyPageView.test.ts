import { describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { axe, toHaveNoViolations } from 'jest-axe';
import BodyPageView from './BodyPageView.vue';
import BodiesIndexView from './BodiesIndexView.vue';
import BodyInfoPanel from '@/components/BodyInfoPanel.vue';
import { BODIES, EGGS } from '@/data/bodies';
import { i18n } from '@/i18n';

expect.extend(toHaveNoViolations);

const currentRoute = vi.hoisted(() => ({
  params: { slug: 'sun' } as Record<string, string>,
  query: {} as Record<string, string | string[]>
}));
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
  describe('easter eggs', () => {
    const triggerCases = EGGS.flatMap(egg => egg.triggers.map(trigger => [egg.slug, trigger.param, trigger.value] as const));
    const eggTitle = (slug: string) => i18n.global.t(`bodyInfo.eggs.${slug}.title`);

    it.each(EGGS.map(egg => egg.slug))('hides the %s egg without a trigger', async (slug) => {
      currentRoute.query = {};
      const wrapper = await mountBody(slug);
      expect(wrapper.find('#egg-heading').exists()).toBe(false);
      wrapper.unmount();
    });

    it.each(triggerCases)('shows the %s egg for ?%s=%s in any case', async (slug, param, value) => {
      for (const query of [
        { [param]: value },
        { [param.toUpperCase()]: value.toUpperCase() },
        { [param]: [value.replace(/^./, c => c.toUpperCase()), 'other'] }
      ]) {
        currentRoute.query = query;
        const wrapper = await mountBody(slug);
        expect(wrapper.find('#egg-heading').exists(), JSON.stringify(query)).toBe(true);
        expect(wrapper.find('#egg-heading + article h3').text()).toContain(eggTitle(slug));
        expect(wrapper.text()).not.toContain('bodyInfo.');
        wrapper.findAll('#egg-heading ~ article a').forEach(a => {
          expect(a.attributes('href')).toMatch(/^https:\/\//);
          expect(a.attributes('rel')).toBe('noopener noreferrer');
        });
        wrapper.unmount();
      }
      currentRoute.query = {};
    });

    it('does not show an egg for a non-matching value or another body’s trigger', async () => {
      currentRoute.query = { answer: '41' };
      let wrapper = await mountBody('earth');
      expect(wrapper.find('#egg-heading').exists()).toBe(false);
      wrapper.unmount();

      for (const egg of EGGS) {
        const other = EGGS.find(e => e.slug !== egg.slug)!;
        currentRoute.query = { [other.triggers[0].param]: other.triggers[0].value };
        wrapper = await mountBody(egg.slug);
        expect(wrapper.find('#egg-heading').exists(), egg.slug).toBe(false);
        wrapper.unmount();
      }
      currentRoute.query = {};
    });

    it('labels each egg with its category badge and keeps the fiction wording to fiction eggs', async () => {
      const badges: Record<string, string> = {
        earth: 'Fiction', mars: 'Fiction', sun: 'Fiction', saturn: 'Real science', mercury: 'Real science',
        venus: 'History and myth', neptune: 'History and myth', moon: 'Culture', jupiter: 'Culture', uranus: 'History'
      };
      for (const egg of EGGS) {
        currentRoute.query = { [egg.triggers[0].param]: egg.triggers[0].value };
        const wrapper = await mountBody(egg.slug);
        expect(wrapper.find('#egg-heading + article .badge').text()).toBe(badges[egg.slug]);
        expect(wrapper.text().includes('Not a measurement; included for fun.')).toBe(['earth', 'mars'].includes(egg.slug));
        wrapper.unmount();
      }
      currentRoute.query = {};
    });

    it('marks the Sun science check and the Moon grounding note', async () => {
      currentRoute.query = { wings: 'melt' };
      let wrapper = await mountBody('sun');
      expect(wrapper.text()).toContain('Science check:');
      wrapper.unmount();
      currentRoute.query = { man: 'moon' };
      wrapper = await mountBody('moon');
      expect(wrapper.text()).toContain('Grounding note:');
      wrapper.unmount();
      currentRoute.query = {};
    });

    it('renders American spellings in the en-US copy and has no axe violations', async () => {
      currentRoute.query = { hexagon: 'bestagon' };
      currentRoute.params.slug = 'saturn';
      i18n.global.locale.value = 'en-US';
      const wrapper = mount(BodyPageView, { attachTo: document.body });
      await flushPromises();
      expect(wrapper.find('#egg-heading + article').text()).toContain('at its center');
      expect(await axe(wrapper.element as HTMLElement)).toHaveNoViolations();
      wrapper.unmount();
      currentRoute.query = {};
    });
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
