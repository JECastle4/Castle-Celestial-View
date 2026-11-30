<template>
  <main class="body-page">
    <div class="body-card">
      <nav class="crumbs">
        <RouterLink :to="`/${locale}/`">← {{ t('bodyInfo.page.backToView') }}</RouterLink>
      </nav>
      <h1 id="index-heading">{{ t('bodyInfo.page.indexHeading') }}</h1>
      <p>{{ t('bodyInfo.page.indexIntro') }}</p>
      <ul class="list">
        <li v-for="body in BODIES" :key="body.slug">
          <RouterLink :to="`/${locale}/bodies/${body.slug}`">{{ t(`astronomy.bodyNames.${body.slug}`) }}</RouterLink>
          <span class="meta">{{ t(`bodyInfo.page.type.${body.type}`) }}</span>
        </li>
      </ul>
    </div>
  </main>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { BODIES } from '../data/bodies';

const { t, locale } = useI18n();
</script>

<style scoped>
.body-page { width: 100%; height: 100%; overflow-y: auto; background: #05050f; padding: 2rem 1rem; box-sizing: border-box; }
.body-card { max-width: 560px; margin: 0 auto; color: #ccc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
.crumbs { font-size: 0.85rem; margin-bottom: 1rem; }
a { color: #7eb8f7; }
h1 { font-size: 1.6rem; font-weight: 500; color: #eee; }
.list { list-style: none; padding: 0; margin: 1rem 0; border-top: 1px solid #1e1e2e; }
.list li { display: flex; justify-content: space-between; padding: 0.6rem 0; border-bottom: 1px solid #1e1e2e; }
.meta { color: #aaa; font-size: 0.85rem; }
</style>
