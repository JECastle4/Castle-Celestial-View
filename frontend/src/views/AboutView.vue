<template>
  <div class="about-page" role="main">
    <div class="about-card">
      <img src="/logo.png" alt="Castle Celestial View eclipse logo" class="about-logo" />
      <h1>{{ t('about.title') }}</h1>
      <p>{{ t('metadata.about.description') }}</p>
      <p class="copyright">{{ t('about.copyright') }}</p>
      <p class="version">{{ t('about.version', { version: appVersion }) }}</p>
      <p class="license">{{ t('about.license') }}</p>

      <section class="attributions" aria-labelledby="attributions-heading">
        <h2 id="attributions-heading">{{ t('about.attributionsTitle') }}</h2>
        <ul class="attribution-list">
          <li v-for="lib in libraries" :key="lib.name">
            <a :href="lib.url" target="_blank" rel="noopener noreferrer">{{ lib.name }}</a>
            <span class="lib-license">{{ lib.license }}</span>
          </li>
        </ul>
      </section>

      <section class="attributions" aria-labelledby="data-credits-heading">
        <h2 id="data-credits-heading">{{ t('about.dataAttributionsTitle') }}</h2>
        <ul class="attribution-list data-credits">
          <li v-for="credit in dataCredits" :key="credit.key">
            <a :href="credit.url" target="_blank" rel="noopener noreferrer">{{ t(`about.${credit.key}`) }}</a>
          </li>
        </ul>
      </section>

      <section class="project-links" aria-label="Project links">
        <a href="https://github.com/JECastle4/Castle-Celestial-View" target="_blank" rel="noopener noreferrer">{{ t('about.sourceCode') }}</a>
        <a href="https://github.com/JECastle4/Castle-Celestial-View/issues" target="_blank" rel="noopener noreferrer">{{ t('about.reportIssue') }}</a>
      </section>

      <RouterLink :to="`/${locale}/`" class="close-link">
        ← {{ t('about.close') }}
      </RouterLink>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';

const { t, locale } = useI18n();
declare const __APP_VERSION__: string;
const appVersion = __APP_VERSION__;

const libraries = [
  { name: 'Vue',                   license: 'MIT',          url: 'https://github.com/vuejs/core/blob/main/LICENSE' },
  { name: 'Vue Router',            license: 'MIT',          url: 'https://github.com/vuejs/router/blob/main/LICENSE' },
  { name: 'Vue I18n',              license: 'MIT',          url: 'https://github.com/intlify/vue-i18n/blob/master/LICENSE' },
  { name: 'vue-toast-notification', license: 'MIT',         url: 'https://github.com/ankurk91/vue-toast-notification/blob/master/LICENSE' },
  { name: 'OpenLayers',            license: 'BSD-2-Clause', url: 'https://github.com/openlayers/openlayers/blob/main/LICENSE.md' },
  { name: 'Three.js',              license: 'MIT',          url: 'https://github.com/mrdoob/three.js/blob/dev/LICENSE' },
  { name: 'Font Awesome',          license: 'CC-BY-4.0, OFL-1.1, MIT', url: 'https://github.com/FortAwesome/Font-Awesome/blob/7.x/LICENSE.txt' },
  { name: 'Flag Icons',            license: 'MIT',          url: 'https://github.com/lipis/flag-icons/blob/main/LICENSE' },
  { name: 'Astropy',               license: 'BSD-3-Clause', url: 'https://github.com/astropy/astropy/blob/main/LICENSE.rst' },
  { name: 'PyERFA',                license: 'BSD-3-Clause', url: 'https://github.com/liberfa/pyerfa/blob/main/LICENSE.rst' },
  { name: 'NumPy',                 license: 'BSD-3-Clause', url: 'https://github.com/numpy/numpy/blob/main/LICENSE.txt' },
  { name: 'SciPy',                 license: 'BSD-3-Clause', url: 'https://github.com/scipy/scipy/blob/main/LICENSE.txt' },
  { name: 'Matplotlib',            license: 'BSD-compatible', url: 'https://github.com/matplotlib/matplotlib/blob/main/LICENSE/LICENSE' },
  { name: 'PyOpenGL',              license: 'BSD-3-Clause', url: 'https://github.com/mcfletch/pyopengl/blob/master/license.txt' },
  { name: 'PyOpenGL-accelerate',   license: 'BSD-3-Clause', url: 'https://github.com/mcfletch/pyopengl/blob/master/license.txt' },
  { name: 'FastAPI',               license: 'MIT',          url: 'https://github.com/fastapi/fastapi/blob/master/LICENSE' },
  { name: 'Uvicorn',               license: 'BSD-3-Clause', url: 'https://github.com/encode/uvicorn/blob/master/LICENSE.md' },
  { name: 'Starlette',             license: 'BSD-3-Clause', url: 'https://github.com/encode/starlette/blob/master/LICENSE.md' },
  { name: 'Pydantic',              license: 'MIT',          url: 'https://github.com/pydantic/pydantic/blob/main/LICENSE' },
  { name: 'Pillow',                license: 'HPND',         url: 'https://github.com/python-pillow/Pillow/blob/main/LICENSE' },
  { name: 'Pygments',              license: 'BSD-2-Clause', url: 'https://github.com/pygments/pygments/blob/master/LICENSE' },
  { name: 'python-dotenv',         license: 'BSD-3-Clause', url: 'https://github.com/theskumar/python-dotenv/blob/main/LICENSE' },
  { name: 'Shapely',               license: 'BSD-3-Clause', url: 'https://github.com/shapely/shapely/blob/main/LICENSE.txt' },
  { name: 'jplephem',              license: 'MIT',          url: 'https://github.com/brandon-rhodes/python-jplephem/blob/master/LICENSE.txt' },
  { name: 'proj4js',               license: 'MIT',          url: 'https://github.com/proj4js/proj4js/blob/master/LICENSE.md' },
  { name: 'Requests',              license: 'Apache-2.0',   url: 'https://github.com/psf/requests/blob/main/LICENSE' },
];

