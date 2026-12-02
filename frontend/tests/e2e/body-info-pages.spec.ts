import { test, expect } from '@playwright/test';

test.describe('body pages without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const locale of ['en-GB', 'en-US']) {
    test(`${locale} Mars page is prerendered with metadata`, async ({ page }) => {
      const response = await page.goto(`/${locale}/bodies/mars`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('link[rel="canonical"]'))
        .toHaveAttribute('href', `https://castlecelestialview.net/${locale}/bodies/mars`);
      await expect(page.locator('main h2')).toHaveText('Mars');
      await expect(page.locator('main')).toContainText('Facts, defining features and sources for Mars');
    });
  }

  test('index page links to every body', async ({ page }) => {
    await page.goto('/en-GB/bodies');
    await expect(page.locator('main a[href^="/en-GB/bodies/"]')).toHaveCount(10);
  });
});

test.describe('body pages with JavaScript', () => {
  test('shows facts, status and sources', async ({ page }) => {
    await page.goto('/en-GB/bodies/jupiter');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Jupiter');
    await expect(page.getByRole('table').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sources' })).toBeVisible();
  });

  const eggs: { slug: string; triggers: [string, string][]; title: string; link: string }[] = [
    { slug: 'earth', triggers: [['answer', '42']], title: 'Mostly harmless', link: 'hitchhikers' },
    { slug: 'mars', triggers: [['speaker', 'ogilvy'], ['author', 'Ogilvy'], ['odds', '1,000,000']], title: 'A million to one', link: 'wikisource' },
    { slug: 'saturn', triggers: [['hexagon', 'bestagon'], ['shape', 'hexagon'], ['bestagon', 'true']], title: 'The north polar hexagon', link: 'nasa.gov' },
    { slug: 'venus', triggers: [['morning', 'evening'], ['hesperus', 'phosphorus']], title: 'Two stars, one planet', link: 'Phosphorus' },
    { slug: 'mercury', triggers: [['message', 'relativity'], ['precession', '43'], ['vulcan', 'nowhere']], title: 'The message was relativity', link: 'Tests_of_general_relativity' },
    { slug: 'sun', triggers: [['wings', 'melt'], ['icarus', 'fell'], ['fly', 'middle']], title: "Don't fly too close", link: 'wikipedia.org/wiki/Icarus' },
    { slug: 'moon', triggers: [['man', 'moon'], ['believe', 'moon'], ['andy', 'kaufman']], title: 'Man on the Moon', link: 'nasa.gov' },
    { slug: 'jupiter', triggers: [['notebook', 'galileo'], ['kernel', 'io'], ['cell', 'run']], title: 'Jupiter and Jupyter', link: 'Project_Jupyter' },
    { slug: 'uranus', triggers: [['name', 'george'], ['pronounce', 'oo-ran-us'], ['pronounce', 'yoor-uh-nus'], ['herschel', 'sidus']], title: "George's Star", link: 'herschelmuseum' },
    { slug: 'neptune', triggers: [['troy', 'sack'], ['poseidon', 'wrath'], ['home', 'delayed']], title: "Poseidon's grudge", link: 'Neptune_(mythology)' }
  ];

  for (const egg of eggs) {
    test(`${egg.slug} egg is hidden by default and revealed by each trigger`, async ({ page }) => {
      await page.goto(`/en-GB/bodies/${egg.slug}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      // Scoped to the egg section: some titles (e.g. Saturn's) also appear in the regular page content.
      const eggTitle = page.locator('#egg-heading ~ article h3', { hasText: egg.title });
      await expect(eggTitle).toHaveCount(0);
      for (const [param, value] of egg.triggers) {
        await page.goto(`/en-GB/bodies/${egg.slug}?${param.toUpperCase()}=${encodeURIComponent(value)}`);
        await expect(eggTitle).toBeVisible();
        await expect(page.locator(`#egg-heading ~ article a[href*="${egg.link}"]`).first()).toBeVisible();
      }
    });
  }

  test('an egg trigger does nothing on another body', async ({ page }) => {
    await page.goto('/en-GB/bodies/mars?answer=42');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Mars');
    await expect(page.locator('#egg-heading')).toHaveCount(0);
    await page.goto('/en-GB/bodies/earth?speaker=ogilvy');
    await expect(page.locator('#egg-heading')).toHaveCount(0);
  });

  test('unknown body shows a not-found state', async ({ page }) => {
    const response = await page.goto('/en-GB/bodies/pluto');
    expect(response?.status()).toBe(404);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });
});

test('sitemap lists body pages', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('https://castlecelestialview.net/en-GB/bodies/mars');
  expect(sitemap).toContain('https://castlecelestialview.net/en-US/bodies');
});
