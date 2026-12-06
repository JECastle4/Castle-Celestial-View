import { describe, it, expect } from 'vitest';
import { mount, RouterLinkStub } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import en from '../locales/en-GB.json';
import AboutView from './AboutView.vue';

(globalThis as unknown as { __APP_VERSION__: string }).__APP_VERSION__ = '0.0.0-test';

function mountAbout() {
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } });
  return mount(AboutView, { global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } } });
}

describe('AboutView attributions', () => {
  it('credits the libraries added for the eclipse map', () => {
    const text = mountAbout().text();
    for (const name of ['Shapely', 'jplephem', 'proj4js', 'OpenLayers', 'PyERFA', 'SciPy']) {
      expect(text).toContain(name);
    }
  });

  it('links back to the locale home page', () => {
    const link = mountAbout().findComponent(RouterLinkStub);
    expect(link.props('to')).toBe('/en/');
    expect(link.text()).toContain(en.about.close);
  });

  it('acknowledges the data and imagery sources with links', () => {
    const wrapper = mountAbout();
    const heading = wrapper.get('#data-credits-heading');
    expect(heading.text()).toBe(en.about.dataAttributionsTitle);
    const credits = wrapper.findAll('.data-credits a');
    expect(credits.map((a) => a.text())).toEqual([
      en.about.dataDe440s,
      en.about.dataIers,
      en.about.dataDeltaT,
      en.about.dataHeraldSinnott,
      en.about.dataGibs,
      en.about.dataOsm,
      en.about.dataNasaPaths,
      en.about.dataNasaLunar,
      en.about.dataEclipseWise,
    ]);
    for (const link of credits) {
      expect(link.attributes('href')).toMatch(/^https:\/\//);
      expect(link.attributes('rel')).toContain('noopener');
    }
  });
});