const dataCredits = [
  { key: 'dataDe440s',     url: 'https://naif.jpl.nasa.gov/naif/data_generic.html' },
  { key: 'dataIers',      url: 'https://www.iers.org/' },
  { key: 'dataDeltaT',    url: 'https://eclipse.gsfc.nasa.gov/SEhelp/deltatpoly2004.html' },
  { key: 'dataHeraldSinnott', url: 'https://britastro.org/journal_contents_ite/analysis-of-lunar-crater-timings-1842-2011' },
  { key: 'dataGibs',      url: 'https://earthdata.nasa.gov/eosdis/science-system-description/eosdis-components/gibs' },
  { key: 'dataOsm',       url: 'https://www.openstreetmap.org/copyright' },
  { key: 'dataNasaPaths', url: 'https://eclipse.gsfc.nasa.gov/' },
  { key: 'dataNasaLunar', url: 'https://eclipse.gsfc.nasa.gov/LEcat5/LEcatalog.html' },
  { key: 'dataEclipseWise', url: 'https://www.eclipsewise.com/' },
];
</script>

<style scoped>
.about-page {
  width: 100%;
  height: 100%;
  overflow-y: auto;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  background: #05050f;
  padding: 2rem 1rem;
  box-sizing: border-box;
}

.about-card {
  max-width: 560px;
  width: 100%;
  color: #ccc;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  text-align: center;
}

.about-logo {
  width: 96px;
  height: 96px;
  border-radius: 50%;
}

h1 {
  font-size: 1.4rem;
  font-weight: 500;
  color: #eee;
  margin: 0;
}

.copyright {
  margin: 0;
  font-size: 0.9rem;
  color: #aaa;
}

.version {
  margin: 0;
  font-size: 0.8rem;
  color: #999;
}

.license {
  margin: 0;
  font-size: 0.85rem;
  color: #999;
}

.attributions {
  width: 100%;
  margin-top: 1rem;
  text-align: left;
}

h2 {
  font-size: 0.9rem;
  font-weight: 600;
  color: #999;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin: 0 0 0.75rem;
}

.attribution-list {
  list-style: none;
  margin: 0;
  padding: 0 0.75rem 0 0;
  border-top: 1px solid #1e1e2e;
  max-height: 180px;
  overflow-y: auto;
}

.data-credits {
  max-height: none;
}

.attribution-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.55rem 0;
  border-bottom: 1px solid #1e1e2e;
  font-size: 0.9rem;
}

.attribution-list a {
  color: #7eb8f7;
  text-decoration: none;
}

.attribution-list a:hover {
  text-decoration: underline;
}

.lib-license {
  font-size: 0.75rem;
  color: #999;
}

.close-link {
  margin-top: 1.5rem;
  font-size: 0.85rem;
  color: #7eb8f7;
  text-decoration: none;
}

.project-links {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.5rem;
}

.project-links a {
  color: #7eb8f7;
  text-decoration: none;
  font-size: 0.85rem;
}

.project-links a:hover {
  text-decoration: underline;
}

.close-link:hover {
  text-decoration: underline;
}
</style>
